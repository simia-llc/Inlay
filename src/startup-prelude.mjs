import { createStartupRenderer } from './startup-progress.mjs';
import { readBrandCache } from './loading-brand.mjs';

// This function and the renderer run inside the host entry before anything loads.
// Keep it self-contained: no network request, asset, timer or startup await.
// element: the owned editor the caller has already resolved. When given, the
// cover attaches to it at once instead of waiting for exactly one connected
// component with the GUID (that search may not match yet when startup begins,
// which would show the plain editor box before the cover).
export function createStartupPrelude({ trans, guid, appName, embedded = false, renderer = createStartupRenderer({ embedded }), windowRef = globalThis.window, signal, element } = {}) {
  let observer, attached, closed = false;
  const initialRoute = windowRef?.location?.href;
  const cleanup = () => { observer?.disconnect(); observer = undefined; signal?.removeEventListener('abort', dispose); for (const type of ['pagehide', 'hashchange', 'popstate']) windowRef?.removeEventListener?.(type, departed); };
  const dispose = () => { if (closed) return; closed = true; cleanup(); renderer.dispose(); };
  const departed = event => { if (event.type === 'pagehide' || windowRef?.location?.href !== initialRoute) dispose(); };
  const attach = () => {
    if (closed || attached) return;
    if (element?.isConnected) { attached = element; observer?.disconnect(); observer = undefined; renderer.attach(attached); return; }
    const matches = trans?.epSharedService?.epObjectManagerSvc?.components?.filter(c => c.objectModel?.guid === guid && c.elementRef?.nativeElement?.isConnected) ?? [];
    if (matches.length !== 1) return;
    attached = matches[0].elementRef.nativeElement; observer?.disconnect(); observer = undefined; renderer.attach(attached);
  };
  // A presentation failure must never stop the actual bootstrap request.
  try {
    if (signal?.aborted) { dispose(); return { renderer, dispose, handoff: () => renderer }; }
    signal?.addEventListener('abort', dispose, { once: true });
    // An installed app's brand: the last one this browser saw paints in the first frame;
    // without one the centre waits empty for the launch's resolve instead of flashing Inlay's tiles.
    // The cache is per company: the current company comes from the page's Constant data view.
    if (appName) {
      let company; try { const row = trans?.getDataView?.('Constant')?.curDataRow; company = row?.CurrentCompany || row?.CompanyID; } catch {}
      const cached = readBrandCache(windowRef, appName, company); renderer.setBrand?.(cached ? cached.brand : 'pending'); if (cached?.name) appName = cached.name;
    }
    renderer.update({ phase: 'resolving', appName, label: 'Opening Inlay', progressKind: 'indeterminate' });
    attach();
    if (!attached && guid && windowRef?.MutationObserver && windowRef.document?.documentElement) { observer = new windowRef.MutationObserver(attach); observer.observe(windowRef.document.documentElement, { childList: true, subtree: true }); }
    for (const type of ['pagehide', 'hashchange', 'popstate']) windowRef?.addEventListener?.(type, departed);
  } catch { dispose(); }
  return { renderer, dispose, handoff() { closed = true; cleanup(); return renderer; } };
}
