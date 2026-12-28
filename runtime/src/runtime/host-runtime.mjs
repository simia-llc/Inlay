import { ProtocolPeer, HostProtocolError } from '../protocol/peer.mjs';
import { ERROR_CODES, structuredError } from '../protocol/envelope.mjs';

function clone(value) {
  return structuredClone(value);
}

export class RelayEndpoint {
  #receiver;
  #target;
  #incoming = [];
  #outgoing = [];
  #closed = false;

  send(message, transfer = []) {
    if (this.#closed) return false;
    if (this.#target) this.#target(message, transfer);
    else this.#outgoing.push({ message, transfer });
    return true;
  }

  setTarget(target) {
    this.#target = target;
    for (const { message, transfer } of this.#outgoing.splice(0)) target(message, transfer);
  }

  receive(message) {
    if (this.#closed) return;
    if (this.#receiver) {
      const receiver = this.#receiver;
      queueMicrotask(() => { if (!this.#closed && this.#receiver === receiver) receiver(message); });
    }
    else this.#incoming.push(message);
  }

  onMessage(receiver) {
    this.#receiver = receiver;
    queueMicrotask(() => {
      if (this.#closed || this.#receiver !== receiver) return;
      for (const message of this.#incoming.splice(0)) receiver(message);
    });
    return () => { if (this.#receiver === receiver) this.#receiver = undefined; };
  }

  close() {
    this.#closed = true;
    this.#receiver = undefined;
    this.#incoming.length = 0;
    this.#outgoing.length = 0;
  }
}

export const LIFECYCLE = Object.freeze({
  CREATED: 'created',
  ACQUIRING: 'acquiring',
  MOUNTING: 'mounting',
  HANDSHAKING: 'handshaking',
  READY: 'ready',
  DISPOSING: 'disposing',
  DISPOSED: 'disposed',
  FAILED: 'failed',
  DISCONNECTED: 'disconnected'
});

export class HostRuntime {
  constructor({
    instanceId,
    native,
    shell,
    provider,
    iframeController,
    handshakeTimeoutMs = null,
    requestTimeoutMs = null,
    maxPending = null,
    maxPayloadBytes = null,
    services = {},
    packages = {},
    contributions = null,
    extensions = {},
    disposeOwned = () => {}
  }) {
    this.contributions = contributions;
    this.instanceId = instanceId;
    this.native = native;
    this.shell = shell;
    this.provider = provider;
    this.iframeController = iframeController;
    this.handshakeTimeoutMs = handshakeTimeoutMs;
    this.requestTimeoutMs = requestTimeoutMs;
    this.maxPending = maxPending;
    this.maxPayloadBytes = maxPayloadBytes;
    this.services = { ...services };
    this.packages = { ...packages };
    this.extensions = clone(extensions);
    this.disposeOwned = disposeOwned;
    this.lifecycle = LIFECYCLE.CREATED;
    this.generation = undefined;
    this.disposal = undefined;
    this.peer = undefined;
    this.frameHandle = undefined;
    this.shellToken = undefined;
    this.providerHandle = undefined;
    this.nativeUnsubscribers = [];
    this.listeners = new Set();
    this.started = false;
    this.epoch = 0;
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  #setLifecycle(lifecycle, details = {}) {
    this.lifecycle = lifecycle;
    const state = this.getState();
    for (const listener of this.listeners) {
      try { listener({ ...state, details }); }
      catch (error) { (this.listenerFailures ??= []).push({ lifecycle, message: error.message }); }
    }
  }

  #registerServices() {
    const peer = this.peer;
    const invalid=message=>{throw new HostProtocolError(ERROR_CODES.INVALID_REQUEST,message);};
    const object=payload=>{if(!payload||typeof payload!=='object'||Array.isArray(payload))invalid('Expected an object payload');return payload;};
    const text=(payload,key,optional=false)=>{const value=payload[key];if(optional&&value===undefined)return;if(typeof value!=='string'||(!optional&&!value.length))invalid(`Invalid ${key}`);};
    const message=payload=>{object(payload);text(payload,'message');text(payload,'title',true);return payload;};
    peer.handle('context.get', async () => ({
      context: clone(this.native.getContext()),
      instanceId: this.instanceId,
      generation: this.generation
    }));
    peer.handle('notifications.show', payload => this.native.notify(message(payload)));
    peer.handle('confirmation.ask', payload => this.native.confirm(message(payload)));
    peer.handle('navigation.open', payload => {object(payload);text(payload,'route');return this.native.navigate(payload);});
    peer.handle('dataview.get', () => this.native.getDataViewProjection());
    peer.handle('shell.getState', () => this.shell.getState());
    peer.handle('shell.configure', payload => {object(payload);for(const key of ['titleBar','overflowMenu','environmentInfo'])if(payload[key]!==undefined&&typeof object(payload[key]).visible!=='boolean')invalid(`Invalid ${key}.visible`);if(payload.mainMenu!==undefined){object(payload.mainMenu);if(payload.mainMenu.open!==undefined&&typeof payload.mainMenu.open!=='boolean')invalid('Invalid mainMenu.open');}return this.shell.configure(this.shellToken, payload);});
    const encodingFor=payload=>{
      if (payload.encodings !== undefined && (!Array.isArray(payload.encodings) || payload.encodings.some(value => !['base64','uint8array'].includes(value)))) invalid('Invalid resource encodings');
      return this.extensions.resourcePackages?.encodings?.includes('uint8array') && payload.encodings?.includes('uint8array') ? 'uint8array' : 'base64';
    };
    peer.handle('packages.open', async (payload, context) => {
      object(payload);text(payload,'name');
      if(!Object.hasOwn(this.packages,payload.name))throw new HostProtocolError(ERROR_CODES.ACCESS_DENIED,'Package is not registered');
      const signal = AbortSignal.any([this.abortController.signal, context.signal]);
      const result = await this.packages[payload.name].openFiles(signal, { encoding: encodingFor(payload) });
      signal.throwIfAborted();
      return result;
    });
    // Extension points: the server decides which contributors exist and may be opened.
    const contributions=()=>{if(!this.contributions)throw new HostProtocolError(ERROR_CODES.UNSUPPORTED,'Extension points are not available in this host');return this.contributions;};
    peer.handle('extensions.list', async (payload, context) => {
      object(payload);text(payload,'point');
      return contributions().list(payload.point, AbortSignal.any([this.abortController.signal, context.signal]));
    });
    peer.handle('extensions.open', async (payload, context) => {
      object(payload);text(payload,'point');text(payload,'appId');
      const signal = AbortSignal.any([this.abortController.signal, context.signal]);
      const result = await contributions().openFiles(payload.point, payload.appId, signal, { encoding: encodingFor(payload) });
      signal.throwIfAborted();
      return result;
    });
    for(const [name,handler] of Object.entries(this.services)){
      if(!/^app\.[a-zA-Z0-9.-]+$/.test(name)||typeof handler!=='function')throw Error('Custom services must use the app. namespace and function handlers');
      peer.handle(name,handler);
    }
  }

  #bindNativeEvents() {
    this.nativeUnsubscribers.push(
      this.native.on?.('dataview.changed', projection => this.peer?.emit('dataview.changed', projection)),
      this.native.on?.('context.changed', context => {this.peer?.emit('context.changed',context);this.dispose({restoreDocument:false}).catch(()=>{});}),
      this.shell.onChange?.(state => this.peer?.emit('shell.changed', state))
    );
    this.nativeUnsubscribers = this.nativeUnsubscribers.filter(Boolean);
  }

  start(options={}){if(this.startPromise)return this.startPromise;this.startPromise=this.#start(options);return this.startPromise;}

  async #start({ appId, requestedVersion } = {}) {
    if (this.started) return this.getState();
    this.started = true;
    this.disposal = undefined;
    const epoch=++this.epoch;
    this.generation = `${this.instanceId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.abortController=new AbortController();
    const signal=this.abortController.signal;
    const assertCurrent=()=>{if(signal.aborted||epoch!==this.epoch)throw new HostProtocolError(ERROR_CODES.HOST_CLOSED,'Startup canceled');};
    this.timings={startedAt:performance.now()};
    this.#setLifecycle(LIFECYCLE.ACQUIRING);
    try {
      const descriptor = await this.provider.resolve(appId, requestedVersion, this.native.getContext(), signal);
      assertCurrent();
      const content = await this.provider.read(descriptor,signal);
      assertCurrent();
      const prepared=await this.provider.prepare(content,{},signal);
      if(signal.aborted||epoch!==this.epoch){await prepared.dispose?.();assertCurrent();}
      this.providerHandle=prepared;
      prepared.content=prepared.content.replaceAll('__HOST_INSTANCE_ID__',this.instanceId).replaceAll('__HOST_GENERATION__',this.generation);
      this.#setLifecycle(LIFECYCLE.MOUNTING, { descriptor });
      const relay = new RelayEndpoint();
      const frameHandle = await this.iframeController.mount(this.providerHandle.content, {
        signal,
        onMessage: message => relay.receive(message),
        onLoad: details => this.#setLifecycle(this.lifecycle, { ...details, signal: 'iframe-load' }),
        onReplace: details => this.#disconnectFromReplacement(details),
        onDispose: details => this.#setLifecycle(this.lifecycle, { ...details, signal: 'iframe-dispose' })
      });
      if(signal.aborted||epoch!==this.epoch){await frameHandle.dispose?.({restore:true});assertCurrent();}
      this.frameHandle=frameHandle;
      // Surface adapters choose the transport; older handles retain compatibility.
      relay.setTarget((message, transfer) => typeof this.frameHandle?.send === 'function'
        ? this.frameHandle.send(message, transfer)
        : this.frameHandle?.postMessage(message, undefined, transfer));
      this.peer = new ProtocolPeer({
        role: 'host',
        instanceId: this.instanceId,
        generation: this.generation,
        endpoint: relay,
        requestTimeoutMs: this.requestTimeoutMs,
        maxPending: this.maxPending,
        maxPayloadBytes: this.maxPayloadBytes,
        idPrefix: `${this.instanceId}-host`
      });
      this.#registerServices();
      this.#bindNativeEvents();
      this.shellToken = this.shell.claim(this.instanceId, this.generation);
      this.#setLifecycle(LIFECYCLE.HANDSHAKING, { descriptor, mount: this.frameHandle.getState() });
      const ready = new Promise((resolve, reject) => {
        let welcomed=false;
        const timer = this.handshakeTimeoutMs === null ? null : setTimeout(() => reject(new HostProtocolError(ERROR_CODES.TIMEOUT, 'Child handshake timed out')), this.handshakeTimeoutMs);
        this.cancelHandshake=()=>{clearTimeout(timer);reject(new HostProtocolError(ERROR_CODES.HOST_CLOSED,'Host closed during handshake'));};
        const stopHello = this.peer.on('hello', manifest => {
          const expectedApp=descriptor.applicationId??descriptor.appId;
          if(expectedApp&&manifest?.appId!==expectedApp){clearTimeout(timer);reject(new HostProtocolError(ERROR_CODES.INVALID_REQUEST,'Child application identity mismatch'));return;}
          welcomed=true;
          this.peer.send('welcome', {
            payload: {
              protocol: 'application-host',
              version: 1,
              instanceId: this.instanceId,
              generation: this.generation,
              capabilities: {
                context: this.native.capabilities?.context === true,
                notifications: this.native.capabilities?.notifications === true,
                confirmation: this.native.capabilities?.confirmation === true,
                navigation: this.native.capabilities?.navigation === true,
                dataViewProjection: this.native.capabilities?.dataViewProjection === true,
                services: Object.keys(this.services),
                packages: Object.keys(this.packages),
                shell: this.shell.getState().supported,
                manifest: clone(manifest ?? {})
                ,...clone(this.extensions)
              },
              context: clone(this.native.getContext()),
              limits: { requestTimeoutMs: this.requestTimeoutMs, maxPending: this.maxPending, maxPayloadBytes: this.maxPayloadBytes }
            }
          });
        });
        const stopReady = this.peer.on('ready', payload => {
          if(!welcomed||payload?.sdkVersion!==1){clearTimeout(timer);reject(new HostProtocolError(ERROR_CODES.INVALID_REQUEST,'Invalid handshake sequence or SDK version'));return;}
          clearTimeout(timer);
          stopHello();
          stopReady();
          this.peer.setReady(true);
          this.cancelHandshake=undefined;
          this.timings.connectionReadyMs=performance.now()-this.timings.startedAt;
          this.#setLifecycle(LIFECYCLE.READY, { child: payload });
          resolve(this.getState());
        });
        this.peer.on('disconnect', payload => {clearTimeout(timer);if(this.lifecycle===LIFECYCLE.READY)this.dispose({notify:false}).catch(()=>{});else reject(new HostProtocolError(ERROR_CODES.HOST_CLOSED, payload?.message ?? 'Child disconnected'));});
      });
      await ready;
      if(prepared.manifest?.presentation)await this.shell.configure(this.shellToken,prepared.manifest.presentation);
      assertCurrent();
      return this.getState();
    } catch (error) {
      if(epoch!==this.epoch)throw error;
      this.#setLifecycle(LIFECYCLE.FAILED, { error: { code: error.code ?? ERROR_CODES.NATIVE_ERROR, message: error.message } });
      // Tell the app frame the start failed, so anything it awaits on the connection (inlay.licence.get(), ready())
      // settles instead of waiting for a welcome that will never come. Sending to a
      // frame that is already gone is caught inside close().
      await this.dispose({ notify: true });
      throw error;
    }
  }

  #disconnectFromReplacement(details) {
    if (!this.started || this.lifecycle === LIFECYCLE.DISPOSING || this.lifecycle === LIFECYCLE.DISPOSED) return;
    this.#setLifecycle(LIFECYCLE.DISCONNECTED, details);
    this.peer?.close({ notify: true, error: new HostProtocolError(ERROR_CODES.STALE_CONNECTION, 'Iframe document was replaced') });
    this.dispose({notify:false,restore:false}).catch(()=>{});
  }

  async requestChild(operation, payload = {}, options = {}) {
    if (!this.peer?.ready) throw new HostProtocolError(ERROR_CODES.NOT_CONNECTED, 'Hosted application is not ready');
    return this.peer.request(operation, payload, options);
  }

  emit(event, payload) {
    if (!this.peer?.ready) return false;
    return this.peer.emit(event, payload);
  }

  getState() {
    return {
      instanceId: this.instanceId,
      generation: this.generation,
      lifecycle: this.lifecycle,
      shell: this.shell?.getState?.(),
      pendingRequests: this.peer?.pending?.size ?? 0,
      diagnostics: this.peer?.diagnostics?.slice(-20) ?? [],
      frame: this.frameHandle?.getState?.()
      ,cleanupFailures:this.cleanupFailures??[],listenerFailures:this.listenerFailures??[]
      ,timings:{...this.timings,...this.providerHandle?.timing}
    };
  }

  dispose(options = {}) {
    if (this.disposal) return this.disposal;
    this.disposal = this.#dispose(options);
    return this.disposal;
  }

  async #dispose({ notify = true, restore = true, restoreDocument = true } = {}) {
    if (this.lifecycle === LIFECYCLE.DISPOSED) return;
    this.#setLifecycle(LIFECYCLE.DISPOSING);
    ++this.epoch;
    const failures = [];
    const cleanup = async run => { try { await run(); } catch (error) { failures.push(error); } };
    await cleanup(() => this.abortController?.abort(new HostProtocolError(ERROR_CODES.HOST_CLOSED,'Host closed')));
    await cleanup(() => this.cancelHandshake?.());this.cancelHandshake=undefined;
    // Release generation-owned resources before restoring/replacing its document.
    await cleanup(() => this.disposeOwned(this.generation));
    for (const unsubscribe of this.nativeUnsubscribers.splice(0)) await cleanup(() => unsubscribe?.());
    await cleanup(() => this.peer?.close({ notify }));
    this.peer = undefined;
    if (this.shellToken) await cleanup(() => this.shell.release(this.shellToken));
    this.shellToken = undefined;
    await cleanup(() => this.providerHandle?.dispose?.());
    this.providerHandle = undefined;
    await cleanup(() => this.frameHandle?.dispose?.({ restore, restoreDocument }));
    this.frameHandle = undefined;
    this.started = false;
    this.startPromise=undefined;
    this.cleanupFailures = failures.map(error => ({ message: error.message }));
    this.#setLifecycle(LIFECYCLE.DISPOSED, { cleanupFailures: this.cleanupFailures });
    if (failures.length) throw new AggregateError(failures, 'Host resource cleanup failed');
  }
}
