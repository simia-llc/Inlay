import { createEpicorBridge } from './epicor-bridge.mjs';
import { resolveOwnedEditor } from './native-editor-controller.mjs';
import { createStartupPrelude } from './startup-prelude.mjs';
import { prepareNativeEditorChrome } from './native-editor-chrome.mjs';
import { announceScreen } from './host-handoff.mjs';

// Epicor can shorten /view/<menu>/Ice.UIDbd.<view> to /view/<menu> and
// add pageChanged while creating the same transaction. Those are not departure.
// Keep channel, company, site and every other parameter significant.
function sameStartupRoute(before, after) {
  if (before === after) return true;
  try {
    const parse = value => {
      const url = new URL(value), hash = url.hash.slice(1), split = hash.indexOf('?');
      const path = split < 0 ? hash : hash.slice(0, split), query = new URLSearchParams(split < 0 ? '' : hash.slice(split + 1));
      const match = /^\/view\/([^/]+)(?:\/(Ice\.UIDbd\.[^/]+))?$/.exec(path);
      if (!match) return;
      query.delete('pageChanged');
      for (const key of ['layerVersion', 'baseAppVersion']) if (query.get(key) === '0' || query.get(key) === '') query.delete(key);
      query.sort(); url.hash = '';
      return { base:url.href, menu:match[1], view:match[2], query:query.toString() };
    };
    const a=parse(before), b=parse(after);
    return !!a && !!b && a.base===b.base && a.menu===b.menu && (!a.view || !b.view || a.view===b.view) && a.query===b.query;
  } catch { return false; }
}

// View bodies announce their screen before starting it (docs/HOST-HANDOFF.md).
// An open announcement ends on the close announcement or when the route
// leaves the screen, because Kinetic does not always run onClosed.
export function offerHandoff(input) {
  const windowRef = input.windowRef ?? globalThis.window;
  const watchDeparture = input.phase !== 'open' ? undefined : onDepart => {
    const initial = windowRef?.location?.href;
    const check = event => { if (event.type === 'pagehide' || !sameStartupRoute(initial, windowRef.location?.href)) onDepart(); };
    for (const type of ['pagehide', 'popstate', 'hashchange']) windowRef?.addEventListener?.(type, check);
    return () => { for (const type of ['pagehide', 'popstate', 'hashchange']) windowRef?.removeEventListener?.(type, check); };
  };
  return announceScreen({ ...input, windowRef, watchDeparture });
}

// Window.onLoad can precede registration and Kendo editor API creation.
// Observe from the start, and do not make readiness depend on a painted frame.
// The fallback cadence follows Chrome's once-per-second hidden-tab timer checks:
// https://developer.chrome.com/blog/timer-throttling-in-chrome-88
// This interval controls polling. It does not impose a readiness deadline.
// Browser throttling can delay the timer.
export function waitForNativeEditor({ trans, guid, signal, windowRef = globalThis.window }) {
  return new Promise((resolve, reject) => {
    let frame, timer, observer, settled = false, element;
    const initialRoute = windowRef?.location?.href, documentRef = windowRef?.document;
    // Each readiness wait owns its callbacks. Release them exactly once.
    const cleanup = () => {
      if (frame !== undefined) windowRef.cancelAnimationFrame(frame);
      if (timer !== undefined) windowRef.clearTimeout(timer);
      observer?.disconnect(); signal?.removeEventListener('abort', aborted);
      documentRef?.removeEventListener?.('visibilitychange', check);
      for (const event of ['pagehide', 'popstate', 'hashchange']) windowRef?.removeEventListener?.(event, departed);
    };
    const finish = (error, owned) => { if (settled) return; settled = true; cleanup(); if (error) reject(error); else resolve(owned); };
    const aborted = () => finish(signal.reason ?? Object.assign(Error('Native editor startup was canceled'), { code: 'HOST_CLOSED' }));
    const departed = event => {
      if (event.type === 'pagehide' || !sameStartupRoute(initialRoute, windowRef.location?.href)) finish(Object.assign(Error('Native editor startup route closed'), { code: 'HOST_CLOSED' }));
      else check();
    };
    const check = () => {
      if (settled) return;
      if (signal?.aborted) { aborted(); return; }
      if (!sameStartupRoute(initialRoute, windowRef?.location?.href)) { departed({type:'route'}); return; }
      if (element && !element.isConnected) { finish(Object.assign(Error('Native editor startup attachment closed'), { code: 'HOST_CLOSED' })); return; }
      try { finish(undefined, resolveOwnedEditor(trans, guid)); return; }
      catch (error) { if (error.code !== 'EDITOR_UNSUPPORTED' && !(error.code === 'EDITOR_OWNERSHIP' && error.matches === 0)) { finish(error); return; } }
      const candidate = trans?.epSharedService?.epObjectManagerSvc?.components?.find(c => c.objectModel?.guid === guid)?.elementRef?.nativeElement;
      if (candidate?.isConnected) element ??= candidate;
      const observationRoot = (documentRef ?? candidate?.ownerDocument)?.documentElement;
      if (!observer && observationRoot && typeof windowRef?.MutationObserver === 'function') { observer = new windowRef.MutationObserver(check); observer.observe(observationRoot, { childList: true, subtree: true }); }
      if (frame === undefined && typeof windowRef?.requestAnimationFrame === 'function') frame = windowRef.requestAnimationFrame(() => { frame = undefined; check(); });
      if (timer === undefined && typeof windowRef?.setTimeout === 'function') timer = windowRef.setTimeout(() => { timer = undefined; check(); }, 1000);
      if (frame === undefined && timer === undefined) finish(Error('Native editor is not ready and no readiness scheduler is available'));
    };
    signal?.addEventListener('abort', aborted, { once: true });
    documentRef?.addEventListener?.('visibilitychange', check);
    for (const event of ['pagehide', 'popstate', 'hashchange']) windowRef?.addEventListener?.(event, departed);
    check();
  });
}

// Only a native-authored caller can select the host library.
// The selected library supplies trusted deployment code.
// The backend checks access to the installed app.
// createPrelude defaults to the standard loading cover; a caller may supply its own.
export async function loadNativeBootstrap({ trans, hostLibrary = 'InlayHost', appId, options = {}, createPrelude = createStartupPrelude }) {
  if (typeof appId !== 'string') throw Error('An installed application ID or empty Applications identity is required');
  let preparedWrapper;
  const firstEditor = options.guid ? await waitForNativeEditor({ trans, guid: options.guid, signal: options.signal }) : undefined;
  // The host editor starts hidden (nativeEditorHostModel) and the chrome step
  // reveals it. Attach the full-page loading cover first, so the first visible
  // frame is the loading screen rather than the plain editor box (showing
  // "Opening Inlay application...") under the Kinetic title.
  const prelude = createPrelude({ trans, guid: options.guid, appName: appId, embedded: options.embedded === true, signal: options.signal, element: firstEditor?.wrapper?.elementRef?.nativeElement });
  try {
  if (firstEditor) {
    await prepareNativeEditorChrome({ trans, owned: firstEditor, guid: options.guid, signal: options.signal });
    preparedWrapper = firstEditor.wrapper;
  }
  const bridge = createEpicorBridge({ trans, emit: () => {} });
  let response;
  try { response = await bridge.post({ library: hostLibrary, function: 'GetContent', parameters: { iAppId: appId } }); }
  finally { bridge.close(); }
  const outputs = response?.returnObj ?? response;
  if (typeof outputs?.oJavaScript !== 'string' || !outputs.oJavaScript || typeof outputs.oContent !== 'string') throw Error('Native bootstrap returned no named loader/content outputs');
  const config = JSON.parse(outputs.oContent), guid = options.guid ?? config.editorGuid;
  if (config.launch !== appId || typeof guid !== 'string' || !guid) throw Error('Native bootstrap returned a different launch identity');
  const ownedEditor = await waitForNativeEditor({ trans, guid, signal: options.signal });
  // A Kinetic menu switch between two host-entry views keeps the page's view
  // and replaces its editor. Every host entry shares one editor GUID, so when
  // the new view's onLoad runs, the outgoing editor can still be the only
  // registered match, and the first wait above returns it (this happens when
  // switching from one installed app to another through the menu). The editor resolved here is the one the
  // app mounts in; prepare its chrome too when it is a different editor.
  // Move the loading cover to it before revealing it, for the same reason.
  if (ownedEditor.wrapper !== preparedWrapper) {
    if (preparedWrapper) prelude.renderer.attach?.(ownedEditor.wrapper.elementRef.nativeElement);
    await prepareNativeEditorChrome({ trans, owned: ownedEditor, guid, signal: options.signal });
  }
  const owner = await new Function('content', 'trans', 'options', outputs.oJavaScript)(outputs.oContent, trans, { nativeWindow: globalThis.window, ...options, appId, startupRenderer: prelude.handoff() });
  const launcher = globalThis.inlayV2InstalledLaunchers?.get(trans)?.get(guid);
  if (!owner || !launcher || launcher.current !== owner || launcher.closed) throw Error('Native bootstrap did not establish the requested editor owner');
  // The element the app actually mounted in, for callers that lay out or size it.
  const element = (launcher.mountIdentity?.wrapper ?? ownedEditor.wrapper)?.elementRef?.nativeElement;
  return { owner, launcher, element, receipt: { hostLibrary, appId, guid, release: config.release, loaderCharacters: outputs.oJavaScript.length } };
  } catch (error) { prelude.renderer.dispose(); throw error; }
  finally { prelude.dispose(); }
}
