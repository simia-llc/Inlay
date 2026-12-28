import { MAX_MESSAGE_BYTES } from './transport-policy.mjs';
import { validateMenus } from './menu-contract.mjs';
import { validateBpmDeclarations } from './bpm-contract.mjs';
import { validateLayerDeclaration } from './layer-package.mjs';
import { validateSeedData } from './data-contract.mjs';
import { validateSchedules } from './schedule-contract.mjs';
import { validatePackageAliases, validatePackageKind } from '../runtime/src/providers/resource-contract.mjs';
import { HOST_ENTRY_CONTRACT } from './host-entry-template.mjs';
import { validateRequires } from './launch-requirements.mjs';
import { targetPattern } from './package-target.mjs';
import { builtWithProblem } from './built-with.mjs';
import { validateTiles } from './tile-contract.mjs';
export const FRAMEWORK_VERSION = 2;
export const idPattern = /^[a-z0-9][a-z0-9.-]*$/;
export const revisionPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function requireObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected an object');
  return value;
}

export function validateIdentity(appId, revision) {
  if (!idPattern.test(appId ?? '') || !revisionPattern.test(revision ?? '')) throw Error('Invalid application ID or version (ASCII identifiers)');
  if (appId.startsWith('inlay.')) throw Error('The inlay. namespace is reserved for the framework');
}

export function validateMetadata(manifest) {
  requireObject(manifest);
  validateIdentity(manifest.appId, manifest.revision);
  if (manifest.kind !== undefined || manifest.entrypoint !== undefined) validatePackageKind(manifest);
  validatePackageAliases(manifest.packages);
  const meta = requireObject(manifest.inlay ?? {});
  // The shorthand is expanded by the builder (expandAppMenu), never by the server, so older Inlay
  // servers that do not know it still read the full form. An unexpanded one would be ignored there.
  if (meta.menu !== undefined)
    throw Error(
      'inlay.menu is a packaging shorthand: call expandAppMenu(manifest) (src/menu-contract.mjs) before writing manifest.json, so the package carries the full nativeApps and menus form'
    );
  const name = meta.name ?? manifest.appId;
  if (typeof name !== 'string' || !name.trim()) throw Error('Invalid application name');
  if (meta.framework !== undefined && meta.framework !== FRAMEWORK_VERSION)
    throw Error('This app version was built for an older Inlay. Install a version of the app built for Inlay 1.0 or later.');
  const dependencies = meta.dependencies ?? [];
  if (!Array.isArray(dependencies)) throw Error('Invalid dependencies');
  const seen = new Set();
  for (const dependency of dependencies) {
    requireObject(dependency);
    if (dependency.kind !== 'function' || !/^[A-Za-z][A-Za-z0-9]*$/.test(dependency.library ?? '') ||
      !/^[A-Za-z][A-Za-z0-9]*$/.test(dependency.function ?? '') ||
      !/^[a-z][a-z0-9.-]*$/.test(dependency.contract ?? '') || seen.has(dependency.contract)) throw Error('Invalid or duplicate Function dependency');
    seen.add(dependency.contract);
  }
  const accessMenu = meta.accessMenu ?? '';
  if (typeof accessMenu !== 'string' || !/^[A-Za-z0-9_-]*$/.test(accessMenu)) throw Error('Invalid native access menu');
  // The Epicor build lane the package was built for (src/package-target.mjs); optional.
  if (meta.target !== undefined && (typeof meta.target !== 'string' || !targetPattern.test(meta.target)))
    throw Error('Invalid inlay.target: name the Epicor build lane, for example epicor-12.1-ef6');
  // The Inlay checkout the package was built with (src/built-with.mjs); optional.
  const builtWithRefusal = builtWithProblem(meta.builtWith);
  if (builtWithRefusal) throw Error(builtWithRefusal);
  const backends = meta.backends ?? [], libraries = new Set();
  if (!Array.isArray(backends)) throw Error('Invalid packaged backends');
  for (const backend of backends) {
    requireObject(backend);
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(backend.library ?? '') ||
      backend.library.toLowerCase() === 'inlay' ||
      libraries.has(backend.library.toLowerCase()) ||
      !/^backend\/[A-Za-z0-9][A-Za-z0-9._/-]*\.efxj$/.test(backend.path ?? '') ||
      backend.path.split('/').some(p => !p || p === '.' || p === '..')) {
      throw Error('Invalid or duplicate backend library/path');
    }
    if (!dependencies.some(d => d.library === backend.library)) throw Error('A backend must provide a declared dependency');
    libraries.add(backend.library.toLowerCase());
  }
  const queries = meta.queries ?? [], queryIds = new Set();
  if (!Array.isArray(queries)) throw Error('Invalid packaged queries');
  for (const query of queries) {
    requireObject(query);
    if (!['baq','ubaq'].includes(query.kind)
      || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(query.id ?? '')
      || queryIds.has(query.id.toLowerCase())
      || !/^queries\/[A-Za-z0-9][A-Za-z0-9._-]*\.baq$/.test(query.path ?? ''))
      throw Error('Invalid or duplicate query declaration');
    queryIds.add(query.id.toLowerCase());
  }
  const reports = meta.reports ?? [], reportIds = new Set();
  if (!Array.isArray(reports)) throw Error('Invalid packaged reports');
  for (const report of reports) {
    requireObject(report);
    if (report.kind !== 'baq-report' ||
      !/^[A-Za-z][A-Za-z0-9_-]*$/.test(report.id ?? '') ||
      reportIds.has(report.id.toLowerCase()) ||
      !/^reports\/[A-Za-z0-9][A-Za-z0-9._-]*\.rdl$/.test(report.path ?? '') ||
      typeof report.title !== 'string' || !report.title.trim() ||
      !queries.some(q => q.kind === 'baq' && q.id === report.query)) {
      throw Error('Invalid report declaration or missing packaged BAQ');
    }
    reportIds.add(report.id.toLowerCase());
  }
  const searches = meta.searches ?? [], searchIds = new Set();
  if (!Array.isArray(searches)) throw Error('Invalid packaged searches');
  for (const search of searches) {
    requireObject(search);
    if (!['named-search', 'quick-search'].includes(search.kind)) {
      throw Error('Invalid search declaration: kind must be named-search or quick-search');
    }
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(search.id ?? '')) {
      throw Error('Invalid search declaration: id must start with a letter and contain only letters and digits');
    }
    if (searchIds.has(search.id.toLowerCase())) throw Error(`Duplicate search declaration: ${search.id}`);
    if (!/^searches\/[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(search.path ?? '')) {
      throw Error('Invalid search declaration: path must be searches/<name>.json');
    }
    if (search.kind === 'quick-search' && !queries.some(q => q.kind === 'baq' && q.id === search.query))
      throw Error('Quick Search requires a declared packaged BAQ');
    if (search.quickSearch && !searches.some(q => q.kind === 'quick-search' && q.id === search.quickSearch))
      throw Error('Named Search dependency must be a declared Quick Search');
    searchIds.add(search.id.toLowerCase());
  }
  const nativeApps = meta.nativeApps ?? [], nativeIds = new Set();
  const layers = meta.layers ?? [], layerIds = new Set();
  if (!Array.isArray(layers)) throw Error('Invalid packaged customization layers');
  for (const layer of layers) {
    validateLayerDeclaration(layer);
    if (layerIds.has(layer.id.toLowerCase())) throw Error('Duplicate customization layer');
    layerIds.add(layer.id.toLowerCase());
  }
  if (!Array.isArray(nativeApps)) throw Error('Invalid packaged native applications');
  for (const app of nativeApps) {
    requireObject(app);
    // hostEntry has two forms. Contract only ({contract, selector: 'active'}):
    // the package carries no template and declares no path; Inlay supplies its
    // active template at activation. Carried ({..., templateDigest}): the
    // package carries an exact copy of a registered template at path.
    const entry = app.hostEntry;
    if (entry !== undefined) {
      if (!entry
        || typeof entry !== 'object'
        || Array.isArray(entry)
        || entry.contract !== HOST_ENTRY_CONTRACT
        || entry.selector !== 'active'
        || Object.keys(entry).some(k => !['contract','selector','templateDigest'].includes(k)))
        throw Error(`Invalid native host entry declaration: use {contract: '${HOST_ENTRY_CONTRACT}', selector: 'active'}`);
      if (entry.templateDigest !== undefined && !/^[a-f0-9]{64}$/.test(entry.templateDigest))
        throw Error(
          'Invalid native host entry templateDigest: omit it to use Inlay\'s active template, or give the 64-character digest of the packaged template'
        );
    }
    const contractOnly = entry !== undefined && entry.templateDigest === undefined;
    if (contractOnly && app.path !== undefined)
      throw Error(
        'A native host entry that uses Inlay\'s template declares no path: remove path and the template file, or add the templateDigest of the packaged template'
      );
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(app.id ?? '') ||
      nativeIds.has(app.id.toLowerCase()) ||
      (!contractOnly && !/^native\/[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(app.path ?? '')) ||
      typeof app.title !== 'string' || !app.title.trim()) {
      throw Error('Invalid or duplicate native application');
    }
    nativeIds.add(app.id.toLowerCase());
  }
  // A menu's parentMenu is only the package's suggestion: Inlay creates every new item in the Inlay folder (INLAYMN,
  // security managers only), and the administrator places it when activating the app (server/menus.cs).
  const menus = validateMenus(meta.menus, nativeApps, layers);
  const launch = meta.launch ?? null;
  if (launch !== null
    && (!launch
      || typeof launch !== 'object'
      || Array.isArray(launch)
      || !['native-app','menu'].includes(launch.kind)
      || !(launch.kind === 'menu' ? menus : nativeApps).some(a => a.id === launch.id)))
    throw Error('Native launch must reference a packaged native application');
  // Older manifests may retain descriptive capabilities. They do not gate native access.
  const capabilities = meta.capabilities ?? [];
  if (!Array.isArray(capabilities)
    || new Set(capabilities).size !== capabilities.length
    || capabilities.some(c => typeof c !== 'string' || !c))
    throw Error('Invalid capabilities metadata');
  const requires = validateRequires(meta.requires);
  const configuration = requireObject(meta.configuration ?? {});
  const seedData = validateSeedData(meta.seedData);
  // Retained app data generations; 0 keeps every revision. The server default (10) applies when omitted. Other fields
  // in the block are ignored, as the server does (developer guide, "Fields from a newer Inlay").
  const dataHistory = meta.dataHistory;
  if (dataHistory !== undefined
    && (!dataHistory
      || typeof dataHistory !== 'object'
      || Array.isArray(dataHistory)
      || !Number.isInteger(dataHistory.keepRevisions)
      || dataHistory.keepRevisions < 0
      || dataHistory.keepRevisions > 2147483647))
    throw Error('dataHistory requires a keepRevisions integer (0 keeps every revision)');
  const schedules = validateSchedules(meta.schedules, dependencies);
  const bpm = validateBpmDeclarations(meta.bpm);
  const tiles = validateTiles(meta.tiles, queries);
  if (Object.entries(configuration).some(([k,v])=>!/^[A-Za-z][A-Za-z0-9_-]*$/.test(k)
    || !['string','number','boolean'].includes(typeof v)
    || typeof v === 'number' && !Number.isFinite(v)))
    throw Error('Configuration must be an object of nonsecret finite scalar values');
  return {
    name,
    framework: FRAMEWORK_VERSION,
    accessMenu,
    dependencies: structuredClone(dependencies),
    backends: structuredClone(backends),
    queries: structuredClone(queries),
    reports: structuredClone(reports),
    searches: structuredClone(searches),
    layers: structuredClone(layers),
    nativeApps: structuredClone(nativeApps),
    launch: structuredClone(launch),
    configuration: structuredClone(configuration),
    seedData,
    ...(dataHistory === undefined ? {} : { dataHistory: { keepRevisions: dataHistory.keepRevisions } }),
    schedules,
    bpm,
    menus,
    ...(tiles.length ? { tiles } : {}),
    capabilities: [...capabilities],
    ...(requires.length ? { requires } : {}),
    ...(meta.target === undefined ? {} : { target: meta.target }),
    ...(meta.builtWith === undefined ? {} : { builtWith: { commit: meta.builtWith.commit, sdk: meta.builtWith.sdk } }),
  };
}

// kinetic.open: open a Kinetic menu item in a slider, optionally at a record, the way the Kinetic
// launcher does (MetaFx openSlider with launchOptions.options = {ValueIn, Like, MenuItemRow}). The full
// menu row, with arguments pre-parsed, is what makes trackers (-ro) open read-only; a bare valueIn drops it.
// Epicor still resolves the menu (GetViewIdForMenuId) and applies its own menu and data security.
const scalarText = v => typeof v === 'string' && !/[\u0000-\u001f\u007f]/.test(v);
export function kineticOpenMessage(payload, { sourceWindow = '', whoLaunched = 'Inlay' } = {}) {
  requireObject(payload);
  const { menuId, row, valueIn, like } = payload;
  if (!/^[A-Za-z0-9_.-]+$/.test(menuId ?? '')) throw Error('Invalid menu ID');
  requireObject(row);
  if (row.menuId !== menuId) throw Error('Menu row does not match the menu ID');
  const clean = { menuId };
  for (const key of ['menuDesc', 'optionType', 'customization', 'webResourceURL', 'secCode', 'program', 'defaultFormType']) {
    const value = row[key] ?? '';
    if (!scalarText(value)) throw Error('Invalid menu row field ' + key);
    clean[key] = value;
  }
  clean.runOnClassic = row.runOnClassic === true;
  const args = requireObject(row.arguments ?? {});
  if (Object.entries(args).some(([k, v]) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(k) || !scalarText(v))) throw Error('Invalid menu arguments');
  clean.arguments = { ...args };
  const options = { MenuItemRow: clean };
  if (valueIn !== undefined && valueIn !== null) {
    // Native launch options also carry compound record keys and named process
    // inputs (for example Lot Tracker and Firm Jobs). Preserve their shape.
    const scalarKey = value => scalarText(value) || typeof value === 'number' && Number.isFinite(value);
    const structuredKey = valueIn && typeof valueIn === 'object' && !Array.isArray(valueIn) && Object.keys(valueIn).length > 0 &&
      Object.entries(valueIn).every(([key, value]) => /^[A-Za-z][A-Za-z0-9_]*$/.test(key) &&
        (key === 'CompoundKeys' ? Array.isArray(value) && value.length > 0 && value.every(scalarKey) : scalarKey(value)));
    if (!(scalarText(valueIn) && valueIn.trim()) && !(typeof valueIn === 'number' && Number.isFinite(valueIn)) && !structuredKey)
      throw Error('Invalid record key');
    options.ValueIn = valueIn;
  }
  if (like !== undefined && like !== null && like !== '') {
    if (!/^[A-Za-z][A-Za-z0-9_]*\.[A-Za-z][A-Za-z0-9_]*$/.test(like)) throw Error('Invalid Like');
    options.Like = like;
  }
  if (!scalarText(sourceWindow) || !scalarText(whoLaunched)) throw Error('Invalid launcher identity');
  return { source: 'MetaFx', sourceWindow, targetWindow: '', messageType: 'openSlider',
    options: { view: menuId, menuId, whoLaunched, slideOut: true, width: 1200, launchOptions: { options } } };
}

export function toBase64(bytes) {
  let binary = '';
  for (let n = 0; n < bytes.length; n += 16384) binary += String.fromCharCode(...bytes.subarray(n, n + 16384));
  return btoa(binary);
}

// maximum is an optional decoded-size budget for callers that want one; the default rejects no size.
export function fromBase64(value, maximum = MAX_MESSAGE_BYTES) {
  if (typeof value !== 'string' || value.length > Math.ceil(maximum / 3) * 4 || value.length % 4 !== 0)
    throw Error('Invalid or oversized encoded content');
  const end = value.endsWith('==') ? value.length - 2 : value.endsWith('=') ? value.length - 1 : value.length;
  // Scan without regex backtracking/stack growth, including misplaced padding.
  for (let i = 0; i < end; i++) {
    const c = value.charCodeAt(i);
    if (!(c >= 65 && c <= 90 || c >= 97 && c <= 122 || c >= 48 && c <= 57 || c === 43 || c === 47))
      throw Error('Invalid or oversized encoded content');
  }
  const binary = atob(value), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (bytes.length > maximum) throw Error('Content exceeds the configured limit');
  return bytes;
}

export function encodeMessage(value) { return toBase64(new TextEncoder().encode(JSON.stringify(value))); }
export function decodeMessage(value) { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fromBase64(value))); }
