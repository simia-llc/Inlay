import { ProtocolPeer } from '../protocol/peer.mjs';
import { PackageFiles } from './package-files.mjs';

export class ChildHostConnection {
  constructor({ instanceId, generation, endpoint, manifest = {}, requestTimeoutMs = null, maxPayloadBytes = null }) {
    this.instanceId = instanceId;
    this.generation = generation;
    this.manifest = manifest;
    this.files = new PackageFiles();
    this.peer = new ProtocolPeer({
      role: 'child',
      instanceId,
      generation,
      endpoint,
      requestTimeoutMs,
      maxPayloadBytes,
      idPrefix: `${instanceId}-child`
    });
    this.connected = false;
    this.capabilities = {};
    this.context = undefined;
    this.listeners = new Set();
    this.peer.on('welcome', payload => {
      this.capabilities = payload?.capabilities ?? {};
      this.context = payload?.context;
      this.peer.setReady(true);
      this.peer.send('ready', { payload: { sdkVersion: 1, manifest: this.manifest } });
      this.connected = true;
      this.#emit({ type: 'connected', capabilities: this.capabilities, context: this.context });
    });
    this.peer.on('disconnect', payload => {
      this.connected = false;
      this.peer.setReady(false);
      this.#emit({ type: 'disconnected', error: payload?.error });
    });
    this.peer.on('shell.changed', state => this.#emit({ type: 'shell.changed', state }));
    this.peer.on('dataview.changed', projection => this.#emit({ type: 'dataview.changed', projection }));
    this.peer.send('hello', { payload: this.manifest });
  }

  #emit(value) {
    for (const listener of this.listeners) listener(value);
  }

  onStatus(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  on(event, listener) {
    return this.peer.on(event, listener);
  }

  handle(operation, handler) {
    return this.peer.handle(operation, handler);
  }

  emit(event, payload) {
    return this.peer.emit(event, payload);
  }

  request(operation, payload = {}, options = {}) {
    const timeoutMs = this.peer.requestTimeoutMs;
    return this.peer.request(operation, payload, {timeoutMs,...options});
  }

  get services() {
    return {
      call: (operation, payload, options) => this.request(operation, payload, options)
    };
  }

  get shell() {
    return {
      configure: payload => this.request('shell.configure', payload),
      getState: () => this.request('shell.getState')
    };
  }

  async #openFiles(operation, payload, options) {
    const started = performance.now();
    const result=await this.request(operation,{...payload, encodings:['uint8array','base64']}, { signal: options.signal });
    const decodeStarted = performance.now();
    const files = new PackageFiles(result.entries);
    return Object.freeze({
      ...result,
        entries: undefined,
        files,
        timing: { ...result.timing, openMs: performance.now()-started, decodeMs: performance.now()-decodeStarted }
    });
  }

  get packages() {
    return {open: (name, options = {}) => this.#openFiles('packages.open', {name}, options)};
  }

  // Extension points: contributors the server lists for a declared point.
  get extensions() {
    return {
      list: (point, options = {}) => this.request('extensions.list', {point}, { signal: options.signal }),
      open: (point, appId, options = {}) => this.#openFiles('extensions.open', {point, appId}, options)
    };
  }

  dispose() {
    if (this.peer.closed) return;
    this.connected = false;
    this.peer.close({ notify: true });
    this.#emit({ type: 'disconnected' });
    this.listeners.clear();
  }
}

export function createWindowEndpoint({
  windowRef = globalThis.window,
  parentWindow = windowRef?.parent,
  expectedOrigin = windowRef?.location?.origin ?? ''
} = {}) {
  let handler;
  const receive = event => {
    if (event.source !== parentWindow) return;
    if (event.origin !== expectedOrigin) return;
    handler?.(event.data, event);
  };
  return {
    send(message) {
      if (!parentWindow?.postMessage) return false;
      parentWindow.postMessage(message, expectedOrigin);
      return true;
    },
    onMessage(receiver) {
      handler = receiver;
      windowRef?.addEventListener?.('message', receive);
      return () => {
        if (handler === receiver) handler = undefined;
        windowRef?.removeEventListener?.('message', receive);
      };
    },
    close() {
      windowRef?.removeEventListener?.('message', receive);
      handler = undefined;
    }
  };
}

export function connectBrowserChild({ instanceId, generation, expectedOrigin, manifest, maxPayloadBytes, requestTimeoutMs } = {}) {
  return new ChildHostConnection({
    instanceId,
    generation,
    manifest,
    maxPayloadBytes,
    requestTimeoutMs,
    endpoint: createWindowEndpoint({ expectedOrigin })
  });
}
