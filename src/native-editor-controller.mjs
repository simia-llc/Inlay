import { RelayEndpoint } from '../runtime/src/runtime/host-runtime.mjs';
import { nativeAppGlobals } from './native-app-globals.mjs';
import { scopeStyleRules } from './style-scope.mjs';
const ownerKey = Symbol.for('inlay.native-editor-owners.v1');
const editorOwners = globalThis[ownerKey] ??= new WeakMap();
// A departed owner's carrier must not render as text. Restoring the default div
// view while Kinetic still shows the page would flash the raw carrier JSON in
// the editor box. An owner that leaves without restoring
// the document installs this div view instead: it draws an empty box for any
// Inlay carrier that has no owner and delegates every other div unchanged, so
// ordinary native content in a reused editor still renders.
const blankMark = Symbol.for('inlay.native-editor-blank-carrier.v1');
export function blankCarrierView(fallback) {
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

export function resolveOwnedEditor(trans, guid) {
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
export function createNativeAppScope({ documentRef, root, windowRef = documentRef.defaultView, onWindowListener = () => {} }) {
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

export class NativeEditorController {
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
