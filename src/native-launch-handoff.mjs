// Carries an app.launch configuration across a native page replacement.
//
// Native replacement navigates the same browser tab to the destination app's
// Kinetic route, which cannot carry launch parameters. The source leaves one
// handoff in that tab's sessionStorage, bound to the destination app and to the
// fresh channel id in the destination route. The destination takes it only when
// its own app id and route channel match, and removes it as it does. Any other
// route, tab or app never adopts it.
const KEY = 'inlay.native-launch-handoff.v1';
const unsupported = message => Object.assign(Error(message), { code: 'UNSUPPORTED_PRESENTATION' });

// Same rule as a manifest's configuration (contracts.mjs): nonsecret finite scalars.
// The refusal names the first parameter that breaks the rule, so the caller can find it.
export function validateLaunchConfiguration(configuration) {
  if (configuration === undefined) return undefined;
  const refuse = detail => { throw Object.assign(Error(`Launch configuration must be an object of nonsecret finite scalar values${detail}`), { code: 'INVALID_CONFIGURATION' }); };
  if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration)) refuse('.');
  for (const [key, value] of Object.entries(configuration)) {
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(key)) refuse(`: the name "${key}" must start with a letter and use only letters, digits, _ and -.`);
    if (!['string', 'number', 'boolean'].includes(typeof value) || typeof value === 'number' && !Number.isFinite(value))
      refuse(`: "${key}" must be text, a finite number or true/false.`);
  }
  return structuredClone(configuration);
}

function storage(windowRef) {
  try { return windowRef?.sessionStorage ?? null; } catch { return null; }
}

function routeChannel(windowRef) {
  const hash = windowRef?.location?.hash ?? '', query = hash.indexOf('?');
  return query < 0 ? null : new URLSearchParams(hash.slice(query + 1)).get('channelid');
}

// The menu item in a native route: #/view/<menuId>/<viewId>?...
function routeMenu(windowRef) {
  const match = /^#\/view\/([^/?]+)/.exec(windowRef?.location?.hash ?? '');
  try { return match ? decodeURIComponent(match[1]) : null; } catch { return null; }
}

// A Home tile cannot learn the channel of the launch it asks Home for, so it marks the launch instead: it sends a
// one-time token as the launch value (valueIn), which Kinetic gives the opened view as
// context.initialValueIn.ValueIn, and writes the same token in its record. The app takes the record only when its own
// launch carries that token, so a launch that never arrived cannot hand its record to a later, ordinary start.
export const TILE_TOKEN_KEY = 'inlayTile';

// The launch value Kinetic gave this view (MetaFxSessionService context), or undefined.
export function viewLaunchValue(trans) {
  try {
    const session = trans?.epSharedService?.epObjectManagerSvc?.getServiceByName?.('MetaFxSessionService');
    const state = typeof session?.ctx$?.getValue === 'function' ? session.ctx$.getValue() : session?.ctx;
    return state?.context?.initialValueIn?.ValueIn;
  } catch { return undefined; }
}

// Source side, run inside the navigation commit after departure was accepted.
// How an app was opened with parameters (inlay.application.launch().from): by another app, a Home tile or a link.
// 'menu' means it was opened without parameters.
export const LAUNCH_SOURCES = Object.freeze(['app', 'tile', 'link', 'menu']);

export function writeLaunchHandoff(windowRef, { appId, channel, configuration, from = 'app' }) {
  const store = storage(windowRef);
  if (!store) throw unsupported('This browser tab cannot carry launch configuration to a native app.');
  if (!channel || channel === '0') throw unsupported('This native route has no unique channel to bind launch configuration to.');
  store.setItem(KEY, JSON.stringify({ appId, channel, configuration, from }));
}

// Destination side: returns { configuration, from } meant for this app and route, or undefined.
// launchValue: the view's launch value (viewLaunchValue), which carries a tile's token.
export function takeLaunchArrival(windowRef, appId, launchValue) {
  const store = storage(windowRef);
  let record;
  try { record = JSON.parse(store?.getItem(KEY) ?? 'null'); } catch { record = null; }
  if (!record) return undefined;
  if (record.appId !== appId) {
    // A tile's launch opens its app next in this tab; when another app starts first, that launch never arrived.
    if (record.from === 'tile' && record.channel === null) store.removeItem(KEY);
    return undefined;
  }
  // Meant for this app: whether it matches this route or is left over from a
  // navigation that never arrived, it is consumed now and never offered again.
  store.removeItem(KEY);
  // A Home tile (web/home-tiles/runtime.js) cannot know the channel Kinetic gives the route it asks Home to open, so
  // its record names the menu item and a one-time token instead (TILE_TOKEN_KEY), and only a start of this app from
  // that menu item whose launch value carries the same token takes it. The next tile click replaces it, another app's
  // start discards it, and the first start of this app in the tab consumes it either way. Any other record must name
  // the route's own channel.
  if (record.from === 'tile' && record.channel === null) {
    const token = launchValue !== null && typeof launchValue === 'object' ? launchValue[TILE_TOKEN_KEY] : undefined;
    if (typeof record.menuId !== 'string' || record.menuId !== routeMenu(windowRef)
      || typeof record.token !== 'string' || !record.token || record.token !== token) return undefined;
  } else {
    const channel = routeChannel(windowRef);
    if (typeof record.channel !== 'string' || !record.channel || record.channel === '0' || record.channel !== channel) return undefined;
  }
  let configuration;
  try { configuration = validateLaunchConfiguration(record.configuration); } catch { return undefined; }
  if (configuration === undefined) return undefined;
  // Records written before the source was recorded came from app.launch.
  return { configuration, from: LAUNCH_SOURCES.includes(record.from) && record.from !== 'menu' ? record.from : 'app' };
}

// Destination side, configuration only (callers before launch sources existed).
export function takeLaunchHandoff(windowRef, appId) {
  return takeLaunchArrival(windowRef, appId)?.configuration;
}

// Link parameters: keys in the route's query that start with "inlay.", for example
// #/view/<menu>/<view>?channelid=...&inlay.silo=SILO03 gives { silo: 'SILO03' }. Only the prefixed keys are read,
// so the route's own parameters never reach the app. Values stay text, as a link cannot say more. A key that is
// not a valid configuration name after the prefix is ignored. Returns undefined when the route has none.
export function linkParameters(windowRef) {
  const hash = windowRef?.location?.hash ?? '', query = hash.indexOf('?');
  if (query < 0) return undefined;
  const parameters = {};
  for (const [key, value] of new URLSearchParams(hash.slice(query + 1))) {
    if (!key.startsWith('inlay.')) continue;
    const name = key.slice('inlay.'.length);
    if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(name)) parameters[name] = value;
  }
  return Object.keys(parameters).length ? parameters : undefined;
}

export function canCarryLaunchConfiguration(windowRef) { return storage(windowRef) !== null; }
