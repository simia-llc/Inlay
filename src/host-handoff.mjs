// Host hand-off contract inlay/host-handoff/1 (docs/HOST-HANDOFF.md).
// Bundled into every Inlay view body, so it is kept to the dispatch and the
// claim capture. The adapter is validated again by the framework loader that
// actually starts the regions (native-installed-launch.mjs).
// With no listener the screen starts exactly as before.
import { validateLocalProvider } from './local-bridge.mjs';

export const HOST_HANDOFF_CONTRACT = 'inlay/host-handoff/1';
export const HOST_HANDOFF_EVENT = 'inlay:handoff';
export const HANDOFF_KINDS = Object.freeze(['applications', 'app-entry', 'hybrid']);
// The adapter fields this version of Inlay honours.
export const ADAPTER_FIELDS = Object.freeze(['local']);
// The host every unclaimed screen reports to its apps.
export const KINETIC_HOST = Object.freeze({ id: 'kinetic', version: '1' });

const failure = (code, message) => Object.assign(Error(message), { code });
const HOST_ID = /^[a-z0-9][a-z0-9.-]*$/;

// Validate a claim: { id, version, local? }. Unknown fields are ignored and
// reported back through the claim's `accepted` list.
export function resolveHostAdapter(claim) {
  if (claim === undefined) return Object.freeze({ host: KINETIC_HOST, local: null });
  if (!claim || typeof claim !== 'object' || typeof claim.id !== 'string' || !HOST_ID.test(claim.id) || typeof claim.version !== 'string' || !claim.version)
    throw failure('INVALID_HOST', 'A claiming host needs an id matching ^[a-z0-9][a-z0-9.-]*$ and a non-empty version');
  let local;
  try { local = validateLocalProvider(claim.local); }
  catch (error) { throw failure('INVALID_ADAPTER', error.message); }
  return Object.freeze({ host: Object.freeze({ id: claim.id, version: claim.version }), local });
}

const dispatch = (windowRef, detail) => {
  const Event = windowRef.CustomEvent ?? globalThis.CustomEvent;
  windowRef.dispatchEvent(new Event(HOST_HANDOFF_EVENT, { detail, bubbles: false, cancelable: false }));
};

let screens = 0;
const newScreenId = () => {
  try { return globalThis.crypto.randomUUID(); } catch { return `screen-${Date.now().toString(36)}-${(++screens).toString(36)}`; }
};

// Announce one screen.
//   phase 'open': dispatches with claim(). Returns { screenId, signal, adapter }
//   where adapter is the claiming host's validated adapter, or undefined when
//   no host claimed (the caller then opens normally, exactly as before).
//   start(adapter) is called by the caller, not here; settle(promise) reports
//   the outcome to the claiming host.
//   phase 'close': dispatches for the given screen and aborts its signal.
// watchDeparture(onDepart) lets the caller end the screen on a route change,
// because Kinetic does not always run onClosed.
export function announceScreen({ phase, kind, appId = '', regions, trans, screen, windowRef = globalThis.window, watchDeparture }) {
  if (!windowRef?.dispatchEvent) return null;
  if (phase !== 'open' && phase !== 'close') throw Error('Hand-off phase must be open or close');
  if (!HANDOFF_KINDS.includes(kind)) throw Error('Unknown hand-off kind');
  const regionList = Object.freeze(regions.map(region => Object.freeze({ regionId: String(region.regionId), guid: String(region.guid), ...(region.appId !== undefined ? { appId: String(region.appId) } : {}) })));
  if (phase === 'close') {
    if (!screen || screen.signal.aborted) return null;
    screen.end('closed');
    dispatch(windowRef, Object.freeze({ contract: HOST_HANDOFF_CONTRACT, phase, kind, appId, screenId: screen.screenId, regions: regionList, trans }));
    return null;
  }
  const controller = new AbortController(), screenId = newScreenId();
  let dispatching = true, adapter, claimedBy = null, resolveStarted, rejectStarted;
  const started = new Promise((resolve, reject) => { resolveStarted = resolve; rejectStarted = reject; });
  started.catch(() => {});
  const stopWatching = watchDeparture?.(() => result.end('departed'));
  const result = {
    screenId, appId, signal: controller.signal,
    get adapter() { return adapter; },
    end(reason) { if (!controller.signal.aborted) { controller.abort(reason); stopWatching?.(); rejectStarted(failure('HOST_CLOSED', 'The screen closed')); } },
    settle(task, launchers) {
      if (!claimedBy) return;
      Promise.resolve(task).then(() => {
        // An older framework loader ignores the adapter; report that rather than pretend.
        const list = launchers?.() ?? [];
        if (adapter.local && (!list.length || list.some(launcher => launcher?.hostAdapterAccepted !== true)))
          rejectStarted(failure('HOST_ADAPTER_UNSUPPORTED', 'The installed Inlay framework started this screen without the host adapter'));
        else resolveStarted({ screenId });
      }, rejectStarted);
    }
  };
  const claim = host => {
    if (!dispatching) throw failure('HANDOFF_CLOSED', 'A screen can only be claimed while its hand-off is being dispatched');
    if (claimedBy) throw failure('HANDOFF_CLAIMED', `This screen is already claimed by ${claimedBy.id}`);
    adapter = resolveHostAdapter(host);
    claimedBy = adapter.host;
    return Object.freeze({ screenId, signal: controller.signal, started, accepted: Object.freeze(ADAPTER_FIELDS.filter(field => host[field] !== undefined)) });
  };
  const detail = Object.freeze(Object.defineProperties({ contract: HOST_HANDOFF_CONTRACT, phase, kind, appId, screenId, regions: regionList, trans, claim }, {
    claimedBy: { get: () => claimedBy, enumerable: true }
  }));
  try { dispatch(windowRef, detail); }
  finally { dispatching = false; }
  return result;
}
