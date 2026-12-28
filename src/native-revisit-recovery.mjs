// Recovery for Kinetic menu switches between Inlay apps. The host-entry view
// boots Inlay from its Window
// onLoad hook. When the Kinetic menu moves from one Inlay app to another in the
// same document, it shows the next view without firing onLoad again: no host
// starts, and the Rich Text region shows the previous app's saved native
// document as raw JSON ({"document":{"contract":"inlay/native-document/1",…}).
// Switching app A -> app B -> app A leaves both unbooted until a manual reload.
//
// Kinetic offers no event for that case and no transaction to boot with, so
// recovery is the same fresh document Applications Open already uses: once a
// route change shows an unowned Inlay region, the page reloads once on that
// route. A route already reloaded this way in this browser session is not
// reloaded again, so a region that never boots can't cause a loop.
//
// With the departed-carrier view (native-editor-controller.mjs, blankCarrierView)
// the previous app's editor does not show that JSON: it draws an empty
// placeholder marked data-inlay-departed-carrier. When Kinetic keeps that editor
// on screen after a switch, the placeholder is the stale region. In that case
// Kinetic makes no GetApp and no GetContent call; the placeholder appears within
// 50 ms, stays for many seconds, and the page stays blank until a reload.
const STALE = '"contract":"inlay/native-document/1"';
const KEY = 'inlay.revisit-reload';
// How long a departed placeholder must stay before it counts as stale. On an
// ordinary switch Kinetic replaces the old editor and the placeholder goes:
// within about 150 ms of the route change, often before the first 50 ms
// sample. In the failure it never goes. A placeholder that outlives a slow but healthy
// switch costs one extra reload of the new route, never data, so this is a
// tunable default set at over three times the slowest measured swap, not a
// hard limit. It is also the blank time a user sees before the recovery reload.
export const DEPARTED_SETTLE_MS = 500;
const departedMarked = el => el.dataset?.inlayDepartedCarrier === 'true' || el.getAttribute?.('data-inlay-departed-carrier') === 'true';

// A live host replaces the region's content with its application node
// (native-editor-controller.mjs marks it data-inlay-v2-application).
const ownedByHost = el => !!(el.querySelector?.('[data-inlay-v2-application]') || el.closest?.('[data-inlay-v2-application]'));

export function createRevisitRecovery({ windowRef = globalThis.window, Observer = globalThis.MutationObserver, isOwned = ownedByHost } = {}) {
  const documentRef = windowRef?.document;
  if (!windowRef || !documentRef || !Observer) return { starting() {}, booted() {}, close() {} };
  const route = () => windowRef.location.pathname + windowRef.location.search + windowRef.location.hash.split('?')[0];
  let observer = null;
  const observed = new Set();   // documents already watched in this watch
  const storage = (() => { try { return windowRef.sessionStorage; } catch { return null; } })();
  // The Kinetic Rich Text editor keeps its content in a same-origin editor
  // iframe (iframe.k-iframe), so the search covers the page
  // and every same-origin frame document, and watches those documents too.
  const documents = () => {
    const out = [documentRef];
    for (const frame of documentRef.querySelectorAll('iframe')) {
      let inner = null;
      try { inner = frame.contentDocument; } catch { /* another origin */ }
      if (inner?.documentElement) out.push(inner);
    }
    return out;
  };
  // A region showing Inlay's saved document text that no live host owns, or
  // (kind 'departed') the empty placeholder a departed host left behind.
  const staleRegion = (kind = 'text') => {
    for (const doc of documents()) {
      if (observer && !observed.has(doc)) { observed.add(doc); observer.observe(doc.documentElement, { subtree: true, childList: true, characterData: true }); }
      const found = kind === 'text'
        ? [...doc.querySelectorAll('[contenteditable], .ProseMirror, body')].find(el => (el.textContent ?? '').includes(STALE) && !isOwned(el))
        : [...doc.querySelectorAll('[data-inlay-departed-carrier]')].find(el => departedMarked(el) && el.isConnected !== false && !isOwned(el));
      if (found) return found;
    }
    return null;
  };
  // A view whose onLoad does fire shows the old text briefly before its host
  // starts; the decision waits for the next painted frame, and a bootstrap
  // that began meanwhile (starting()) cancels it. A departed placeholder waits
  // DEPARTED_SETTLE_MS instead, because Kinetic removes it on an ordinary switch.
  let pending = false, settle = null;
  const check = () => {
    if (!pending && staleRegion('text')) {
      pending = true;
      (windowRef.requestAnimationFrame ?? (fn => fn()))(() => { pending = false; if (observer) decide('text'); });
      return;
    }
    if (settle === null && staleRegion('departed')) {
      const later = () => { settle = null; if (observer) decide('departed'); };
      settle = windowRef.setTimeout ? windowRef.setTimeout(later, DEPARTED_SETTLE_MS) : setTimeout(later, DEPARTED_SETTLE_MS);
    }
  };
  // After the one automatic reload, a region that still does not start gets a plain notice with a Reload button
  // instead of a blank page or raw text. The button clears the once-per-route mark, so it can try again.
  let notice = null;
  const hideNotice = () => { notice?.remove?.(); notice = null; };
  const showNotice = () => {
    if (notice || !documentRef.createElement || !documentRef.body) return;
    notice = documentRef.createElement('div'); notice.setAttribute('role', 'alert'); notice.dataset.inlayRevisitNotice = '';
    notice.style.cssText =
      'position:fixed;left:50%;top:30%;transform:translateX(-50%);z-index:10001;max-width:28rem;padding:1rem 1.25rem;border-radius:8px;background:#1f2937;color:#f9fafb;font:14px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35)';
    const text = documentRef.createElement('p'); text.style.margin = '0 0 .75rem'; text.textContent = 'This app did not start. Reload the page to try again.';
    const reload = documentRef.createElement('button'); reload.type = 'button'; reload.textContent = 'Reload';
    reload.onclick = () => { try { storage?.removeItem(KEY); } catch { /* reload anyway */ } windowRef.location.reload(); };
    notice.append(text, reload); documentRef.body.append(notice); reload.focus?.();
  };
  const decide = kind => {
    if (!staleRegion(kind)) return;
    const here = route();
    stop();
    if (storage?.getItem(KEY) === here) { showNotice(); return; }   // already reloaded once for this route
    try { storage?.setItem(KEY, here); } catch { /* reload still recovers */ }
    windowRef.location.reload();
  };
  const watch = () => {
    stop(); hideNotice();
    observer = new Observer(check);
    observed.add(documentRef);
    observer.observe(documentRef.documentElement, { subtree: true, childList: true, characterData: true });
    check();
  };
  function stop() {
    observer?.disconnect(); observer = null; observed.clear();
    if (settle !== null) { if (windowRef.clearTimeout) windowRef.clearTimeout(settle); else clearTimeout(settle); settle = null; }
  }
  windowRef.addEventListener('hashchange', watch);
  windowRef.addEventListener('popstate', watch);
  return {
    // Kinetic ran the host-entry bootstrap for this view: no recovery needed.
    starting() { stop(); },
    // A host started on this route: it needs no recovery now, and a later
    // switch back to it may reload again.
    booted() { stop(); hideNotice(); try { if (storage?.getItem(KEY) === route()) storage.removeItem(KEY); } catch { /* nothing to clear */ } },
    close() { stop(); hideNotice(); windowRef.removeEventListener('hashchange', watch); windowRef.removeEventListener('popstate', watch); }
  };
}
