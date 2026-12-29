// Generated from sdk/inlay-three.mjs by scripts/build-sdk.mjs; do not edit. Classic-script copy for
// pages that cannot load ES modules: include it with <script src="inlay-three.js"></script> and use
// globalThis.InlayThree, e.g. const three = await globalThis.InlayThree.acquireThree(inlay);
// Write globalThis.InlayThree, so the name is found wherever your script runs, Home tiles included.
(function (global) {
  'use strict';
  // App-side helper for Inlay's three.js provider (inlay-provider-three, contract inlay/three/1).
  // Apps import this small module instead of three.js: one copy of three.js ships with Inlay.
  //
  //   // build script: merge into the app manifest
  //   manifest = addThreeToManifest(manifest);            // { optional: true } keeps the app working without it
  //   // app code
  //   const three = await acquireThree(globalThis.inlay);
  //   const view = three.create(element, { title: 'Truck load' });
  const THREE_CONTRACT = 'inlay/three/1';
  const THREE_APP_ID = 'inlay-provider-three';

  // The manifest entries an app needs: a package alias with active selection (provider fixes reach the
  // app without an app release) and the provider declaration Inlay's loader uses. There is one profile.
  function threeManifest({ alias = 'three', optional = false } = {}) {
    if (typeof alias !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(alias)) throw TypeError('Invalid alias');
    return {
      packages: { [alias]: { appId: THREE_APP_ID, selection: 'active', optional: optional === true } },
      providers: { [alias]: { source: 'shared', alias, root: '/', selection: 'active', id: 'three', profile: 'standard', contract: THREE_CONTRACT } },
    };
  }

  // Merges threeManifest() into an existing manifest without dropping the app's other packages or providers.
  function addThreeToManifest(manifest, options) {
    const extra = threeManifest(options);
    return { ...manifest, packages: { ...(manifest.packages ?? {}), ...extra.packages }, providers: { ...(manifest.providers ?? {}), ...extra.providers } };
  }

  const unavailable = message => Object.assign(Error(message), { code: 'CAPABILITY_UNAVAILABLE' });

  // Leases the three provider for this app instance. The lease keeps views following Inlay's theme and is
  // released by release() or when the app closes. Rejections carry Inlay's error codes (RESOURCE_MISSING
  // when the provider is not installed, PROVIDER_CONTRACT on a contract mismatch).
  async function acquireThree(inlay, { alias = 'three', signal } = {}) {
    if (!inlay || typeof inlay.ready !== 'function') throw unavailable('3D views need Inlay. Open this app from Inlay Applications in Kinetic.');
    await inlay.ready();
    const native = inlay.client?.three?.acquire;
    let lease;
    if (typeof native === 'function') {
      const handle = await native({ provider: alias, signal });
      lease = { api: handle, descriptor: handle.descriptor, release: () => handle.release?.() };
    } else if (typeof inlay.providers?.acquire === 'function') {
      lease = await inlay.providers.acquire(alias, { contract: THREE_CONTRACT, signal });
    } else {
      throw unavailable('This Inlay cannot load shared providers. 3D views need Inlay 1.0 or later.');
    }
    const api = lease.api;
    if (api?.contract !== THREE_CONTRACT) { lease.release?.(); throw Object.assign(Error('The three provider does not offer ' + THREE_CONTRACT), { code: 'PROVIDER_CONTRACT' }); }
    // If the theme subscription fails, the lease is given back before the error reaches the app.
    let unsubscribe;
    try { unsubscribe = typeof inlay.theme?.subscribe === 'function' ? inlay.theme.subscribe(() => api.refreshThemes()) : undefined; }
    catch (error) { try { lease.release?.(); } catch (releaseError) { globalThis.reportError?.(releaseError); } throw error; }
    // Inlay shares one provider runtime between the leases of an app and closes it with the last one, so
    // this handle keeps its own views and disposes them itself when it is released.
    let released = false;
    const views = new Set();
    const open = () => { if (released) throw Object.assign(Error('This three.js lease has been released'), { code: 'HOST_CLOSED' }); };
    return Object.freeze({
      contract: api.contract, version: api.version, engine: api.engine, tokens: api.tokens, fallbackHeight: api.fallbackHeight,
      descriptor: lease.descriptor,
      THREE: api.THREE,
      addons: api.addons,
      layout: api.layout,
      webgl: doc => api.webgl(doc),
      create(element, options) {
        open();
        const view = api.create(element, options);
        // The app's own callbacks run during create and may release this lease; the new view then goes too.
        if (released) {
          try { view?.dispose?.(); } catch (error) { globalThis.reportError?.(error); }
          open();
        }
        if (view && typeof view.dispose === 'function') {
          views.add(view);
          const dispose = view.dispose;
          // A view the app disposes itself leaves the set, so the set never holds closed views.
          try { Object.defineProperty(view, 'dispose', { configurable: true, value: () => { views.delete(view); dispose.call(view); } }); } catch { /* frozen view: kept until release */ }
        }
        return view;
      },
      palette: mode => api.palette(mode),
      dispose: object => api.dispose(object),
      refreshThemes: () => api.refreshThemes(),
      get count() { return api.count; },
      get contexts() { return api.contexts; },
      release() {
        if (released) return;
        released = true;
        for (const view of [...views]) { try { view.dispose(); } catch (error) { globalThis.reportError?.(error); } }
        views.clear();
        // The lease is released even if the unsubscribe fails.
        try { if (typeof unsubscribe === 'function') unsubscribe(); }
        catch (error) { globalThis.reportError?.(error); }
        finally { lease.release?.(); }
      },
    });
  }

  global.InlayThree = Object.freeze({ THREE_CONTRACT, THREE_APP_ID, threeManifest, addThreeToManifest, acquireThree });
})(typeof globalThis !== 'undefined' ? globalThis : this);
