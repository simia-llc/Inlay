// Inlay local test host: mounts an app the way Inlay's native host does, for an app's own UI tests.
// Generated from src/test-host.mjs by scripts/build-test-host.mjs. Do not edit; import it from the Inlay source.
// Usage and limits: "Testing your app the way Inlay mounts it" in the developer guide.
const inlayTestHost = (() => {const modules={"src/test-host.mjs":(require,exports)=>{// Local test host for app UI tests. It mounts an app the way Inlay's native host does: an open shadow root on a
// <section> in the page, with the same document stand-in, listener routing and lifecycle (createNativeAppScope, the
// function the native host itself uses). Bugs that only show inside that mount, such as a window listener reading
// event.target or code reading document.activeElement, then fail in an app's own tests instead of on a server.
// It does not reproduce the Kinetic page around the host, the native editor or Inlay's server API: tests pass their
// own stand-ins for those through `globals` (for example `inlay`).
// `into` mounts the app's page directly in an element that is already inside Inlay's shadow root, with nothing added
// around it. The starter kit's live development uses it with the development build's body: the app's elements then
// belong to the build itself.
const { createNativeAppScope } = require("src/native-editor-controller.mjs");
const { scopeStyleRules } = require("src/style-scope.mjs");

function mountInlayApp({ html = '', styles = [], scripts = [], globals = {}, into, documentRef = globalThis.document } = {}) {
  if (!documentRef?.createElement) throw TypeError('mountInlayApp needs a browser document');
  const host = into ?? documentRef.createElement('section');
  if (!into) {
    host.setAttribute('data-inlay-test-host', '');
    documentRef.body.append(host);
  }
  const shadowRoot = into ? undefined : host.attachShadow({ mode: 'open' });
  // `into` is the caller's element and stays; only the app's page leaves it.
  const remove = () => { if (into) app?.document.documentElement.remove(); else host.remove(); };
  let app;
  try {
    app = createNativeAppScope({ documentRef, root: shadowRoot ?? host });
    for (const [name, value] of Object.entries(globals)) app.scope[name] = value;
    for (const css of styles) {
      const style = documentRef.createElement('style');
      style.textContent = css;
      app.head.append(style);
      // As the native host does: :root in the app's styles means the app's own document (src/style-scope.mjs).
      if (style.sheet) scopeStyleRules(style.sheet.cssRules);
    }
    app.body.innerHTML = html;
    for (const source of scripts) app.execute(source);
  } catch (error) {
    try { app?.close(); } finally { remove(); }
    throw error;
  }
  let closed = false;
  return {
    host, shadowRoot,
    document: app.document, window: app.scope, head: app.head, body: app.body,
    execute: source => app.execute(source),
    // Counts of what the app still holds (timers, listeners, observers); all zero after close().
    stats: () => app.stats(),
    close() {
      if (closed) return;
      closed = true;
      try { app.close(); } finally { remove(); }
    }
  };
}

Object.assign(exports,{mountInlayApp});
},"src/native-editor-controller.mjs":(require,exports)=>{const { RelayEndpoint } = require("runtime/src/runtime/host-runtime.mjs");
const { nativeAppGlobals } = require("src/native-app-globals.mjs");
const { scopeStyleRules } = require("src/style-scope.mjs");
const ownerKey = Symbol.for('inlay.native-editor-owners.v1');
const editorOwners = globalThis[ownerKey] ??= new WeakMap();
// A departed owner's carrier must not render as text. Restoring the default div
// view while Kinetic still shows the page would flash the raw carrier JSON in
// the editor box. An owner that leaves without restoring
// the document installs this div view instead: it draws an empty box for any
// Inlay carrier that has no owner and delegates every other div unchanged, so
// ordinary native content in a reused editor still renders.
const blankMark = Symbol.for('inlay.native-editor-blank-carrier.v1');
function blankCarrierView(fallback) {
  if (fallback?.[blankMark]) return fallback;
  const view = (node, nativeView, ...rest) => {
    if (node.attrs?.class !== 'inlay-v2-package-host') return fallback?.(node, nativeView, ...rest);
    const dom = nativeView.dom.ownerDocument.createElement('div');
    dom.contentEditable = 'false'; dom.dataset.inlayDepartedCarrier = 'true';
    return { dom, ignoreMutation: () => true, stopEvent: () => false };
  };
  view[blankMark] = true;
  return view;
}

function resolveOwnedEditor(trans, guid) {
  const matches = trans?.epSharedService?.epObjectManagerSvc?.components?.filter(component =>
    component.objectModel?.guid === guid && component.childComponent && component.elementRef?.nativeElement?.isConnected) ?? [];
  if (matches.length !== 1) throw Object.assign(Error('Owned native editor is absent or ambiguous'), { code: 'EDITOR_OWNERSHIP', matches: matches.length });
  const wrapper = matches[0], core = wrapper.childComponent, editor = core.editor || core.epComponentFocusElementRef;
  if (!editor?.view?.setProps || !editor.view.state || typeof wrapper.onSync !== 'function')
    throw Object.assign(Error('Native editor API is unavailable'), { code: 'EDITOR_UNSUPPORTED' });
  return { wrapper, core, editor, view: editor.view };
}

// Trusted bundled code receives an application document and owned timers.
// Shadow DOM scopes styles; this facade is not a separate realm or a security sandbox.
function createNativeAppScope({ documentRef, root, windowRef = documentRef.defaultView, onWindowListener = () => {} }) {
  const documentElement = documentRef.createElement('html'), head = documentRef.createElement('head'), body = documentRef.createElement('body');
  documentElement.setAttribute('data-inlay-document', ''); head.setAttribute('data-inlay-head', ''); body.setAttribute('data-inlay-body', ''); documentElement.append(head, body); root.append(documentElement);
  const timers = new Map(), frames = new Set(), idleCallbacks = new Set(), browserObservers = new Set(), events = new windowRef.EventTarget(), values = Object.create(null), listeners = [], blobUrls = new Set(), workers = new Set();
  const messagePorts = new Set();
  let closed = false, closingNotified = false, notifyingClose = false;
  const assertOpen = () => { if (closed) throw Object.assign(Error('Native application scope is closed'), { code: 'HOST_CLOSED' }); };
  Object.assign(values, nativeAppGlobals(windowRef));
  if (typeof windowRef.MessageChannel === 'function') values.MessageChannel = class extends windowRef.MessageChannel {
    constructor() {
      assertOpen(); super();
      for (const port of [this.port1, this.port2]) {
        // Keep real ports (including transferable identity). Fence deliveries
        // already queued when close runs, before any application listener.
        port.addEventListener('message', event => { if (closed) event.stopImmediatePropagation(); }, true);
        port.addEventListener('messageerror', event => { if (closed) event.stopImmediatePropagation(); }, true);
        messagePorts.add(port);
      }
    }
  };
  // Monaco's ResizeObserver can outlive a closed app surface. Own
  // application observers independently of the editor attachment observer;
  // disconnect before removing DOM, and fence already queued deliveries.
  for (const name of ['ResizeObserver', 'MutationObserver', 'IntersectionObserver']) if (typeof windowRef[name] === 'function') values[name] = class extends windowRef[name] {
    constructor(callback, ...args) {
      assertOpen(); if (typeof callback !== 'function') throw new TypeError(name + ' requires a function callback');
      let observer;
      super((entries) => { if (!closed) callback.call(observer, entries, observer); }, ...args);
      observer = this; browserObservers.add(this);
    }
    observe(...args) { assertOpen(); const result = super.observe(...args); browserObservers.add(this); return result; }
    disconnect() { super.disconnect(); browserObservers.delete(this); }
  };
  if (typeof windowRef.URL === 'function') values.URL = class extends windowRef.URL {
    static createObjectURL(blob) { assertOpen(); const url = windowRef.URL.createObjectURL(blob); blobUrls.add(url); return url; }
    static revokeObjectURL(url) { if (blobUrls.delete(url)) windowRef.URL.revokeObjectURL(url); }
  };
  if (typeof windowRef.Worker === 'function') values.Worker = class extends windowRef.Worker {
    constructor(...args) { assertOpen(); super(...args); workers.add(this); }
    terminate() { if (workers.delete(this)) return super.terminate(); }
  };
  // Browser aliases of owned interfaces must retain the same lifecycle wrapper.
  for (const name of Object.keys(values)) for (const owned of ['ResizeObserver','MutationObserver','IntersectionObserver','URL','Worker']) {
    if (name !== owned && windowRef[name] === windowRef[owned] && typeof windowRef[owned] === 'function') values[name] = values[owned];
  }
  const setTimer = (repeat, callback, delay, args) => {
    assertOpen(); if (typeof callback !== 'function') throw Error('Native application timers require a function callback');
    const token = (repeat ? windowRef.setInterval : windowRef.setTimeout).call(windowRef, () => {
      if (!repeat) timers.delete(token); if (!closed) callback(...args);
    }, delay);
    timers.set(token, repeat); return token;
  };
  const clearTimer = token => { if (!timers.has(token)) return; (timers.get(token) ? windowRef.clearInterval : windowRef.clearTimeout).call(windowRef, token); timers.delete(token); };
  // Monaco's IdleValue calls through globalThis. Native Window methods reject
  // the scope Proxy as their receiver.
  // Keep native scheduling semantics and cancel only this owner's callbacks.
  if (typeof windowRef.requestIdleCallback === 'function' && typeof windowRef.cancelIdleCallback === 'function') Object.assign(values, {
    requestIdleCallback: (callback, options) => { assertOpen(); const token = windowRef.requestIdleCallback.call(windowRef, deadline => { idleCallbacks.delete(token); if (!closed) callback(deadline); }, options); idleCallbacks.add(token); return token; },
    cancelIdleCallback: token => { if (idleCallbacks.delete(token)) windowRef.cancelIdleCallback.call(windowRef, token); }
  });
  const removeListener = (type, listener, options, target = windowRef) => {
    const capture = option => typeof option === 'boolean' ? option : option?.capture === true;
    for (let index = listeners.length - 1; index >= 0; index--) {
      const entry = listeners[index];
      if (entry.type === type && entry.listener === listener && entry.target === target && capture(entry.options) === capture(options)) {
        entry.source.removeEventListener(type, entry.wrapped, entry.options); if (entry.source !== events && target === windowRef) events.removeEventListener(type, entry.wrapped, entry.options);
        entry.options?.signal?.removeEventListener('abort', entry.abort); listeners.splice(index, 1);
      }
    }
  };
  const addListener = (type, listener, options, target = windowRef) => {
    assertOpen(); if (!listener || options?.signal?.aborted) return;
    const capture = option => typeof option === 'boolean' ? option : option?.capture === true;
    if (listeners.some(entry => entry.type === type && entry.listener === listener && entry.target === target && capture(entry.options) === capture(options))) return;
    const source = type === 'inlay:close' && target === windowRef ? events : target?.addEventListener ? target : events;
    const wrapped = event => {
      if (closed) return;
      if (target === windowRef && windowRef.Node && event.target instanceof windowRef.Node && event.target !== documentRef && !event.composedPath().includes(root)) return;
      if (options?.once) removeListener(type, listener, options, target);
      if (typeof listener === 'function') listener.call(target === windowRef ? scope : document, event); else listener.handleEvent(event);
    };
    const abort = () => removeListener(type, listener, options, target);
    listeners.push({ type, listener, options, target, source, wrapped, abort });
    source.addEventListener(type, wrapped, options); if (source !== events && target === windowRef) events.addEventListener(type, wrapped, options);
    if (target === windowRef) onWindowListener(type);
    options?.signal?.addEventListener('abort', abort, { once: true });
  };
  Object.assign(values, {
    ...(windowRef.console ? { console: Object.fromEntries(Object.getOwnPropertyNames(windowRef.console).map(key => [key, typeof windowRef.console[key] === 'function' ? windowRef.console[key].bind(windowRef.console) : windowRef.console[key]])) } : {}),
    setTimeout: (callback, delay, ...args) => setTimer(false, callback, delay, args), clearTimeout: clearTimer,
    setInterval: (callback, delay, ...args) => setTimer(true, callback, delay, args), clearInterval: clearTimer,
    requestAnimationFrame: callback => { assertOpen(); const token = windowRef.requestAnimationFrame(time => { frames.delete(token); if (!closed) callback(time); }); frames.add(token); return token; },
    cancelAnimationFrame: token => { if (frames.delete(token)) windowRef.cancelAnimationFrame(token); },
    addEventListener: addListener, removeEventListener: removeListener, dispatchEvent: events.dispatchEvent.bind(events)
  });
  // Native window methods (open, print, alert, fetch, …) throw "Illegal invocation" unless `this` is the real
  // window, and app code calls them through this proxy. Each is bound to the real window once, so the same
  // function comes back every time. Constructors (capitalized: Event, URL, HTMLElement) stay unbound: binding
  // would drop their prototype and break `class extends` and instanceof. Script-defined functions stay as they are,
  // except the window methods named below: the Kinetic page wraps some of them in script (alert, fetch, …), and the
  // wrapper still calls the original with `this`.
  const bound = new Map();
  const WINDOW_METHODS = new Set(['getComputedStyle', 'fetch', 'atob', 'btoa', 'queueMicrotask', 'matchMedia', 'getSelection', 'postMessage', 'open', 'close', 'print', 'alert', 'confirm', 'prompt', 'focus', 'blur', 'stop', 'scroll', 'scrollTo', 'scrollBy', 'structuredClone', 'reportError', 'createImageBitmap']);
  const isNative = value => { try { return /\{\s*\[native code\]\s*\}\s*$/.test(Function.prototype.toString.call(value)); } catch { return false; } };
  const scope = new Proxy(values, { get(target, key) {
    if (Object.hasOwn(target, key)) return target[key];
    const value = windowRef[key];
    if (typeof value !== 'function' || typeof key !== 'string' || /^[A-Z]/.test(key) || !(WINDOW_METHODS.has(key) || isNative(value))) return value;
    const cached = bound.get(key);
    if (cached?.source === value) return cached.fn;
    const fn = value.bind(windowRef);
    bound.set(key, { source: value, fn });
    return fn;
  }, set(target, key, value) { assertOpen(); target[key] = value; return true; } });
  const overrides = {
    head, body, documentElement, defaultView: scope, readyState: 'complete',
    querySelector: selector => root.querySelector(selector), querySelectorAll: selector => root.querySelectorAll(selector),
    getElementById: id => [...root.querySelectorAll('[id]')].find(element => element.id === id) ?? null,
    addEventListener: (type, listener, options) => addListener(type, listener, options, root), removeEventListener: (type, listener, options) => removeListener(type, listener, options, root), dispatchEvent: event => root.dispatchEvent ? root.dispatchEvent(event) : events.dispatchEvent(event)
  };
  const document = new Proxy(documentRef, { get(target, key) { if (Object.hasOwn(overrides, key)) return overrides[key]; const value = target[key]; return typeof value === 'function' ? value.bind(target) : value; } });
  Object.assign(values, { window: scope, self: scope, globalThis: scope, document });
  // Capture the host bindings once. App-defined globals are accessed through
  // window; turning them into formal parameters on a later script can collide
  // with that script's own lexical declarations.
  const names = ['window', 'self', 'document', 'globalThis', 'console', 'inlay', 'inlayHost', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'ResizeObserver', 'MutationObserver', 'IntersectionObserver', 'addEventListener', 'removeEventListener', 'dispatchEvent', 'fetch', 'getComputedStyle', 'matchMedia', 'Event', 'CustomEvent', 'HTMLElement', 'Node', 'URL', 'Worker'];
  names.push(...Object.keys(values).filter(name => /^[A-Z][A-Za-z0-9_$]*$/.test(name) && !names.includes(name)));
  const notifyClose = () => {
    if (closed || closingNotified) return;
    closingNotified = true; notifyingClose = true;
    const failures = [], event = new (windowRef.Event ?? Event)('inlay:close');
    try {
      // Invoke owned registrations directly so one exception cannot escape
      // EventTarget reporting or prevent the remaining app cleanup handlers.
      for (const entry of [...listeners]) if (entry.type === 'inlay:close' && entry.target === windowRef && listeners.includes(entry)) {
        try { entry.wrapped(event); } catch (error) { failures.push(error); }
      }
    } finally { notifyingClose = false; }
    if (failures.length) throw new AggregateError(failures, 'Native application close handlers failed');
  };
  return {
    scope, document, documentElement, head, body,
    notifyClose,
    execute(source) {
      assertOpen();
      return new Function(...names, '"use strict";\n' + source).call(scope, ...names.map(name => name === 'document' ? document : scope[name]));
    },
    stats: () => ({ closed, timers: timers.size, animationFrames: frames.size, idleCallbacks: idleCallbacks.size, browserObservers: browserObservers.size, listeners: listeners.length, blobUrls: blobUrls.size, workers: workers.size }),
    close() {
      if (closed || notifyingClose) return;
      const failures = [], release = action => { try { action(); } catch (error) { failures.push(error); } };
      release(notifyClose); closed = true;
      for (const port of messagePorts) release(() => port.close()); messagePorts.clear();
      for (const observer of [...browserObservers]) release(() => observer.disconnect());
      for (const token of [...timers.keys()]) release(() => clearTimer(token));
      for (const token of frames) release(() => windowRef.cancelAnimationFrame(token)); frames.clear();
      for (const token of idleCallbacks) release(() => windowRef.cancelIdleCallback.call(windowRef, token)); idleCallbacks.clear();
      for (const listener of [...listeners]) release(() => removeListener(listener.type, listener.listener, listener.options, listener.target));
      for (const worker of [...workers]) release(() => worker.terminate());
      for (const url of [...blobUrls]) release(() => scope.URL.revokeObjectURL(url));
      release(() => head.replaceChildren()); release(() => body.replaceChildren());
      if (failures.length) throw new AggregateError(failures, 'Native application browser resources failed cleanup');
    }
  };
}

class NativeEditorController {
  constructor({ trans, guid, instanceId, initialState = {}, createClient, onState = () => {}, onHostMessage = () => {}, onWindowListener = () => {} }) {
    Object.assign(this, { trans, guid, instanceId, initialState, createClient, onState, onHostMessage, onWindowListener });
    this.owned = resolveOwnedEditor(trans, guid);
    this.active = null;
  }
  async mount(content, { signal, onMessage, onLoad, onReplace, onDispose } = {}) {
    signal?.throwIfAborted();
    if (this.active) throw Error('Native editor controller already mounted');
    const { wrapper, core, editor, view } = this.owned;
    const current = () => wrapper.elementRef.nativeElement.isConnected && (core.editor || core.epComponentFocusElementRef) === editor && editor.view === view && view.dom.isConnected && !view.isDestroyed;
    if (!current()) throw Object.assign(Error('Native editor attachment changed'), { code: 'STALE_CONNECTION' });
    if (editorOwners.has(view)) throw Object.assign(Error('Native editor already has a package owner'), { code: 'EDITOR_OWNERSHIP' });
    const previous = { html: editor.value, nodeViews: view.props.nodeViews, readonly: editor.readonly };
    let released = false, renderer, root, appScope, client, observer, factory, restoring = false;
    const errors = [], bodySpacing = [], endpoint = new RelayEndpoint(); endpoint.setTarget(message => onMessage?.(structuredClone(message)));
    const sync = () => { if (released || !current()) throw Object.assign(Error('Native editor attachment closed'), { code: 'HOST_CLOSED' }); wrapper.currentValue = editor.value; wrapper.onSync(); };
    const stats = () => ({ type: 'native-editor', active: !released, guid: this.guid, instanceId: this.instanceId, connected: current(), renderer: !!renderer, observer: !!observer, ...appScope?.stats(), cleanupFailures: errors });
    const handle = {
      send: message => { if (released) return false; endpoint.receive(structuredClone(message)); this.onHostMessage(message); return true; },
      // Compatibility only: native delivery never uses Window.postMessage.
      postMessage: message => handle.send(message),
      getState: stats,
      updateState: state => {
        if (released || !current()) throw Object.assign(Error('Native editor attachment closed'), { code: 'HOST_CLOSED' });
        let carrier; view.state.doc.descendants((node, pos) => { if (node.type.name === 'div' && node.attrs.class === 'inlay-v2-package-host') { try { if (JSON.parse(node.textContent).instanceId === this.instanceId) carrier = { node, pos }; } catch { /* Malformed foreign content is not owned. */ } } });
        if (!carrier) throw Object.assign(Error('Owned native document carrier was removed'), { code: 'STALE_CONNECTION' });
        const paragraph = view.state.schema.nodes.paragraph.create(null, view.state.schema.text(JSON.stringify({ ...state, instanceId: this.instanceId })));
        view.updateState(view.state.apply(view.state.tr.replaceWith(carrier.pos + 1, carrier.pos + carrier.node.nodeSize - 1, paragraph))); sync(); this.onState(state);
      },
      dispose: async ({ restore = true, restoreDocument = true } = {}) => {
        if (released) return; released = true; observer?.disconnect(); observer = undefined;
        const release = action => { try { action(); } catch (error) { errors.push({ message: error.message }); } };
        release(() => appScope?.notifyClose());
        release(() => client?.dispose()); release(() => endpoint.close()); release(() => appScope?.close());
        for (const { style, property, value, priority } of bodySpacing) release(() => {
          if (style.getPropertyValue(property) !== '0px' || style.getPropertyPriority(property) !== 'important') return;
          if (value) style.setProperty(property, value, priority); else style.removeProperty(property);
        });
        if (current()) {
          // Cleanup must not overwrite a newer native document or another node
          // factory installed after this owner's mount.
          let ownsDocument = false;
          view.state.doc.descendants(node => { if (node.type.name === 'div' && node.attrs.class === 'inlay-v2-package-host') { try { if (JSON.parse(node.textContent).instanceId === this.instanceId) ownsDocument = true; } catch { /* Foreign malformed carrier is not owned. */ } } });
          restoring = true;
          // Without a document restore this owner's carrier stays in the document,
          // and a cached editor can hand an owner a departed owner's carrier as its
          // "previous" document. Either way, draw carriers blank (blankCarrierView).
          const carrierRemains = !(restore && restoreDocument) || /class="inlay-v2-package-host"/.test(previous.html ?? '');
          if (view.props.nodeViews?.div === factory) release(() => { const nodeViews = { ...view.props.nodeViews }; const div = carrierRemains ? blankCarrierView(previous.nodeViews?.div) : previous.nodeViews?.div; if (div) nodeViews.div = div; else delete nodeViews.div; view.setProps({ nodeViews }); });
          if (ownsDocument && editor.readonly === false) release(() => { editor.readonly = previous.readonly; });
          if (ownsDocument && restore && restoreDocument) release(() => { editor.value = previous.html; wrapper.currentValue = editor.value; wrapper.onSync(); });
          restoring = false;
        }
        renderer = undefined; this.active = null; this.lastState = stats();
        if (editorOwners.get(view) === this) editorOwners.delete(view);
        onDispose?.(stats());
        if (errors.length) throw new AggregateError(errors.map(value => Error(value.message)), 'Native editor cleanup failed');
      }
    };
    this.active = handle;
    editorOwners.set(view, this);
    try {
      const parsed = new DOMParser().parseFromString(content, 'text/html');
      const scripts = [...parsed.querySelectorAll('script')].map(script => {
        if (script.src || script.type && !['text/javascript', 'application/javascript'].includes(script.type))
          throw Object.assign(Error("This app's native startup scripts must be bundled."), { code: 'NATIVE_SCRIPT_FORMAT' });
        const source = script.textContent; script.remove(); return source;
      });
      const bootstraps = scripts.map((source, index) => source.startsWith('globalThis.applicationPackageAssets=Object.freeze(') ? index : -1).filter(index => index >= 0);
      if (bootstraps.length !== 1) throw Error('Exactly one verified package asset bootstrap is required');
      const assetBootstrap = scripts.splice(bootstraps[0], 1)[0];
      factory = (node, nativeView, getPos, decorations, innerDecorations) => {
        let carrier; try { carrier = JSON.parse(node.textContent); } catch { /* Foreign document content. */ }
        if (node.attrs.class !== 'inlay-v2-package-host' || carrier?.instanceId !== this.instanceId)
          return previous.nodeViews?.div?.(node, nativeView, getPos, decorations, innerDecorations);
        const doc = nativeView.dom.ownerDocument, dom = doc.createElement('section'), contentDOM = doc.createElement('div');
        // Inlay-wide zero-gutter default, owned by this editor generation. The
        // native document's original spacing returns when its app closes.
        const bodyStyle = doc.body?.style;
        if (!bodySpacing.length && bodyStyle?.getPropertyValue) for (const property of ['margin', 'padding']) {
          bodySpacing.push({ style: bodyStyle, property, value: bodyStyle.getPropertyValue(property), priority: bodyStyle.getPropertyPriority(property) });
          bodyStyle.setProperty(property, '0px', 'important');
        }
        dom.contentEditable = 'false'; dom.dataset.inlayV2Application = this.instanceId;
        contentDOM.hidden = true; dom.append(contentDOM); root = dom.attachShadow({ mode: 'open' });
        appScope = createNativeAppScope({ documentRef: doc, root, onWindowListener: this.onWindowListener });
        // The native editor inherits break-spaces. Ordinary app HTML
        // expects normal whitespace; its own later stylesheet can override this.
        // This editor iframe is the app viewport. Native ancestors have padding
        // (its size varies with the client); measure it rather than fix a
        // content-height cap. A percentage-height app shell otherwise expands
        // to the whole library tree instead of giving its panels scroll space.
        let viewportInsets = 0;
        if (typeof doc.defaultView?.getComputedStyle === 'function') for (let element = nativeView.dom; element; element = element.parentElement) {
          const style = doc.defaultView.getComputedStyle(element);
          for (const key of ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth', 'marginTop', 'marginBottom']) viewportInsets += Number.parseFloat(style[key]) || 0;
        }
        appScope.head.innerHTML = '<style>:host{display:block;white-space:normal;height:calc(100vh - ' + viewportInsets + 'px);min-height:0}html,body{margin:0;padding:0}</style>' + parsed.head.innerHTML;
        // :root in packaged styles means the application document, not the
        // native iframe document. Keep theme variables on this scoped html root.
        for (const attribute of parsed.documentElement.attributes) appScope.documentElement.setAttribute(attribute.name, attribute.value);
        for (const attribute of parsed.body.attributes ?? []) if (attribute.name !== 'data-inlay-body') appScope.body.setAttribute(attribute.name, attribute.value);
        appScope.body.innerHTML = parsed.body.innerHTML;
        renderer = dom;
        return { dom, contentDOM,
          update: next => { try { return next.type.name === 'div' && next.attrs.class === 'inlay-v2-package-host' && JSON.parse(next.textContent).instanceId === this.instanceId; } catch { return false; } },
          stopEvent: event => !contentDOM.contains(event.target),
          ignoreMutation: mutation => mutation.type !== 'selection' && !contentDOM.contains(mutation.target),
          destroy() { renderer = undefined; if (!released && !restoring) queueMicrotask(() => { if (!released) onReplace?.({ reason: 'native-document-carrier-removed' }); }); }
        };
      };
      editor.readonly = false;
      const carrier = JSON.stringify({ ...this.initialState, instanceId: this.instanceId }).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      editor.value = '<div class="inlay-v2-package-host"><p>' + carrier + '</p></div>'; sync();
      // Register against the new carrier. A cached native editor can retain the
      // departed owner's div; changing its text after registration can reuse a
      // default div view instead of invoking the new owner factory. Changing
      // nodeViews now forces its redraw.
      view.setProps({ nodeViews: { ...previous.nodeViews, div: factory } });
      if (!appScope || !renderer) throw Error('Native editor did not create the owned node view');
      for (const style of appScope.head.querySelectorAll('style')) if (style.sheet) scopeStyleRules(style.sheet.cssRules);
      appScope.execute(assetBootstrap);
      client = this.createClient({ endpoint, appScope, handle });
      appScope.scope.inlayHost = client.host; appScope.scope.inlay = client.inlay;
      observer = new MutationObserver(() => { if (!released && !current()) onReplace?.({ reason: 'native-editor-attachment-lost' }); });
      observer.observe(wrapper.elementRef.nativeElement.ownerDocument.documentElement, { childList: true, subtree: true });
      observer.observe(view.dom.ownerDocument.documentElement, { childList: true, subtree: true });
      for (const script of scripts) appScope.execute(script);
      onLoad?.(stats());
      return handle;
    } catch (error) { await handle.dispose(); throw error; }
  }
}

Object.assign(exports,{blankCarrierView,resolveOwnedEditor,createNativeAppScope,NativeEditorController});
},"runtime/src/runtime/host-runtime.mjs":(require,exports)=>{const { ProtocolPeer, HostProtocolError } = require("runtime/src/protocol/peer.mjs");
const { ERROR_CODES, structuredError } = require("runtime/src/protocol/envelope.mjs");

function clone(value) {
  return structuredClone(value);
}

class RelayEndpoint {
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

const LIFECYCLE = Object.freeze({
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

class HostRuntime {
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

Object.assign(exports,{RelayEndpoint,LIFECYCLE,HostRuntime});
},"runtime/src/protocol/peer.mjs":(require,exports)=>{const { WorkQueue } = require("runtime/src/protocol/work-queue.mjs");
const {
  ERROR_CODES,
  makeEnvelope,
  structuredError,
  validateEnvelope
} = require("runtime/src/protocol/envelope.mjs");

const noop = () => {};
// Operations that return package files: their byte buffers are transferred, and a cancelled one reports CANCELLED.
const OPENS_FILES = new Set(['packages.open', 'extensions.open']);

class ProtocolPeer {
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

class HostProtocolError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'HostProtocolError';
    this.code = code;
    this.details = details;
  }
}

Object.assign(exports,{ProtocolPeer,HostProtocolError});
},"runtime/src/protocol/work-queue.mjs":(require,exports)=>{// No admission ceiling by default. An explicit concurrency budget queues work;
// it never turns a burst into a failed operation. Cancellation before dispatch
// guarantees that the work callback was not invoked.
class WorkQueue {
  constructor(concurrency = null) {
    if (concurrency !== null && (!Number.isSafeInteger(concurrency) || concurrency < 1)) throw Error('Concurrency must be a positive integer or null');
    this.concurrency = concurrency ?? Infinity; this.active = 0; this.waiting = []; this.closed = null;
  }
  run(work, signal) {
    if (this.closed) return Promise.reject(this.closed);
    if (signal?.aborted) return Promise.reject(this.cancelled());
    return new Promise((resolve, reject) => {
      const entry = { work, resolve, reject, signal };
      entry.abort = () => {
        const index = this.waiting.indexOf(entry);
        if (index < 0) return;
        this.waiting.splice(index, 1); signal.removeEventListener('abort', entry.abort); reject(this.cancelled());
      };
      signal?.addEventListener('abort', entry.abort, { once: true });
      this.waiting.push(entry); this.drain();
    });
  }
  cancelled() { return Object.assign(Error('Queued request canceled before dispatch'), { code: 'CANCELLED', details: { outcomeUnknown: false } }); }
  drain() {
    while (!this.closed && this.active < this.concurrency && this.waiting.length) {
      const entry = this.waiting.shift(); entry.signal?.removeEventListener('abort', entry.abort); this.active++;
      // Invoke synchronously to preserve native request ordering; completion releases the slot.
      let work; try { work = entry.work(); } catch (error) { work = Promise.reject(error); }
      Promise.resolve(work).then(value => { this.active--; entry.resolve(value); this.drain(); },
        error => { this.active--; entry.reject(error); this.drain(); });
    }
  }
  close(error = Error('Request queue closed')) {
    this.closed = error;
    for (const entry of this.waiting.splice(0)) { entry.signal?.removeEventListener('abort', entry.abort); entry.reject(error); }
  }
  get state() { return { active: this.active, waiting: this.waiting.length }; }
}

Object.assign(exports,{WorkQueue});
},"runtime/src/protocol/envelope.mjs":(require,exports)=>{const PROTOCOL = 'application-host';
const VERSION = 1;

const KINDS = new Set([
  'hello', 'welcome', 'ready', 'request', 'response', 'event', 'disconnect', 'cancel'
]);

const ERROR_CODES = Object.freeze({
  UNSUPPORTED: 'UNSUPPORTED',
  NOT_CONNECTED: 'NOT_CONNECTED',
  TIMEOUT: 'TIMEOUT',
  CANCELLED: 'CANCELLED',
  BUSY: 'BUSY',
  INVALID_REQUEST: 'INVALID_REQUEST',
  ACCESS_DENIED: 'ACCESS_DENIED',
  PACKAGE_NOT_AVAILABLE: 'PACKAGE_NOT_AVAILABLE',
  PACKAGE_INCOMPATIBLE: 'PACKAGE_INCOMPATIBLE',
  INVALID_PACKAGE_DECLARATION: 'INVALID_PACKAGE_DECLARATION',
  PACKAGE_INTEGRITY_FAILURE: 'PACKAGE_INTEGRITY_FAILURE',
  PACKAGE_DEPENDENCY_CONFLICT: 'PACKAGE_DEPENDENCY_CONFLICT',
  RESOURCE_MISSING: 'RESOURCE_MISSING',
  RESOURCE_DISABLED: 'RESOURCE_DISABLED',
  RESOURCE_RECOVERY_REQUIRED: 'RESOURCE_RECOVERY_REQUIRED',
  RESOURCE_TRANSPORT_UNAVAILABLE: 'RESOURCE_TRANSPORT_UNAVAILABLE',
  CONTEXT_CHANGED: 'CONTEXT_CHANGED',
  HOST_CLOSED: 'HOST_CLOSED',
  NATIVE_ERROR: 'NATIVE_ERROR',
  NATIVE_OBJECT_UNAVAILABLE: 'NATIVE_OBJECT_UNAVAILABLE',
  NATIVE_MEMBER_UNAVAILABLE: 'NATIVE_MEMBER_UNAVAILABLE',
  FUNCTION_HTTP_ERROR: 'FUNCTION_HTTP_ERROR',
  FUNCTION_CALL_FAILED: 'FUNCTION_CALL_FAILED',
  FUNCTION_NO_RESPONSE: 'FUNCTION_NO_RESPONSE',
  FUNCTION_ROUTE_UNSUPPORTED: 'FUNCTION_ROUTE_UNSUPPORTED',
  BACKEND_RELOAD_REQUIRED: 'BACKEND_RELOAD_REQUIRED',
  INVALID_HTTP_REQUEST: 'INVALID_HTTP_REQUEST',
  INVALID_PACKAGE_DELIVERY: 'INVALID_PACKAGE_DELIVERY',
  UNSUPPORTED_PACKAGE_DELIVERY: 'UNSUPPORTED_PACKAGE_DELIVERY',
  NATIVE_HTTP_UNSUPPORTED: 'NATIVE_HTTP_UNSUPPORTED',
  NATIVE_HTTP_RESPONSE_MISSING: 'NATIVE_HTTP_RESPONSE_MISSING',
  HTTP_RESPONSE_TRANSFER_FAILED: 'HTTP_RESPONSE_TRANSFER_FAILED',
  HTTP_TRANSPORT_FAILED: 'HTTP_TRANSPORT_FAILED',
  INVALID_RESULT_TRANSFER: 'INVALID_RESULT_TRANSFER',
  RESULT_TRANSFER_FAILED: 'RESULT_TRANSFER_FAILED',
  OUTCOME_UNKNOWN: 'OUTCOME_UNKNOWN',
  STALE_CONNECTION: 'STALE_CONNECTION',
  INVALID_ENVELOPE: 'INVALID_ENVELOPE',
  // app.launch (inlay.open) refusals the SDK documents: bad parameters, and a destination that cannot carry them.
  INVALID_CONFIGURATION: 'INVALID_CONFIGURATION',
  UNSUPPORTED_PRESENTATION: 'UNSUPPORTED_PRESENTATION'
});

function structuredError(code, message, details = undefined) {
  const error = { code, message: String(message || code) };
  if (details !== undefined) error.details = details;
  return error;
}

function makeEnvelope(kind, fields = {}) {
  if (!KINDS.has(kind)) throw new TypeError(`Unknown envelope kind: ${kind}`);
  return { protocol: PROTOCOL, version: VERSION, kind, ...fields };
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function validPayload(value, maxBytes, binary = false) {
  if (value === undefined) return true;
  try {
    if (binary && value?.encoding === 'uint8array') {
      if (!value.entries || typeof value.entries !== 'object' || Array.isArray(value.entries) || Object.values(value.entries).some(bytes => !(bytes instanceof Uint8Array))) return false;
      const bytes = Object.values(value.entries).reduce((sum, bytes) => sum + bytes.byteLength, 0);
      const metadata = new TextEncoder().encode(JSON.stringify({ ...value, entries: Object.keys(value.entries) })).byteLength;
      return Number.isSafeInteger(bytes + metadata) && (maxBytes === null || bytes + metadata <= maxBytes);
    }
    const json = JSON.stringify(value);
    const bytes = typeof TextEncoder === 'function'
      ? new TextEncoder().encode(json).byteLength
      : (typeof Buffer !== 'undefined' ? Buffer.byteLength(json, 'utf8') : json.length);
    return maxBytes === null || bytes <= maxBytes;
  } catch {
    return false;
  }
}

function validateEnvelope(message, {
  instanceId,
  generation,
  maxBytes = null,
  allowOtherInstance = false
} = {}) {
  const errors = [];
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return { ok: false, errors: ['message must be an object'] };
  }
  if (message.protocol !== PROTOCOL) errors.push('protocol mismatch');
  if (message.version !== VERSION) errors.push('version mismatch');
  if (!KINDS.has(message.kind)) errors.push('unknown kind');
  if (!isNonEmptyString(message.instanceId)) errors.push('instanceId is required');
  if (!isNonEmptyString(message.generation)) errors.push('generation is required');
  if (!allowOtherInstance && instanceId && message.instanceId !== instanceId) {
    errors.push('instance mismatch');
  }
  if (generation && message.generation !== generation) errors.push('generation mismatch');
  if (!validPayload(message.payload, maxBytes, message.kind === 'response')) errors.push('payload exceeds limit or is not serializable');

  if (message.kind === 'request') {
    if (!isNonEmptyString(message.id)) errors.push('request id is required');
    if (!isNonEmptyString(message.operation)) errors.push('request operation is required');
  }
  if (message.kind === 'response' && !isNonEmptyString(message.replyTo)) {
    errors.push('response replyTo is required');
  }
  if (message.kind === 'cancel' && !isNonEmptyString(message.replyTo)) errors.push('cancel replyTo is required');
  if (message.kind === 'event' && !isNonEmptyString(message.event)) {
    errors.push('event name is required');
  }
  if (message.kind === 'disconnect' && message.error && typeof message.error !== 'object') {
    errors.push('disconnect error must be structured');
  }
  return { ok: errors.length === 0, errors };
}

Object.assign(exports,{PROTOCOL,VERSION,KINDS,ERROR_CODES,structuredError,makeEnvelope,validateEnvelope});
},"src/native-app-globals.mjs":(require,exports)=>{// Packaged scripts execute in the host realm. Keep ECMAScript values in that
// realm for the existing SDK, while DOM interfaces must match the editor DOM.
// This is compatibility scope, not a security sandbox or a separate JS realm.
const ECMASCRIPT = new Set(['Object','Function','Array','Number','Boolean','String','Symbol','BigInt','Date','RegExp',
  'Error','AggregateError','EvalError','RangeError','ReferenceError','SyntaxError','TypeError','URIError',
  'Promise','Proxy','Reflect','Map','Set','WeakMap','WeakSet','WeakRef','FinalizationRegistry','ArrayBuffer',
  'SharedArrayBuffer','DataView','Atomics','JSON','Math','Intl','Iterator','Temporal','WebAssembly']);

function nativeAppGlobals(windowRef, hostRef = globalThis) {
  const names = new Set([...Object.getOwnPropertyNames(hostRef), ...Object.getOwnPropertyNames(windowRef)]);
  const values = Object.create(null);
  for (const name of names) {
    if (!/^[A-Z][A-Za-z0-9_$]*$/.test(name)) continue;
    let frame, host;
    // Window accessors can throw because of browser policy. One unavailable
    // interface must not prevent an otherwise valid app from opening.
    try { frame = windowRef[name]; } catch { continue; }
    try { host = hostRef[name]; } catch { /* An absent host built-in stays absent. */ }
    const typedArray = /Array$/.test(name) && (typeof host?.BYTES_PER_ELEMENT === 'number' || typeof frame?.BYTES_PER_ELEMENT === 'number');
    if (ECMASCRIPT.has(name) || typedArray) values[name] = host;
    else if (typeof frame === 'function' && frame.prototype) values[name] = frame;
  }
  return values;
}

Object.assign(exports,{nativeAppGlobals});
},"src/style-scope.mjs":(require,exports)=>{// :root in an app's packaged styles means the app's own document, which in Inlay's mount is the stand-in <html>
// element marked data-inlay-document inside the shadow root. This rewrites :root in every rule (nested rules included)
// to that selector, so theme custom properties declared on :root apply to the app. The native editor controller and
// the test host both use it, so an app's styles scope the same way in either.
function scopeStyleRules(rules) {
  for (const rule of rules) {
    if (typeof rule.selectorText === 'string') {
      let output = '', quote;
      const source = rule.selectorText;
      for (let index = 0; index < source.length; index++) {
        const character = source[index];
        if (character === '\\') { output += character + (source[++index] ?? ''); continue; }
        if (quote) { output += character; if (character === quote) quote = undefined; continue; }
        if (character === '"' || character === "'") { quote = character; output += character; continue; }
        if (source.slice(index, index + 5) === ':root' && !/[\w-]/.test(source[index + 5] ?? '')) { output += '[data-inlay-document]'; index += 4; }
        else output += character;
      }
      rule.selectorText = output;
    }
    if (rule.cssRules) scopeStyleRules(rule.cssRules);
  }
}

Object.assign(exports,{scopeStyleRules});
}};const cache={};function require(id){if(cache[id])return cache[id];const e=cache[id]={};modules[id](require,e);return e;}return require("src/test-host.mjs");})();
export const { mountInlayApp } = inlayTestHost;
