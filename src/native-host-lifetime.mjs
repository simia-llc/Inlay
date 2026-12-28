import { nativeColumnChangeFactory } from './native-dataview-events.mjs';
// Event-driven ownership. Per-request guards cover native clients that do not
// announce context changes; no periodic timer or arbitrary timeout is needed.
// router: the Kinetic router (kinetic-route-guard.mjs) when Inlay takes part in the Kinetic leave decision. Back and
// Forward change the address before Kinetic decides, and Kinetic puts it back when the screen is kept, so a changed
// address counts as leaving only once no router navigation is in progress.
export function watchNativeHostLifetime({
  trans, owned, readContext, assertAttachment, onClose, router = null, windowRef = globalThis.window, Observer = globalThis.MutationObserver
}) {
  const initial = JSON.stringify(readContext()),
    route = () => windowRef?.location
      ? windowRef.location.pathname + windowRef.location.search + windowRef.location.hash.split('?')[0]
      : undefined;
  const mountedRoute = route(), releases = [];
  let closed = false, reason;
  const cleanupFailures = [];
  const navigating = () => { try { return !!router?.getCurrentNavigation(); } catch { return false; } };
  const finish = value => { if (closed) return; reason = value; close(); Promise.resolve().then(() => onClose(value)).catch(() => {}); };
  const guard = () => {
    if (closed) throw Object.assign(Error('Native host lifetime closed'), { code: 'HOST_CLOSED', details: { reason } });
    if (JSON.stringify(readContext()) !== initial) {
      finish('native-context-changed');
      throw Object.assign(Error('Native host context changed'), { code: 'CONTEXT_CHANGED' });
    }
    if (route() !== mountedRoute && !navigating()) { finish('native-route-changed'); throw Object.assign(Error('Native host route changed'), { code: 'STALE_CONNECTION' }); }
    try { assertAttachment?.(); } catch (error) { finish('native-attachment-changed'); throw error; }
  };
  const check = () => { try { guard(); } catch { /* Closing was already scheduled. */ } };
  function close() {
    if (!closed) {
      closed = true;
      for (const release of releases.splice(0)) {
        try { release(); } catch (error) { cleanupFailures.push({ message: error.message }); }
      }
    }
    return [...cleanupFailures];
  }
  // With a router, the address check waits one task: the Kinetic router starts its navigation for Back and Forward in a
  // task of its own after the event, and the router's events below bring the check back when it settles.
  const later = () => { if (!closed) (windowRef?.setTimeout ?? setTimeout)(check, 0); };
  const onAddress = router ? later : check;
  for (const event of ['popstate','hashchange']) {
    windowRef?.addEventListener?.(event, onAddress);
    releases.push(() => windowRef?.removeEventListener?.(event, onAddress));
  }
  if (router) {
    try { const subscription = router.events.subscribe(later); releases.push(() => subscription?.unsubscribe?.()); }
    catch { /* Without router events the address and attachment checks below still close a departed host. */ }
  }
  const pagehide = () => finish('native-page-hidden');
  windowRef?.addEventListener?.('pagehide', pagehide); releases.push(() => windowRef?.removeEventListener?.('pagehide', pagehide));
  const constants = trans.getDataView('Constant');
  const source = nativeColumnChangeFactory(constants)?.();
  if (typeof source?.subscribe === 'function') { const subscription = source.subscribe({ next: check }); releases.push(() => subscription.unsubscribe?.()); }
  const element = owned?.wrapper?.elementRef?.nativeElement;
  if (Observer && element?.ownerDocument?.documentElement) {
    const observer = new Observer(check);
    observer.observe(element.ownerDocument.documentElement, { subtree: true, childList: true });
    releases.push(() => observer.disconnect());
  }
  return Object.freeze({ guard, close, get state() { return { closed, reason, observers: releases.length, cleanupFailures: [...cleanupFailures] }; } });
}
