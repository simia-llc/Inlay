// Edit Home's host (docs/HOME-TILES.md "Edit Home"). It mounts the Home Tiles app over the Kinetic Home page, in an open
// shadow root inside the Edit Home sheet, with the same application scope Inlay's native host uses
// (createNativeAppScope), so the app runs as it does from its menu item. The Kinetic Home page has no App Studio view, so
// this host offers the part of the SDK Home Tiles uses: inlay.ready() with epicor.bo.call and epicor.functions.call
// over Kinetic REST with Home's own token, and inlay.lifecycle.participate for the question asked before the sheet closes.
// It adds no rights: every call runs as the signed-in user, and Inlay checks access to Home Tiles on each request.
import { createNativeAppScope } from './native-editor-controller.mjs';
import { scopeStyleRules } from './style-scope.mjs';
import { verifyEntryBatch } from '../runtime/src/providers/acquired-package-provider.mjs';
import { assembleAssets } from '../runtime/src/providers/asset-assembly.mjs';

// Calls whose success changes what Home shows, so the sheet reloads Home when it closes. Reads never count, nor does
// homelayout.own, which only lists a save that Kinetic makes (that save counts on its own). Every homelayout read is
// listed here: one left out makes the sheet say Saved when nothing was saved (homelayout.layouts runs as the editor opens).
const INLAY_READS = new Set(['homelayout.read', 'homelayout.audit', 'homelayout.users', 'homelayout.own',
  'homelayout.layout', 'homelayout.layouts', 'homelayout.access', 'homelayout.assigncheck', 'homelayout.allowed']);
export function changesHome(request) {
  if (request.kind === 'function') return request.operation !== undefined && (request.operation.endsWith('.put') || request.operation.startsWith('homelayout.') && !INLAY_READS.has(request.operation));
  // SaveImageForTile stores an image a tile will use; Home changes only when the page is saved after it.
  return /^Ice\.BO\.ShellLayoutSvc$/i.test(request.service) && /^(Update|Save|Delete)/.test(request.method) && !/^SaveImageForTile$/i.test(request.method);
}

// Status lines the editor writes for routine steps, which say nothing new over Home: the Undo, Redo and Save buttons and
// the Unsaved changes mark already show them, and the sheet reports Saved itself. Errors are never quiet.
// Exact lines only, so a new or reworded line shows. A quiet line is hidden from sight but kept for screen readers.
const quietLines = new Set(['Connecting...', 'Ready.', 'You have unsaved changes.', 'Nothing is left to save.',
  'Undone. You have unsaved changes.', 'Undone. Nothing is left to save.', 'Redone. You have unsaved changes.',
  'Redone. Nothing is left to save.', 'Changes discarded.',
  'Saved. Home shows the change when you close the editor.']);
export function quietStatus(text, failed = false) {
  return !failed && quietLines.has(String(text ?? '').trim());
}

// Whether an Inlay Execute answer carries a result. Inlay answers a refused operation with HTTP 200 and an error inside
// its response, so a transport success alone is no save.
export function inlaySucceeded(value) {
  try {
    const bytes = Uint8Array.from(atob(value?.oResponse), character => character.charCodeAt(0));
    const answer = JSON.parse(new TextDecoder().decode(bytes));
    return !answer.error && answer.result !== undefined;
  } catch { return false; }
}

// The operation an Inlay Execute request names, read from its iRequest (base64 JSON). Undefined for anything else.
export function inlayOperation(library, functionId, parameters) {
  if (library !== 'Inlay' || functionId !== 'Execute' || typeof parameters?.iRequest !== 'string') return undefined;
  try {
    const bytes = Uint8Array.from(atob(parameters.iRequest), character => character.charCodeAt(0));
    const operation = JSON.parse(new TextDecoder().decode(bytes)).operation;
    return typeof operation === 'string' ? operation : undefined;
  } catch { return undefined; }
}

// The SDK subset. call(path, body) posts to Kinetic REST with Home's token; company() is the current company.
export function createHomeSdk({ call, company, onChange = () => {} }) {
  const participants = new Map();
  // Requests the editor has sent that have not answered yet.
  let pending = 0;
  const segment = value => {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(value)) throw Error('A service, method, library or Function name is required');
    return encodeURIComponent(value);
  };
  const post = async (path, parameters, request) => {
    if (parameters === null || typeof parameters !== 'object' || Array.isArray(parameters)) throw Error('Parameters must be an object');
    pending++;
    let value;
    try { value = await call(path, parameters); } finally { pending--; }
    if (changesHome(request) && (request.kind !== 'function' || inlaySucceeded(value))) onChange();
    return value;
  };
  const epicor = Object.freeze({
    bo: Object.freeze({
      call: async (service, method, parameters = {}) => post('/api/v2/odata/' + encodeURIComponent(company()) + '/' + segment(service) + '/' + segment(method),
        parameters, { kind: 'bo', service, method })
    }),
    functions: Object.freeze({
      call: async (library, functionId, parameters = {}) => post('/api/v2/efx/' + encodeURIComponent(company()) + '/' + segment(library) + '/' + segment(functionId),
        parameters, { kind: 'function', operation: inlayOperation(library, functionId, parameters) })
    })
  });
  const lifecycle = Object.freeze({
    participate(participant) {
      if (!participant?.id || typeof participant.snapshot !== 'function' || typeof participant.discard !== 'function')
        throw Object.assign(Error('A participant needs an id, snapshot and discard'), { code: 'INVALID_PARTICIPANT' });
      if (participants.has(participant.id)) throw Object.assign(Error('This participant is already registered'), { code: 'PARTICIPANT_CONFLICT' });
      const entry = { ...participant };
      participants.set(entry.id, entry);
      return () => { if (participants.get(entry.id) === entry) participants.delete(entry.id); };
    }
  });
  const inlay = Object.freeze({ ready: async () => epicor, lifecycle });
  // What is unsaved now: the participants whose snapshot says dirty, with the generation the question will show. A
  // snapshot that throws counts as unsaved, so a failure never closes the sheet over changes.
  const unsaved = () => {
    const found = [];
    for (const entry of participants.values()) {
      try { const snapshot = entry.snapshot(); if (snapshot?.dirty) found.push({ entry, snapshot }); }
      catch { found.push({ entry, snapshot: { dirty: true, summary: entry.id, failed: true } }); }
    }
    return found;
  };
  // Discards only the changes the person was shown: each participant must still be registered and at the generation
  // presented. Returns false when anything changed since, so the sheet asks again instead of closing.
  const discard = async presented => {
    const now = unsaved();
    const same = presented.length === now.length && presented.every(shown => now.some(one => one.entry === shown.entry
      && (shown.snapshot.failed ? one.snapshot.failed : one.snapshot.generation === shown.snapshot.generation)));
    if (!same) return false;
    for (const { entry, snapshot } of presented) if (!snapshot.failed) await entry.discard({ generation: snapshot.generation });
    return true;
  };
  // Work still running: a request without an answer, or a participant whose snapshot says busy (a save made of several
  // requests is busy between them). A snapshot that throws is not busy: unsaved() already counts it.
  const busy = () => pending > 0 || [...participants.values()].some(entry => { try { return !!entry.snapshot()?.busy; } catch { return false; } });
  return { inlay, epicor, unsaved, discard, busy };
}

// Same rules as the native editor controller: bundled inline scripts only, and exactly one package asset bootstrap.
export function splitScripts(parsed) {
  const scripts = [...parsed.querySelectorAll('script')].map(script => {
    if (script.src || script.type && !['text/javascript', 'application/javascript'].includes(script.type))
      throw Object.assign(Error("This app's startup scripts must be bundled."), { code: 'NATIVE_SCRIPT_FORMAT' });
    const source = script.textContent; script.remove(); return source;
  });
  const bootstraps = scripts.map((source, index) => source.startsWith('globalThis.applicationPackageAssets=Object.freeze(') ? index : -1).filter(index => index >= 0);
  if (bootstraps.length !== 1) throw Error('Exactly one verified package asset bootstrap is required');
  const assets = scripts.splice(bootstraps[0], 1)[0];
  return { assets, scripts };
}

export async function mountHomeEditor({ container, appId, call, inlay: inlayCall, company, onSaved = () => {}, alive = () => true, documentRef = globalThis.document }) {
  // Closed while it was loading: stop before any app code runs.
  const stillWanted = () => { if (!alive()) throw Object.assign(Error('Edit Home was closed while the editor was opening.'), { code: 'CANCELLED' }); };
  // The active revision, under Inlay's own access check for the app (resolve). A small package comes back in the answer,
  // checked against its manifest hashes here.
  const resolved = await inlayCall('resolve', { appId });
  stillWanted();
  if (!resolved?.packageFiles) throw Error('Inlay did not send the Home Tiles package in its answer.');
  const { files, manifest } = await verifyEntryBatch(resolved.packageFiles, resolved.descriptor);
  stillWanted();
  const parsed = new DOMParser().parseFromString(await assembleAssets(files, manifest), 'text/html');
  stillWanted();
  const { assets, scripts } = splitScripts(parsed);
  const sdk = createHomeSdk({ call, company, onChange: onSaved });
  const host = documentRef.createElement('section');
  host.dataset.inlayEditApp = appId;
  host.style.cssText = 'display:block;height:100%;min-height:0';
  container.style.overflow = 'hidden';
  container.append(host);
  const root = host.attachShadow({ mode: 'open' });
  let scope;
  try {
    scope = createNativeAppScope({ documentRef, root });
    scope.head.innerHTML = '<style>:host{display:block;white-space:normal;height:100%;min-height:0}html,body{margin:0;padding:0}'
      + '[data-inlay-document]{height:100%}[data-inlay-body]{height:100%;overflow:auto}</style>' + parsed.head.innerHTML
      // Over Home the editor is for the signed-in user's own page: the Arranging menu and History are not shown
      // (administrators open the app itself for other pages and groups). The app's header, with its Arranging line, is hidden
      // below; the sheet's own title reads "Edit Home". Status lines with nothing to report are hidden, and the save bar stays in view.
      + '<style>main{padding-top:8px}#who,#history-open{display:none!important}#who-fixed{display:inline!important}#status[data-quiet]{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}'
      + '.bar{position:sticky;top:0;z-index:5;margin:0 0 16px;padding:12px 0;background:var(--page);border-bottom:1px solid var(--line)}</style>';
    for (const attribute of parsed.documentElement.attributes) scope.documentElement.setAttribute(attribute.name, attribute.value);
    for (const attribute of parsed.body.attributes ?? []) if (attribute.name !== 'data-inlay-body') scope.body.setAttribute(attribute.name, attribute.value);
    // Tells the app it runs over Home, so its messages say Home updates when the panel closes.
    scope.body.setAttribute('data-inlay-over-home', '');
    scope.body.innerHTML = parsed.body.innerHTML;
    for (const style of scope.head.querySelectorAll('style')) if (style.sheet) scopeStyleRules(style.sheet.cssRules);
    scope.execute(assets);
    scope.scope.inlay = sdk.inlay;
    for (const script of scripts) scope.execute(script);
    // The sheet has its own title bar with the theme switch and Close, so the app's page header (title, intro, theme
    // switch) is not shown twice. The sheet's switch presses the app's own.
    const appHeader = scope.body.querySelector('header');
    if (appHeader) appHeader.style.display = 'none';
  } catch (error) {
    try { scope?.close(); } finally { host.remove(); container.style.overflow = ''; }
    throw error;
  }
  let closed = false;
  const themeWatch = new Set();
  const themeObserver = new MutationObserver(() => { for (const tell of themeWatch) tell(theme()); });
  const theme = () => scope.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  themeObserver.observe(scope.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  // The app's status line also reports routine steps. Over Home it shows only progress, errors and notices; Saved is
  // shown by the sheet's title bar, which also says when Home updates.
  const status = root.querySelector('#status');
  const hush = () => { if (status) status.toggleAttribute('data-quiet', quietStatus(status.textContent, status.classList.contains('failed'))); };
  const statusObserver = new MutationObserver(hush);
  if (status) { statusObserver.observe(status, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class'] }); hush(); }
  return {
    theme,
    // Presses the app's theme switch, so the app keeps and stores its theme as it always does.
    toggleTheme: () => { const button = root.querySelector('#theme-toggle'); if (button) button.click(); },
    onTheme: tell => { themeWatch.add(tell); tell(theme()); return () => themeWatch.delete(tell); },
    // The unsaved changes as the question shows them; pass the same list to discard.
    unsaved: () => sdk.unsaved(),
    summaries: list => list.map(({ snapshot, entry }) => snapshot.summary || entry.id),
    discard: presented => sdk.discard(presented),
    // A field that still has focus records its change when it loses focus: take focus away first, so the question
    // sees an edit typed just before Escape or Close. Then wait for work still running, such as a save, so closing
    // never cuts a save short and the question sees what is still unsaved once it ends. The wait has no limit of its
    // own: each request ends with its own answer or error.
    settle: async () => {
      const active = root.activeElement;
      if (active && typeof active.blur === 'function') active.blur();
      await new Promise(done => setTimeout(done, 0));
      while (sdk.busy()) await new Promise(done => setTimeout(done, 50));
    },
    busy: () => sdk.busy(),
    contains: node => !!node && (node === host || host.contains(node) || root.contains(node)),
    // A dialog of the editor's own is open: Escape is the dialog's.
    dialogOpen: () => !!root.querySelector('dialog[open]'),
    close() {
      if (closed) return;
      closed = true;
      themeObserver.disconnect();
      statusObserver.disconnect();
      themeWatch.clear();
      try { scope.close(); } finally { host.remove(); container.style.overflow = ''; }
    }
  };
}

globalThis.inlayEditHost = Object.freeze({ mount: mountHomeEditor });
