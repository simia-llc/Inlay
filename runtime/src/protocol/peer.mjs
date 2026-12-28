import { WorkQueue } from './work-queue.mjs';
import {
  ERROR_CODES,
  makeEnvelope,
  structuredError,
  validateEnvelope
} from './envelope.mjs';

const noop = () => {};
// Operations that return package files: their byte buffers are transferred, and a cancelled one reports CANCELLED.
const OPENS_FILES = new Set(['packages.open', 'extensions.open']);

export class ProtocolPeer {
  constructor({
    role,
    instanceId,
    generation,
    endpoint,
    clock = () => Date.now(),
    requestTimeoutMs = null,
    maxPending = null,
    maxPayloadBytes = null,
    idPrefix = role
  }) {
    this.role = role;
    this.instanceId = instanceId;
    this.generation = generation;
    this.endpoint = endpoint;
    this.clock = clock;
    this.requestTimeoutMs = requestTimeoutMs;
    this.maxPending = maxPending;
    this.outboundQueue = new WorkQueue(maxPending);
    this.inboundQueue = new WorkQueue(maxPending);
    this.maxPayloadBytes = maxPayloadBytes;
    this.idPrefix = idPrefix;
    this.nextId = 0;
    this.pending = new Map();
    this.inboundActive = new Set();
    this.inboundControllers = new Map();
    this.inboundCompleted = new Set();
    this.handlers = new Map();
    this.subscribers = new Map();
    this.diagnostics = [];
    this.closed = false;
    this.ready = false;
    this.unsubscribeTransport = endpoint.onMessage(message => this.#receive(message));
  }

  #diagnose(code, message, data = undefined) {
    const item = { at: this.clock(), code, message };
    if (data !== undefined) item.data = data;
    this.diagnostics.push(item);
  }

  #send(message, transfer = []) {
    if (this.closed) return false;
    try { return this.endpoint.send(message, transfer); }
    catch (error) { this.#diagnose(ERROR_CODES.NOT_CONNECTED, error?.message ?? 'Transport send failed'); return false; }
  }

  send(kind, fields = {}, transfer = []) {
    return this.#send(makeEnvelope(kind, {
      instanceId: this.instanceId,
      generation: this.generation,
      ...fields
    }), transfer);
  }

  setReady(value = true) {
    this.ready = value;
  }

  request(operation, payload = {}, options = {}) {
    return this.outboundQueue.run(() => this.dispatchRequest(operation, payload, options), options.signal);
  }

  dispatchRequest(operation, payload = {}, { timeoutMs = this.requestTimeoutMs, signal } = {}) {
    if (signal?.aborted) return Promise.reject(new HostProtocolError(ERROR_CODES.CANCELLED, 'Request was canceled before it was sent'));
    if (timeoutMs !== null && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) return Promise.reject(new HostProtocolError(ERROR_CODES.INVALID_REQUEST, 'Request timeout must be positive or null'));
    if (this.closed) return Promise.reject(new HostProtocolError(ERROR_CODES.HOST_CLOSED, 'Connection is closed'));
    if (!this.ready) return Promise.reject(new HostProtocolError(ERROR_CODES.NOT_CONNECTED, 'Connection is not ready'));
    const id = `${this.idPrefix}-${this.clock()}-${++this.nextId}`;
    if (this.pending.has(id)) return Promise.reject(new HostProtocolError(ERROR_CODES.INVALID_REQUEST, 'Duplicate request ID'));
    const message = makeEnvelope('request', {
      instanceId: this.instanceId,
      generation: this.generation,
      id,
      operation,
      payload
    });
    const validation=validateEnvelope(message,{instanceId:this.instanceId,generation:this.generation,maxBytes:this.maxPayloadBytes});
    if(!validation.ok)return Promise.reject(new HostProtocolError(ERROR_CODES.INVALID_REQUEST,validation.errors.join('; ')));
    const timer = timeoutMs === null ? null : setTimeout(() => {
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      entry.removeAbort?.();
      this.send('cancel', { replyTo: id });
      entry.reject(new HostProtocolError(ERROR_CODES.TIMEOUT, `Operation timed out: ${operation}; server work may still finish`, { id, operation, outcomeUnknown: true }));
      this.#diagnose(ERROR_CODES.TIMEOUT, `Timed out: ${operation}`, { id });
    }, timeoutMs);
    return new Promise((resolve, reject) => {
      const abort = () => {
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id); clearTimeout(timer); entry.removeAbort?.();
        this.send('cancel', { replyTo: id });
        reject(new HostProtocolError(ERROR_CODES.CANCELLED, 'Local request canceled; server work may still finish', { id, operation, outcomeUnknown: true }));
      };
      const removeAbort = () => signal?.removeEventListener('abort', abort);
      this.pending.set(id, { resolve, reject, timer, operation, sentAt: this.clock(), removeAbort });
      signal?.addEventListener('abort', abort, { once: true });
      if (!this.#send(message)) {
        clearTimeout(timer);
        removeAbort();
        this.pending.delete(id);
        reject(new HostProtocolError(ERROR_CODES.NOT_CONNECTED, 'Transport is unavailable'));
      }
    });
  }

  handle(operation, handler) {
    if (this.handlers.has(operation)) throw new Error(`Handler already registered: ${operation}`);
    this.handlers.set(operation, handler);
    return () => this.handlers.delete(operation);
  }

  on(event, listener) {
    const listeners = this.subscribers.get(event) ?? new Set();
    listeners.add(listener);
    this.subscribers.set(event, listeners);
    return () => listeners.delete(listener);
  }

  emit(event, payload = {}) {
    const message = makeEnvelope('event', { instanceId: this.instanceId, generation: this.generation, event, payload });
    if (!validateEnvelope(message, { maxBytes: this.maxPayloadBytes }).ok) {
      this.#diagnose(ERROR_CODES.INVALID_REQUEST, 'Event payload exceeds contract');
      return false;
    }
    return this.send('event', { event, payload });
  }

  #publish(event, payload) {
    for (const listener of this.subscribers.get(event) ?? []) {
      try { listener(payload); } catch (error) {
        this.#diagnose('LISTENER_ERROR', error?.message ?? String(error));
      }
    }
  }

  async #receive(message) {
    if (this.closed) return;
    const validation = validateEnvelope(message, {
      instanceId: this.instanceId,
      generation: this.generation,
      maxBytes: this.maxPayloadBytes
    });
    if (!validation.ok) {
      this.#diagnose(ERROR_CODES.INVALID_ENVELOPE, validation.errors.join('; '));
      return;
    }
    if (message.kind === 'response') return this.#receiveResponse(message);
    if (message.kind === 'request') return this.#receiveRequest(message);
    if (message.kind === 'cancel') { this.inboundControllers.get(message.replyTo)?.abort(); return; }
    if (message.kind === 'disconnect') {
      this.ready = false;
      this.rejectPending(new HostProtocolError(ERROR_CODES.HOST_CLOSED, message.error?.message ?? 'Peer disconnected'));
      for (const controller of this.inboundControllers.values()) controller.abort();
      this.inboundControllers.clear();
      this.#publish(message.kind, message.payload);
      return;
    }
    if (message.kind === 'event') return this.#publish(message.event, message.payload);
    this.#publish(message.kind, message.payload);
  }

  #receiveResponse(message) {
    const entry = this.pending.get(message.replyTo);
    if (!entry) {
      this.#diagnose(ERROR_CODES.STALE_CONNECTION, 'Unmatched or late response ignored', { replyTo: message.replyTo });
      return;
    }
    this.pending.delete(message.replyTo);
    clearTimeout(entry.timer);
    entry.removeAbort?.();
    if (message.error) entry.reject(new HostProtocolError(message.error.code ?? ERROR_CODES.NATIVE_ERROR, message.error.message ?? 'Request failed', message.error.details));
    else entry.resolve(message.payload);
  }

  async #receiveRequest(message) {
    if(!this.ready){this.send('response',{replyTo:message.id,error:structuredError(ERROR_CODES.NOT_CONNECTED,'Handshake is not complete')});return;}
    if (this.inboundActive.has(message.id) || this.inboundCompleted.has(message.id)) {
      this.#diagnose(ERROR_CODES.INVALID_REQUEST, 'Duplicate request ID rejected', { id: message.id });
      this.send('response', {
        replyTo: message.id,
        error: structuredError(ERROR_CODES.INVALID_REQUEST, 'Duplicate request ID')
      });
      return;
    }
    this.inboundActive.add(message.id);
    const controller = new AbortController();
    this.inboundControllers.set(message.id, controller);
    const handler = this.handlers.get(message.operation);
    if (!handler) {
      this.send('response', {
        replyTo: message.id,
        error: structuredError(ERROR_CODES.UNSUPPORTED, `Unsupported operation: ${message.operation}`)
      });
      this.#finishInbound(message.id);
      return;
    }
    try {
      const payload = await this.inboundQueue.run(() => handler(message.payload, {
        id: message.id,
        operation: message.operation,
        instanceId: message.instanceId,
        generation: message.generation,
        signal: controller.signal
      }), controller.signal);
      const response=makeEnvelope('response',{instanceId:this.instanceId,generation:this.generation,replyTo:message.id,payload});
      if(!validateEnvelope(response,{maxBytes:this.maxPayloadBytes}).ok)throw new HostProtocolError(ERROR_CODES.INVALID_REQUEST,'Response payload exceeds contract');
      if (OPENS_FILES.has(message.operation) && controller.signal.aborted) throw new HostProtocolError(ERROR_CODES.CANCELLED, 'Resource acquisition was canceled');
      const transfer = OPENS_FILES.has(message.operation) && payload?.encoding === 'uint8array' ? Object.values(payload.entries).map(bytes => bytes.buffer) : [];
      this.send('response', { replyTo: message.id, payload }, transfer);
    } catch (error) {
      const code = OPENS_FILES.has(message.operation) && controller.signal.aborted ? ERROR_CODES.CANCELLED : Object.values(ERROR_CODES).includes(error?.code) ? error.code : ERROR_CODES.NATIVE_ERROR;
      this.send('response', {
        replyTo: message.id,
        error: structuredError(code, error?.message ?? String(error), error?.details)
      });
    }
    this.#finishInbound(message.id);
  }

  #finishInbound(id) {
    this.inboundActive.delete(id);
    this.inboundControllers.delete(id);
    this.inboundCompleted.add(id);
  }

  rejectPending(error = new HostProtocolError(ERROR_CODES.HOST_CLOSED, 'Connection closed')) {
    this.outboundQueue.close(error);
    this.inboundQueue.close(error);
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.removeAbort?.();
      entry.reject(error);
      this.pending.delete(id);
    }
  }

  close({ notify = true, error } = {}) {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    this.rejectPending(error ?? new HostProtocolError(ERROR_CODES.HOST_CLOSED, 'Connection closed'));
    for (const controller of this.inboundControllers.values()) controller.abort();
    this.inboundControllers.clear();
    if (notify) try { this.endpoint.send(makeEnvelope('disconnect', {
      instanceId: this.instanceId,
      generation: this.generation,
      error: error ? structuredError(error.code ?? ERROR_CODES.HOST_CLOSED, error.message, error.details) : undefined
    })); } catch (sendError) { this.#diagnose(ERROR_CODES.NOT_CONNECTED, sendError?.message ?? 'Transport close failed'); }
    this.unsubscribeTransport?.();
    this.endpoint.close?.();
    this.handlers.clear();
    this.subscribers.clear();
  }
}

export class HostProtocolError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'HostProtocolError';
    this.code = code;
    this.details = details;
  }
}
