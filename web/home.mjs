import { createJobWatcher, createWatcherTiming } from './job-watcher.mjs';
import { createActivationObserver } from './activation-observer.mjs';
import { createActivityPanel, elapsed, jobSummary, manifestWarningText, plainStep, scheduleAttention, scheduleAttentionText } from './activity.mjs';
import { scheduleReviewRows } from './schedule-review.mjs';
import { isStaleRegistry, STALE_REGISTRY_TEXT } from './stale-registry.mjs';
import { packageTargetNote } from './package-target-note.mjs';
import { builtWithNotice } from '../src/built-with.mjs';
import { ADMIN_FOLDER, menuReviewIds, menuReviewRows, newMenuEntries, placeableFolders, placementOptions, placementRequest } from './menu-review.mjs';
import { MENU_FIELDS, MENU_NAME_MAX, folderRequest, folderRows, menuDefaultLabel, menuFieldLabels, menuNameCount, menuReviewChanges, menuSettingsRequest, menuSummary } from './menu-settings.mjs';
import { componentPlanRows } from './component-plan.mjs';
import { dateTimeText } from './dates.mjs';
import { NOT_A_ZIP, chosenFileText, looksLikeZip } from './package-file.mjs';
import { activationSummary, addedOnActivation, inactiveInspectionNote, isRollback, deleteItemIds, deleteItemLines, displayName, jobTitle, operationLabel, plainGroupTitle, plainServerText } from './review-text.mjs';
import { appState, scheduleEntries, versionLabel } from './app-state.mjs';
import { versionListText, versionText } from '../src/version-text.mjs';
import { attachThemeSwitch } from './theme.mjs';
import { ago, byName, catalogChanges, changeText, lastChanges, listColumns, nextSort, operationLabels, readView, sortApps, writeView } from './app-list.mjs';
import { inspectHostedPackage, createHostedPackageClient, deleteTemporarySource } from '../src/hosted-package-input.mjs';
import { createPackageRecoveryStore, recoverPackageInspection, recoverPackageUpload, recoverUnusedPackageSources } from '../src/package-recovery.mjs';
import { uploadPackageBlob } from '../src/archive-package-source.mjs';
import { aboutRows, INLAY_ABOUT } from '../src/about.mjs';
import { showAboutCard } from '../src/about-card.mjs';
import { showLicences, ask } from './licence-panel.mjs';
import { dataRemovalLines, dataRemovedText, removeDataConfirmText } from './data-removal-view.mjs';
import { storageStatusText } from './storage-status.mjs';
import { showLoadingBrand } from './loading-brand-panel.mjs';
import { HELP_INTRO, HELP_SECTIONS } from './help.mjs';
import { focusedElement, openAtTop } from './focus.mjs';
import { askDiscard, closeGuard, watchUnsaved } from './unsaved.mjs';
import { RECOVERY_INTRO, recoveryFacts, recoveryNext, recoveryResolved, recoveryState, recoveryTitle } from './recovery-view.mjs';
import { diagnosticsText, recordPageError } from './diagnostics.mjs';
import { updateOffers } from './update-offer.mjs';
// Every failed request this page makes is recorded for Copy diagnostics, wherever the page then shows it (the status
// line, a dialog or a panel). The host object itself is unchanged; only service calls are observed.
const host = recordingHost(globalThis.inlayHost), $ = id => document.getElementById(id);
function recordingHost(real) {
  if (!real?.services?.call) return real;
  const call = (name, payload, options) => {
    const note = error => { recordError(error?.message ?? String(error), name, error); throw error; };
    try { return Promise.resolve(real.services.call(name, payload, options)).catch(note); } catch (error) { note(error); }
  };
  return Object.create(real, { services: { value: Object.create(real.services, { call: { value: call } }) } });
}
attachThemeSwitch($('theme-toggle'));
const activity = createActivityPanel($('activity'));
let catalog, busy = false;
let recoveryStore;
let recoveryScope;
let activeWatcher;
const ownerContext = () => host.connected ? JSON.stringify([
  globalThis.applicationHostConfig?.instanceId, globalThis.applicationHostConfig?.generation, host.context
]) : null;
const offWatcherContext = host.on('context.changed', () => { activeWatcher?.watcher.stop('observation-paused'); });
const offWatcherStatus = host.onStatus(() => {
  if (activeWatcher && activeWatcher.owner !== ownerContext()) activeWatcher.watcher.stop('observation-paused');
});
window.addEventListener('pagehide', () => { activeWatcher?.watcher.stop(); offWatcherStatus(); offWatcherContext(); activity.dispose(); }, { once: true });
// The Resources section remembers whether this browser left it open. Storage may be unavailable; it then starts collapsed.
try { $('resources-section').open = localStorage.getItem('inlay.home.resourcesOpen') === '1'; } catch {}
$('resources-section').addEventListener('toggle', () => {
  try { localStorage.setItem('inlay.home.resourcesOpen', $('resources-section').open ? '1' : '0'); } catch {}
});
// About Inlay: product, version and build (stamped into the package by the build), author, project, licence, notices.
// The shared mascot card (src/about-card.mjs); the mascot loads only once the host is connected.
function showAbout() {
  const build = $('inlay-build')?.dataset ?? {};
  const rows = aboutRows({ version: build.version, commit: build.commit }).filter(row => !['Product', 'Description', 'Author'].includes(row.label));
  return showAboutCard({ product: 'Inlay', tagline: 'Web apps inside your ERP.', lead: INLAY_ABOUT.description, rows,
    openMedia: host.connected && host.packages?.open ? () => host.packages.open('inlay:about') : undefined }).dialog;
}
// The About button exists from page load, outside task(): it needs no host connection or catalog,
// so it stays usable when the first read fails, during an operation, or while disconnected.
// Buttons added later are inserted before the theme switch and then About is moved back after them.
const aboutButton = document.createElement('button');
aboutButton.id = 'about-inlay'; aboutButton.type = 'button'; aboutButton.className = 'secondary'; aboutButton.textContent = 'About';
aboutButton.addEventListener('click', () => showAbout()); $('theme-toggle').before?.(aboutButton);
// Help (web/help.mjs) in a modal dialog. Escape or Close removes it and focus returns to the Help button.
function showHelp() {
  document.getElementById('inlay-help-dialog')?.remove();
  const box = document.createElement('dialog'); box.id = 'inlay-help-dialog'; box.className = 'settings-dialog help-dialog';
  lastOpener = helpButton; returnFocus(box);
  const title = document.createElement('h2'); title.id = 'inlay-help-title'; title.textContent = 'Help'; box.setAttribute('aria-labelledby', title.id);
  const intro = document.createElement('p'); intro.textContent = HELP_INTRO;
  box.append(title, intro);
  for (const section of HELP_SECTIONS) {
    const part = document.createElement('section'), heading = document.createElement('h3'); heading.textContent = section.title; part.append(heading);
    for (const paragraph of section.body) {
      if (Array.isArray(paragraph)) {
        const list = document.createElement('ul');
        for (const text of paragraph) {
          const item = document.createElement('li');
          item.textContent = text;
          list.append(item);
        }
        part.append(list);
      }
      else { const text = document.createElement('p'); text.textContent = paragraph; part.append(text); }
    }
    box.append(part);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'secondary';
  close.textContent = 'Close';
  close.onclick = () => dismiss(box);
  const actions = document.createElement('div'); actions.className = 'actions dialog-actions'; actions.append(close); box.append(actions);
  dismissOnEscape(box);
  document.body.append(box); openAtTop(box, close);
  return box;
}
// Help, like About, needs no host connection and sits just before it.
const helpButton = document.createElement('button');
helpButton.id = 'inlay-help'; helpButton.type = 'button'; helpButton.className = 'secondary'; helpButton.textContent = 'Help';
helpButton.addEventListener('click', () => showHelp()); aboutButton.before?.(helpButton);
// The Epicor build lane this Inlay was built for, stamped by the build (scripts/v2-applications-package.mjs);
// empty when unknown, and then packages are not checked against it.
const runningTarget = () => $('inlay-build')?.dataset?.target || '';
// The status line, optionally with one next-step button beside it (for example "Activate this version" after an
// upload). Every new status replaces the button, so it never outlives the message it belongs to.
let statusAction = null;
// Errors on this page since it opened, for Copy diagnostics (web/diagnostics.mjs): every failed request (recordingHost)
// and every error the status line showed. Kept for the life of the page. A cancellation is not an error.
const pageErrors = [];
const recordError = (text, operation, source) => recordPageError(pageErrors, text, operation, new Date(), source);
// error: true for a failure, or the error object itself when the failure came from a request.
const message = (text, error = false, action = null) => {
  if (error) recordError(text, undefined, typeof error === 'object' ? error : undefined);
  $('status').textContent = text; $('status').classList.toggle('error', error);
  statusAction?.remove(); statusAction = null;
  if (action) { statusAction = button(action.label, action.run); statusAction.id = 'status-action'; $('status').after?.(statusAction); }
  // A failure, or a message with a next step, is brought into view: the person may be scrolled down at an app card.
  if (error || action) $('status').closest?.('.status-area')?.scrollIntoView?.({ block: 'nearest' });
};
async function task(action) {
  if (busy) return; busy = true;
  const disabledStates = new Map();
  // Help and About change nothing, so they stay available while an operation runs.
  document.querySelectorAll('button:not(#cancel):not(#theme-toggle):not(#inlay-help):not(#about-inlay)').forEach(button => { disabledStates.set(button, button.disabled); button.disabled = true; });
  try { await action(); } catch (error) {
    activity.fail(error); progress(false);
    if (/^Cancell?ed\.$/.test(error.message)) message('Upload canceled. Nothing was installed.');
    // A refusal against an older app list: read the list again, so the next try uses the current one.
    else if (isStaleRegistry(error)) {
      const kept = error.cleanupPending ? [' The uploaded file could not be removed yet; Package recovery removes it.', { label: 'Open Package recovery', run: showPackageRecovery }] : ['', null];
      try { await refresh(); message(STALE_REGISTRY_TEXT + kept[0], true, kept[1]); } catch { message(error.message + kept[0], true, kept[1]); }
    }
    // error.nextStep: the one action that follows from this failure, shown beside the message.
    else message(error.message, error, error.nextStep ?? (error.cleanupPending ? { label: 'Open Package recovery', run: showPackageRecovery } : null));
  }
  finally {
    cancellable(null);
    busy = false;
    document.querySelectorAll('button').forEach(button => {
      if (!host.connected) button.disabled = true;
      else if (disabledStates.has(button)) button.disabled = disabledStates.get(button);
    });
    if (host.connected) for (const sync of selectionSyncs) sync();
    // A dialog opened by this task has taken its opener already; a later dialog must not inherit it.
    lastOpener = null;
    restoreFocus();
  }
}
let lastOpener = null, pendingFocus = null;
// Per-card control syncs that depend on the selected version; rebuilt on every refresh.
const selectionSyncs = new Set();
// Enter in a "Type … to confirm" field presses its confirm button, but only once the button is enabled, so the
// typed check still decides. The button's own handler runs, exactly as a click would.
function submitOnEnter(input, control) {
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || control.disabled || control.hidden) return;
    event.preventDefault(); control.onclick?.();
  });
}
function button(text, action, secondary = false) {
  const element = document.createElement('button'); element.textContent = text; element.className = secondary ? 'secondary' : '';
  element.onclick = () => { lastOpener = element; return task(action); }; return element;
}
// Cards or List (a compact table), remembered per user in browser storage (app-list.mjs). Storage is
// read only when the company or user changes; afterwards the page's own choice stands, so a refresh
// keeps List even where storage is blocked.
let view = 'cards', viewScope, sortState = { key: 'name', direction: 'ascending' };
// Last change comes from the catalog (each app's lastChange). Apps whose registry entry has none yet
// (registries written before it existed) fall back to the Operations journal, read only while the list
// shows it, and once per catalog: changesKey names the company, user and registry hash it was read
// for. Refresh applications reads it again; an action that changes the registry changes the hash.
// changesState is 'ready' when nothing needs the journal.
let changes = null, changesState = 'idle', changesComplete = false, changesKey = null;
// The queued or running job this page is watching (watch(), showWatched()); its app's Last change shows
// it until the job ends. Sorting keeps using the recorded changes, so rows do not jump while it runs.
let watchedChange = null;
// What the filter hides and shows, rebuilt by every render: a card, or a table row and its details row.
// progressNotes: each card's "In progress" line (showProgressNote), also rebuilt by every render.
let listed = [], tables = [], progressNotes = [];
// A registry nested past the server's depth limit stops every operation except inspecting and repairing it
// (server/execute.cs registry.depth.*). Applications then offers the repair instead of only the error.
function offerRegistryRepair(error) {
  if (!host.capabilities.services?.includes('app.registry.depth.inspect') || document.getElementById('registry-repair')) return;
  const box = document.createElement('div'); box.id = 'registry-repair'; box.className = 'warning';
  const text = document.createElement('p');
  text.textContent =
    `${error.message} Repair keeps a backup copy of the registry, then replaces only the parts nested past the limit, which no feature reads.`;
  const go = button('Inspect and repair registry…', async () => {
    const seen = await host.services.call('app.registry.depth.inspect', {});
    const deepest = (seen.apps ?? []).filter(app => app.depth > seen.limit).map(app => `${app.appId} (${app.depth})`).join(', ') || 'none';
    activity.hide();
    if (!await ask(document.body, [
      `Some app records are nested too deeply for Inlay to read (${seen.depth} levels; it reads up to ${seen.limit}). Apps affected: ${deepest}.`,
      'Inlay saves a backup copy first, then trims only the parts it cannot read. Repair now?'
    ], 'Repair')) {
      message('Nothing changed.');
      return;
    }
    const repaired = await host.services.call('app.registry.depth.repair', { expectedHash: seen.hash });
    box.remove(); await refresh();
    message(repaired.status === 'repaired'
      ? `Registry repaired: ${repaired.replaced} nested part${repaired.replaced === 1 ? '' : 's'} replaced. Backup: ${repaired.backup}.`
      : 'The registry was already within the limit.');
  }, true);
  box.append(text, go); $('status').after(box);
}
async function refresh() {
  try { catalog = await host.services.call('app.catalog'); }
  // The server's code arrives in details (src/result-transfer.mjs); the protocol's own code is NATIVE_ERROR.
  catch (error) { if (error.code === 'REGISTRY_TOO_DEEP' || error.details?.serverCode === 'REGISTRY_TOO_DEEP') offerRegistryRepair(error); throw error; }
  // A job this page stopped watching: the app's recorded last change says when it has ended (R-p5).
  if (activity.detachedJob) for (const app of catalog.apps ?? []) if (activity.settle(app.lastChange)) break;
  const scope = JSON.stringify([catalog.company, catalog.user, catalog.library]);
  if (scope !== recoveryScope) { recoveryStore = createPackageRecoveryStore({ scope }); recoveryScope = scope; }
  const owner = JSON.stringify([catalog.company, catalog.user]);
  if (owner !== viewScope) { view = readView(catalog.user); viewScope = owner; }
  const key = JSON.stringify([scope, catalog.hash]);
  if (key !== changesKey) {
    changes = catalogChanges(catalog.apps); changesKey = key;
    const needJournal = catalog.apps.some(app => !changes.has(app.appId));
    changesState = needJournal ? 'idle' : 'ready'; changesComplete = !needJournal;
  }
  render();
}
function setView(next) {
  if (!catalog || next === view) return;
  view = next; writeView(catalog.user, view); render();
}
$('view-cards').onclick = () => setView('cards');
$('view-list').onclick = () => setView('list');
// Builds the page from the last catalog read; switching views re-renders without another read.
function render() {
  $('context').textContent = `${catalog.company} · ${catalog.site || ''} · ${catalog.user}`;
  $('installer').hidden = !catalog.admin;
  $('apps').replaceChildren();
  $('resources').replaceChildren();
  selectionSyncs.clear();
  listed = [];
  tables = [];
  progressNotes = [];
  $('view-cards').setAttribute('aria-pressed', String(view === 'cards')); $('view-list').setAttribute('aria-pressed', String(view === 'list'));
  $('apps').className = $('resources').className = view === 'list' ? 'app-list' : 'cards';
  // Applications first. Resources (shared engines, add-ons) are never opened, so only administrators see them, collapsed.
  // Both lists are sorted by name so a card stays in the same place between refreshes.
  const applications = catalog.apps.filter(app => app.kind !== 'resources').sort(byName),
    resources = catalog.admin ? catalog.apps.filter(app => app.kind === 'resources').sort(byName) : [];
  $('app-count').textContent = `${applications.length} ${applications.length === 1 ? 'app' : 'apps'}`;
  $('apps-note').textContent = catalog.admin ? 'Open an app or manage its installed versions.' : 'Open an app.';
  $('resources-section').hidden = !resources.length; $('resource-count').textContent = String(resources.length);
  // Header order: Refresh, Operations, Package recovery, Browser cache, Licences, Loading screen, Help, About, then the theme switch last.
  const headerButton = (id, text, action) => {
    let control = $(id);
    if (!control) {
      control = button(text, action, true);
      control.id = id;
      $('theme-toggle').before(control);
      $('theme-toggle').before?.(helpButton);
      $('theme-toggle').before?.(aboutButton);
    }
    return control;
  };
  if (catalog.admin) { headerButton('job-history', 'Operations', () => showJobs()); headerButton('package-recovery', 'Package recovery', showPackageRecovery); }
  for (const id of ['job-history', 'package-recovery']) if ($(id)) $(id).hidden = !catalog.admin;
  if (host.capabilities.services?.includes('app.cache.get')) headerButton('browser-cache', 'Browser cache', () => showBrowserCache());
  // Licences: site keys and seats for administrators, each user's own Partner keys for everyone (web/licence-panel.mjs).
  // Both windows give focus back to their header button when they close (returnFocus).
  if (host.capabilities.services?.includes('app.licence.partner.read'))
    headerButton('licences', 'Licenses', () => { returnFocus(showLicences({ host, admin: catalog.admin })); });
  // Loading screen: the site's optional loading screen brand, administrators only (web/loading-brand-panel.mjs).
  if (catalog.admin && host.capabilities.services?.includes('app.brand.site.put'))
    headerButton('loading-brand', 'Loading screen', () => {
      returnFocus(showLoadingBrand({ host, getCatalog: () => catalog, refresh }));
    });
  if ($('loading-brand')) $('loading-brand').hidden = !catalog.admin;
  // Copy diagnostics: versions, company, apps and known problems as plain text, for everyone (web/diagnostics.mjs).
  headerButton('copy-diagnostics', 'Copy diagnostics', copyDiagnostics);
  offers = catalog.admin ? updateOffers(catalog.apps) : new Map();
  if (view === 'list') {
    if (applications.length) $('apps').append(listTable(applications, applications, 'Applications'));
    if (resources.length) $('resources').append(listTable(resources, applications, 'Resources'));
    sortRows(); showChanges(); loadLastChanges();
  } else for (const app of [...applications, ...resources]) {
    const card = appCard(app, applications);
    listed.push({ search: searchText(app), element: card, resource: app.kind === 'resources' });
    $(app.kind === 'resources' ? 'resources' : 'apps').append(card);
  }
  if (!applications.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = catalog.admin
      ? 'No applications installed yet. Choose an application ZIP to get started.'
      : 'No applications are available to you in this company.';
    $('apps').append(empty);
  }
  $('refreshed-at').textContent = `List read ${new Date().toLocaleTimeString()}`;
  applyFilter();
}
const searchText = app => `${app.name ?? ''} ${app.appId}`.toLowerCase();
// Apps with a newer stored version than the active one (web/update-offer.mjs), for administrators; rebuilt by render.
let offers = new Map();
// The diagnostics text opens for review before anything is copied: error messages are copied as they were shown, and
// a message from Kinetic can name a record, so the person sending it sees and may edit exactly what leaves. A failed
// job's own message is read for each app whose last recorded change failed; those reads are administrators' only, like
// the catalog's lastChange.
async function copyDiagnostics() {
  const build = $('inlay-build')?.dataset ?? {}, jobMessages = new Map(), trigger = $('copy-diagnostics');
  const label = trigger?.textContent;
  if (trigger) { trigger.disabled = true; trigger.textContent = 'Gathering…'; }
  try {
    if (catalog.admin)
      for (const app of catalog.apps) {
        const change = app.lastChange;
        if (!change?.jobId || !['failed', 'interrupted'].includes(change.status) || jobMessages.has(change.jobId)) continue;
        // The unwrapped host: a job that cannot be read here is not a new error on this page.
        try { const job = await globalThis.inlayHost.services.call('app.job.status', { jobId: change.jobId }); if (typeof job?.message === 'string' && job.message) jobMessages.set(change.jobId, job.message); }
        catch { /* the report still names the job */ }
      }
  } finally { if (trigger) { trigger.disabled = false; trigger.textContent = label; } }
  const text = diagnosticsText({
    build: { version: build.version, commit: build.commit, target: build.target }, catalog, errors: pageErrors, updates: offers, jobMessages
  });
  showDiagnosticsText(text);
}
// Review, edit, then Copy. Where the browser refuses the clipboard, Copy says so and the text can be selected by hand.
function showDiagnosticsText(text) {
  const box = document.createElement('dialog'); box.className = 'settings-dialog diagnostics-dialog';
  returnFocus(box);
  const title = document.createElement('h2'); title.id = 'inlay-diagnostics-title'; title.textContent = 'Copy diagnostics'; box.setAttribute('aria-labelledby', title.id);
  const intro = document.createElement('p'); intro.id = 'inlay-diagnostics-intro';
  intro.textContent = 'Check this before you send it. Inlay removes passwords, tokens and email addresses it recognizes, but error messages appear as they were shown and may name records. You can edit the text here.';
  const area = document.createElement('textarea'); area.value = text; area.rows = Math.min(24, text.split('\n').length); // starting height only; the box scrolls
  area.className = 'diagnostics-text'; area.setAttribute('aria-label', 'Diagnostics text'); area.setAttribute('aria-describedby', intro.id); area.spellcheck = false;
  const close = document.createElement('button'); close.type = 'button'; close.className = 'secondary'; close.textContent = 'Close'; close.onclick = () => dismiss(box);
  // Where the browser blocks the clipboard, the text is selected so Ctrl+C copies it. That note goes below the
  // check-before-sending text, which stays, and goes away when a later copy works.
  // While shown, the note also describes the text box, so a screen reader reads the Ctrl+C step when focus lands there.
  const refused = document.createElement('p'); refused.className = 'note'; refused.hidden = true; refused.id = 'inlay-diagnostics-refused';
  refused.textContent = 'This browser did not allow copying. The text is selected: press Ctrl+C to copy it.';
  const blocked = () => { refused.hidden = false; area.setAttribute('aria-describedby', `${refused.id} ${intro.id}`); area.focus(); area.select(); };
  const copied = () => { refused.hidden = true; area.setAttribute('aria-describedby', intro.id); };
  const copy = copyButton(() => area.value, 'Copy', blocked, copied); copy.classList?.remove?.('secondary');
  const actions = document.createElement('div'); actions.className = 'actions dialog-actions'; actions.append(copy, close);
  box.append(title, intro, refused, area, actions); dismissOnEscape(box); document.body.append(box);
  // The reader starts at the first line: setting value leaves the caret, and so the scroll, at the end.
  openAtTop(box, area); area.setSelectionRange?.(0, 0); area.scrollTop = 0;
}
// One app's card. In the list it is the details row of that app's table row, without the title and
// Open, which the row already shows; every other card action stays inside it.
function appCard(app, applications, inRow = false) {
  {
    const card = document.createElement('article'); card.className = inRow ? 'card in-row' : 'card'; card.dataset.appId = app.appId;
    const titleRow = document.createElement('div'); titleRow.className = 'card-title';
    const title = document.createElement('h3'); title.textContent = displayName(app);
    const state = appState(app), pill = document.createElement('span');
    pill.className = 'pill';
    pill.dataset.state = state.tone;
    pill.textContent = state.label;
    titleRow.append(title, pill);
    const detail = document.createElement('p'); detail.className = 'muted'; detail.textContent = state.detail;
    // While an operation on this app runs (watched by this page, or found running elsewhere), the card says so.
    const running = document.createElement('p'); running.className = 'note card-progress'; running.setAttribute('role', 'status');
    progressNotes.push({ appId: app.appId, element: running }); showProgressNote(app.appId, running);
    const meta = document.createElement('p'); meta.className = 'card-meta';
    meta.textContent = [
      app.appId,
      `${app.versions.length} ${app.versions.length === 1 ? 'version' : 'versions'} stored`
      // The access menu is not shown: menu items decide who may use an app, and it only supplies new rows' codes.
    ].join(' · ');
    const actions = document.createElement('div'); actions.className = 'actions';
    if (canOpen(app) && !inRow) actions.append(openButton(app));
    if (host.capabilities.services?.includes('app.cache.get')) actions.append(button('Browser storage', () => showBrowserCache(app.appId), true));
    if (catalog.admin) {
      // Keep the panel open and the chosen version across refreshes (every action refreshes the list).
      const remembered = cardViews.get(app.appId) ?? {};
      const versions = document.createElement('select'); versions.setAttribute('aria-label', `${app.name} version`);
      // Newest first; the registry lists versions in the order they were stored.
      for (const version of [...app.versions].reverse()) {
        const option = document.createElement('option'); option.value = version; option.textContent = versionLabel(app, version);
        versions.append(option);
      }
      versions.value = app.versions.includes(remembered.version) ? remembered.version : app.active || app.versions.at(-1);
      const management = document.createElement('details'), summary = document.createElement('summary'); summary.textContent = 'Manage versions';
      management.open = Boolean(remembered.open);
      management.addEventListener('toggle', () => { cardViews.set(app.appId, { ...cardViews.get(app.appId), open: management.open }); });
      const label = document.createElement('label'); label.textContent = 'Version'; label.append(versions);
      const versionActions = document.createElement('div'); versionActions.className = 'actions';
      if (app.versions.length && !app.deletionPending) versionActions.append(button('Activate version', () => activate(app.appId, versions.value), true));
      if (app.versions.length)
        versionActions.append(
          button('Inspect version', () => inspectVersion(app, versions.value), true),
          button('Repair version', () => repairVersion(app, versions.value), true)
        );
      let versionHint, deleteVersion;
      if (app.versions.length && host.capabilities.services?.includes('app.version.delete.preview')) {
        deleteVersion = button('Delete selected version', () => {
          if (!versions.value) throw Error('Choose a version to delete.');
          if (versions.value === app.active) throw Error('Activate another version before deleting the active version.');
          return confirmDelete(card, app, versions.value);
        }, true);
        versionActions.append(deleteVersion);
        versionHint = document.createElement('p');
        versionHint.className = 'note';
        versionHint.textContent =
          'Delete an inactive version to remove its stored package and exclusive components. The active version is protected.';
      }
      // The active version cannot be deleted; say so on the button instead of after a click.
      // A running task disables every button and restores the old states afterwards, so task() runs
      // these syncs again once it has restored them.
      const syncDelete = () => {
        if (!deleteVersion) return;
        deleteVersion.disabled = versions.value === app.active;
        deleteVersion.title = deleteVersion.disabled ? 'Activate another version before deleting this one.' : '';
      };
      versions.onchange = () => { cardViews.set(app.appId, { ...cardViews.get(app.appId), version: versions.value }); if (!busy) syncDelete(); };
      cardViews.set(app.appId, { ...cardViews.get(app.appId), version: versions.value }); syncDelete(); selectionSyncs.add(syncDelete);
      const appActions = document.createElement('div'); appActions.className = 'actions';
      if (app.kind !== 'resources' && app.active && !app.deletionPending)
        appActions.append(
          button('Settings', () => editSettings(app), true), button('Inspect saved data', () => inspectData(app), true)
        );
      appActions.append(button('Operations', () => showJobs({ appId: app.appId }), true));
      if (app.enabled) appActions.append(button('Disable…', () => disableApp(app), true));
      else if (app.active && !app.deletionPending) appActions.append(button('Enable', () => enableApp(app), true));
      const remove = button('Delete app…', () => confirmDelete(card, app), true); remove.classList.add('danger-link'); appActions.append(remove);
      const versionGroup = document.createElement('p'), appGroup = document.createElement('p');
      versionGroup.className = appGroup.className = 'group-label';
      versionGroup.textContent = 'Selected version';
      appGroup.textContent = app.kind === 'resources' ? 'Resource' : 'Application';
      management.append(summary, label, versionGroup, versionActions);
      if (versionHint) management.append(versionHint);
      management.append(appGroup, appActions);
      if (app.kind !== 'resources' && (app.menus?.length || app.entryTransition)) management.append(...menuSection(app));
      if (!inRow) card.append(titleRow); card.append(detail, running, meta);
      const update = updateSection(app); if (update) card.append(update);
      const schedules = scheduleAttentionSection(app); if (schedules) card.append(schedules);
      if (actions.children.length) card.append(actions); card.append(management);
    } else { if (!inRow) card.append(titleRow); card.append(detail, running); if (actions.children.length) card.append(actions); }
    if (app.kind === 'resources') {
      const usage = document.createElement('p');
      usage.className = 'muted resource-usage';
      usage.textContent = resourceUsage(app, applications);
      detail.after(usage);
    }
    if (catalog.admin) appendResourceImpact(card, app.resourceImpact);
    return card;
  }
}
// "Update available": a stored version newer than the active one. Review update opens the normal activation review
// for that version; nothing changes until the administrator confirms there.
function updateSection(app) {
  const revision = offers.get(app.appId); if (!revision) return null;
  const box = document.createElement('div'); box.className = 'update-offer'; box.setAttribute('role', 'group');
  const text = document.createElement('p');
  const strong = document.createElement('strong'); strong.textContent = 'Update available: ';
  text.append(strong, `version ${versionText(revision)} is stored; ${app.enabled ? 'users have' : 'the app last had'} ${versionText(app.active)}.`);
  box.setAttribute('aria-label', `Update available for ${displayName(app)}`);
  const review = button('Review update', () => activate(app.appId, revision, undefined, { review: true }), true);
  review.setAttribute('aria-label', `Review update of ${displayName(app)} to ${versionText(revision)}`);
  box.append(text, review);
  return box;
}
const canOpen = app => app.kind !== 'resources' && app.enabled && !app.recoveryRequired;
function openButton(app) {
  const control = button('Open', () => host.services.call('app.launch', { appId: app.appId }));
  control.setAttribute('aria-label', `Open ${app.name}`); return control;
}
// A compact table, one row per app. Every card action is reachable from its row: Open in the row,
// everything else in the app's card, shown in a details row under it by the Details button.
let detailSequence = 0;
function listTable(apps, applications, title) {
  const columns = listColumns(catalog.admin);
  const wrap = document.createElement('div'); wrap.className = 'app-table-wrap';
  // Explicit roles: at narrow widths the CSS stacks rows, and a display change can drop table semantics.
  const role = (node, value) => { node.setAttribute('role', value); return node; };
  const table = role(document.createElement('table'), 'table'); table.className = 'app-table';
  const caption = document.createElement('caption'); caption.className = 'visually-hidden';
  const head = role(document.createElement('thead'), 'rowgroup'), headRow = role(document.createElement('tr'), 'row'), headers = [];
  for (const column of columns) {
    const cell = role(document.createElement('th'), 'columnheader'); cell.setAttribute('scope', 'col'); cell.dataset.key = column.key;
    if (column.optional) cell.className = 'optional';
    const sort = document.createElement('button'); sort.type = 'button'; sort.className = 'sort';
    const label = document.createElement('span'); label.textContent = column.label;
    const mark = document.createElement('span'); mark.className = 'sort-mark'; mark.setAttribute('aria-hidden', 'true');
    sort.append(label, mark);
    sort.onclick = () => { sortState = nextSort(sortState, column.key, columns); sortRows(); };
    cell.append(sort); headRow.append(cell); headers.push({ column, cell, sort, mark });
  }
  const actionsHead = role(document.createElement('th'), 'columnheader'); actionsHead.setAttribute('scope', 'col'); actionsHead.className = 'row-actions';
  const actionsLabel = document.createElement('span');
  actionsLabel.className = 'visually-hidden';
  actionsLabel.textContent = 'Actions';
  actionsHead.append(actionsLabel);
  headRow.append(actionsHead); head.append(headRow);
  const body = role(document.createElement('tbody'), 'rowgroup'), rows = new Map();
  for (const app of apps) {
    const row = role(document.createElement('tr'), 'row'); row.className = 'app-row'; row.dataset.appId = app.appId;
    const cells = {};
    for (const column of columns) {
      const cell =
        role(document.createElement(column.key === 'name' ? 'th' : 'td'), column.key === 'name' ? 'rowheader' : 'cell');
      cell.dataset.key = column.key;
      if (column.key === 'name') cell.setAttribute('scope', 'row');
      // Narrow widths show the label before the value (CSS ::before).
      if (['active', 'lastChange'].includes(column.key)) cell.dataset.label = column.label;
      if (column.optional) cell.className = 'optional';
      cells[column.key] = cell; row.append(cell);
    }
    const name = document.createElement('span'); name.className = 'app-name'; name.textContent = displayName(app);
    const id = document.createElement('span'); id.className = 'app-id'; id.textContent = app.appId;
    cells.name.append(name, id);
    const state = appState(app), pill = document.createElement('span');
    pill.className = 'pill';
    pill.dataset.state = state.tone;
    pill.textContent = state.label;
    pill.title = state.detail;
    cells.status.append(pill);
    if (offers.has(app.appId)) {
      const note = document.createElement('span'); note.className = 'app-id update-mark';
      note.textContent = `update ${versionText(offers.get(app.appId))} stored`; cells.status.append(note);
    }
    if (app.active) {
      cells.active.textContent = versionText(app.active);
      if (!app.enabled) {
        const note = document.createElement('span');
        note.className = 'app-id';
        note.textContent = 'last active';
        cells.active.append(note);
      }
    }
    else cells.active.append(blank());
    if (cells.versions) cells.versions.textContent = String(app.versions.length);
    if (cells.accessMenu) { if (app.accessMenu) cells.accessMenu.textContent = app.accessMenu; else cells.accessMenu.append(blank()); }
    const actionsCell = role(document.createElement('td'), 'cell'); actionsCell.className = 'row-actions';
    const actions = document.createElement('div'); actions.className = 'actions';
    if (canOpen(app)) actions.append(openButton(app));
    // The details row holds the app's card. Its open state survives refreshes, like Manage versions.
    const detail = role(document.createElement('tr'), 'row'); detail.className = 'app-detail'; detail.id = `app-detail-${++detailSequence}`;
    const detailCell = role(document.createElement('td'), 'cell');
    detailCell.colSpan = columns.length + 1;
    detailCell.setAttribute('colspan', String(columns.length + 1));
    detailCell.append(appCard(app, applications, true)); detail.append(detailCell);
    const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'secondary details-toggle'; toggle.textContent = 'Details';
    toggle.setAttribute('aria-label', `Details for ${app.name}`); toggle.setAttribute('aria-controls', detail.id);
    const isOpen = () => Boolean(cardViews.get(app.appId)?.expanded);
    const sync = () => {
      toggle.setAttribute('aria-expanded', String(isOpen()));
      row.classList.toggle('expanded', isOpen());
      detail.hidden = row.hidden || !isOpen();
    };
    toggle.onclick = () => { cardViews.set(app.appId, { ...cardViews.get(app.appId), expanded: !isOpen() }); sync(); };
    actions.append(toggle); actionsCell.append(actions); row.append(actionsCell); sync();
    rows.set(app.appId, { row, detail, change: cells.lastChange });
    listed.push({ search: searchText(app), element: row, detail, isOpen, resource: app.kind === 'resources' });
  }
  table.append(caption, head, body); wrap.append(table);
  tables.push({ apps, title, caption, headers, body, rows });
  return wrap;
}
function blank(said = 'None') {
  const span = document.createElement('span'); span.className = 'blank';
  const mark = document.createElement('span'); mark.setAttribute('aria-hidden', 'true'); mark.textContent = '—';
  const spoken = document.createElement('span'); spoken.className = 'visually-hidden'; spoken.textContent = said;
  span.append(mark, spoken); return span;
}
// Orders every table's rows (each with its details row) and marks the sorted column for assistive technology.
function sortRows() {
  for (const table of tables) {
    for (const { column, cell, sort, mark } of table.headers) {
      const sorted = column.key === sortState.key;
      if (sorted) cell.setAttribute('aria-sort', sortState.direction); else cell.removeAttribute('aria-sort');
      mark.textContent = sorted ? (sortState.direction === 'ascending' ? '▲' : '▼') : '';
    }
    const label = table.headers.find(header => header.column.key === sortState.key)?.column.label ?? 'Name';
    table.caption.textContent = `${table.title}, sorted by ${label}, ${sortState.direction}`;
    // Rows move only when the order changed. Moving a focused row drops its focus, so give it back.
    const order = sortApps(table.apps, sortState, changes).flatMap(app => { const { row, detail } = table.rows.get(app.appId); return [row, detail]; });
    const current = [...table.body.children];
    if (order.length === current.length && order.every((node, at) => node === current[at])) continue;
    const focused = focusedElement();
    table.body.append(...order);
    if (focused?.isConnected && focusedElement() !== focused) focused.focus?.();
  }
}
// The card note for an app whose operation is running; empty (and hidden) otherwise.
function showProgressNote(appId, element) {
  const job = watchedChange?.appId === appId ? watchedChange : null;
  element.textContent = job
    ? `In progress: ${operationLabels[job.kind] ?? job.kind ?? 'an operation'}${job.revision ? ' ' + versionText(job.revision) : ''}. Other changes to this app wait until it ends.`
    : '';
  element.hidden = !job;
}
function showChanges() {
  for (const { appId, element } of progressNotes) showProgressNote(appId, element);
  for (const table of tables) for (const [appId, { change }] of table.rows) {
    if (!change) continue;
    const found = watchedChange?.appId === appId ? watchedChange : changes?.get(appId);
    change.replaceChildren(); change.title = '';
    if (found) {
      // "Activate 1.2 · 3 h ago" may wrap only at the separator.
      const [what, ago] = changeText(found).split(' · '), first = document.createElement('span'), second = document.createElement('span');
      first.className = second.className = 'nowrap'; first.textContent = what; second.textContent = ago;
      change.append(first, ' · ', second); change.title = when(new Date(found.time).toISOString());
    }
    else if (changesState === 'ready') {
      // No recorded change in the catalog, and none for this app in the journal page read: either the
      // journal retains none, or it is older than the page. Older history stays in Operations; the list
      // does not page for it.
      const text = changesComplete ? 'No recorded change' : 'Not among the most recent operations; see Operations';
      const none = blank(text); change.append(none); change.title = text;
    }
    else {
      const note = document.createElement('span');
      note.className = 'blank';
      note.textContent = changesState === 'failed' ? 'Unavailable' : 'Reading…';
      change.append(note);
      if (changesState === 'failed') change.title = 'Operations could not be read. Refresh to try again.';
    }
  }
}
// The fallback for apps without a catalog lastChange. Job summaries come newest first, so the first
// entry for an app is its last change. One page as long as the list is read: Inlay's calls share one
// Epicor session, so a longer read would delay the administrator's next action. The size follows the
// list, not a fixed cap; apps whose newest operation is older show "—", and Operations has the full
// history. The catalog's own value always wins over the journal's.
async function loadLastChanges() {
  if (!catalog?.admin || view !== 'list' || changesState !== 'idle') return;
  const key = changesKey;
  changesState = 'loading'; showChanges();
  try {
    const page = await host.services.call('app.jobs', { pageSize: Math.max(1, catalog.apps.length) });
    if (changesKey !== key) return;
    for (const [appId, change] of lastChanges(page.jobs ?? [])) if (!changes.has(appId)) changes.set(appId, change);
    changesComplete = !page.hasMore; changesState = 'ready';
  } catch { if (changesKey !== key) return; changesState = 'failed'; }
  showChanges(); if (sortState.key === 'lastChange') sortRows();
}
// Schedule problems per version, from the catalog (versionScheduleAttention): messages, when, and the job.
function scheduleAttentionSection(app) {
  const entries = scheduleEntries(app); if (!entries.length) return null;
  const section = document.createElement('div'); section.className = 'schedule-attention'; section.setAttribute('role', 'note');
  for (const entry of entries) {
    const item = document.createElement('div');
    const title = document.createElement('p'); title.className = 'schedule-attention-title';
    title.textContent = `Version ${versionText(entry.revision)}${entry.revision === app.active ? ' (active)' : ''}: schedules need repair`;
    const messages = document.createElement('ul');
    for (const text of entry.messages) {
      const line = document.createElement('li');
      line.textContent = text;
      messages.append(line);
    }
    const facts = document.createElement('p');
    facts.className = 'note';
    facts.textContent =
      [entry.at ? `Recorded ${when(entry.at)}` : '', entry.jobId ? `job ${entry.jobId}` : ''].filter(Boolean).join(' · ');
    item.append(title, messages, facts);
    if (entry.jobId)
      item.append(button(
        'Show job',
        async () => {
          activity.start(`Watching ${app.name}`);
          await watch(entry.jobId, 'Watching the operation…');
        },
        true
      ));
    section.append(item);
  }
  return section;
}
const cardViews = new Map();
// The filter matches name or app ID, across applications and resources, in both views, and survives
// refreshes. In the list a hidden row hides its details row too.
function applyFilter() {
  const term = String($('app-filter').value ?? '').trim().toLowerCase();
  let shown = 0, total = 0, resourcesShown = 0;
  for (const item of listed) {
    const match = !term || item.search.includes(term); item.element.hidden = !match; total++;
    if (item.detail) item.detail.hidden = !match || !item.isOpen();
    if (match) { shown++; if (item.resource) resourcesShown++; }
  }
  // A polite live region: its text is announced when it changes; empty hides it (CSS :empty).
  const emptyText = term && !shown ? 'No applications match the filter.' : '';
  if ($('filter-empty').textContent !== emptyText) $('filter-empty').textContent = emptyText;
  if (term && resourcesShown && !$('resources-section').hidden) $('resources-section').open = true;
  $('app-filter').closest?.('.catalog-tools')?.classList.toggle('filtering', Boolean(term));
  return { shown, total };
}
$('app-filter').addEventListener('input', applyFilter);
$('app-filter').addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('app-filter').value) {
    event.stopPropagation();
    $('app-filter').value = '';
    applyFilter();
  }
});
async function showBrowserCache(appId) {
  const dialog = document.createElement('dialog');
  dialog.className = 'settings-dialog';
  returnFocus(dialog);
  const title = document.createElement('h2');
  title.textContent = appId ? 'Application browser storage' : 'Browser package cache';
  // Sizes in KB, MB or GB. Stored: each file counted once (physicalUniqueBytes, src/package-cache.mjs). Shared:
  // files that other apps, companies or users of this browser also refer to (sharedBytes).
  const facts = await host.services.call('app.cache.get', { appId }); const description = document.createElement('p');
  description.textContent = [
    `The cache is ${facts.enabled ? 'on' : 'off'}.`,
    `${mb(facts.physicalUniqueBytes)} stored in this browser${appId ? ' for this app' : ''}.`,
    facts.sharedBytes > 0 ? `${mb(facts.sharedBytes)} of it is also used by other apps, companies or users.` : ''].filter(Boolean).join(' ');
  const actions = document.createElement('div'); actions.className = 'actions';
  actions.append(
    button(
      facts.enabled ? 'Disable cache' : 'Enable cache',
      async () => {
        await host.services.call('app.cache.configure', { enabled: !facts.enabled });
        dismiss(dialog);
        activity.hide();
        message(facts.enabled
          ? 'Browser package cache turned off for this company and user.'
          : 'Browser package cache turned on for this company and user.');
      },
      true
    ),
    button(
      appId ? 'Clear this app cache' : 'Clear cached packages',
      async () => {
        await host.services.call('app.cache.clear', { appId });
        dismiss(dialog);
        activity.hide();
        message('Browser package cache cleared for this company and user.');
      },
      true
    )
  );
  const close = document.createElement('button');
  close.className = 'secondary';
  close.textContent = 'Close';
  close.onclick = () => dismiss(dialog);
  actions.append(close);
  dismissOnEscape(dialog);
  dialog.append(title, description, actions);
  document.body.append(dialog);
  dialog.showModal();
}
async function showPackageRecovery() {
  const records=await recoveryStore.list({ legacyScopes: [JSON.stringify([catalog.company, catalog.user])] }),
    client=createHostedPackageClient(globalThis.inlay.epicor);
  const box=document.createElement('dialog');
  box.className='settings-dialog inspection-dialog';
  returnFocus(box);
  const title=document.createElement('h2');
  title.textContent='Package recovery';
  box.append(title);
  // One line on what the window is for; each record names its app and says in plain words what happened
  // (web/recovery-view.mjs). Record kinds, steps and IDs stay in the record's Support details for support.
  const intro=document.createElement('p');intro.textContent=RECOVERY_INTRO;box.append(intro);
  const said=document.createElement('p');
  said.className='visually-hidden';
  said.setAttribute('role','status');
  said.setAttribute('aria-live','polite');
  box.append(said);
  if(!records.length){
    const empty=document.createElement('p');
    empty.textContent='No unfinished uploads are kept for your user and this company.';
    box.append(empty);
  }
  for(const record of records){
    const section=document.createElement('section'),
      heading=document.createElement('h3'),
      state=document.createElement('p'),
      next=document.createElement('p'),
      detail=document.createElement('p');
    next.className='note';
    section.className='inspection-check recovery-record';
    const id=JSON.parse(record.id)[1];let receipt=record.receipt;
    const support=document.createElement('details'),supportSummary=document.createElement('summary'),supportFacts=document.createElement('dl');
    support.className='review-ids';
    supportSummary.textContent='Support details';
    supportFacts.className='schedule-review';
    support.append(supportSummary,supportFacts);
    // Dismiss forgets this browser's record. Offered only once the record shows it is resolved (recoveryResolved):
    // never for an unresolved outcome, pending cleanup or a job that has not ended.
    const dismissRecord=document.createElement('button');dismissRecord.className='secondary';dismissRecord.textContent='Dismiss';
    dismissRecord.onclick=async()=>{
      dismissRecord.disabled=true;
      try{
        await recoveryStore.remove(id);
        const next=section.nextElementSibling?.querySelector?.('button')??close;
        section.remove();
        said.textContent=`Record dismissed: ${recoveryTitle(receipt,catalog?.apps??[],record.updatedAt)}.`;
        next?.focus?.();
      }catch(error){
        detail.textContent=error.message;
        dismissRecord.disabled=false;
      }
    };
    const paint=()=>{
      const current={...record,receipt};
      const apps=catalog?.apps??[],resolved=recoveryResolved(current,apps);
      heading.textContent=recoveryTitle(receipt,apps,record.updatedAt);
      state.textContent=`${recoveryState(current)} · updated ${when(record.updatedAt)||record.updatedAt}`;
      // What to do before Dismiss is offered (recoveryNext); empty once it is.
      next.textContent=recoveryNext(current,apps);next.hidden=!next.textContent;
      section.dataset.state=resolved?'verified':'attention';
      supportFacts.replaceChildren();
      for(const [name,value] of recoveryFacts(current)){
        const term=document.createElement('dt'),description=document.createElement('dd');
        term.textContent=name;
        description.textContent=value;
        supportFacts.append(term,description);
      }
      dismissRecord.hidden=!resolved;
    };
    section.append(heading,state,next,detail);
    // Downloads the record as a JSON file for support; the button says so.
    const exportButton=document.createElement('button');
    exportButton.className='secondary';
    exportButton.textContent='Save for support';
    exportButton.title='Download this record as a file you can send to support';
    exportButton.onclick=()=>{
      const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:'application/json'})),
        link=document.createElement('a');
      link.href=url;
      link.download=`Inlay-package-recovery-${id}.json`;
      link.click();
      setTimeout(()=>URL.revokeObjectURL(url),0);
    };
    const recordActions=document.createElement('div');recordActions.className='actions';recordActions.append(exportButton);
    if (record.legacyScope) {
      // recoveryNext says what this record is and that it cannot be checked here; nothing is repeated.
      paint(); section.append(recordActions, support); box.append(section); continue;
    }
    if(receipt.kind==='nativePackageAcquisitionRecovery'){
      const inspect=document.createElement('button');inspect.textContent='Check package files';
      const cleanup=document.createElement('button');cleanup.textContent='Close package files';cleanup.hidden=true;
      const facts=document.createElement('pre');
      const factsBox=document.createElement('details'),factsSummary=document.createElement('summary');
      factsSummary.textContent='Technical details';
      factsBox.className='review-ids';
      factsBox.append(factsSummary,facts);
      factsBox.hidden=true;
      inspect.onclick=async()=>{inspect.disabled=true;try{
        const result=await host.services.call('app.diagnostics.response.acquisitions.inspect',{responseId:receipt.responseId});
        receipt.nativeInspection=result;await recoveryStore.remember(id,receipt);
        facts.textContent=JSON.stringify(result,null,2);factsBox.hidden=false;
        cleanup.hidden=!result.journal?.cleanupPending||!['completed','failed'].includes(result.journal?.state);
        detail.textContent='Package files checked. The original request was not repeated; its result may still be unavailable.';paint();
      }catch(error){detail.textContent=error.message;}finally{inspect.disabled=false;}};
      cleanup.onclick=async()=>{cleanup.disabled=true;try{
        const result=await host.services.call('app.diagnostics.response.acquisitions.close',{
          responseId:receipt.responseId,expectedHash:receipt.nativeInspection?.journalHash
        });
        receipt.nativeInspection=result;await recoveryStore.remember(id,receipt);facts.textContent=JSON.stringify(result,null,2);factsBox.hidden=false;
        cleanup.hidden=!result.journal?.cleanupPending;detail.textContent='Package files closed. The original request was not repeated.';paint();
      }catch(error){detail.textContent=error.message;}finally{cleanup.disabled=false;}};
      recordActions.append(inspect,cleanup,dismissRecord);paint();section.append(recordActions,factsBox,support);box.append(section);continue;
    }
    // Actions that close this window and start work dismiss it inside the task, so focus returns to the opener
    // once the work ends and the opener is enabled again.
    if(receipt.nativeOperation?.jobId){
      const resume=document.createElement('button');
      resume.textContent='Resume watching installation';
      resume.onclick=()=>{
        task(async()=>{
          dismiss(box);
          activity.start('Watching the retained installation');
          await watch(receipt.nativeOperation.jobId,'Watching the retained installation…');
        });
      };
      recordActions.append(resume);
    }
    const continueButton=document.createElement('button');continueButton.textContent='Install this package';continueButton.hidden=true;
    continueButton.onclick=()=>{task(async()=>{dismiss(box);
      if(receipt.nativeOperation){
        if(receipt.nativeOperation.jobId){
          activity.start('Watching the retained installation');
          await watch(receipt.nativeOperation.jobId,'Inspecting the retained installation…');
        }else throw Object.assign(
          Error('Inlay cannot tell whether this installation was started. Check Operations for it before installing again; nothing was sent again.'),
          {nextStep:{label:'Open Operations',run:()=>showJobs()}}
        );
        return;
      }
      const saved=receipt.receipts?.find(r=>r.kind==='archiveSave'&&r.receipt);
      const source=receipt.kind==='packageUpload'?receipt:saved?.receipt??receipt.original;
      if(!source?.source)throw Error('No verified package source was recovered');
      await installUploadedPackage(client,source,receipt.installationInput??{},id,receipt.kind==='packageInspection'?receipt.original:undefined);
    });};recordActions.append(continueButton);
    const resumeInput=document.createElement('input');
    resumeInput.type='file';
    resumeInput.accept='.zip';
    resumeInput.hidden=true;
    resumeInput.setAttribute('aria-label','Original file for the retained transfer');
    resumeInput.onchange=()=>{const file=resumeInput.files[0];if(!file)return;task(async()=>{dismiss(box);
      if(file.size!==receipt.byteLength)throw Error('The selected file length differs from this retained transfer');
      const remember=async value=>recoveryStore.remember(id,{...value,installationInput:receipt.installationInput});
      const uploaded=await uploadPackageBlob(client.ferry,{blob:file,fileName:receipt.fileName,requestId:receipt.requestId,remember});
      await installUploadedPackage(client,uploaded,receipt.installationInput??{},id);
    });};recordActions.append(resumeInput);
    const recover=document.createElement('button');recover.textContent='Inspect and reconcile';
    recover.onclick=async()=>{
      recover.disabled=true;
      try{
        const remember=async value=>{value.installationInput??=receipt.installationInput;receipt=value;await recoveryStore.remember(id,value);};
        receipt=receipt.kind==='packageUpload'
          ?await recoverPackageUpload(client.ferry,receipt,{remember})
          :await recoverPackageInspection(client,receipt,{remember});
        if(receipt.nativeOperation?.jobId){
          const job=await host.services.call('app.job.status',{jobId:receipt.nativeOperation.jobId});
          receipt.nativeOperation.status=job.status;
          receipt.nativeOperation.result=job.result;
          await remember(receipt);
        }
        if (receipt.unusedSources?.length)
          receipt = await recoverUnusedPackageSources(client.ferry, receipt, {
            inspect: payload => host.services.call('app.package.source.inspect', payload), remember
          });
        continueButton.hidden=receipt.operationUnresolved
          ||receipt.cleanupPending
          ||Boolean(receipt.nativeOperation)
          ||!(receipt.source||receipt.original?.source);
        resumeInput.hidden=!receipt.needsOriginalFile;
        const unusedCleaned = receipt.unusedSources?.length && receipt.unusedSources.every(source => source.phase === 'deleted');
        if (receipt.operationUnresolved) detail.textContent = 'What happened is still unknown. The record keeps everything needed to check again later.';
        else if (receipt.cleanupPending) detail.textContent = 'Checked. Some temporary files still need removing; check again later.';
        else if (receipt.needsOriginalFile) detail.textContent = 'To finish this upload, choose the same file again.';
        else if (unusedCleaned) detail.textContent = 'Checked. Unused uploads are gone; stored versions are kept. Nothing was installed again.';
        else detail.textContent = 'Checked. Nothing was installed again.';
        paint();
      }catch(error){detail.textContent=error.message;}finally{recover.disabled=false;}
    };recordActions.append(recover,dismissRecord);paint();section.append(recordActions,support);box.append(section);
  }
  const closeActions=document.createElement('div');closeActions.className='actions dialog-actions';
  const close=document.createElement('button');
  close.className='secondary';
  close.textContent='Close';
  close.onclick=()=>dismiss(box);
  closeActions.append(close);
  box.append(closeActions);
  dismissOnEscape(box);
  document.body.append(box);
  box.showModal();
}
// Operations lists the retained job journal newest first. Filters apply to the pages already loaded;
// "Load more" reads further pages. Nothing here changes a job except the explicit recovery review.
const unfinishedStatuses = ['queued', 'running', 'interrupted'];
function when(value) {
  const at = Date.parse(value); if (!Number.isFinite(at)) return '';
  return `${dateTimeText(at)} (${ago(at)})`;
}
// The line above the Operations list: what is shown, out of what is loaded, out of what is kept.
function operationsCount({ visible, displayed, total, more, filtering }) {
  const noun = count => count === 1 ? 'operation' : 'operations';
  if (!filtering)
    return more
      ? `Showing the newest ${displayed} of ${total} ${noun(total)}. Load more to see older ones.`
      : `Showing all ${total} ${noun(total)}.`;
  return more ? `${visible} ${noun(visible)} ${visible === 1 ? 'matches' : 'match'} the filters. Only the newest ${displayed} of ${total} are loaded; Load more to search older ones.`
    : `${visible} of all ${total} ${noun(total)} ${visible === 1 ? 'matches' : 'match'} the filters.`;
}
function copyButton(text, label = 'Copy', onUnavailable = null, onCopied = null) {
  const control = document.createElement('button'); control.type = 'button'; control.className = 'secondary copy'; control.textContent = label;
  // The button keeps its short label; the outcome is announced through a polite live region. Content
  // outside an open modal dialog is inert, so a copy inside a dialog uses a region in that dialog.
  control.onclick = async () => {
    let outcome;
    try { await globalThis.navigator.clipboard.writeText(typeof text === 'function' ? text() : text); outcome = 'Copied'; onCopied?.(); }
    catch { outcome = 'Copy unavailable'; onUnavailable?.(); }
    const dialog = control.closest?.('dialog');
    let region = dialog ? dialog.querySelector('.announcer') : $('announcer');
    if (!region) {
      region = document.createElement('p');
      region.className = 'announcer visually-hidden';
      region.setAttribute('role', 'status');
      region.setAttribute('aria-live', 'polite');
      dialog.append(region);
    }
    control.textContent = outcome; region.textContent = ''; setTimeout(() => { region.textContent = outcome; });
    setTimeout(() => { control.textContent = label; }, 1500);
  };
  return control;
}
// Dialogs give focus back to the control that opened them, whichever way they close: a button, Escape, or
// Cancel. Every close path calls dismiss(), which hands focus back at once; the close event is a fallback
// for a dialog closed another way. A running task disables that control and may rebuild the cards, so
// while a task runs, focus waits on the list heading (inside this page, so the Kinetic page does not take
// it), and task() finishes the hand-back once the control is enabled again. A rebuilt card is found again
// by its app ID: the same-named button, else its Manage versions summary; otherwise the list heading.
function returnFocus(box) {
  const back = lastOpener ?? focusedElement(); lastOpener = null;
  const appId = back?.closest?.('[data-app-id]')?.dataset.appId;
  let handed = false;
  box.handBack = () => {
    if (handed) return; handed = true;
    pendingFocus = { back, appId };
    if (busy) { const hold = $('apps-title'); if (hold?.isConnected !== false) hold?.focus?.(); }
    else restoreFocus();
    // The browser restores focus itself when a modal closes, possibly after this; hand back again after it.
    setTimeout(() => { if (!busy && focusedElement() !== back) { pendingFocus ??= { back, appId }; restoreFocus(); } });
  };
  box.addEventListener('close', () => box.handBack());
  return back;
}
// Closes and removes a dialog and gives focus back to its opener.
function dismiss(box) { if (box.open !== false) box.close?.(); box.remove(); box.handBack?.(); }
// Escape closes the dialog through dismiss() as well, so focus returns the same way as with Cancel.
const dismissOnEscape = (box, before = () => {}) => box.addEventListener('cancel', event => { event.preventDefault(); before(); dismiss(box); });
function restoreFocus() {
  if (!pendingFocus) return; const { back, appId } = pendingFocus; pendingFocus = null;
  let target = back?.isConnected ? back : null;
  if (!target && appId) {
    // In the list an app has two holders: its row and the card in its details row.
    const holders = [...document.querySelectorAll('[data-app-id]')].filter(node => node.dataset.appId === appId);
    target = holders.flatMap(node => [...node.querySelectorAll('button')]).find(node =>
      node.textContent === back?.textContent && !node.disabled && !node.closest?.('[hidden]'))
      ?? holders.map(node => node.querySelector('summary, button')).find(Boolean);
  }
  target ??= $('apps-title');
  if (target && !target.disabled) target.focus?.();
}
async function showJobs({ appId } = {}) {
  const box=document.createElement('dialog');
  box.className='settings-dialog operations-dialog';
  const opener=returnFocus(box);
  const title=document.createElement('h2');
  title.textContent='Operations';
  box.append(title);
  const names=new Map((catalog?.apps??[]).map(app=>[app.appId,displayName(app)]));
  const filters=document.createElement('div');filters.className='filters';
  const appLabel=document.createElement('label');appLabel.textContent='Application';const appFilter=document.createElement('select');
  for(const [value,text] of [
    ['','All applications'],
    ...[...names].sort((a,b)=>String(a[1]).localeCompare(String(b[1]))).map(([id,name])=>[id,`${name} (${id})`]),
    ['upload','Package uploads']
  ]){
    const option=document.createElement('option');
    option.value=value;
    option.textContent=text;
    appFilter.append(option);
  }
  appFilter.value=appId??'';appLabel.append(appFilter);
  const statusLabel=document.createElement('label');statusLabel.textContent='Status';const statusFilter=document.createElement('select');
  for(const [value,text] of [['','Any status'],['unfinished','Unfinished'],['failed','Failed'],['done','Done']]){
    const option=document.createElement('option');
    option.value=value;
    option.textContent=text;
    statusFilter.append(option);
  }
  statusLabel.append(statusFilter);
  const label=document.createElement('label');label.textContent='Per page';const size=document.createElement('input');size.type='number';size.min='1';
  // Rendering page size follows available screen space. It never deletes records
  // or caps the requested workload, and the operator can change it.
  const font=Number.parseFloat(getComputedStyle(document.body).fontSize);
  size.value=String(Math.max(1,Math.floor(window.innerHeight/(font*6))));label.append(size);filters.append(appLabel,statusLabel,label);
  const load=document.createElement('button');
  load.className='secondary';
  load.textContent='Load page';
  const rows=document.createElement('div');
  const count=document.createElement('p');
  count.className='note';
  count.textContent='Reading operations…';
  const empty=document.createElement('p');
  empty.className='note';
  empty.hidden=true;
  empty.textContent='No loaded operation matches these filters. Load more to search older operations.';
  box.append(filters,count,empty,rows);
  let before,displayed=0,total=0,more=false;
  const matches=job=>{
    const owner=job.appId||job.result?.appId||'upload';
    return (!appFilter.value||owner===appFilter.value)
      &&(!statusFilter.value
        ||(statusFilter.value==='unfinished'?unfinishedStatuses.includes(job.status):job.status===statusFilter.value));
  };
  const shown=()=>{
    let visible=0;
    for(const section of rows.children??[]){
      section.hidden=!matches(section.job);
      if(!section.hidden)visible++;
    }
    empty.hidden=visible>0||!displayed;
    count.textContent=operationsCount({visible,displayed,total,more,filtering:Boolean(appFilter.value||statusFilter.value)});return visible;};
  // A filter with no match among the loaded pages reads older pages until one matches or none are left, so
  // opening Operations from an app shows that app's operations instead of an empty list and a Load more button.
  const fill=async()=>{while(more&&(appFilter.value||statusFilter.value)&&shown()===0){const loaded=displayed;await request();if(displayed===loaded)break;}};
  appFilter.onchange=statusFilter.onchange=()=>{if(shown()===0&&more)task(fill);};
  const render=job=>{
    const section=document.createElement('section');
    section.className='inspection-check operation';
    section.job=job;
    section.dataset.state=job.status==='failed'?'attention':'verified';
    const owner=job.appId||job.result?.appId,heading=document.createElement('h3');
    // Install jobs record their version in the result, not on the job.
    const revision=job.revision||job.result?.revision;
    heading.textContent=`${operationLabel(job,catalog?.apps??[])} · ${owner?names.get(owner)??owner:'Package upload'}${revision?' '+versionText(revision):''}`;
    const pill=document.createElement('span');
    pill.className='pill';
    pill.dataset.state=job.status==='done'?'active':job.status==='failed'||job.status==='interrupted'?'attention':'idle';
    pill.textContent=job.status;
    const titleRow=document.createElement('div');titleRow.className='card-title';titleRow.append(heading,pill);section.append(titleRow);
    const finished=Date.parse(job.finishedAt),started=Date.parse(job.at);
    const facts=document.createElement('p');
    facts.className='muted';
    facts.textContent=[
      job.at?`Submitted ${when(job.at)}`:'',
      job.by?`by ${job.by}`:'',
      Number.isFinite(finished)&&Number.isFinite(started)?`took ${elapsed(job.at,finished)}`:''
    ].filter(Boolean).join(' · ');
    section.append(facts);
    const note=document.createElement('p');
    note.textContent=job.status==='failed'&&job.failedStep
      ?`Stopped at: ${plainStep(job.failedStep)}${job.message?` — ${job.message}`:''}`
      :job.message||plainStep(job.step);
    if(note.textContent&&note.textContent!=='Done')section.append(note);
    const identity=document.createElement('div');
    identity.className='job-identity';
    const code=document.createElement('code');
    code.textContent=`Job ${job.id}`;
    identity.append(code,copyButton(job.id,'Copy job ID'));
    section.append(identity);
    const actions=document.createElement('div');actions.className='actions';
    const observe=label=>{
      const control=document.createElement('button');
      control.textContent=label;
      control.onclick=()=>{
        task(async()=>{
          dismiss(box);
          activity.start(`Watching ${operationLabel(job,catalog?.apps??[])}${owner?` · ${names.get(owner)??owner}`:''}`);
          await watch(job.id,'Watching the operation…');
        });
      };
      return control;
    };
    if(unfinishedStatuses.includes(job.status)){
      actions.append(observe('Resume watching'));
      const review=document.createElement('button');
      review.className='secondary';
      review.textContent='Review what happened';
      review.onclick=()=>{
        box.handBack=()=>{};
        box.close();
        box.remove();
        lastOpener=opener;
        task(()=>reviewInterruptedJob(job.id));
      };
      actions.append(review);
    }
    else{const show=observe('Show activity');show.className='secondary';actions.append(show);}
    section.append(actions);return section;
  };
  const request=async(reset=false)=>{
    if(!Number.isInteger(Number(size.value))||Number(size.value)<1)throw Error('Enter a positive page size');
    load.disabled=true;
    try {
      const page=await host.services.call('app.jobs',{pageSize:Number(size.value),before:reset?undefined:before});
      if(reset){rows.replaceChildren();displayed=0;}
      for(const job of page.jobs)rows.append(render(job));
      displayed+=page.jobs.length;total=page.total;more=page.hasMore;before=page.before;
      load.textContent=page.hasMore?'Load more':'All operations loaded';load.disabled=!page.hasMore;shown();
    }catch(error){load.disabled=false;throw error;}
  };
  load.onclick=()=>task(()=>request());size.onchange=()=>task(()=>request(true));
  const actions=document.createElement('div');actions.className='actions dialog-actions';
  const close=document.createElement('button');
  close.className='secondary';
  close.textContent='Close';
  close.onclick=()=>dismiss(box);
  actions.append(load,close);
  box.append(actions);
  dismissOnEscape(box);
  document.body.append(box);
  box.showModal();
  await request();
  await fill();
}
async function reviewInterruptedJob(jobId) {
  const plan=await host.services.call('app.job.recovery.preview',{jobId});
  const box=document.createElement('dialog');
  box.className='settings-dialog';
  returnFocus(box);
  const title=document.createElement('h2');
  title.textContent='Review interrupted operation';
  box.append(title);
  for(const text of [
    jobTitle(plan,catalog?.apps??[]),
    `Last recorded step: ${plainStep(plan.step)}`,
    `Status on the server: ${plan.native.taskStatus || plan.native.state}`,
    plan.native.message
  ]){
    const p=document.createElement('p');
    p.textContent=text;
    box.append(p);
  }
  const actions=document.createElement('div');
  actions.className='actions';
  const close=document.createElement('button');
  close.textContent='Close';
  close.className='secondary';
  close.onclick=()=>dismiss(box);
  actions.append(close);
  // The person types the app ID they recognise (the job ID only when the job names no app); the server's
  // confirmation stays the exact job ID, which this review sends once the typed check matches.
  const typed=plan.appId||jobId;
  if(plan.canReconcile){
    const warning=document.createElement('p');
    warning.textContent=
      'This operation stopped and will not finish on its own. Closing it marks it as ended without running it again; components in Kinetic and saved data are kept. Afterwards, check the app with Inspect version.';
    box.append(warning);
    const label=document.createElement('label');
    label.textContent=`Type ${typed} to confirm`;
    const input=document.createElement('input');
    input.autocomplete='off';
    label.append(input);
    box.append(label);
    const confirm=document.createElement('button');
    confirm.textContent='Close the stopped operation';
    confirm.disabled=true;
    input.oninput=()=>{confirm.disabled=input.value!==typed;};
    submitOnEnter(input,confirm);
    confirm.onclick=()=>{
      task(async()=>{
        dismiss(box);
        await host.services.call('app.job.recover',{jobId,confirm:jobId,planHash:plan.planHash});
        await refresh();
    const app=catalog?.apps?.find(item=>item.appId===plan.appId),revision=app?.active||plan.revision;
    message(
      'The stopped operation is closed. Next, inspect the app to see whether anything needs repair.',
      false,
      app&&revision&&app.versions?.includes(revision)
        ?{label:`Inspect ${displayName(app)} ${versionText(revision)}`,run:()=>inspectVersion(app,revision)}
        :null
    );
    });
    };
    actions.append(confirm);
    }
  box.append(actions);dismissOnEscape(box);document.body.append(box);openAtTop(box,close);
}
// A declared menu entry by the title users see: the menu item's current name (catalog app.menus), else the
// package's title, as the activation review names it.
const menuTitle = (app, declared) => (app?.menus ?? []).find(menu => menu.entryId === declared?.id)?.title || declared?.title || '';
async function inspectVersion(app, revision) {
  message(`Inspecting ${app.name} ${versionText(revision)}…`); progress(null, 'Reading native components');
  let report; try { report = await host.services.call('app.inspect', {appId:app.appId,revision}, {timeoutMs:null}); } finally { progress(false); }
  const dialog = document.createElement('dialog'); dialog.className = 'settings-dialog inspection-dialog'; returnFocus(dialog);
  const title = document.createElement('h2'); title.textContent = `${app.name} · ${versionText(revision)}`;
  // A version that is not the active one: components that only exist once it is activated are "Added when
  // activated", not problems (review-text.mjs addedOnActivation). The active version's report is unchanged.
  const inactive = report.kind !== 'resources' && revision !== report.activeRevision;
  const checks = report.checks.map(check => {
    const added =
      inactive && !['verified', 'unavailable', 'warning'].includes(check.state) ? addedOnActivation(check.message) : null;
    return added ? { ...check, state: 'added', message: added } : check;
  });
  // A warning (for example an item whose security code differs from the access menu's) is
  // worth reading but does not need repair, so it does not count against a healthy report.
  const tally = { verified: 0, unavailable: 0, attention: 0, added: 0, warning: 0 };
  for (const check of checks)
    tally[['verified', 'unavailable', 'added', 'warning'].includes(check.state) ? check.state : 'attention']++;
  const note = document.createElement('p');
  note.textContent = inactive
    ? inactiveInspectionNote(revision, report.activeRevision, tally.added, tally.attention + tally.unavailable)
    : report.healthy
    ? (report.kind === 'resources'
      ? 'Resource manifest and file inventory passed integrity verification.'
      : tally.warning
      ? 'Every declared component group matches what Kinetic has installed. Read the warnings below; they need no repair.'
      : 'Every declared component group matches what Kinetic has installed.')
    : 'Some component groups need attention. Review the details before changing this version.';
  const context = document.createElement('p'); context.className = 'muted'; context.textContent = [
    `Checked ${dateTimeText(report.checkedAtUtc)}`,
    `App ${report.appEnabled ? 'enabled' : 'disabled'}`,
    `Active version ${report.activeRevision ? versionText(report.activeRevision) : 'none'}`,
    `stored revision ${revision}`,
  ].join(' · ') + '. Checks compare with the selected package, including whether each component should be on or off.';
  const counts = document.createElement('p'); counts.className = 'inspection-counts';
  counts.textContent = [
    `${tally.verified} verified`,
    tally.added ? `${tally.added} added when activated` : '',
    tally.attention ? `${tally.attention} ${tally.attention === 1 ? 'needs' : 'need'} attention` : '',
    tally.unavailable ? `${tally.unavailable} could not be verified` : '',
    tally.warning ? `${tally.warning} ${tally.warning === 1 ? 'warning' : 'warnings'}` : ''
  ].filter(Boolean).join(' · ');
  dialog.append(title,note,counts,context);
  // Company-wide and read-only: whether Inlay's own records are on the protected store.
  const storageLine = storageStatusText(catalog?.storage);
  if (storageLine) { const storage = document.createElement('p'); storage.className = 'muted'; storage.textContent = storageLine; dialog.append(storage); }
  // Which Inlay version built the package (inlay.builtWith) against this Inlay's version: a notice only. It is not a
  // check, so it is not counted and does not change whether the version is healthy or can be activated.
  const build = $('inlay-build')?.dataset ?? {};
  const builtNotice = builtWithNotice(report.builtWith, { version: build.version }, { resources: report.kind === 'resources', appId: app.appId });
  if (builtNotice) {
    const section = document.createElement('section'); section.className = 'inspection-check'; section.dataset.state = 'notice';
    const heading = document.createElement('h3'); heading.textContent = 'Inlay build — Notice';
    const text = document.createElement('p'); text.textContent = builtNotice; section.append(heading, text); dialog.append(section);
  }
  // Problems first, so a long report does not hide them below verified groups.
  const rankOf = { attention: 0, unavailable: 1, warning: 2, added: 3, verified: 4 };
  const rank = check => rankOf[check.state] ?? 0;
  const stateText = { verified: 'Verified', unavailable: 'Verification unavailable', added: 'Added when activated', warning: 'Warning' };
  for (const check of [...checks].sort((a, b) => rank(a) - rank(b))) {
    const section = document.createElement('section'); section.className = 'inspection-check';section.dataset.state=check.state;
    const heading=document.createElement('h3');heading.textContent=`${plainGroupTitle(check.title)} — ${stateText[check.state] ?? 'Needs attention'}`;
    const message=document.createElement('p');message.textContent=plainServerText(check.message);section.append(heading,message);
    if(check.declared?.length){
      const members=document.createElement('p');
      members.className='muted';
      members.textContent=check.declared.map(x=>(typeof x==='string'?x:'')
        ||(check.kind==='menu'?menuTitle(app,x):'')
        ||x.id
        ||[x.library,x.function].filter(Boolean).join('.')).join(', ');
      section.append(members);
    }
    if(check.bindings?.length){
      const details=document.createElement('details'),summary=document.createElement('summary'),
        pre=document.createElement('pre');
      summary.textContent='Kinetic IDs (technical details)';
      pre.textContent=JSON.stringify(check.bindings,null,2);
      details.append(summary,pre,copyButton(pre.textContent,'Copy IDs'));
      section.append(details);
    }
    dialog.append(section);
  }
  appendResourceImpact(dialog, report.resourceImpact);
  // A stored version with nothing that needs attention: activating it is the next step, so the dialog and the status
  // line offer it. Activate opens its own review before anything changes.
  const offer = inactive && !tally.attention && !tally.unavailable ? activateOffer(app.appId, revision) : null;
  const next = offer && { label: `Activate version ${versionText(revision)}`, run: offer.run };
  const close=document.createElement('button');close.className='secondary';close.textContent='Close';close.onclick=()=>dismiss(dialog);
  const actions=document.createElement('div');actions.className='actions';
  if(next){const go=document.createElement('button');go.textContent=next.label;go.onclick=()=>{dismiss(dialog);return task(next.run);};actions.append(go);}
  actions.append(close);dialog.append(actions);dismissOnEscape(dialog);
  document.body.append(dialog);openAtTop(dialog,close);message('Inspection complete. No components were changed.',false,next);
}
async function inspectData(app) {
  const plan = await host.services.call('app.data.inspect', {appId:app.appId});
  const dialog = document.createElement('dialog'); dialog.className = 'settings-dialog'; returnFocus(dialog);
  const heading = document.createElement('h2'); heading.textContent = `${app.name} saved data`;
  const message = document.createElement('p');
  message.textContent = plan.conflict
    ? 'Concurrent saves need review. Choose the version to keep, or combine their values below. All original versions remain in history.'
    : `Saved data is consistent. ${plan.revisionCount} saved ${plan.revisionCount === 1 ? 'version' : 'versions'} retained.`;
  dialog.append(heading,message);
  const editor = document.createElement('textarea'); editor.rows = 12; editor.setAttribute('aria-label','Reviewed settings and records');
  for (const [index,head] of plan.heads.entries()) {
    const details = document.createElement('details'), summary = document.createElement('summary'), pre = document.createElement('pre');
    summary.textContent =
      `Version ${index + 1}${head.updatedBy ? ` · ${head.updatedBy}` : ''}${head.updatedAtUtc ? ` · ${new Date(head.updatedAtUtc).toLocaleString()}` : ''}`;
    const text = JSON.stringify({settings:head.settings,collections:head.collections},null,2); pre.textContent = text;details.append(summary,pre);
    if(plan.conflict){
      const choose=document.createElement('button');
      choose.className='secondary';
      choose.textContent='Use this version';
      choose.onclick=()=>{editor.value=text;};
      details.append(choose);
    }
    dialog.append(details);
  }
  const actions=document.createElement('div');actions.className='actions';
  if(plan.conflict){
    const note=document.createElement('p');note.textContent='Review the settings and records below, then type the app ID to confirm.';
    const confirm=document.createElement('input');confirm.placeholder=app.appId;confirm.setAttribute('aria-label','App ID confirmation');
    dialog.append(note,editor,confirm);
    actions.append(button('Reconcile saved data',async()=>{
      if(confirm.value!==app.appId)throw Error('Type the app ID exactly to confirm.');
      const reviewed=JSON.parse(editor.value);
      await host.services.call('app.data.reconcile',{
        appId:app.appId,
        change:{planHash:plan.planHash,confirm:confirm.value,settings:reviewed.settings,collections:reviewed.collections}
      });
      dialog.close();await refresh();activity.hide();message(`${app.name} saved data reconciled. Original versions remain in history.`);
    }));
  }
  const close=document.createElement('button');
  close.className='secondary';
  close.textContent='Close';
  close.onclick=()=>dialog.close();
  actions.append(close);
  dialog.append(actions);
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
async function editSettings(app) {
  const snapshot = await host.services.call('app.data.read', {appId:app.appId});
  const dialog = document.createElement('dialog'); dialog.className = 'settings-dialog'; returnFocus(dialog);
  const heading = document.createElement('h2'); heading.textContent = `${app.name} settings`;
  const note = document.createElement('p');
  note.className = 'muted';
  note.textContent = 'Saved settings survive upgrades and app deletion. Reinstalling restores them.';
  const fields = document.createElement('div'), editors = [];
  for (const key of snapshot.declaredSettings) {
    const value = snapshot.settings[key], label = document.createElement('label'), input = document.createElement('input');
    label.textContent = key; input.type = typeof value === 'boolean' ? 'checkbox' : typeof value === 'number' ? 'number' : 'text';
    if (input.type === 'checkbox') input.checked = value; else input.value = String(value);
    if (input.type === 'number') input.step = 'any'; input.maxLength = 4096;
    label.append(input); fields.append(label); editors.push({key,input,type:typeof value});
  }
  if (!editors.length) { const empty = document.createElement('p'); empty.textContent = 'This version has no configurable settings.'; fields.append(empty); }
  const actions = document.createElement('div'); actions.className = 'actions';
  const close = document.createElement('button'); close.className = 'secondary'; close.textContent = 'Close'; close.onclick = () => dialog.close();
  if (editors.length) actions.append(button('Save settings', async () => {
    const settings = {};
    for (const {key,input,type} of editors) {
      settings[key] = type === 'boolean' ? input.checked : type === 'number' ? Number(input.value) : input.value;
      if (type === 'number' && (!input.value.trim() || !Number.isFinite(settings[key]))) throw Error(`Enter a valid number for ${key}.`);
    }
    await host.services.call('app.data.update', {appId:app.appId,change:{expectedHash:snapshot.hash,settings}});
    dialog.close(); activity.hide(); message(`${app.name} settings saved.`);
  }));
  actions.append(close); dialog.append(heading,note,fields,actions); dialog.onclose = () => dialog.remove();document.body.append(dialog);dialog.showModal();
}
// Polling reads may retry. Mutating management calls are sent once; a lost response needs reconciliation.
const sleep = ms => new Promise(r => setTimeout(r, ms));
const transient = error => /timed out|could not complete|limit reached|network|failed to fetch/i.test(String(error?.message ?? error));
async function steady(name, payload, label, onRequest = () => {}) {
  for (let attempt = 1; ; attempt++) {
    try { onRequest(); return await host.services.call(name, payload, { timeoutMs: null }); }
    catch (error) {
      if (!['app.job.status', 'app.catalog'].includes(name) || !transient(error) || !host.connected) throw error;
      message(`${label}: Epicor is slow to answer, trying again (attempt ${attempt + 1})…`);
      await sleep(watcherTiming.retryDelay({ error, failures: attempt }));
    }
  }
}
const mb = n => n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
// The upload's own steps in plain words. Ferry reports its phase; anything not named here reads as uploading.
const uploadSteps = {
  preparing: 'Preparing the upload', hashing: 'Checking the file', transferring: 'Uploading',
  publishing: 'Saving the upload', verifying: 'Checking the saved upload', complete: 'Uploaded'
};
// Ferry owns transfer progress, hashing and resume. Inlay consumes its verified file location.
async function upload(blob, fileName, label, remember) {
  const requestId=crypto.randomUUID();
  message(label);progress(null,uploadSteps.preparing);
  const client=createHostedPackageClient(globalThis.inlay.epicor);
  const controller=new AbortController();
  cancellable(()=>controller.abort());
  // The bar only moves forward: once bytes have moved it keeps the furthest share through the later steps
  // (saving and checking report other counters), and shows full when Ferry says the upload is complete.
  let furthest=0;
  try {
    return await uploadPackageBlob(client.ferry,{blob,fileName:requestId+'-'+fileName,requestId,remember,signal:controller.signal,
      onProgress:value=>{
        const transferred=value.acceptedBytes??value.verifiedBytes??0;
        if(value.phase==='transferring'&&blob.size)furthest=Math.max(furthest,Math.min(1,transferred/blob.size));
        if(value.phase==='complete')furthest=1;
        const step=uploadSteps[value.phase]??uploadSteps.transferring;
        progress(furthest>0?furthest:null,value.phase==='transferring'?`${step}: ${mb(Math.min(transferred,blob.size))} of ${mb(blob.size)}`:step);
        if(value.phase==='publishing'||value.phase==='verifying')cancellable(null);
      }});
  } catch(error) {
    // A cancel keeps its own "Canceled." text, which task() and the activity panel recognise. Any other failure
    // may have left part of the transfer on the server; Package recovery checks it, offered beside the message.
    if(!/^Cancell?ed\.$/.test(error.message)){
      error.message=
        `The upload did not finish: ${error.message} Nothing was installed. Package recovery can check what reached the server (request ${requestId}) before you try again.`;
      error.nextStep={label:'Open Package recovery',run:showPackageRecovery};
    }
    throw error;
  } finally {client.close();cancellable(null);}
}
// Server phases are not measurable percentages. Keep the clock live between polling responses.
const watcherTiming = createWatcherTiming();
// subject names the app, kind and version when the job record does not yet (an install learns its app
// from the package). While a job is queued or running, its app's Last change shows it, from the
// snapshots this watcher already reads; nothing extra is read.
async function watch(jobId, label, subject = {}) {
  activity.add('Watching the server operation', 'info', jobId);
  if (!host.connected) { activity.observation({state:'paused',reason:'disconnected',jobId}); return {outcome:'observation-paused',jobId}; }
  message(label); progress(null, 'Reading recorded operation');
  const owner=ownerContext();
  const watcher=createJobWatcher({jobId,read:(id,signal)=>host.services.call('app.job.status',{jobId:id},{timeoutMs:null,signal}),context:ownerContext,
    ...watcherTiming,onSnapshot:(job,midpoint)=>{
      activity.job(job,midpoint);
      progress(null,plainStep(job.step)||'Waiting for the Epicor Task Agent');
      showWatched(job,subject);
    },
    onHealth:value=>{activity.observation(value);message(value.state==='retrying'?'Epicor did not answer; still watching the same operation…':label);}});
  activeWatcher={owner,watcher};
  cancelAction=()=>watcher.stop();const control=$('cancel');control.hidden=false;control.disabled=false;control.textContent='Stop watching';
  try {
    const outcome=await watcher.run();
    if(ownerContext()!==owner)return outcome;
    // A job that ended without success records its outcome in the registry too, which changes the
    // registry hash: read the catalog again, or the next change would be refused as stale and Last
    // change would stay behind. Callers refresh after success themselves.
    if(['failed','interrupted'].includes(outcome.job?.status)){watchedChange=null;try{await refresh();}catch{/* the failure message below still shows */}}
    // The same summary as the activity panel, so a page that picked the operation up after a reload or from another
    // tab still says what it did (an activation's counts, and that open sessions keep the old version).
    if(outcome.outcome==='done'){progress(1,'Done');message(jobSummary(outcome.job),scheduleAttention(outcome.job).length>0);return outcome;}
    progress(false);
    if(outcome.outcome==='failed')message(outcome.job.message||'The recorded server operation failed. Review its failed step and partial components.',true);
    else {
      // The next step sits beside the message as a button, so nobody has to find it in Operations.
      const reviewNeeded=outcome.outcome==='review-needed';
      const notice=reviewNeeded
        ?'This operation stopped reporting progress, so Inlay cannot tell whether it finished. Review what happened before starting another change.'
        :`${outcome.outcome==='stopped'?'Stopped watching':'Watching paused'}. The operation keeps running on the server, and this list may be out of date until it ends.`;
      if(reviewNeeded)
        activity.observation({state:outcome.outcome,jobId,lastObservedAt:outcome.lastObservedAt,message:notice});
      else activity.detach(notice,jobId);
      message(
        notice,
        false,
        reviewNeeded
          ?{label:'Review what happened',run:()=>reviewInterruptedJob(jobId)}
          :{label:'Resume watching',run:async()=>{
            activity.start('Watching the operation');
            await watch(jobId,label,subject);
          }}
      );
    }
    return outcome;
  } finally {if(activeWatcher?.watcher===watcher)activeWatcher=null;cancellable(null);if(watchedChange?.jobId===jobId){watchedChange=null;showChanges();}}
}
function showWatched(job,subject) {
  const appId=job.appId||job.result?.appId||subject.appId;
  if(!appId||!['queued','running'].includes(job.status)){if(watchedChange?.jobId===job.id){watchedChange=null;showChanges();}return;}
  watchedChange={
    appId,
    jobId:job.id,
    kind:job.kind||subject.kind,
    revision:job.revision||job.result?.revision||subject.revision||'',
    status:job.status,
    time:Date.parse(job.startedAt||job.at)||Date.now()
  };
  showChanges();
}
// options.review: show the review even when nothing in it needs confirming (Review update always shows it).
async function activate(appId, revision, reportPolicy, options = {}) {
  let app = catalog.apps.find(app => app.appId === appId);
  // Activating a disabled app's active version is how Enable works.
  const enabling = app && !app.enabled && app.active === revision;
  if (!reportPolicy
    && await followRunningInstead({
      label: `${enabling ? 'Enable' : 'Activate'} ${versionText(revision)} now`, run: () => activate(appId, revision, undefined, options)
    }))
    return;
  // Review update starts with a review that may end in Cancel, so it is not called an activation until confirmed.
  activity.start(`${options.review ? 'Reviewing an update of' : enabling ? 'Enabling' : 'Activating'} ${app?.name || appId} · ${versionText(revision)}`);
  activity.add('Checking the package and its components before activation');
  message('Checking activation effects…'); progress(null, 'Checking the package and its components');
  // menuPlacement: the folders chosen in the review for the menu items this activation creates ("Where should this
  // appear?"). A new choice reviews again, because the folder is part of the reviewed plan.
  const menuPlacement = options.menuPlacement && Object.keys(options.menuPlacement).length ? options.menuPlacement : null;
  const plan = await host.services.call('app.activate.preview', { appId, revision, ...(reportPolicy ? {reportPolicy} : {}), ...(menuPlacement ? {menuPlacement} : {}) });
  // The review comes from the server's current state. When it names another active version than this page's
  // list (an operation finished after this page stopped watching it), read the list again so both agree.
  if (app && (plan.previousRevision ?? app.active ?? '') !== (app.active ?? '')) {
    try {
      await refresh();
      app = catalog.apps.find(item => item.appId === appId) ?? app;
    } catch {}
  }
  // Every rollback is reviewed and confirmed, even one that changes no Kinetic component (server/execute.cs mirrors it).
  const needsReview = isRollback(plan, app)
    || plan.canApply === false
    || plan.resourceImpact?.length
    || plan.components?.some(group => group.bindings?.length)
    || plan.schedules.length
    || plan.previousSchedules.length
    || plan.bpm?.length
    || plan.previousBpm?.length
    || plan.menus?.length
    || plan.previousMenus?.length;
  const review = needsReview || options.review ? await confirmScheduleActivation(plan, app) : true;
  if (review === 'preserve-unchanged' || review === 'verify') return activate(appId, revision, review, options);
  if (review?.menuPlacement) return activate(appId, revision, plan.reportPolicy ?? reportPolicy, { ...options, menuPlacement: review.menuPlacement });
  if (!review) {
    progress(false);
    activity.add('Activation canceled.');
    activity.finish('No activation was submitted.');
    message('Activation canceled.');
    return;
  }
  activity.add(app?.enabled
    ? `Current active version: ${versionText(app.active)}. The switch happens after the components are checked.`
    : 'The app is disabled now. It is turned on after the components are checked.');
  message('Activating on the server…'); progress(null, 'Queueing');
  const queued = await steady(
    'app.activate',
    {
      appId,
      revision,
      expectedHash: plan.registryHash,
      planHash: plan.planHash,
      ...(plan.reportPolicy ? {reportPolicy:plan.reportPolicy} : {}),
      ...(plan.menuPlacement ? {menuPlacement:plan.menuPlacement} : {}),
      confirm: needsReview ? appId : undefined
    },
    'Activating on the server'
  );
  let outcome;
  try {
    outcome = await watch(queued.jobId, 'Activating on the server…', { appId, kind: 'activate', revision });
    if(outcome.outcome!=='done')return;
  } catch (error) {
    await refresh();
    throw error;
  } finally {
    progress(false);
  }
  if (!outcome.job.result?.activation?.id) {
    await refresh();
    // An older server reports no activation identity, so the page cannot confirm which version users now get.
    const unverified = 'Inlay could not confirm which version users get when they open the app; check the version shown in the list.';
    if (scheduleAttention(outcome.job).length) message(`${scheduleAttentionText(outcome.job)} ${unverified}`, true);
    else message(`Version ${versionText(revision)} activated. ${unverified}`);
    return;
  }
  const owner = ownerContext(),
    observer = createActivationObserver({
      jobId: queued.jobId, appId, expected: outcome.job.result.activation, context: ownerContext,
    read: (id, signal) => host.services.call(
      'app.activation.selection',
      { appId: id, activationId: outcome.job.result.activation.id, sha256: outcome.job.result.activation.sha256 },
      { signal, timeoutMs: null }
    ),
    onState: () => message('Finishing activation: checking that users get the new version…') });
  activeWatcher = { owner, watcher: observer }; cancellable(() => observer.stop());
  let observation;
  try { observation = await observer.run(); } finally { if (activeWatcher?.watcher === observer) activeWatcher = null; cancellable(null); }
  if (ownerContext() !== owner) return;
  await refresh();
  if (observation.state === 'ready' && scheduleAttention(outcome.job).length) { message(scheduleAttentionText(outcome.job), true); return; }
  message(observation.state === 'ready'
    && enabling
    && !outcome.job.result.reportsPreservedWithoutRdlRead ? `${app.name} is enabled again on version ${versionText(revision)}. Users can open it now.`
    : observation.state === 'ready' ? (outcome.job.result.reportsPreservedWithoutRdlRead
      ? `Version ${versionText(revision)} activated, with the unchanged reports kept as they were. Their definitions in Kinetic were checked; their layouts were not checked again. Users who have the app open keep the old version until they reopen it.`
      : `Version ${versionText(revision)} activated. Users who have the app open keep the old version until they close and reopen it.`)
    : observation.state === 'superseded' ? `Version ${versionText(revision)} was activated, then another activation replaced it. Nothing was repeated.`
    : `Version ${versionText(revision)} was activated, but Inlay could not yet confirm that users get it. Do not activate it again; check again in a minute.`,
    false, ['ready', 'superseded'].includes(observation.state) ? null : { label: 'Check again', run: async () => {
      await refresh();
      const now = catalog.apps.find(item => item.appId === appId);
      message(now?.active === revision && now.enabled
        ? `Version ${versionText(revision)} is the active version. Users get it the next time they open the app.`
        : `The list shows version ${now?.active ? versionText(now.active) : 'none'} as active. Do not activate ${versionText(revision)} again until Operations shows the activation has ended.`);
    } });
}
async function repairVersion(app, revision) {
  if (await followRunningInstead({ label: `Repair ${versionText(revision)} now`, run: () => repairVersion(currentApp(app), revision) })) return;
  activity.start(`Repairing ${app.name} · ${versionText(revision)}`);
  activity.add('Checking the package and its components before repair');
  message('Checking repair effects…'); progress(null, 'Checking the package and its components');
  const plan = await host.services.call('app.repair.preview', {appId:app.appId, revision});
  if (!await confirmScheduleActivation(
    {...plan, schedules:[], previousSchedules:[], dependencies:[], previousDependencies:[], previousEffects:[]}, app
  )) {
    progress(false);
    activity.add('Repair canceled.');
    activity.finish('No repair was submitted.');
    message('Repair canceled.');
    return;
  }
  message('Repairing on the server…'); progress(null, 'Queueing');
  const queued = await steady(
    'app.repair',
    {appId:app.appId, revision, expectedHash:plan.registryHash, planHash:plan.planHash, confirm:app.appId},
    'Repairing on the server'
  );
  let repaired;
  try {
    repaired = await watch(queued.jobId, 'Repairing on the server…', { appId: app.appId, kind: 'repair', revision });
    if(repaired.outcome!=='done')return;
  } catch(error) {
    await refresh();
    throw error;
  } finally {
    progress(false);
  }
  await refresh();
  if (scheduleAttention(repaired.job).length) { message(scheduleAttentionText(repaired.job), true); return; }
  message('Version repaired. Active version and application enabled state preserved.');
}
// The review before Activate version, Enable and Repair version. It names the version being activated and the
// current one (and says when it is a rollback), lists each component's effect in plain words, and keeps the
// Kinetic IDs in a collapsed details area per group. The previous version's effects are grouped under that
// version; a component the new version uses too says it stays on rather than appearing as switched off.
function confirmScheduleActivation(plan, app) {
  return new Promise(resolve => {
    const box = document.createElement('dialog'); box.className = 'settings-dialog review-dialog'; const opener = returnFocus(box);
    const repairing = plan.operation === 'repair';
    const title = document.createElement('h2');
    title.id = 'schedule-review-title';
    title.textContent = repairing
      ? `Review repair of version ${versionText(plan.revision)}`
      : `Review activation of version ${versionText(plan.revision)}`;
    box.setAttribute('aria-labelledby', title.id);
    box.append(title);
    if (!repairing) for (const line of activationSummary(plan, app)) {
      const lead = document.createElement('p');
      lead.className = 'review-lead';
      lead.textContent = line;
      box.append(lead);
    }
    const note = document.createElement('p');
    note.textContent = plan.canApply === false
      ? 'Some components cannot be changed as they are. Resolve the items marked "Needs attention" below; nothing has been changed.'
      : 'Inlay checks each change again just before making it. The current version\'s menu items, BPM directives and schedules are switched off during the switch, unless the new version uses them too.';
    box.append(note);
    appendResourceImpact(box, plan.resourceImpact);
    if(repairing && plan.canApply !== false)
      note.textContent =
        `Repair creates this version's missing components and keeps the ones that check out. The active version (${plan.activeRevision ? versionText(plan.activeRevision) : 'none'}) stays ${plan.appEnabled ? 'enabled' : 'disabled'}. Menu items, BPM directives and schedules are switched off while the repair runs, then this version's are switched back on if it is the active version and the app is enabled. Saved values, and one-time tasks that already ran, are kept.`;
    // Kinetic IDs the selected version uses: a previous-version component among them stays on.
    const keep = new Set((plan.components ?? []).flatMap(group => componentPlanRows(group.bindings).map(row => row.nativeId)).filter(Boolean));
    // The app's menu item is named by its title and compared with whether it is shown now (catalog app.menus).
    const menuShown = new Map((app?.menus ?? []).filter(menu => typeof menu.shown === 'boolean').map(menu => [
      menu.entryId, app.enabled === false ? false : menu.shown
    ]));
    const menuTitles = new Map([...(plan.menus ?? []), ...(plan.previousMenus ?? [])].filter(menu => menu.id && menu.title).map(menu => [menu.id, menu.title]));
    for (const menu of app?.menus ?? []) if (menu.entryId && menu.title && !menuTitles.has(menu.entryId)) menuTitles.set(menu.entryId, menu.title);
    const previousGroups = plan.previousEffects ?? [];
    for(const group of [...(plan.components ?? []),...previousGroups]) {
      const previous = previousGroups.includes(group);
      const section=document.createElement('section');section.className='inspection-check';section.dataset.state=group.state==='blocked'?'attention':'verified';
      // The heading names the group only; each row says whether it is switched off or stays on, so a heading never
      // says "switched off" above items that stay on.
      const heading=document.createElement('h3');
      heading.textContent=(previous
        ? `Previous version ${plan.previousRevision}: ${plainGroupTitle(group.title).toLowerCase()}`
        : plainGroupTitle(group.title))+(group.state==='blocked'?' — Needs attention':'');
      section.append(heading);
      if(previous){
        const explain=document.createElement('p');
        explain.className='muted';
        explain.textContent=
          `These belong to version ${plan.previousRevision}. Each one the new version does not use is switched off.`;
        section.append(explain);
      }
      if(group.message){const message=document.createElement('p');message.textContent=plainServerText(group.message);section.append(message);}
      const rows=componentPlanRows(group.bindings, previous ? { keep, menuTitles } : { menuShown, menuTitles });
      for(const row of rows) { const item=document.createElement('p');item.textContent=`${row.label}: ${row.action}`;section.append(item); }
      if(rows.some(row=>row.nativeId)){
        const ids=document.createElement('details'),summary=document.createElement('summary'),list=document.createElement('ul');
        ids.className='review-ids';
        summary.textContent='Kinetic IDs and what is installed now';
        for(const row of rows.filter(row=>row.nativeId)){
          const li=document.createElement('li');
          li.textContent=`${row.label}: ${row.nativeId} (now ${row.current})`;
          list.append(li);
        }
        ids.append(summary,list);section.append(ids);
      }
      box.append(section);
    }
    for (const [label, schedules, dependencies, previous] of [
      ['Scheduled Functions in this version', plan.schedules, plan.dependencies, false],
      [`Previous version ${plan.previousRevision}: scheduled Functions`, plan.previousSchedules, plan.previousDependencies, true]
    ]) {
      if (!schedules.length) continue;
      const heading = document.createElement('h3'); heading.textContent = label; box.append(heading);
      for (const schedule of schedules) {
        const details = document.createElement('dl'); details.className = 'schedule-review';
        for (const [name, value] of scheduleReviewRows(schedule, dependencies, previous && plan.previousRevision !== plan.revision)) {
          const term = document.createElement('dt'), description = document.createElement('dd');
          term.textContent = name;
          description.textContent = value;
          details.append(term, description);
        }
        box.append(details);
      }
      if (!schedules.length) { const empty = document.createElement('p'); empty.textContent = 'No schedules'; box.append(empty); }
    }
    for (const [label, directives, previous] of [['BPM directives in this version', plan.bpm ?? [], false], [
      `Previous version ${plan.previousRevision}: BPM directives`, plan.previousBpm ?? [], true
    ]]) {
      if (!directives.length) continue;
      const heading = document.createElement('h3'); heading.textContent = label; box.append(heading);
      if (!previous) {
        const preparation = document.createElement('p');
        preparation.textContent =
          'When it creates directives, activation prepares the Kinetic BPM records for the methods or tables they use, which already exist. Kinetic shares these records, and they stay after the app is deleted. No database tables or columns are created.';
        box.append(preparation);
      }
      for (const directive of directives) {
        const details = document.createElement('dl'); details.className = 'schedule-review';
        const rows = [
          ['Directive', directive.id],
          ['Source', directive.source === 'BO' ? 'Method directive' : 'Data directive'],
          ['Method / table', directive.method],
          ['Phase', directive.phase],
          ['Scope', ({company:'Current company',tenant:'All companies in this tenant',global:'All tenants'})[directive.scope]],
          ['Execution order', directive.order],
          [
            'After activation',
            previous && plan.previousRevision !== plan.revision
              ? ((plan.bpm ?? []).some(item => item.id === directive.id)
                ? 'Stays on: the new version uses it too'
                : 'Switched off with the previous version')
              : directive.enabled
              ? 'Enabled'
              : 'Disabled'
          ]
        ];
        for (const [name, value] of rows) {
          const term = document.createElement('dt'), description = document.createElement('dd');
          term.textContent = name;
          description.textContent = value;
          details.append(term, description);
        }
        box.append(details);
      }
    }
    for (const [label, menus, previous] of [['Menu items in this version',plan.menus??[],false],[
      `Previous version ${plan.previousRevision}: menu items`,plan.previousMenus??[],true
    ]]) {
      if(!menus.length)continue;
      const heading=document.createElement('h3');heading.textContent=label;box.append(heading);
      for(const menu of menus){
        const details=document.createElement('dl');details.className='schedule-review';
        for(const [name,value] of menuReviewRows(menu,plan,previous)){
          const term=document.createElement('dt'),description=document.createElement('dd');
          term.textContent=name;
          description.textContent=value;
          details.append(term,description);
        }
        box.append(details);
        const ids=document.createElement('details'),summary=document.createElement('summary'),list=document.createElement('ul');
        ids.className='review-ids';
        summary.textContent='Kinetic IDs';
        for(const [name,value] of menuReviewIds(menu,plan)){const li=document.createElement('li');li.textContent=`${name}: ${value}`;list.append(li);}
        ids.append(summary,list);box.append(ids);
      }
    }
    const label = document.createElement('label'); label.textContent = `Type ${plan.appId} to confirm`;
    const input = document.createElement('input'); input.autocomplete = 'off'; label.append(input);
    const actions = document.createElement('div'); actions.className = 'actions';
    const finish = value => { dismiss(box); resolve(value); };
    // "Where should this appear?": a menu item this activation creates starts in the Inlay folder, which only
    // administrators can open. Choosing another folder reviews the activation again with that folder.
    const placing = repairing || plan.canApply === false ? [] : newMenuEntries(plan, app);
    if (placing.length) {
      const heading = document.createElement('h3'); heading.textContent = 'Where should this appear?'; box.append(heading);
      const explain = document.createElement('p'); explain.className = 'muted';
      explain.textContent = 'New menu items start in the Inlay folder, which only administrators can open. Choose a folder your users can open to make the app available to them. You can move the item later under Manage versions, Menu.';
      box.append(explain);
      const choices = Object.fromEntries(placing.map(menu => [menu.id, plan.menuPlacement?.[menu.id] ?? ADMIN_FOLDER]));
      for (const menu of placing) {
        const field = document.createElement('label'); field.className = 'placement-field';
        field.append(document.createTextNode(`${menu.title} `));
        const select = document.createElement('select'); select.setAttribute('aria-label', `Folder for ${menu.title}`);
        const fill = folders => {
          select.replaceChildren(...placementOptions(folders, menu.parentMenu).map(option => {
            const element = document.createElement('option'); element.value = option.id; element.textContent = option.label; return element;
          }));
          if (![...select.options].some(option => option.value === choices[menu.id])) {
            const element = document.createElement('option'); element.value = choices[menu.id]; element.textContent = choices[menu.id]; select.append(element);
          }
          select.value = choices[menu.id];
        };
        fill([]);
        readMenuFolders().then(fill).catch(() => {});
        select.onchange = () => {
          choices[menu.id] = select.value;
          box.handBack = () => {};
          lastOpener = opener;
          finish({ menuPlacement: placementRequest(choices) });
        };
        field.append(select); box.append(field);
      }
    }
    // Preserving is offered only when a report is already installed (server/reports.cs "present"); a version
    // whose reports are all still to be created has nothing to preserve. A review already preserving keeps
    // its way back to full verification.
    const installedReport = (plan.components ?? []).filter(group => group.kind === 'report').some(group =>
      (group.bindings ?? []).some(binding => binding.kind === 'baq-report'
      && (binding.observedState === 'present' || binding.verification === 'retained-rdl')));
    if(!repairing && plan.previousRevision && (plan.reportPolicy === 'preserve-unchanged' || installedReport)) {
      const explanation=document.createElement('p');
      explanation.textContent=plan.reportPolicy==='preserve-unchanged'
        ?'This review keeps the installed reports as they are, because their files and query have not changed since they were last fully checked. Their layouts are not checked again.'
        :'If the reports have not changed since they were last fully checked, activation can keep them as they are and skip checking their layouts again.';
      box.append(explanation);
      const changePolicy=document.createElement('button');changePolicy.className='secondary';
      changePolicy.textContent=plan.reportPolicy==='preserve-unchanged'?'Review with full report verification':'Review preserving unchanged reports';
      // The next review opens straight away, so focus goes back to the opener only when that one closes.
      changePolicy.onclick=()=>{
        box.handBack=()=>{};
        lastOpener=opener;
        finish(plan.reportPolicy==='preserve-unchanged'?'verify':'preserve-unchanged');
      };
      actions.append(changePolicy);
    }
    const cancel = document.createElement('button');
    cancel.textContent = plan.canApply === false ? 'Close' : 'Cancel';
    cancel.className = 'secondary';
    cancel.onclick = () => finish(false);
    const confirm = document.createElement('button'); confirm.textContent = repairing ? 'Confirm repair' : 'Confirm activation'; confirm.disabled = true;
    input.oninput = () => { confirm.disabled = plan.canApply === false || input.value !== plan.appId; }; confirm.onclick = () => finish(true);
    submitOnEnter(input, confirm);
    box.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
    actions.append(cancel);
    if(plan.canApply !== false){
      actions.append(confirm);
      box.append(label);
    }
    box.append(actions);
    document.body.append(box);
    openAtTop(box, cancel);
  });
}
// Delete an app: type its ID to confirm, then a server job removes everything it installed (with progress).
// removeData: the whole-app review also removes the app's saved data (off by default; ticking it reviews again).
async function confirmDelete(card, app, revision, removeData = false) {
  document.querySelector('.confirm-delete')?.remove();
  if (await followRunningInstead({
    label: revision ? `Delete ${versionText(revision)} now` : `Delete ${displayName(app)} now`,
      run: () => confirmDelete(card, currentApp(app), revision, removeData)
  }))
    return;
  const service = revision ? 'app.version.delete' : 'app.delete';
  const plan = await host.services.call(`${service}.preview`, { appId: app.appId, ...(revision ? { revision } : { removeData }) });
  const box = document.createElement('dialog'); box.className = 'confirm-delete'; returnFocus(box);
  const target = revision ? `${app.name} version ${versionText(revision)}` : app.name;
  const title = document.createElement('h2'); title.id = 'delete-title'; title.textContent = `Delete ${target}?`; box.setAttribute('aria-labelledby', title.id);
  const note = document.createElement('p');
  note.textContent = revision
    ? `This deletes only version ${versionText(revision)} and its exclusive components. The app, other versions, shared components and saved data are kept. Review the exact items below. This cannot be undone from Inlay.`
    : `This deletes the app and all ${plan.versions.length} stored versions: ${versionListText(plan.versions)}. Review the exact items below. This cannot be undone from Inlay.`;
  box.append(title, note);
  appendResourceImpact(box, plan.resourceImpact);
  // One plain line per kind of item; the Kinetic IDs of both lists are in a collapsed details area.
  for (const [label, items] of [['Will be deleted', plan.resources], ['Will be kept', plan.retained]]) {
    const heading = document.createElement('h3'); heading.textContent = `${label} (${items.length})`; box.append(heading);
    const list = document.createElement('ul');
    for (const line of deleteItemLines(items)) { const li = document.createElement('li'); li.textContent = line; list.append(li); }
    if (!items.length) { const li = document.createElement('li'); li.textContent = 'None'; list.append(li); } box.append(list);
  }
  if (plan.resources.length || plan.retained.length) {
    const ids = document.createElement('details'), summary = document.createElement('summary'),
      list = document.createElement('ul');
    ids.className = 'review-ids';
    summary.textContent = 'Kinetic IDs';
    for (const [label, items] of [['Deleted', plan.resources], ['Kept', plan.retained]]) for (const line of deleteItemIds(items)) {
      const li = document.createElement('li');
      li.textContent = `${label} · ${line}`;
      list.append(li);
    }
    ids.append(summary, list); box.append(ids);
  }
  if (plan.resources.some(x => x.kind === 'report')) {
    const warning = document.createElement('p');
    warning.textContent =
      'The reports and their stored layouts are deleted from Kinetic. The report server (SSRS) keeps its own copy of each published report, which Kinetic gives Inlay no way to delete.';
    box.append(warning);
  }
  // Saved data stays unless the administrator ticks this; ticking or clearing it reviews again with the exact list.
  if (!revision) {
    const choice = document.createElement('label'); choice.className = 'remove-data';
    const tick = document.createElement('input'); tick.type = 'checkbox'; tick.checked = removeData;
    tick.onchange = () => { dismiss(box); task(() => confirmDelete(card, app, revision, tick.checked)); };
    choice.append(tick, ' Also remove this app\'s saved data');
    box.append(choice);
    if (removeData) {
      const lines = dataRemovalLines(plan.dataRemoval);
      const heading = document.createElement('h3'); heading.textContent = 'Saved data that will be removed'; box.append(heading);
      const list = document.createElement('ul');
      for (const line of lines.removed) {
        const li = document.createElement('li');
        li.textContent = line;
        list.append(li);
      }
      box.append(list);
      if (lines.references.length) {
        const refHeading = document.createElement('h3'); refHeading.textContent = 'Other apps that refer to this app'; box.append(refHeading);
        const refs = document.createElement('ul');
        for (const line of lines.references) {
          const li = document.createElement('li');
          li.textContent = line;
          refs.append(li);
        }
        box.append(refs);
      }
      if (lines.note) { const note = document.createElement('p'); note.textContent = lines.note; box.append(note); }
    }
  }
  const confirmText = removeData && !revision ? removeDataConfirmText(app.appId) : app.appId;
  const label = document.createElement('label'); label.textContent = `Type ${confirmText} to confirm`;
  const input = document.createElement('input'); input.autocomplete = 'off'; input.setAttribute('aria-label', label.textContent); label.append(input);
  // Delete for good stays disabled until the typed text matches, like Confirm activation; Enter then confirms
  // (submitOnEnter). The handler checks the text again, so a click that slips past the disabled state does nothing.
  const go = button('Delete for good', async () => {
    if (input.value !== confirmText) return;
    dismiss(box);
    activity.start(`Deleting ${target}`);
    message(`Deleting ${target}…`); progress(null, 'Queueing');
    const queued = await steady(
      service,
      { appId: app.appId, ...(revision ? { revision } : { removeData }), confirm: input.value, expectedHash: plan.registryHash, planHash: plan.planHash },
      `Deleting ${target}`
    );
    let outcome;
    try {
      outcome = await watch(queued.jobId, `Deleting ${target}…`, {
        appId: app.appId, kind: revision ? 'version.delete' : 'delete', revision: revision ?? ''
      });
      if (outcome.outcome !== 'done') return;
    } catch (error) {
      await refresh();
      throw error;
    } finally {
      progress(false);
    }
    await refresh(); message(`${target} was deleted.${dataRemovedText(outcome.job?.result)}`);
  });
  go.classList.add('danger'); go.disabled = true; input.oninput = () => { go.disabled = input.value !== confirmText; }; submitOnEnter(input, go);
  const cancel = document.createElement('button'); cancel.textContent = 'Cancel'; cancel.className = 'secondary'; cancel.onclick = () => dismiss(box);
  dismissOnEscape(box);
  const actions = document.createElement('div'); actions.className = 'actions'; actions.append(cancel, go);
  box.append(label, actions); document.body.append(box); openAtTop(box, cancel);
}
// The Cancel button beside the progress bar does whatever the current step says it can.
let cancelAction = null;
function cancellable(fn) { cancelAction = fn; const b = $('cancel'); b.hidden = !fn; b.disabled = false; b.textContent = 'Cancel'; }
$('cancel').onclick = () => { if (!cancelAction) return; $('cancel').disabled = true; $('cancel').textContent = 'Canceling…'; cancelAction(); };
// Progress bar: a fraction 0..1, null for "working, no percentage", false to hide.
function progress(value, text = '') {
  const box = $('progress'); box.hidden = value === false; if (value === false) return;
  box.classList.toggle('busy', value === null);
  const bar = box.querySelector('[role=progressbar]');
  if (value === null) bar.removeAttribute('aria-valuenow'); else bar.setAttribute('aria-valuenow', Math.round(value * 100));
  bar.setAttribute('aria-valuetext', text);
  box.querySelector('i').style.width = value === null ? '' : `${Math.round(value * 100)}%`;
  $('progressText').textContent = value === null ? text : `${Math.round(value * 100)}% · ${text}`;
}
// An explicit refresh also reads Last change again (another page or tool may have changed an app).
// A job this page stopped watching is also read once by its ID, so its panel ends even when the app's recorded
// last change does not name it; a failed read leaves the panel as it is.
$('refresh').onclick = () => task(async () => {
  changesKey = null; await refresh();
  const detached = activity.detachedJob;
  if (detached) try {
    const job = await host.services.call('app.job.status', { jobId: detached });
    activity.settle({ jobId: detached, status: job?.status });
  } catch {}
  message('Application list refreshed.');
});
// The chosen file's whole name and size under the file field, which shortens long names in the middle.
$('package').addEventListener('change', () => {
  const chosen = $('package-chosen');
  if (chosen) chosen.textContent = chosenFileText($('package').files?.[0]);
});
$('install').onsubmit = event => { event.preventDefault(); task(async () => {
  const file = $('package').files[0]; if (!file) throw Error('Choose an application ZIP');
  // A file that is not a ZIP is refused here, before anything is sent, so no server request can be pending.
  if (!await looksLikeZip(file)) throw Object.assign(Error(NOT_A_ZIP), { notSent: true });
  // The upload form keeps the chosen file, so "Upload now" submits it again once this task has ended.
  if (await followRunningInstead({ label: 'Upload now', run: async () => { setTimeout(() => $('install').requestSubmit?.()); } })) return;
  activity.start(`Uploading ${file.name}`);
  // Progress shows above the app list, which may be scrolled out of view beside a long installer; bring it in.
  // The status line is a live region, so the steps are announced either way; focus stays on the form.
  $('status').closest?.('.status-area')?.scrollIntoView?.({ block: 'nearest' });
  const client=createHostedPackageClient(globalThis.inlay.epicor);
  const inspectionId=crypto.randomUUID();
  const input={
    appId:$('appId').value,revision:$('revision').value,name:$('name').value||$('appId').value,
    entrypoint:$('entrypoint').value,accessMenu:$('accessMenu').value
  };
  const remember=async receipt=>{await recoveryStore.remember(inspectionId,{...receipt,installationInput:input});};
  try {
    const uploaded=await upload(file,file.name,`Uploading ${file.name}…`,remember);
    await installUploadedPackage(client,uploaded,input,inspectionId);
  } finally {client.close();}
}); };
// A package refused before any install job exists leaves its uploaded files unused: delete each one, then its
// recovery entry. A file that cannot be deleted stays listed in Package recovery (recovery.cleanupPending).
async function discardUnusedUpload(client,inspectionId,recovery,receipts,remember){
  const sources=new Map(receipts.filter(receipt=>receipt?.source?.location?.id).map(receipt=>[receipt.source.location.id,receipt]));
  for(const source of sources.values()){
    try{await deleteTemporarySource(client.ferry,source,async()=>{});}
    catch(cleanupError){
      recovery.cleanupPending=true;
      recovery.unusedSources=[...(recovery.unusedSources??[]),{
        ...source,cleanupPending:true,error:{message:cleanupError.message,code:cleanupError.code}
      }];
    }
  }
  if(recovery.cleanupPending)await remember(recovery);else await recoveryStore.remove(inspectionId);
}
async function installUploadedPackage(client,uploaded,input,inspectionId,original) {
  const remember=async receipt=>{receipt.installationInput=input;await recoveryStore.remember(inspectionId,receipt);};
  // One wording for this step in the activity list, the status line and the progress label.
  const checking='Opening and checking the package';
  activity.add(checking);message(`${checking}…`);progress(null,checking);
  let pkg;
  try {
    pkg=await inspectHostedPackage(client,uploaded,input,{remember,
      onProgress:value=>progress(
        null,
        value.phase==='inventory'
          ?`${checking}: ${value.entries} ${value.entries===1?'file':'files'} found`
          :value.phase==='opening'
          ?checking
          :`${checking}: reading its files`
      ),
        runningTarget:runningTarget()});
  } catch(error) {
    // A package built for another Epicor version, or one that pins its own build of a shared component, is refused
    // before any install job exists, so the outcome is final: nothing was installed. The upload is then unused;
    // delete it and its recovery entry. Any other failure, or one whose Ferry step is unresolved, keeps everything
    // for Package recovery.
    if(['PACKAGE_TARGET_MISMATCH','SHARED_COMPONENT_PINNED'].includes(error.code)&&!error.recovery?.operationUnresolved&&!error.recovery?.publicationUncertain){
      const recovery=error.recovery??{};
      await discardUnusedUpload(client,inspectionId,recovery,[original,uploaded],remember);
      error.refused=true;error.cleanupPending=recovery.cleanupPending===true;
    }
    throw error;
  }
  if(original&&original.source.location.id!==uploaded.source.location.id){pkg.original=original;pkg.recovery.original=original;pkg.normalized=true;}
  activity.add(`Package validated - ${pkg.metadata.name} - ${versionText(pkg.manifest.revision)}`,'complete');
  const payload={
    source:pkg.uploaded.source,
    sha256:pkg.uploaded.sha256,
    byteLength:pkg.uploaded.byteLength,
    expectedHash:catalog.hash,
    accessMenu:input.accessMenu||pkg.metadata.accessMenu
  };
  if(pkg.normalized){payload.originalSource=pkg.original.source;payload.originalSha256=pkg.original.sha256;payload.originalByteLength=pkg.original.byteLength;}
  activity.add('Requesting server validation and storage'); progress(null, 'Queueing');
  pkg.recovery.manifest={appId:pkg.manifest.appId,revision:pkg.manifest.revision};
  pkg.recovery.nativeOperation={phase:'queueing',payload};await remember(pkg.recovery);
  let queued;
  try { queued = await steady('app.install', payload, 'Verifying on the server'); }
  catch(error) {
    // "Registry changed. Refresh first." is the server's refusal before any job exists: nothing was stored, and a
    // retry uploads the file again, so this upload is unused. Delete it now, as for a package built for another version.
    if(isStaleRegistry(error)){
      await discardUnusedUpload(client,inspectionId,pkg.recovery,[pkg.original,pkg.uploaded],remember);
      error.cleanupPending=pkg.recovery.cleanupPending===true;
    }
    throw error;
  }
  pkg.recovery.nativeOperation={phase:'queued',jobId:queued.jobId,payload};await remember(pkg.recovery);
  const observed = queued.status === 'queued'
    ? await watch(queued.jobId, 'Verifying and storing on the server…', {
      appId: pkg.manifest.appId, kind: 'install', revision: pkg.manifest.revision
    })
    : {outcome:'done',job:{result:queued}};
  if(observed.outcome!=='done'){
    pkg.recovery.nativeOperation={phase:observed.outcome,jobId:queued.jobId,payload,lastJob:observed.job};
    await remember(pkg.recovery);
    return;
  }
  const result=observed.job.result;
  if(observed.job.cleanupPending||result?.cleanupPending){pkg.recovery.cleanupPending=true;pkg.recovery.nativeJob=observed.job;}
  pkg.recovery.nativeOperation={phase:'completed',jobId:queued.jobId,result,payload};await remember(pkg.recovery);
  if(result.status==='unchanged'){
    const sources=new Map([pkg.original,pkg.uploaded].filter(Boolean).map(receipt=>[receipt.source.location.id,receipt]));
    for(const source of sources.values()){
      const inspected=await host.services.call('app.package.source.inspect',{
        source:source.source,sha256:source.sha256,byteLength:source.byteLength,completedJobId:queued.jobId
      });
      if(!inspected.canDelete)continue;
      const retainUnused=async receipt=>{
        pkg.recovery.unusedSources??=[];
        const at=pkg.recovery.unusedSources.findIndex(r=>r.source.location.id===receipt.source.location.id);
        if(at<0)pkg.recovery.unusedSources.push(receipt);
        else pkg.recovery.unusedSources[at]=receipt;
        await remember(pkg.recovery);
      };
      try{await deleteTemporarySource(client.ferry,source,retainUnused);}
      catch(error){pkg.recovery.cleanupPending=true;await retainUnused({...source,cleanupPending:true,error:{message:error.message,code:error.code}});}
    }
  }
  const appId=result?.appId||pkg.manifest.appId, revision=result?.revision||pkg.manifest.revision;
  // The uploaded version is chosen in its card, with Manage versions open, so Activate version applies to it.
  selectVersion(appId,revision);
  await refresh(); progress(false);
  if(!pkg.recovery.cleanupPending)await recoveryStore.remove(inspectionId);
  const summary = (result.status === 'unchanged' ? `Version ${versionText(revision)} is already stored; nothing new was uploaded.` : `Version ${versionText(revision)} is uploaded and checked. Activate it to install its components and turn it on.` + packageTargetNote(pkg.manifest)) + manifestWarningText(result);
  // A leftover temporary file does not stop the next step (activating), so that stays the offered action.
  const completion = pkg.recovery.cleanupPending ? summary + ' A temporary upload file could not be removed yet; Package recovery removes it later.' : summary;
  activity.finish(completion);
  message(
    completion,
    false,
    activateOffer(appId, revision)
      ?? (pkg.recovery.cleanupPending ? { label: 'Open Package recovery', run: showPackageRecovery } : null)
  );
}
// Preselects a version in an app's card and opens its Manage versions, for the next render.
function selectVersion(appId, revision) {
  if (appId && revision) cardViews.set(appId, { ...cardViews.get(appId), version: revision, open: true });
}
// "Activate this version" beside the status line, unless that version is already active and on.
function activateOffer(appId, revision) {
  const app = catalog?.apps?.find(item => item.appId === appId);
  if (!catalog?.admin || !app?.versions?.includes(revision) || (app.active === revision && app.enabled) || app.deletionPending) return null;
  return { label: 'Activate this version', run: () => activate(appId, revision) };
}
// Full page: hide the Kinetic title bar and its extras (Inlay's shell restores them when the view closes).
const fullPage = () => host.shell?.configure({
  titleBar: { visible: false }, overflowMenu: { visible: false }, environmentInfo: { visible: false }
}).catch(() => {});
// Operations already running (started in another tab, another browser, or before this page was reloaded).
// The server runs one operation at a time: queueJob refuses a new job while any job is queued or running
// (server/execute.cs requireNoUnfinished), and puts each new job first in the journal. So only the newest
// journal entry can still be unfinished, and reading one entry is enough. Only administrators can read
// the journal, and only they start operations.
async function unfinishedJob() {
  if (!catalog?.admin || !host.connected) return null;
  try {
    const page = await host.services.call('app.jobs', { pageSize: 1 });
    const job = page?.jobs?.[0];
    return job && ['queued', 'running'].includes(job.status) ? job : null;
  } catch { return null; } // Unreadable journal: the server still refuses a second job when it is queued.
}
// Shows a running operation in progress (activity panel, status line, and its app's card), follows it until it
// ends, then reads the list again, so a version an upload stored, or an activation's result, appears.
async function followRunning(job, refused = false, retry = null) {
  const title = jobTitle(job, catalog?.apps ?? []);
  activity.start(`In progress: ${title}`);
  const started = job.by ? `, started by ${job.by}` : '';
  const label =
    `${refused ? 'Another operation is in progress, so nothing new was started. ' : ''}${title} is in progress${started}. This page follows it and refreshes the list when it ends.`;
  const outcome = await watch(job.id, label, { appId: job.appId || job.result?.appId, kind: job.kind, revision: job.revision || job.result?.revision || '' });
  if (outcome.outcome !== 'done') return outcome;
  const appId = outcome.job?.appId || outcome.job?.result?.appId, revision = outcome.job?.revision || outcome.job?.result?.revision;
  if (job.kind === 'install') selectVersion(appId, revision);
  await refresh();
  // An upload started from a page that was reloaded leaves its record in Package recovery; say so.
  let retained = false;
  if (job.kind === 'install') try {
    retained = (await recoveryStore?.list?.({ legacyScopes: [JSON.stringify([catalog.company, catalog.user])] }) ?? []).some(
      record => record.receipt?.nativeOperation?.jobId === job.id
    );
  } catch {}
  // The operation's own summary (an activation's counts, and that open sessions keep the old version) comes first.
  // refused: the person's own click was not started because this operation was running; it is offered again
  // beside the message (retry), so they do not have to find the button again.
  const done =
    `${jobSummary(outcome.job)} The list is up to date.${refused ? ' Your change was not started; start it now.' : ''}${retained ? ' This browser still holds the upload\'s record; Package recovery closes it.' : ''}`;
  activity.finish(done);
  message(
    done,
    false,
    refused && retry ? retry : job.kind === 'install' ? activateOffer(appId, revision) ?? (retained
      ? { label: 'Open Package recovery', run: showPackageRecovery }
      : null) : null
  );
  return outcome;
}
// Before a review opens or an upload starts: when an operation is already running, follow it instead and
// open nothing, so no review shows a state that is about to change. Answers true when it did.
// The app as the list shows it now: a retry offered after another operation ended uses the refreshed record.
function currentApp(app) {
  const now = catalog?.apps?.find(item => item.appId === app.appId);
  if (!now) throw Error(`${displayName(app)} is no longer installed.`);
  return now;
}
// retry: { label, run } that starts the person's change again once the running operation has ended.
async function followRunningInstead(retry = null) {
  const job = await unfinishedJob(); if (!job) return false;
  await followRunning(job, true, retry); return true;
}
// Another tab may start an operation while this one sits in the background: look again when the page comes
// back into view, unless this page is busy (it is then already following its own operation).
const lookForRunning = () => {
  if (busy || !catalog?.admin || document.hidden) return;
  unfinishedJob().then(job => { if (job && !busy) task(() => followRunning(job)); });
};
window.addEventListener('focus', lookForRunning);
document.addEventListener?.('visibilitychange', lookForRunning);
// On load: read the list, then pick up an operation that is still running.
const start = () => task(async () => { await refresh(); message('Ready.'); const job = await unfinishedJob(); if (job) await followRunning(job); });
host.onStatus(status => {
  if (status.type === 'connected') fullPage();
  if (status.type === 'connected') start();
  // Every action needs the connection, so they are disabled; Help, About and the theme switch need none. Reload
  // page, beside the message, is the way back.
  if (status.type === 'disconnected') {
    document.querySelectorAll('button:not(#inlay-help):not(#about-inlay):not(#theme-toggle)').forEach(b => { b.disabled = true; });
    message(
      'Inlay lost its connection to Kinetic. Reload the page to reconnect.',
      true,
      { label: 'Reload page', run: async () => { window.location.reload(); } }
    );
  }
});
if (host.connected) { fullPage(); start(); }

// Who uses a resource: consumers that name it as a package, and apps whose extension points it joins.
// A point joined at a different version than the app offers is not used, so it says so instead of "Extends".
// Catalogs from before extensionPointVersions carry names only; those are shown without a version check.
function resourceUsage(resource, applications) {
  const names = new Map(applications.map(app => [app.appId, app.name]));
  const users = [...new Set((resource.resourceImpact ?? []).filter(ref => ref.effect !== 'rollback-reference').map(ref =>
    names.get(ref.consumerAppId) ?? ref.consumerAppId))];
  const joined = resource.extensionPointVersions ?? Object.fromEntries((resource.extensionPoints ?? []).map(point => [point, undefined]));
  const extended = new Map(), notes = [];
  for (const [point, version] of Object.entries(joined)) {
    const offering = applications.filter(app => (app.extensionPoints ?? []).includes(point));
    if (!offering.length) notes.push(`Joins ${point}, which no installed application offers`);
    for (const app of offering) {
      const offered = app.extensionPointVersions?.[point];
      if (version === undefined || offered === undefined || offered === version) extended.set(app.name, [...(extended.get(app.name) ?? []), point]);
      else notes.push(`Not used by ${app.name}: it offers ${point} version ${offered}, this package joins version ${version}`);
    }
  }
  const extendsText = [...extended].map(([name, points]) => `${name} (${points.join(', ')})`);
  // Apps can also load a shared resource while they run without declaring it, so "none declares it" is not "unused".
  return [
    users.length ? 'Used by ' + users.join(', ') : '',
    extendsText.length ? 'Extends ' + extendsText.join(', ') : '',
    ...notes
  ].filter(Boolean).join(' · ') || 'No installed application declares it as a dependency';
}
function appendResourceImpact(parent, impact = []) {
  if (!impact.length) return;
  const details = document.createElement('details'), summary = document.createElement('summary');
  details.className = 'resource-references';
  summary.textContent = `Resource references (${impact.length})`; details.append(summary);
  const list = document.createElement('ul');
  for (const ref of impact) {
    const item = document.createElement('li');
    const consequence = ref.operation === 'activate'
      ? (ref.availableAfterActivation === false
        ? 'Active selection will be unavailable because this revision is not a compatible resource.'
        : ref.effect === 'rollback-reference'
        ? 'Retained version active selection will use this revision if that consumer version is later activated.'
        : `${ref.effect === 'required-dependency' ? 'Required' : 'Optional'} active selection will use this revision on its next open; retained handles keep their acquired revision.`)
      : ref.effect === 'required-dependency'
        ? 'Required by the enabled consumer; protected from removal.'
        : ref.effect === 'optional-feature'
        ? 'Removing or disabling this resource makes the optional feature unavailable on its next open.'
        : 'Removing this resource prevents rollback to the retained consumer version.';
    item.textContent =
      `${ref.consumerAppId} ${ref.consumerRevision} · ${ref.alias} → ${ref.resourceAppId} ${ref.resourceRevision || '(active unavailable)'}: ${consequence}`;
    list.append(item);
  }
  details.append(list); parent.append(details);
}
// Applications > Menu: each stable menu entry of the app (catalog `menus`), with an edit dialog.
function menuSection(app) {
  const label = document.createElement('p'); label.className = 'group-label'; label.textContent = 'Menu';
  const parts = [label];
  // A menu switch that did not finish (lost reply, or a refusal that could not be reconciled)
  // blocks opening the app until it is reconciled from the native row. Reconcile only records
  // what it reads; it never repeats the change.
  if (app.entryTransition) {
    const pending = document.createElement('p'); pending.className = 'note menu-error';
    pending.textContent =
      `A change to menu entry ${app.entryTransition.entryId} did not finish. Reconcile reads the menu item and records what it finds; the app opens again afterwards.`;
    const actions = document.createElement('div'); actions.className = 'actions';
    actions.append(button('Reconcile menu', async () => {
      const outcome = await host.services.call('app.entry.reconcile', { appId: app.appId }, { timeoutMs: null });
      await refresh();
      message(outcome.status === 'applied' ? `${app.name}: the menu change had been applied and is now recorded.`
        : outcome.status === 'not-applied' ? `${app.name}: the menu change had not been applied. Nothing changed; you can try again.`
          : outcome.status === 'drift'
            ? `${app.name}: the menu item was changed outside Inlay. Inspect it before continuing.`
            : `${app.name}: nothing to reconcile.`,
            outcome.status === 'drift');
    }, true));
    parts.push(pending, actions);
  }
  for (const menu of app.menus ?? []) {
    const line = document.createElement('p'); line.className = 'note menu-summary';
    line.textContent = menuSummary(menu) + (menu.declared ? '' : ' · not in the active version');
    parts.push(line);
    if (menu.declared && app.enabled && !app.deletionPending && !app.entryTransition) {
      const actions = document.createElement('div'); actions.className = 'actions';
      const edit = button(app.menus.length === 1 ? 'Edit menu' : `Edit menu ${menu.entryId}`, () => editMenu(app, menu), true);
      edit.setAttribute('aria-label', `Edit the Kinetic menu item of ${app.name}${app.menus.length === 1 ? '' : ' ' + menu.entryId}`);
      actions.append(edit); parts.push(actions);
    }
  }
  if (!app.enabled) {
    const hint = document.createElement('p');
    hint.className = 'note';
    hint.textContent = app.active ? 'Enable the app to change its menu item.' : 'Activate a version to change the menu item.';
    parts.push(hint);
  }
  return parts;
}
// Folders come from the administrator's own Kinetic session. Any failure leaves a plain text field.
async function readMenuFolders() {
  if (!host.capabilities.services?.includes('app.epicor.post')) throw Error('this page cannot read Kinetic menus');
  return folderRows(await host.services.call('app.epicor.post', folderRequest));
}
async function editMenu(app, menu) {
  // One operation identity for this dialog's preview and apply; the server stores it as the change's receipt.
  const operationId = crypto.randomUUID();
  if (await followRunningInstead({ label: 'Edit menu now', run: () => editMenu(currentApp(app), menu) })) return;
  const settings = menu.settings ?? {}, packaged = menu.package ?? {};
  const dialog = document.createElement('dialog'); dialog.className = 'settings-dialog menu-dialog'; returnFocus(dialog);
  const heading = document.createElement('h2'); heading.textContent = `${app.name} menu item`;
  const note = document.createElement('p'); note.className = 'muted';
  note.textContent =
    'Changes apply now to this app\'s Epicor Kinetic menu item and stay when you activate later versions. Users see the change in the Kinetic menu after they sign out of Kinetic and sign in again. A field with "No override" ticked follows the app\'s package. For folder and order, an item with no override stays where it is; clearing an override moves it back to the package\'s place.';
  const failure = document.createElement('p'); failure.className = 'menu-error'; failure.setAttribute('role', 'alert'); failure.hidden = true;
  const review = document.createElement('div'); review.className = 'menu-review'; review.hidden = true;
  let reviewed = null;
  const stale = () => { reviewed = null; review.hidden = true; review.replaceChildren(); apply.hidden = true; };
  const controls = {}, form = document.createElement('div'); form.className = 'menu-fields';
  for (const field of MENU_FIELDS) {
    const row = document.createElement('fieldset'); row.className = 'menu-field';
    const legend = document.createElement('legend'); legend.textContent = menuFieldLabels[field]; row.append(legend);
    const current = settings[field] ?? packaged[field] ?? menu[field];
    let input, showCount = () => {};
    if (field === 'shown') {
      const label = document.createElement('label'); label.className = 'inline';
      input = document.createElement('input'); input.type = 'checkbox'; input.checked = Boolean(current);
      label.append(input, document.createTextNode(' Show this item in the menu')); row.append(label);
    } else {
      // The legend names the field visibly; the input carries the same name for assistive tech.
      // A visually hidden label would clip the input itself to 1 px.
      input = document.createElement('input'); input.type = field === 'order' ? 'number' : 'text';
      input.setAttribute('aria-label', menuFieldLabels[field]);
      if (field === 'order') { input.min = '0'; input.max = '2147483647'; input.step = '1'; }
      input.value = current === undefined || current === null ? '' : String(current); row.append(input);
      // The Name has the Kinetic limit (MENU_NAME_MAX, web/menu-settings.mjs). The field does not cut a longer
      // pasted name short without saying so: the note counts, turns into an error past the limit, and Review
      // change refuses it (menuSettingsRequest).
      if (field === 'title') {
        const count = document.createElement('p');
        count.className = 'note';
        count.id = `menu-name-count-${operationId}`;
        input.setAttribute('aria-describedby', count.id);
        count.setAttribute('aria-live', 'polite');
        showCount = () => {
          const over = !useDefault?.checked && input.value.trim().length > MENU_NAME_MAX;
          count.textContent = over
            ? `${menuNameCount(input.value.trim())}: too long. Kinetic allows at most ${MENU_NAME_MAX}; shorten it before you review the change.`
            : `${menuNameCount(input.value)}. Kinetic allows at most ${MENU_NAME_MAX}.`;
          count.className = over ? 'note field-error' : 'note'; input.setAttribute('aria-invalid', String(over));
        };
        input.addEventListener('input', () => showCount()); row.append(count);
      }
    }
    const defaultLabel = document.createElement('label'); defaultLabel.className = 'inline menu-default';
    const useDefault = document.createElement('input'); useDefault.type = 'checkbox'; useDefault.checked = settings[field] === undefined;
    // Folder and order: the package only placed the item when it was created; without an override
    // the item stays where it is. Clearing an override moves it back to the package's place.
    const place = field === 'parentMenu' || field === 'order';
    defaultLabel.append(
      useDefault, document.createTextNode(' ' + menuDefaultLabel(field, packaged[field], settings[field] !== undefined))
    );
    row.append(defaultLabel);
    const control = { input, useDefault, row };
    control.sync = () => {
      control.input.disabled = useDefault.checked;
      const fallback = place && settings[field] === undefined ? menu[field] : packaged[field];
      if (useDefault.checked) {
        if (field === 'shown') control.input.checked = Boolean(packaged.shown);
        else control.input.value = fallback === undefined || fallback === null ? '' : String(fallback);
      }
      showCount();
    };
    useDefault.onchange = () => { control.sync(); stale(); };
    row.addEventListener('input', stale); row.addEventListener('change', stale);
    controls[field] = control; control.sync(); form.append(row);
  }
  // The folder picker replaces the text field once Kinetic answers; the text field stays if it cannot.
  const folderNote = document.createElement('p');
  folderNote.className = 'note';
  folderNote.textContent = 'Loading folders…';
  controls.parentMenu.row.append(folderNote);
  readMenuFolders().then(folders => {
    const parent = controls.parentMenu, chosen = parent.input.value;
    const select = document.createElement('select'); select.setAttribute('aria-label', 'Folder');
    for (const folder of placeableFolders(folders)) {
      const option = document.createElement('option');
      option.value = folder.id;
      option.textContent = `${folder.title} (${folder.id})`;
      select.append(option);
    }
    for (const id of new Set([chosen, packaged.parentMenu].filter(Boolean))) if (!folders.some(folder => folder.id === id)) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = `${id} (not an enabled folder you can see)`;
      select.prepend(option);
    }
    select.value = chosen; parent.input.replaceWith(select); parent.input = select; parent.sync();
    folderNote.textContent = `${folders.length} ${folders.length === 1 ? 'folder' : 'folders'} from Kinetic.`;
  }).catch(error => { folderNote.textContent = `The folder list is unavailable (${error.message}). Enter the folder's menu ID.`; });
  const read = () => Object.fromEntries(MENU_FIELDS.map(field => [field, {
    useDefault: controls[field].useDefault.checked,
    value: field === 'shown' ? controls[field].input.checked : controls[field].input.value
  }]));
  // The page's task handler reads the app list again after a stale-list refusal; the dialog says so in the same words.
  const report = error => { failure.textContent = isStaleRegistry(error) ? STALE_REGISTRY_TEXT : error.message; failure.hidden = false; throw error; };
  const close = document.createElement('button'); close.className = 'secondary'; close.textContent = 'Close';
  // Close and Escape ask before discarding edits that were not applied, as the Loading screen does (web/unsaved.mjs).
  const initial = JSON.stringify(read());
  const requestClose = closeGuard({ unsaved: () => JSON.stringify(read()) !== initial, ask: () => askDiscard(dialog, 'Your changes to this menu item have not been applied. Discard them, or keep editing and select Review change, then Apply.'), close: () => dialog.close() });
  // Leaving Applications with these edits not applied asks first too.
  watchUnsaved({ dialog, unsaved: () => JSON.stringify(read()) !== initial, summary: 'Menu item changes not applied' });
  close.onclick = () => requestClose();
  dialog.addEventListener('cancel', event => { event.preventDefault(); requestClose(); });
  const preview = button('Review change', async () => {
    failure.hidden = true; stale();
    try {
      const requested = menuSettingsRequest(read(), settings);
      const plan = await host.services.call('app.menu.preview', { appId: app.appId, entryId: menu.entryId, settings: requested, operationId });
      const table = document.createElement('table'); table.className = 'menu-compare';
      const head = document.createElement('tr');
      for (const text of ['', 'Now', 'After']) {
        const cell = document.createElement('th');
        cell.textContent = text;
        cell.scope = 'col';
        head.append(cell);
      }
      table.append(head);
      for (const change of menuReviewChanges(plan)) {
        const tr = document.createElement('tr'); if (change.changed) tr.className = 'changed';
        const name = document.createElement('th'); name.scope = 'row'; name.textContent = change.label;
        const before = document.createElement('td'), after = document.createElement('td'); before.textContent = change.before; after.textContent = change.after;
        tr.append(name, before, after); table.append(tr);
      }
      const summary = document.createElement('p'); summary.className = 'note';
      summary.textContent = plan.changed ? 'Apply changes the menu item now. You can change it back here at any time.' : 'Nothing changes.';
      review.append(table, summary); review.hidden = false;
      if (plan.changed) { reviewed = { settings: requested, plan }; apply.hidden = false; }
      message('Menu change reviewed. Nothing applied yet.');
    } catch (error) { report(error); }
  }, true);
  const apply = button('Apply', async () => {
    if (!reviewed) return;
    try {
      await host.services.call('app.menu.apply', { appId: app.appId, entryId: menu.entryId, settings: reviewed.settings, expectedHash: reviewed.plan.expectedHash, planHash: reviewed.plan.planHash, operationId }, { timeoutMs: null });
    } catch (error) {
      // The server may have reconciled or kept a pending switch; show the card's current state.
      stale(); try { await refresh(); } catch {} report(error);
    }
    dialog.close();
    await refresh();
    activity.hide();
    message(`${app.name} menu item updated. Users see the change after they sign out of Kinetic and sign in again.`);
  });
  apply.hidden = true;
  const actions = document.createElement('div'); actions.className = 'actions'; actions.append(close, preview, apply);
  dialog.append(heading, note, form, failure, review, actions); dialog.onclose = () => dialog.remove(); document.body.append(dialog); dialog.showModal();
}
// Disable always asks first: users lose access at once. The typed app ID matches Activate, Repair and
// Delete. The server requires the typed ID and plan hash only when an optional feature of another app
// is affected; sending them in every case does not change what it checks.
async function disableApp(app) {
  if (await followRunningInstead({ label: `Disable ${displayName(app)} now`, run: () => disableApp(currentApp(app)) })) return;
  const plan = await host.services.call('app.disable.preview', { appId: app.appId });
  const box = document.createElement('dialog'); box.className = 'confirm-delete'; returnFocus(box);
  const title = document.createElement('h2');
  title.id = 'disable-title';
  title.textContent = `Disable ${app.name}?`;
  box.setAttribute('aria-labelledby', title.id);
  box.append(title);
  const note = document.createElement('p');
  note.textContent =
    `Users lose access to ${app.name} until it is enabled again. Its menu items, dashboards, scheduled Functions and BPM directives are turned off. Stored versions, components and saved data are kept. Enable turns the active version back on.`;
  box.append(note);
  appendResourceImpact(box, plan.resourceImpact);
  const label = document.createElement('label'); label.textContent = `Type ${app.appId} to confirm`;
  const input = document.createElement('input');
  input.autocomplete = 'off';
  input.setAttribute('aria-label', label.textContent);
  label.append(input);
  box.append(label);
  const actions = document.createElement('div'); actions.className = 'actions';
  const cancel = document.createElement('button');
  cancel.textContent = 'Cancel';
  cancel.className = 'secondary';
  cancel.onclick = () => {
    dismiss(box);
    message('Nothing changed.');
  };
  dismissOnEscape(box, () => message('Nothing changed.'));
  const apply = button('Disable for all users', async () => {
    if (input.value !== app.appId) return;
    dismiss(box);
    await host.services.call('app.disable', { appId: app.appId, expectedHash: plan.registryHash, planHash: plan.planHash, confirm: input.value });
    await refresh(); activity.hide(); message(`${app.name} is disabled. Stored versions and saved data are kept; use Enable to turn it back on.`);
  });
  apply.classList.add('danger');
  apply.disabled = true;
  input.oninput = () => { apply.disabled = input.value !== app.appId; };
  submitOnEnter(input, apply);
  actions.append(cancel, apply);
  box.append(actions);
  document.body.append(box);
  openAtTop(box, cancel);
}
// Enable re-activates the active version through the normal activation review, so the same checks,
// review and typed confirmation apply. There is no separate enable operation on the server.
function enableApp(app) {
  if (!app.active) throw Error('This app has no active version. Choose a version and use Activate version.');
  return activate(app.appId, app.active);
}
