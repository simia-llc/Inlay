// Client libraries are resolved by the owning host, never by walking parent windows.
const axeQueues = new WeakMap();
const fail = (code, message) => Object.assign(Error(message), { code });
export function createClientCapabilities({ epicor, windowRef, hostWindow, serviceAvailable, providers } = {}) {
  let closed = false, lodash;
  const realmAxe = new WeakMap();
  const disposers = new Set(), pending = new Set();
  const open = () => { if (closed) throw fail('HOST_CLOSED', 'Client capabilities are closed'); };
  const requireProvider = (value, name) => { open(); if (!value) throw fail('CAPABILITY_UNAVAILABLE', name + ' is unavailable in this host'); return value; };
  const own = dispose => {
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      disposers.delete(release);
      dispose();
    };
    disposers.add(release);
    return release;
  };
  const element = target => {
    open();
    if (!target || !windowRef?.document?.body?.contains(target))
      throw fail('ELEMENT_OWNERSHIP', 'Target must belong to this application body');
    return target;
  };
  const service = (name, method, ...args) => { open(); return epicor.services.get(name).call(method, ...args); };
  const guarded = result => {
    if (!result || typeof result.then !== 'function') return result;
    return new Promise((resolve, reject) => {
      const cancel = () => reject(fail('HOST_CLOSED', 'Client capabilities are closed'));
      pending.add(cancel);
      Promise.resolve(result).then(value => { try { open(); resolve(value); } catch (error) { reject(error); } }, reject).finally(() => pending.delete(cancel));
    });
  };
  const availability = () => {
    open();
    const info = (present, version) => Object.freeze({ available: !!present, version: version ?? null });
    const realm = windowRef?.document?.body?.ownerDocument?.defaultView;
    return Object.freeze({ markdown: info(typeof hostWindow?.marked?.parse === 'function', hostWindow?.marked?.version),
      lodash: info(typeof hostWindow?._?.runInContext === 'function', hostWindow?._?.VERSION),
      accessibility: Object.freeze({
        ...info(
          typeof hostWindow?.axe?.run === 'function' && (!realm || realm === hostWindow || realmAxe.has(realm)),
          hostWindow?.axe?.version
        ),
          providerAvailable: typeof hostWindow?.axe?.run === 'function',
          reason: realm && realm !== hostWindow && !realmAxe.has(realm) ? 'DOM_REALM_NOT_QUALIFIED' : null
      }),
      gantt: info(typeof hostWindow?.Gantt?.getGanttInstance === 'function', hostWindow?.gantt?.version),
      editor: info(typeof hostWindow?.monaco?.editor?.create === 'function'),
      formatting: info(serviceAvailable?.('EpInternationalizationService')), masks: info(serviceAvailable?.('ErpFormatService')),
      jsonPath: info(serviceAvailable?.('EpJsonQueryService')), files: info(windowRef?.URL?.createObjectURL && windowRef?.Blob) });
  };
  const markdown = Object.freeze({
    async renderSafe(text, { provider = 'html', policy = 'default', ...options } = {}) {
      open(); const html = await markdown.parse(text, options);
      const lease = await requireProvider(providers, 'Sanitizer providers').acquire(provider, { contract: 'inlay/html/1' });
      try { open(); return lease.api.sanitize(html, policy); } finally { lease.release(); }
    },
    parse(text, options = {}) {
      if (typeof text !== 'string') throw TypeError('Markdown input must be a string');
      const provider = requireProvider(hostWindow?.marked?.parse && hostWindow.marked, 'Markdown');
      // The object is copied; options never become shared provider defaults.
      return guarded(provider.parse(text, { ...options }));
    },
    parseInline(text, options = {}) {
      if (typeof text !== 'string') throw TypeError('Markdown input must be a string');
      const provider = requireProvider(hostWindow?.marked?.parseInline && hostWindow.marked, 'Inline Markdown');
      return guarded(provider.parseInline(text, { ...options }));
    },
    renderer() { const Provider = requireProvider(hostWindow?.marked?.Renderer, 'Markdown renderer'); return new Provider(); }
  });
  const formatting = Object.freeze(Object.fromEntries(['formatNumber','parseNumber','formatDate','parseDate','firstDay'].map(
    method => [method, (...args) => service('EpInternationalizationService', method, ...args)]
  )));
  const masks = Object.freeze({
    number: value => service('ErpFormatService', 'tryParseNumberFormat', value),
      date: (value, type) => service('ErpFormatService', 'tryParseDateFormat', value, type)
  });
  const utilities = () => {
    open(); if (!lodash) {
      const provider = requireProvider(hostWindow?._?.runInContext && hostWindow._, 'Lodash');
      // Lodash delay/debounce/throttle use scope-owned timers, drained by native close.
      lodash = provider.runInContext({
        setTimeout: (...args) => {
          open();
          return windowRef.setTimeout(...args);
        }, clearTimeout: (...args) => windowRef.clearTimeout(...args)
      });
    }
    return lodash;
  };
  const acquireEngine = contract => async ({ provider, signal } = {}) => {
    open(); const lease = await requireProvider(providers, 'Packaged providers').acquire(provider, { contract, signal });
    try { open(); } catch (error) { lease.release(); throw error; }
    const release = own(() => lease.release()); return Object.freeze({ ...lease.api, descriptor: lease.descriptor, release });
  };
  const accessibility = Object.freeze({ acquire: options => acquireEngine('inlay/axe/1')({ provider: 'axe', ...options }), run(target, options = {}) {
    element(target); let provider = requireProvider(hostWindow?.axe?.run && hostWindow.axe, 'Accessibility');
    const realm = target.ownerDocument?.defaultView;
    if (realm && realm !== hostWindow) {
      if (!realmAxe.has(realm)) {
        requireProvider(typeof provider.source === 'string' && realm.Function, 'Accessibility engine source');
        // axe validates realm-specific Node instances. Evaluate its supplied source
        // in the editor realm, retaining a private engine and restoring the global.
        const previous = Object.getOwnPropertyDescriptor(realm, 'axe');
        let engine;
        try { engine = realm.Function(provider.source + ';return window.axe;')(); }
        catch (cause) {
          throw Object.assign(
            fail('CAPABILITY_REALM_UNSUPPORTED', 'The host accessibility source cannot initialize in this DOM realm'),
            { cause }
          );
        }
        finally { if (previous) Object.defineProperty(realm, 'axe', previous); else delete realm.axe; }
        realmAxe.set(realm, requireProvider(engine?.run && engine, 'Realm accessibility engine'));
      }
      provider = realmAxe.get(realm);
    }
    // axe rejects overlapping runs on a provider; queue by provider across apps.
    const previous = axeQueues.get(provider) ?? Promise.resolve();
    const result = previous.catch(() => {}).then(async () => { element(target); const value = await provider.run(target, options); open(); return value; });
    const tail = result.catch(() => {}); axeQueues.set(provider, tail);
    void tail.then(() => { if (axeQueues.get(provider) === tail) axeQueues.delete(provider); });
    return guarded(result);
  } });
  const files = Object.freeze({ create(data, { type = 'application/octet-stream' } = {}) {
    open(); requireProvider(windowRef?.Blob && windowRef?.URL?.createObjectURL, 'Browser files');
    const blob = new windowRef.Blob([data], { type }), url = windowRef.URL.createObjectURL(blob);
    const dispose = own(() => windowRef.URL.revokeObjectURL(url)); let released = false;
    const release = () => { released = true; dispose(); };
    const live = () => { open(); if (released) throw fail('RESOURCE_CLOSED', 'File handle is closed'); };
    return Object.freeze({ url, size: blob.size, type: blob.type, dispose: release,
      download(name) {
        live();
        if (typeof name !== 'string' || !name) throw TypeError('Download name is required');
        const anchor = windowRef.document.createElement('a');
        anchor.href = url;
        anchor.download = name;
        windowRef.document.body.append(anchor);
        try { anchor.click(); } finally { anchor.remove(); }
      },
      // URL lifetime is explicit: dispose after the consumer finishes, or on app close.
      blob() { live(); return blob; }
    });
  } });
  function style(target, cssText) {
    if (typeof cssText !== 'string' || !cssText.trim())
      throw fail('COMPONENT_STYLES_REQUIRED', 'Supply component CSS for this native region; shell styles do not cross its ShadowRoot');
    const node = target.ownerDocument.createElement('style'); node.textContent = cssText; target.append(node); return node;
  }
  const gantt = Object.freeze({ create(target, { cssText, configure } = {}) {
    element(target); const factory = requireProvider(hostWindow?.Gantt?.getGanttInstance && hostWindow.Gantt, 'Gantt');
    const mount = target.ownerDocument.createElement('div'); target.append(mount); let instance, styles;
    const dispose = own(() => { try { instance?.destructor(); } finally { mount.remove(); styles?.remove(); } });
    try {
      styles = style(target, cssText); mount.style.cssText = 'width:100%;height:100%';
      instance = factory.getGanttInstance();
      if (instance === hostWindow.gantt) {
        instance = undefined;
        throw fail('PROVIDER_NOT_ISOLATED', 'Gantt factory returned the shared shell instance');
      }
      configure?.(instance); instance.init(mount); return Object.freeze({ instance, dispose });
    } catch (error) { dispose(); throw error; }
  } });
  const editor = Object.freeze({
    acquire: options => acquireEngine('inlay/monaco/1')({ provider: 'monaco', ...options }),
      create(target, { cssText, ...options } = {}) {
    element(target); const provider = requireProvider(hostWindow?.monaco?.editor?.create && hostWindow.monaco, 'Monaco editor');
    const mount = target.ownerDocument.createElement('div'); target.append(mount); let instance, model, styles;
    const dispose = own(() => { try { instance?.dispose(); } finally { try { model?.dispose(); } finally { mount.remove(); styles?.remove(); } } });
    try {
      if (options.model) throw fail('MODEL_OWNERSHIP', 'Use value/language; this adapter owns its editor model');
      if (options.theme !== undefined) throw fail('SHARED_EDITOR_CONFIGURATION', 'Monaco theme is shared; this adapter inherits the host theme');
      styles = style(target, cssText); mount.style.cssText = 'width:100%;height:100%';
      model = provider.editor.createModel(options.value ?? '', options.language ?? 'plaintext');
      const { value, language, ...settings } = options;
      instance = provider.editor.create(mount, { ...settings, model }); return Object.freeze({ instance, model, dispose });
    } catch (error) { dispose(); throw error; }
  } });
  return { api: Object.freeze({
    availability,
      markdown,
      html: Object.freeze({ acquire: options => acquireEngine('inlay/html/1')({ provider: 'html', ...options }) }),
      charts: Object.freeze({ acquire: options => acquireEngine('inlay/charts/1')({ provider: 'charts', ...options }) }),
      formatting,
      masks,
      jsonPath: Object.freeze({ query: (value, path) => service('EpJsonQueryService', 'query', value, path) }),
      utilities,
      accessibility,
      files,
      gantt,
      editor
  }),
    dispose() {
      if (closed) return;
      closed = true;
      for (const cancel of pending) cancel();
      pending.clear();
      const errors = [];
      for (const dispose of [...disposers]) try { dispose(); } catch (e) { errors.push(e); }
      if (errors.length) throw new AggregateError(errors, 'Client capability cleanup failed');
    }
  };
}
