import { writeLaunchHandoff, canCarryLaunchConfiguration } from './native-launch-handoff.mjs';

const unavailable = () => Object.assign(Error('A verified owning container is required'), { code: 'CONTAINER_UNAVAILABLE' });
// The verified native full-page route carries menu identity only. Rich launch
// options belong to the existing Kinetic slider API; never silently drop them.
export function nativePageDestination(input) {
  if (!/^[A-Za-z0-9_.-]+$/.test(input?.menuId ?? '')) throw Object.assign(Error('Invalid native menu identity'), { code: 'INVALID_NAVIGATION' });
  if (['parameters', 'configuration', 'row', 'valueIn', 'like'].some(key => input[key] !== undefined))
    throw Object.assign(
      Error('Native page replacement cannot carry launch options. Use inlay.kinetic.open for a parameterized native slider.'),
      { code: 'UNSUPPORTED_PRESENTATION' }
    );
  return { menuId: input.menuId };
}
// Bootstrap supplies the native window explicitly. No ancestor traversal or
// global top-window access may establish navigation authority.
export function createNativePageContainer({ windowRef, readContext, element }) {
  if (!windowRef?.location || typeof windowRef.postMessage !== 'function') throw unavailable();
  const origin = windowRef.location.origin;
  const destinationRoute = destination => {
    const menuId = typeof destination === 'string' ? destination : destination?.menuId;
    if (!/^[A-Za-z0-9_.-]+$/.test(menuId ?? '')) throw Error('Invalid destination menu');
    const viewId = typeof destination === 'object' ? destination?.viewId : undefined;
    if (viewId === undefined) return { path: '/view/' + encodeURIComponent(menuId) + '?channelid=0', channel: '0' };
    if (!/^(Ice|Erp)\.(UI|UIDbd)\.[A-Za-z0-9_.-]+$/.test(viewId)) throw Error('Invalid destination view');
    // The 2024 native menu route includes the verified view and a new channel.
    // The backend supplies this view from the app's owned launch receipt.
    const channel = (windowRef.crypto ?? globalThis.crypto).randomUUID();
    return {
      path: '/view/' + encodeURIComponent(menuId) + '/' + encodeURIComponent(viewId) + '?channelid=' + channel
        + '&layerVersion=0&baseAppVersion=0',
      channel
    };
  };
  const prepareRoute = (path, reloadDocument = false) => {
    const context = readContext(), expected = JSON.stringify(context), source = windowRef.location.href, route = new URL(source);
    route.hash = path + (path.includes('?') ? '&' : '?') + 'company=' + encodeURIComponent(context.company)
      + (context.site ? '&site=' + encodeURIComponent(context.site) : '');
    const validate = () => {
      if (windowRef.location.origin !== origin || windowRef.location.href !== source || JSON.stringify(readContext()) !== expected)
        throw Object.assign(Error('Native navigation context changed'), { code: 'CONTEXT_CHANGED' });
    };
    return { validate, commit() {
      validate();
      if (reloadDocument) {
        // 2024 retains disposed Rich Text regions when revisiting a cached
        // native view. Its verified complete route must start a new document.
        windowRef.location.assign(route.href); windowRef.location.reload(); return;
      }
      if (!path.startsWith('/view/') || !element?.isConnected) { windowRef.location.assign(route.href); return; }
      // Kinetic reuses its Angular view route without loading the changed MetaFX
      // request. The native Home route releases that container. Wait for the
      // exact source mount to detach, then enter the destination; no page reload,
      // guessed delay, global router patch or unowned component mutation.
      const home = new URL(source);
      home.hash = '/home?company=' + encodeURIComponent(context.company)
        + (context.site ? '&site=' + encodeURIComponent(context.site) : '');
      return new Promise((resolve, reject) => {
        let observer, frame, finished = false;
        const finish = error => {
          if (finished) return;
          finished = true;
          observer?.disconnect();
          if (frame !== undefined) windowRef.cancelAnimationFrame(frame);
          windowRef.removeEventListener('hashchange', changed);
          windowRef.removeEventListener('pagehide', hidden);
          error ? reject(error) : resolve();
        };
        const hidden = () => finish(Object.assign(Error('Native navigation context was lost'), { code: 'CONTEXT_CHANGED' }));
        const changed = () => {
          if (finished) return;
          if (windowRef.location.href !== home.href || JSON.stringify(readContext()) !== expected) { hidden(); return; }
          if (!element.isConnected && frame === undefined) frame = windowRef.requestAnimationFrame(() => {
            frame = undefined;
            if (windowRef.location.href !== home.href || JSON.stringify(readContext()) !== expected) { hidden(); return; }
            finish(); windowRef.location.assign(route.href);
          });
        };
        observer = new windowRef.MutationObserver(changed); observer.observe(element.ownerDocument.documentElement, { childList: true, subtree: true });
        windowRef.addEventListener('hashchange', changed); windowRef.addEventListener('pagehide', hidden);
        windowRef.location.assign(home.href); changed();
      });
    } };
  };
  return Object.freeze({
    context: () => ({
      kind: 'native-page', capabilities: {
        close: true, replace: true, preserve: false, launchConfiguration: canCarryLaunchConfiguration(windowRef)
      }
    }),
    legacyOpen(message) { windowRef.postMessage(message, origin); },
    // The native Kinetic Home control uses this same hash route. Leaving the owned
    // view closes its container without closing the user's browser window.
    prepareClose() { const route = prepareRoute('/home'); return route.commit; },
    prepare({ destination }) {
      if (!/^[A-Za-z0-9_.-]+$/.test(destination?.menuId ?? ''))
        throw Object.assign(Error('A native menu destination is required'), { code: 'UNSUPPORTED_PRESENTATION' });
      const route = prepareRoute(destinationRoute(destination).path, destination.viewId !== undefined);
      return { id: 'native:' + destination.menuId, validate: route.validate, release() {}, commit: route.commit };
    },
    async open(prepared) {
      await prepared.commit();
      return {
        result: new Promise(() => {}),
        disconnect() {},
        focus() { windowRef.focus?.(); },
        close() { throw Object.assign(Error('The replacement owns its own lifetime'), { code: 'STALE_CONNECTION' }); }
      };
    },
    // handoff: { appId, configuration } for an app launch that carries configuration.
    // It is checked now (before departure) and written only when the route commits.
    prepareReplace(destination, { handoff } = {}) {
      const { path, channel } = destinationRoute(destination);
      if (handoff && (!canCarryLaunchConfiguration(windowRef) || channel === '0'))
        throw Object.assign(Error('This native route cannot carry launch configuration.'), { code: 'UNSUPPORTED_PRESENTATION' });
      const route = prepareRoute(path, typeof destination === 'object' && destination?.viewId !== undefined);
      if (!handoff) return route.commit;
      return () => {
        route.validate();
        writeLaunchHandoff(windowRef, { appId: handoff.appId, channel, configuration: handoff.configuration, from: handoff.from });
        return route.commit();
      };
    }
  });
}

export function requireContainer(container) { if (!container) throw unavailable(); return container; }

// Adapter contract for an embedded shell/region. The supplied adapter, not the
// opener's DOM, must own any destination advertised as independent.
export function createContainerNavigation({ adapter, lifecycle, prepareApp, prepareNative }) {
  const handles = new Set();
  const open = async (kind, input) => {
    lifecycle.api.signal.throwIfAborted(); requireContainer(adapter);
    const disposition = input?.disposition ?? 'preserve', lifetime = input?.lifetime ?? 'independent';
    if (!['preserve', 'replace'].includes(disposition) || !['independent', 'dependent'].includes(lifetime))
      throw Object.assign(Error('Invalid navigation disposition or lifetime'), { code: 'INVALID_NAVIGATION' });
    if (!adapter.context().capabilities[disposition] || typeof adapter.open !== 'function') return { status: 'unsupported', code: 'UNSUPPORTED_PRESENTATION' };
    const destination = await (kind === 'app' ? prepareApp : prepareNative)(input);
    lifecycle.api.signal.throwIfAborted();
    const prepared = await adapter.prepare({ kind, destination, disposition, lifetime });
    let ticket;
    try {
      if (disposition === 'replace') {
        ticket = await lifecycle.prepare({ key: prepared.id, reason: 'replace', validate: () => prepared.validate() });
        if (ticket.status !== 'accepted') { await prepared.release(); return { status: 'cancelled', report: ticket.report }; }
      }
      lifecycle.api.signal.throwIfAborted();
      await prepared.validate();
      const destinationHandle = ticket ? ticket.commit(() => adapter.open(prepared)) : adapter.open(prepared);
      const child = await destinationHandle;
      let released = false, resolveResult;
      const result = new Promise(resolve => { resolveResult = resolve; });
      const assertCurrent = () => {
        if (released || lifecycle.api.signal.aborted)
          throw Object.assign(Error('Opener handle is no longer current'), { code: 'STALE_CONNECTION' });
      };
      const release = () => {
        if (released) return;
        released = true;
        handles.delete(release);
        child.disconnect?.();
        resolveResult({ kind: 'opener-gone' });
        if (lifetime === 'dependent') child.ownerLost?.();
      };
      handles.add(release);
      if (lifecycle.api.signal.aborted) release();
      Promise.resolve(child.result).then(
        value => {
          if (!released) {
            resolveResult(value);
            released = true;
            handles.delete(release);
            child.disconnect?.();
          }
        },
        () => {
          if (!released) {
            resolveResult({ kind: 'closed' });
            release();
          }
        }
      );
      return Object.freeze({
        status: 'opened', focus() {
          assertCurrent();
          return child.focus();
        }, close() {
          assertCurrent();
          return child.close();
        }, result
      });
    } catch (error) { ticket?.cancel?.(); await prepared.release(); throw error; }
  };
  lifecycle.api.defer(() => { for (const release of [...handles]) release(); }, { label: 'navigation-handles' });
  return Object.freeze({ context: () => adapter?.context() ?? { kind: 'region', capabilities: {} },
    openApp: input => open('app', input), openNative: input => open('native', input),
    setTitle(title) {
      lifecycle.api.signal.throwIfAborted();
      requireContainer(adapter);
      if (typeof adapter.setTitle !== 'function')
        throw Object.assign(Error('Container title is unavailable'), { code: 'UNSUPPORTED' });
      return adapter.setTitle(String(title));
    }
  });
}
