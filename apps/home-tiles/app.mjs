import { encodeMessage, decodeMessage } from '../../src/contracts.mjs';
import { attachThemeSwitch } from '../../web/theme.mjs';
import { COLUMNS, keyOf, fit, place, add, freePlace, userLayout, groupAssignments, settleTabs, tabIdFloor } from './layout.mjs';
import { TYPES, COLORS, typeOf, readHome, fingerprint, homePageData, tabsOf, newGroup, newTile, nextTileId, nextTileSequence, renumber, boxOf, setBox,
  promote, demote, canPromote, canDemote, removeTab, moveTab, isInlayTile, isInlayGroup, firstTabOf } from './kinetic.mjs';
import { kineticServices, editTile, editTab, keepTabInside } from './kinetic-forms.mjs';
import { describeChange, ownChanges, alreadyBefore, pageToStore, readPerson, reservePersonRow, personState, personBlocked, appTabsOf } from './admin.mjs';
import { isRemoveKey, removeButton, removedMessage } from './remove-control.mjs';
import { makeBundle, readBundle, unmatched, menusOf, addBundle } from './bundle.mjs';
import { arrange, canArrange, createHistory, historyKey, arrowStep, stepped, limitsFor, createArrowRun } from './comforts.mjs';
import { faceOf, createFaces, loaderTemplate, listedLoader } from './faces.mjs';
import { pictureOf, bundlePage, planApps, groupPlaces } from './picture.mjs';

const $ = id => document.getElementById(id);
// The element with the focus inside this app. In Kinetic the app sits in a shadow root, and the document's active
// element is then only the element that holds that root.
const focused = () => $('editor').getRootNode().activeElement;
const make = (tag, properties = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
};
// A grid row is as tall as a column is wide, as on Home (docs/HOME-TILES.md, "How tiles look in the editor"). The
// grid's width sets --cell, so every box below is given in cells; cell() is the same length in pixels.
const CELL = 'var(--cell)';
const cell = () => $('grid').clientWidth / COLUMNS || 44;
const cells = n => `calc(${n} * ${CELL})`;
const PAGE = { homePageType: 'ERP', subType: 'kinetic', layoutId: 'Default' }; // The user's own Home page (save.cs).
const KINETIC = '#kinetic'; // The app of a Kinetic tile in this page's placements; its tile is the TileID.
let epicor, listing, tiles = [], selected = null, group = '', busy = false;
// Whose page the editor arranges: the signed-in user's own (group '' and person null), a
// security group's app tiles (group), or another person's Home page (person, for security managers). A person's page
// is written by Inlay (homelayout.write) and keeps a backup of the page it replaces. person: { id, read, apps, appTabs,
// highestTab, appsNote, blocked, history }, see admin.mjs readPerson.
let person = null;
// For security managers: the people (homelayout.users) and security groups the editor can arrange.
let users = [], groups = [], usersNote = '';
// The signed-in security manager's user ID (homelayout.users "me"; an older Inlay sends none), and on My Home page their
// own page with its changes, for History (loadMine).
let me = '', mine = null;
// For security managers: the layouts Kinetic offers people to pick (homelayout.layouts). A published layout is shown in the
// editor as a person's page is, read-only: person.layout names it ({ tenant, layout, description, code, system, allowed }).
let layouts = [], layoutsNote = '';
const isLayout = () => !!person?.layout;
// The user's Home page as Kinetic holds it, without Inlay's rows. loaded: its stored rows when this page read them.
let home = null, loaded = '', readOnly = false, current = null, services = null;
// The tabs of the page as Kinetic stored it when this page last read it, and the first tab as this page read it: stored,
// or the Home tab this page added to an empty page (Home draws a tile with no tab first there too).
let storedTabs = new Set(), readFirst = null;
// Kinetic did not answer whether the page can be changed, so its Kinetic tiles are treated as read-only.
let readOnlyUnknown = false, readOnlyReason = '';
// Unsaved changes to the user's Inlay tiles, and to the Kinetic rows.
let inlayChanged = false, kineticChanged = false;
// Undo and Redo: the page after each change since it was read (comforts.mjs).
const steps = createHistory();
// The leave question's counters: generation counts changes in the editor, for the question Inlay asks before the page is
// left; discarded is the generation the person chose to leave behind.
let generation = 0, discarded = -1;
// What is stored, as text: the Inlay tiles and the Kinetic rows. Unsaved changes are what differs from these, so a step
// that changed nothing, or undoing back, offers no Save. A save that stored the Inlay tiles but not the rest moves only
// the first.
let savedTiles = null, savedKinetic = null;
const kineticText = () => JSON.stringify([home?.HomeTileGroup ?? null, home?.HomeTile ?? null]);

async function call(operation, payload = {}) {
  const id = crypto.randomUUID();
  const { oResponse } = await epicor.functions.call('Inlay', 'Execute', { iRequest: encodeMessage({ id, generation: 'home-tiles', operation, payload }) });
  const answer = decodeMessage(oResponse);
  if (answer.id !== id) throw Error('Inlay answered another request.');
  if (answer.error) throw Error(answer.error.message);
  return answer.result;
}
const readStored = () => epicor.bo.call('Ice.BO.ShellLayoutSvc', 'GetHomePageForUser', PAGE);
// Home numbers a new or edited tile after every row on its tab, Inlay's rows included, because its page holds them.
// The Home Tiles directive numbers Inlay's rows 1000 and up in one run over every drawn tile, so a tab holding any of
// them is also counted up to the last number that run can give. Stored rows cover tiles drawn before this page's changes.
let inlayRows = [];
// Kinetic tiles made or re-created since the page was read, numbered again when it is saved.
let made = [];
// For a tile re-created to edit it (store), the TileID of the tile read with the page that it replaces: History counts the
// edit as a change of that tile (admin.mjs ownChanges). Kept with made in the Undo history.
const replaced = new WeakMap();
function numbered() {
  const last = 999 + tiles.length, tabs = new Set(tiles.map(one => one.tab ?? one.onTab ?? firstTab().GroupID));
  return { HomeTile: [...home.HomeTile, ...inlayRows, ...[...tabs].map(GroupID => ({ GroupID, Sequence: last }))] };
}

// A tab this page added when it read the page (one readHome adds, or the Home tab of an empty page) goes above every tab
// a stored app tile names, as Add tab does, so it never takes such a tile. Needs the listing; says whether any changed.
function reserveAdded() {
  if (!listing) return false;
  const floor = tabIdFloor(listing, home.HomeTileGroup.filter(one => storedTabs.has(one.GroupID)));
  let changed = false;
  for (const one of home.HomeTileGroup) if (!storedTabs.has(one.GroupID) && one.GroupID < floor) {
    const was = one.GroupID;
    let next = floor;
    while (home.HomeTileGroup.some(other => other.GroupID === next)) next++;
    one.GroupID = next; changed = true;
    for (const row of home.HomeTile) if (row.GroupID === was) row.GroupID = next;
    if (current === was) current = next;
    if (readFirst === was) readFirst = next;
  }
  return changed;
}

// Reads the user's Home page. Inlay's rows are left out: the Inlay tiles come from Inlay itself. A tab of its own that holds
// one of them stays, so it can be shown and kept.
async function readPage() {
  // Read before the page, so a change made after it refuses the publish (ownStamp).
  ownStamp = await readStamp();
  const answer = await readStored();
  const page = readHome(answer);
  loaded = fingerprint(answer);
  home = { ...page, HomeTile: page.HomeTile.filter(row => !isInlayTile(row)), HomeTileGroup: page.HomeTileGroup.filter(one => !isInlayGroup(one)) };
  inlayRows = page.HomeTile.filter(isInlayTile);
  made = [];
  // The tabs Kinetic holds that readHome keeps: a tab of its own with no tile is dropped there, so a tab readHome makes
  // with its number is not one of them.
  const raw = answer?.returnObj ?? answer;
  storedTabs = new Set((raw?.HomeTileGroup ?? []).filter(one => one.Type !== 'A' || (raw.HomeTile ?? []).some(row => row.GroupID === one.GroupID))
    .map(one => one.GroupID));
  if (!home.HomeTileGroup.some(one => !one.WebProperties.hidden)) home.HomeTileGroup.push(newGroup(home.HomeTileGroup, 'Home', 'L'));
  readFirst = firstTab().GroupID;
  reserveAdded();
  await checkReadOnly();
  if (!tabsOf(home).some(one => one.GroupID === current)) current = shownFirst();
}
// Whether Kinetic lets the user change their own page ("Default"), not the layout it was made from. One failed check on
// Kinetic 2024.2 was not in the server log, so the call is asked a second time before the Kinetic tiles are shown
// read-only. The reason is shown with the note and written to the browser console.
async function checkReadOnly() {
  readOnlyUnknown = false; readOnlyReason = '';
  for (let attempt = 1; ; attempt++) {
    try {
      readOnly = (await epicor.bo.call('Ice.BO.ShellLayoutSvc', 'IsCurrentPersonalLayoutReadonly', PAGE))?.returnObj === true;
      return;
    } catch (error) {
      console.warn(`Home Tiles: the read-only check failed (attempt ${attempt}).`, error);
      if (attempt < 2) continue;
      readOnly = true; readOnlyUnknown = true; readOnlyReason = String(error?.message ?? error ?? '').trim();
      return;
    }
  }
}
// The tab Inlay's tiles go on: the first group of the page, as the Home Tiles directive finds it.
// The tab Inlay's tiles go on, chosen as the server chooses it (page.cs).
const firstTab = () => [...home.HomeTileGroup].sort((a, b) => (Number(a.Sequence) || 0) - (Number(b.Sequence) || 0) || a.GroupID - b.GroupID)[0];
// On a person's page with no unsaved changes, their app tiles are shown where Home draws them, with the stored tabs of
// their own that hold only an app tile (readHome leaves those out). A change hides them: app tiles take the free places
// around the Kinetic tiles when the person opens Home, so their old places would mislead.
const appsShown = () => !!person && !kineticChanged;
const appTabOf = id => appsShown() ? person.appTabs.find(one => one.GroupID === id && person.apps.some(app => app.tab === id)) : undefined;
const tabOf = id => home.HomeTileGroup.find(one => one.GroupID === id) ?? appTabOf(id);
// The tabs shown, in Home's order.
const shownTabs = () => appsShown() ? [...tabsOf(home), ...person.appTabs.filter(one => appTabOf(one.GroupID))]
  .sort((a, b) => (Number(a.WebProperties.sequence) || 0) - (Number(b.WebProperties.sequence) || 0)) : tabsOf(home);
// The tab the editor shows when the one shown is gone: the first visible tab. firstTab() can be a hidden group, so it
// decides only where app tiles go, never what is selected.
const shownFirst = () => (shownTabs()[0] ?? firstTab()).GroupID;
const nameOf = id => { const one = users.find(user => user.id.toLowerCase() === String(id).toLowerCase()); return one?.name ? `${one.name} (${one.id})` : String(id); };
const plainName = id => users.find(user => user.id.toLowerCase() === String(id).toLowerCase())?.name || String(id);
const when = text => { const at = new Date(text); return Number.isNaN(at.getTime()) ? String(text ?? '') : at.toLocaleString(); };
// Whether the installed Inlay keeps an app tile on any ordinary tab (tiles.list onTabs); an older one keeps it on the first.
const onTabs = () => listing?.onTabs === true;
// The ordinary tabs an app tile can be put on.
const plainTabs = () => onTabs() && !person ? tabsOf(home).filter(one => one.Type !== 'A') : [];
const tabName = id => tabOf(id)?.Title || 'Tab';
// An app tile on a tab: onTab names the tab unless it is the first both now and when the page was read. A tab that becomes
// the first in this edit keeps its name until Kinetic stores the page; Inlay then takes the tile as a first-tab tile at
// its place (the Home directive sends the first tab), and if Kinetic refuses the page the tile stays on its tab.
const onTabFor = (item, id) => {
  if (item.tab != null) return item;
  const { onTab, ...rest } = item;
  return id === firstTab().GroupID && id === readFirst ? rest : { ...rest, onTab: id };
};
// A new tab's number is above every tab a stored app tile names (tabIdFloor), so it never takes a tab a failed save left.
// On a person's page it never takes a number a stored row uses, and goes above every tab their stored app tiles name.
const reserveTab = tab => person ? reservePersonRow(tab, 'HomeTileGroup', person.read.page, person.highestTab)
  : Object.assign(tab, { GroupID: Math.max(tab.GroupID, tabIdFloor(listing, home.HomeTileGroup)) });
// Boxes of the Kinetic tiles on the first tab, which Inlay places its tiles around.
const firstBoxes = () => home ? home.HomeTile.filter(row => row.GroupID === firstTab().GroupID && !row.WebProperties.hidden).map(boxOf) : [];
// The page as Home sends it to Inlay: the first tab's Kinetic boxes (page), the first tab (first), and the other ordinary
// tabs with theirs (pages), so Inlay answers with each app tile where Home draws it.
const pageBoxes = () => ({ page: firstBoxes(), ...(home ? { ...(storedTabs.has(firstTab().GroupID) ? { first: firstTab().GroupID } : {}), pages: home.HomeTileGroup
  .filter(one => one.GroupID !== firstTab().GroupID && one.Type !== 'A' && !isInlayGroup(one))
  .map(one => ({ tab: one.GroupID, rows: home.HomeTile.filter(row => row.GroupID === one.GroupID && !row.WebProperties.hidden).map(boxOf) })) } : {}) });

const say = (message, failed = false) => { $('status').textContent = message; $('status').classList.toggle('failed', failed); };
// What a change did, with the way back next to it: undo runs when its button is chosen. The next message replaces both.
function report(message, undo, label = 'Put back') {
  say(message);
  if (undo) $('status').append(' ', make('button', { type: 'button', className: 'link-button', textContent: label, onclick: event => { event.currentTarget.remove(); undo(); } }));
}
// A review shown before a change is made: a heading, then paragraphs and lists. Each part is a string, { text, warn },
// { list: [...] } or a node.
function drawPreview(box, title, parts) {
  const node = one => typeof one === 'string' ? make('p', { textContent: one })
    : one instanceof Node ? one
    : one.list ? make('ul', {}, ...one.list.map(item => make('li', typeof item === 'string' ? { textContent: item } : { textContent: item.text, className: item.warn ? 'preview-warn' : '' })))
    : make('p', { textContent: one.text, className: one.warn ? 'preview-warn' : '' });
  clearPictures(box);
  box.replaceChildren(make('h3', { textContent: title }), ...parts.filter(Boolean).map(node));
  box.hidden = false;
  // A long dialog keeps its buttons below the review, so both come into view together.
  (box.closest('dialog')?.querySelector('.kt-buttons') ?? box).scrollIntoView({ block: 'nearest' });
}
function clearPreview(box) { clearPictures(box); box.replaceChildren(); box.hidden = true; }
// Pictures of pages in a review (picture.mjs): the page's tabs, then the tiles of the tab chosen, each drawn as the
// editor's grid draws it (faces.mjs), so app tiles run live where the editor's do. Each picture has a faces layer of its
// own, cleared with its review, so its app tile frames stop when the review changes or its dialog closes.
function clearPictures(box) { for (const one of box.querySelectorAll('.picture')) one.inlayClear?.(); }
function drawPicture(label, picture) {
  const strip = make('div', { className: 'picture-tabs' }), host = make('div', { className: 'picture-faces' });
  const board = make('div', { className: 'picture-board' }, host);
  strip.setAttribute('role', 'tablist');
  strip.setAttribute('aria-label', `${label}: tabs`);
  host.setAttribute('aria-hidden', 'true');
  host.inert = true;
  board.setAttribute('role', 'img');
  const figure = make('figure', { className: 'picture' }, make('figcaption', { textContent: label }), strip, board);
  // App tiles run only over the Home page; elsewhere the picture says so once instead of leaving each tile to explain.
  if (!overHome() && picture.tabs.some(tab => tab.items.some(item => item.face.kind === 'app')))
    figure.append(make('p', { className: 'picture-note', textContent: 'App tiles show their names here. They run live in Edit Home on the Home page.' }));
  if (!picture.tabs.length) { board.replaceChildren(make('p', { className: 'picture-empty', textContent: 'No tabs to show.' })); return figure; }
  let layer = null, open = picture.open;
  const everywhere = new Set(picture.tabs.flatMap(tab => tab.items.map(item => item.key)));
  const show = () => {
    const tab = picture.tabs.find(one => one.id === open) ?? picture.tabs[0];
    for (const button of strip.children) button.setAttribute('aria-selected', String(button.inlayTab === tab.id));
    host.style.setProperty('--rows', String(tab.rows));
    board.setAttribute('aria-label', `${tab.title}: ${tab.items.length ? tab.items.map(item => item.face.title || 'Tile').join(', ') : 'no tiles'}`);
    if (!layer) return;
    const shown = new Set();
    for (const item of tab.items) {
      // A website is never framed in a review: the page may be someone else's.
      const face = item.face.kind === 'website' ? { ...item.face, live: false, icon: 'mdi mdi-web', reason: 'Shown on Home' } : item.face;
      layer.ensure(item.key, face, item.box);
      layer.place(item.key, boxStyle(item.box));
      shown.add(item.key);
    }
    layer.keep(shown, everywhere);
  };
  strip.append(...picture.tabs.map(tab => {
    const button = make('button', { type: 'button', className: tab.added ? 'picture-tab added' : 'picture-tab', textContent: tab.added ? `${tab.title} (new)` : tab.title,
      onclick: () => { open = tab.id; show(); } });
    button.setAttribute('role', 'tab');
    button.inlayTab = tab.id;
    return button;
  }));
  // The faces are drawn once the picture has a width, at a Home cell of at least 72 pixels, as the grid draws them.
  let reference = 0;
  const sizes = new ResizeObserver(() => {
    const pixels = host.clientWidth / COLUMNS;
    if (!pixels) return;
    figure.style.setProperty('--cell', `${pixels}px`);
    if (!layer) {
      reference = Math.max(72, pixels * 1.6);
      layer = createFaces({ host, make, glyphs: document, homeCell: reference, loader: appAddress, readImage: id => (services ??= kineticServices(epicor)).readImage(id) });
    }
    figure.style.setProperty('--scale', String(pixels / reference));
    show();
  });
  sizes.observe(host);
  figure.inlayClear = () => { sizes.disconnect(); layer?.clear(); layer = null; };
  show();
  return figure;
}
// Pictures side by side: "now" and "after", or one.
const pictures = (...figures) => make('div', { className: 'pictures' }, ...figures.filter(Boolean));
// An app tile's name in a picture.
const appTitle = one => definitionOf(one).title;
// Where Home will draw a person's app tiles on a page (tiles.home.for), asked as readPerson asks: the page's first tab
// and its Kinetic tiles, and its other ordinary tabs. page: the page in the editor's form. Answers null when they could
// not be read; a review then says so instead of guessing.
// appTabs: the page's tabs of its own with no Kinetic tile (admin.mjs appTabsOf), where an app tile can stay on its tab.
async function appsOn(user, page, appTabs = []) {
  const first = firstTabOf(page)?.GroupID;
  const boxes = id => page.HomeTile.filter(row => row.GroupID === id && !row.WebProperties.hidden).map(row => { const { x, y, w, h } = boxOf(row); return { x, y, w, h }; });
  try {
    const answer = await call('tiles.home.for', { user, ...(first != null ? { first } : {}), page: first != null ? boxes(first) : [],
      tabs: appTabs.map(one => ({ tab: one.GroupID, others: 0 })),
      pages: page.HomeTileGroup.filter(one => one.GroupID !== first && one.Type !== 'A').map(one => ({ tab: one.GroupID, rows: boxes(one.GroupID) })) });
    return Array.isArray(answer?.tiles) ? answer.tiles : null;
  } catch { return null; }
}
// The page Kinetic shows a person with no page of their own, without Inlay's rows (as readPerson reads it), and its tabs
// of its own.
async function basePage() {
  const answer = await epicor.bo.call('Ice.BO.ShellLayoutSvc', 'GetHomePageForUser', { homePageType: 'ERP', subType: 'kinetic', layoutId: '' });
  const base = readHome(answer);
  return { home: { ...base, HomeTile: base.HomeTile.filter(row => !isInlayTile(row)), HomeTileGroup: base.HomeTileGroup.filter(one => !isInlayGroup(one)) },
    appTabs: appTabsOf(answer?.returnObj ?? answer) };
}
// A page as a picture: its Kinetic tiles, the app tiles, and those of its tabs of its own that hold one of them (an empty
// one is not drawn by Home either).
const pagePicture = (page, apps = [], appTabs = []) => pictureOf({ home: page, apps, titleOf: appTitle, firstId: firstTabOf(page)?.GroupID,
  extraTabs: appTabs.filter(tab => apps.some(one => one.tab === tab.GroupID)) });
const personPicture = read => read?.home ? pagePicture(read.home, read.apps, read.appTabs) : null;
// A person's page as the editor shows it (readPerson): someone who follows a published layout is shown that layout.
async function readShown(user) {
  const next = await readPerson({ call, epicor, user });
  if (next.read.published && !next.home) {
    try { const shown = await call('homelayout.layout', { layout: next.read.published }); if (shown.supported) next.home = readHome(shown.page); }
    catch { /* The banner, or the review, still says which layout they follow. */ }
  }
  return next;
}
// A review closed is over: its answer, if one is still on its way, is dropped (each reset starts a new round), its app
// tile frames stop, and opening the dialog again starts a new review.
for (const [id, reset] of [['people-copy-dialog', () => copyReset()], ['assign-dialog', () => assignReset()], ['publish-dialog', () => publishReset()], ['tabs-dialog', () => tabsReset()]])
  $(id).addEventListener('close', reset);
// A picture of a person's page now, or a line saying why there is none.
const nowPicture = read => personPicture(read) ? drawPicture(`Now: ${personState(read.read, when)}`, personPicture(read))
  : make('p', { className: 'note', textContent: read ? `Now: ${personState(read.read, when)}. Their page cannot be pictured here.` : 'Their page now could not be read, so it is not pictured.' });
// A page's tabs in words, for a review: "3 tabs (Sales, Jobs, Shop) with 12 Kinetic tiles".
function pageWords(page) {
  if (!page) return 'a page Home Tiles cannot show';
  const tabs = tabsOf(page), count = page.HomeTile.length;
  return `${tabs.length} tab${tabs.length === 1 ? '' : 's'} (${tabs.map(one => one.Title || 'Tab').join(', ')}) with ${count} Kinetic tile${count === 1 ? '' : 's'}`;
}
// After a change that was made, reads again what the editor shows. A failed read does not hide the change: the answer is
// a sentence for the report, which still carries the way back.
async function rereadAfter(reread) {
  try { await reread(); return ''; }
  catch (error) { return ` The editor could not show it again: ${error.message} Open the page again from Arranging to see it.`; }
}
// Puts back changes just made, straight from their report: each was reviewed before it was made, and a put back is itself
// kept in History, where it can be undone. changes: [{ user, entry, revision }], the revision each page has after the
// change. after() reads again what the editor shows. One person at a time; a failure says who was put back and who was not.
function putBackNow(changes, after) {
  work('Putting back...', async () => {
    const back = [];
    let stopped = '';
    for (const one of changes) {
      try { await call('homelayout.restore', { user: one.user, entry: one.entry, revision: one.revision }); back.push(one.user); }
      catch (error) {
        // Not sent again: a lost answer does not prove the page was not put back. History shows what it holds now.
        const rest = changes.slice(changes.indexOf(one) + 1).map(each => plainName(each.user));
        stopped = `Stopped at ${plainName(one.user)}: ${error.message} Open History to see whether their page was put back`
          + `${rest.length ? `, and to put back ${rest.join(', ')}` : ''}.`;
        break;
      }
    }
    // Those put back are shown and told to Home, also when a later one failed.
    if (back.some(user => user.toLowerCase() === me.toLowerCase())) homeChanged();
    refreshAudit();
    const missed = await rereadAfter(after);
    const done = !back.length ? '' : stopped ? `Put back: ${back.map(plainName).join(', ')}.`
      : `${back.length === 1 ? `The Home page of ${plainName(back[0])} is` : `${back.length} Home pages are`} back as before. They see it the next time Home opens.`;
    if (stopped) say([done, stopped, missed.trim()].filter(Boolean).join(' '), true);
    else say(done + missed);
  });
}
const definitions = () => new Map(listing.available.map(one => [keyOf(one), one]));
// An assignment can name a tile that is not available now; it stays in the list under its own name.
const definitionOf = placed => definitions().get(keyOf(placed)) ?? { title: `${placed.app}/${placed.tile} (not available)`, appName: placed.app, size: {} };
const sizeOf = type => type ? { minWidth: type.min[0], maxWidth: type.max[0], minHeight: type.min[1], maxHeight: type.max[1] } : {};
const changed = () => inlayChanged || kineticChanged;
// A refresh interval counts as changed when its field is left. Until then the number typed is still unsaved: leaving
// asks about it, and saving from that question keeps it.
const typedSeconds = () => !$('seconds-field').hidden && $('seconds').value !== $('seconds').dataset.shown;

// What is on a tab: the Kinetic tiles, and the Inlay tiles that Home draws there.
const kineticItem = row => ({ app: KINETIC, tile: String(row.TileID), ...boxOf(row), row });
function itemsOn(id) {
  const tab = tabOf(id);
  const own = home.HomeTile.filter(row => row.GroupID === id && !row.WebProperties.hidden).map(kineticItem);
  const inlay = tiles.filter(one => one.tab != null ? one.tab === id : one.onTab != null ? one.onTab === id : id === firstTab().GroupID);
  return tab?.Type === 'A' ? [...own, ...inlay].slice(0, 1) : [...own, ...inlay];
}
const fixedKinetic = item => item.app === KINETIC && readOnly;
// A tile can be removed unless it is an app tile an administrator fixed, or a Kinetic tile on a read-only page.
const canRemove = item => item.app === KINETIC ? !readOnly : group || item.mode !== 'fixed';
const titleOf = item => item.app === KINETIC ? item.row.Title || typeOf(item.row)?.name || 'Tile' : definitionOf(item).title;
function removal(item) {
  const title = titleOf(item);
  removeItem(item);
  sayUndo(removedMessage(title));
  $('grid').focus();
}

function show() {
  // A person's app tiles are not changed here: they are shown apart (person.apps), so tiles stays empty.
  tiles = person ? [] : (group ? listing.assignments.filter(one => one.group?.toLowerCase() === group.toLowerCase()) : listing.layout).map(one => structuredClone(one));
  // A tile whose tab is gone is drawn on the first tab (server/home-tiles.cs).
  if (!group && !person) for (const one of tiles) if (one.tab != null && tabOf(one.tab)?.Type !== 'A') delete one.tab;
  // So is a tile on another tab that is gone, as Home draws it.
  if (!group && !person) tiles = settleTabs(tiles, home.HomeTileGroup, firstTab().GroupID, firstBoxes());
  selected = null;
  inlayChanged = kineticChanged = false;
  steps.reset(snapshot());
  savedTiles = JSON.stringify(tiles); savedKinetic = kineticText();
  generation++;
  draw();
}
// What a save would store, and the tab shown with it. made is kept as places in HomeTile, since a restored state has
// rows of its own.
function snapshot() {
  return { content: JSON.stringify({ tiles, groups: home?.HomeTileGroup ?? null, rows: home?.HomeTile ?? null, personApps }),
    made: home ? made.map(row => home.HomeTile.indexOf(row)) : [], from: home ? made.map(row => replaced.get(row) ?? null) : [], current };
}
// Puts the page back in a state from the history. Save is offered only for what differs from the page as read.
// show: the tab to show; Undo shows the tab the undone change was made on, which the state it returns to may not name.
function restore(state, show = state?.current) {
  if (!state) return false;
  const data = JSON.parse(state.content), inGrid = $('grid').contains(focused());
  tiles = data.tiles;
  // The app tiles waiting to be given to the person go back with the tabs they are on.
  personApps = data.personApps ?? [];
  if (home) {
    home = { ...home, HomeTileGroup: data.groups, HomeTile: data.rows };
    made = state.made.map((at, index) => {
      const row = at >= 0 ? home.HomeTile[at] : null;
      if (row && state.from?.[index] != null) replaced.set(row, state.from[index]);
      return row;
    }).filter(Boolean);
    current = tabOf(show) ? show : tabOf(state.current) ? state.current : tabOf(current) ? current : shownFirst();
  }
  selected = null;
  generation++;
  draw();
  // The redraw replaces the tiles and can take the focus with them: the grid takes it, so Ctrl+Y and the other keys go on
  // working here. A control that kept the focus keeps it.
  const now = focused();
  if (inGrid || !now || now === document.body) $('grid').focus();
  return true;
}
const groupsOf = state => JSON.parse(state.content).groups;
// Undo shows the tab the undone change was made on. A change that removed a tab is undone on the tab it brings back
// (switching tabs is not recorded, so the state it returns to may name another tab).
const undoTab = (undone, back) => {
  if (!undone || !back) return back?.current;
  const after = new Set(groupsOf(undone).map(one => one.GroupID));
  const returned = groupsOf(back).find(one => !after.has(one.GroupID) && !one.WebProperties?.hidden);
  return returned ? returned.GroupID : undone.current;
};
// Undo and Redo can remove the control that had the focus (the Undo link in the status line): the grid takes it.
const regainFocus = () => { const now = focused(); if (!now || now === document.body) $('grid').focus(); };
const stepUndo = () => {
  if (busy) return;
  const undone = steps.current, back = steps.undo();
  if (restore(back, undoTab(undone, back))) { say(`Undone. ${unsavedText()}`); regainFocus(); }
};
const stepRedo = () => { if (!busy && restore(steps.redo())) { say(`Redone. ${unsavedText()}`); regainFocus(); } };
// A message with an Undo button after it, for a change that is easy to make by mistake.
function sayUndo(message) {
  say(message);
  if (steps.canUndo) $('status').append(' ', make('button', { type: 'button', className: 'link-button', textContent: 'Undo', onclick: stepUndo }));
}
// Arrange: on the tab shown, or in the group's arrangement. Kinetic tiles a published layout fixes stay.
function movable() {
  if (group) return { items: tiles, still: [] };
  if (tabOf(current)?.Type === 'A') return { items: [], still: [] };
  const all = itemsOn(current);
  return { items: all.filter(one => !fixedKinetic(one)), still: all.filter(fixedKinetic) };
}
function arrangeTiles() {
  const { items, still } = movable();
  if (!canArrange(items, still)) return;
  if (group) changeInlay(arrange(items));
  else apply(current, [...still, ...arrange(items, still)]);
  sayUndo(`Tiles arranged. ${unsavedText()}`);
}
// What the status line says after a change, read after draw() worked out whether anything differs from what is
// stored: a move and its exact return leave nothing to save, as Save, the unsaved marker and the leave question show.
const unsavedText = () => changed() ? 'You have unsaved changes.' : 'Nothing is left to save.';
function changeInlay(next) { tiles = next; inlayChanged = true; draw(); say(unsavedText()); }
function changeKinetic() { kineticChanged = true; draw(); say(unsavedText()); }

// Puts what place() returned back: Kinetic rows get their new box, Inlay tiles replace those that were on the tab.
function apply(id, placed) {
  let moved = false;
  for (const one of placed.filter(item => item.app === KINETIC)) {
    const before = boxOf(one.row);
    if (before.x !== one.x || before.y !== one.y || before.w !== one.w || before.h !== one.h) { setBox(one.row, one); moved = true; }
  }
  const inlay = placed.filter(item => item.app !== KINETIC).map(item => onTabFor(item, id)), keys = new Set([...itemsOn(id), ...inlay].filter(item => item.app !== KINETIC).map(keyOf));
  const next = [...tiles.filter(one => !keys.has(keyOf(one))), ...inlay];
  if (moved) kineticChanged = true;
  if (JSON.stringify(next) !== JSON.stringify(tiles)) changeInlay(next); else if (moved) changeKinetic(); else draw();
}
// Moves or sizes one item on the current tab. Others give way, except Kinetic tiles that cannot be changed.
// from: the tiles to place from (an arrow run's starting tab); the tiles there now when left out.
function replace(item, values, from) {
  const placed = placing(item, values, from);
  if (group) return changeInlay(placed);
  apply(current, placed);
}
// Where every tile on the tab ends up if item takes values: what a drop does, and what the drag preview shows.
function placing(item, values, from) {
  if (group) return place(from ?? tiles, fit({ ...item, ...values }, limitsFor(item, values, definitionOf(item).size)), null);
  const moved = fit({ ...item, ...values }, limitsFor(item, values, item.app === KINETIC ? sizeOf(typeOf(item.row)) : definitionOf(item).size));
  const all = from ?? itemsOn(current);
  return readOnly ? [...place(all.filter(one => !fixedKinetic(one)), moved, all.filter(fixedKinetic)), ...all.filter(fixedKinetic)] : place(all, moved, []);
}
// Draws the tab as placed would leave it: other tiles where they would go, the dashed box where the dragged one lands.
// placed null puts every tile back where it is now.
function preview(item, placed, ghost) {
  const now = group ? tiles : itemsOn(current), at = new Map((placed ?? now).map(one => [keyOf(one), one]));
  for (const node of $('grid').querySelectorAll('.tile')) if (node.dataset.key !== keyOf(item) && at.has(node.dataset.key)) position(node, at.get(node.dataset.key));
  ghost.hidden = !placed;
  if (placed) position(ghost, at.get(keyOf(item)));
  // Tall enough for a tile pushed below the last row.
  $('grid').style.minHeight = placed ? cells(Math.max(...placed.map(one => one.y + one.h)) + 2) : '';
}

function draw() {
  // Every change ends in a redraw, so the history takes the page here: no change can miss it. Not while reading or
  // saving: those end in show(), which starts the history again.
  if (!busy && steps.current) {
    // An app tile waiting to be given to the person goes with its tab: removing the tab drops it, so a tab added later
    // with the same number does not pick it up. Undo brings both back.
    if (person) personApps = pendingApps();
    if (steps.record(snapshot())) generation++;
    inlayChanged = JSON.stringify(tiles) !== savedTiles;
    kineticChanged = kineticText() !== savedKinetic;
  }
  drawHeader();
  // A person's page that cannot be shown here (a published layout, or a page this version cannot read): the banner says why.
  $('columns').hidden = !!person && !home;
  if (person && !home) {
    $('save').disabled = $('undo').disabled = $('step-undo').disabled = $('step-redo').disabled = true;
    $('unsaved').hidden = true;
    faces?.keep(new Set(), new Set());
    return;
  }
  // own: a page with tabs, the signed-in user's or a person's; else a security group's app tiles.
  const own = !group;
  $('tabs-area').hidden = !own;
  if (own) { if (!tabOf(current)) current = shownFirst(); drawTabs(); }
  $('tab-hint').hidden = !own || plainTabs().length < 2;
  const tab = own ? tabOf(current) : null, items = own ? itemsOn(current) : tiles;
  // A person's app tiles, where Home draws them, while their page has no unsaved changes. They cannot be changed here.
  const apps = appsShown() ? person.apps.filter(one => one.tab != null ? one.tab === current : one.onTab != null ? one.onTab === current : current === firstTab().GroupID)
    .slice(0, tab?.Type === 'A' ? Math.max(0, 1 - items.length) : undefined) : [];
  $('grid').replaceChildren(...items.map(item => card(item, tab)), ...apps.map(one => appCard(one, tab)));
  const pending = person ? pendingApps() : [];
  $('apps-held').hidden = !person || appsShown() || !person.apps.length && !pending.length;
  $('apps-held').textContent = "The person's app tiles are not shown while this page has unsaved changes: they take the free places around the Kinetic tiles when the person opens Home."
    + (pending.length ? ` The ${pending.length === 1 ? 'app tile' : `${pending.length} app tiles`} on the added tabs ${pending.length === 1 ? 'is' : 'are'} given to them when you save.` : '');
  const chosen = items.find(item => keyOf(item) === selected);
  // Right after the selected tile, so Tab goes from the tile to its remove button.
  if (chosen && canRemove(chosen))
    $('grid').querySelector(`.tile[data-key="${CSS.escape(selected)}"]`).after(removeButton(make, { at: tab?.Type === 'A' ? { x: 0, y: 0, w: COLUMNS, h: 8 } : chosen, columns: COLUMNS, rowHeight: CELL,
      title: titleOf(chosen), disabled: busy, onRemove: () => removal(chosen) }));
  $('grid').style.height = cells(Math.max(4, ...[...items, ...apps].map(one => tab?.Type === 'A' ? 8 : one.y + one.h)));
  // The faces of tiles shown now; those of tiles on other tabs stay, hidden, so their frames are not loaded again.
  const everywhere = new Set(own ? [...home.HomeTile.filter(row => !row.WebProperties.hidden).map(kineticItem), ...tiles].map(keyOf) : tiles.map(keyOf));
  for (const one of apps) everywhere.add(appKey(one));
  faces?.keep(new Set([...items.map(keyOf), ...apps.map(appKey)]), everywhere);
  $('none').hidden = items.length + apps.length > 0;  $('readonly-note').hidden = !own || !!person || !readOnly || readOnlyUnknown;
  $('readonly-unknown').hidden = !own || !!person || !readOnlyUnknown;
  $('readonly-reason').textContent = readOnlyUnknown && readOnlyReason ? ` Kinetic answered: ${readOnlyReason}` : '';
  $('readonly-retry').disabled = $('copy-layout').disabled = busy;
  $('save').disabled = $('undo').disabled = !changed() || busy;
  $('unsaved').hidden = !changed();
  $('step-undo').disabled = busy || !steps.canUndo;
  $('step-redo').disabled = busy || !steps.canRedo;
  const { items: movableItems, still } = movable();
  $('arrange').disabled = busy || !canArrange(movableItems, still);
  // A person's app tiles come from their own choices and their security groups, so they are not added here.
  $('available').hidden = !!person;
  $('person-apps-note').hidden = !person;
  // Only when their app tiles were read: a failed read has no tiles too, and says so itself.
  // A published layout holds Kinetic tiles only: its app tiles were given to people and groups when it was published.
  $('person-apps-note').textContent = isLayout()
    ? 'A published layout holds only Kinetic tiles. When a page is published, its app tiles are given to the security groups and people its security code names; a code that lets everyone in gives them to no one. To change the app tiles a group gets, choose the group under Arranging.'
    : (person && !person.apps.length && !person.appsNote ? 'This person has no app tiles. ' : '')
      + "A person's app tiles come from their own choices and their security groups, so they are not changed here. To change the app tiles a group gets, choose the group under Arranging.";
  const placedKeys = new Set(tiles.map(keyOf)), free = person ? [] : listing.available.filter(one => !placedKeys.has(keyOf(one)));
  $('available').replaceChildren(...free.map(one => make('li', {},
    make('div', {}, make('strong', { textContent: one.title }), make('small', { textContent: [one.appName, one.description].filter(Boolean).join(' - ') })),
    make('button', { type: 'button', className: 'secondary', textContent: 'Add', ariaLabel: `Add ${one.title}`, disabled: busy, onclick: () => addInlay(one) }))));
  $('all-placed').hidden = !!person || free.length > 0;
  $('all-placed').textContent = listing.available.length ? 'Every tile you can use is on the page.' : 'None of the apps you can open offers tiles.';
  // An empty tab names only the panels that can add a tile to it now: app tiles where some are left to add (never on a
  // person's page), Kinetic tiles on a page that can be changed. An app tab takes neither.
  const from = tab?.Type === 'A' ? [] : [free.length && 'App tiles', own && !readOnly && 'Kinetic tiles'].filter(Boolean);
  $('none').textContent = 'No tiles on this tab yet.' + (from.length ? ` Add one from ${from.join(' or ')}.` : '');
  $('kinetic-add').hidden = !own;
  if (own) {
    const blocked = readOnly || tab?.Type === 'A';
    $('kinetic-types').replaceChildren(...TYPES.filter(type => type.offer).map(type => make('li', {},
      make('div', {}, make('strong', { textContent: type.name }), make('small', { textContent: type.about })),
      make('button', { type: 'button', className: 'secondary', textContent: 'Add', ariaLabel: `Add ${type.name}`, disabled: busy || blocked, onclick: () => addKinetic(type) }))));
    $('kinetic-blocked').hidden = !blocked;
    $('kinetic-blocked').textContent = person && readOnly ? 'This page cannot be changed here. The note at the top says why.'
      : readOnlyUnknown ? 'Kinetic tiles cannot be added until this page knows your Home page can be changed. Choose Try again above.'
      : readOnly ? 'Your Home page is a published layout. Make a copy of it to change Kinetic tiles.' : 'This tab shows one tile. Choose another tab to add a tile.';
  }
  details();
}

function drawTabs() {
  const tabs = shownTabs(), tab = tabOf(current), at = tabsOf(home).indexOf(tab);
  $('tabs').replaceChildren(...tabs.map(one => {
    const appTitle = () => person?.apps.find(app => app.tab === one.GroupID)?.title;
    const button = make('button', { type: 'button', role: 'tab', className: 'kt-tab', textContent: one.Title || (one.Type === 'A' ? itemsOn(one.GroupID)[0]?.row?.Title ?? appTitle() : '') || 'Tab', disabled: busy });
    button.setAttribute('aria-selected', String(one === tab));
    button.dataset.tab = one.GroupID;
    button.onclick = () => { current = one.GroupID; selected = null; draw(); };
    return button;
  }));
  // at is -1 on a person's tab that holds only an app tile: it is not part of the page edited here.
  const plain = tab?.Type !== 'A', count = tabsOf(home).length;
  $('add-tab').disabled = busy || readOnly;
  $('edit-tab').disabled = busy || readOnly || !plain;
  $('tab-left').disabled = busy || readOnly || at <= 0;
  $('tab-right').disabled = busy || readOnly || at < 0 || at >= count - 1;
  // A person's page keeps at least one tab of its own here, as before.
  $('remove-tab').disabled = busy || readOnly || !plain || (!!person && count < 2) || itemsOn(current).some(item => item.app !== KINETIC && item.mode === 'fixed');
  $('tabs-in').disabled = busy || readOnly;
  // A person's app tiles are known only while their page has no unsaved changes (appsShown), so tabs are exported then.
  $('tabs-out').disabled = busy || !tabs.length || (!!person && changed());
  $('tabs-out').title = person && changed() ? 'Save or discard your changes first.' : '';
}

// A box on the grid, in cells. A tile's face (faces.mjs) takes the same box as its button.
const boxStyle = at => ({ left: `${at.x / COLUMNS * 100}%`, width: `${at.w / COLUMNS * 100}%`, top: cells(at.y), height: cells(at.h) });
const position = (node, at) => {
  const style = boxStyle(at);
  Object.assign(node.style, style);
  if (node.dataset.face) faces?.place(node.dataset.face, style, at);
  return node;
};
// The faces layer: each tile drawn as Home draws it, under the editor's buttons (faces.mjs). Made when the editor opens.
let faces = null;
const appKey = one => `person:${keyOf(one)}`;
// A website shown in a tile is framed live only on the signed-in user's own page, and only from another site: on someone
// else's page it would load their sites in the manager's browser unasked, and a page of the editor's own server framed
// with scripts and its own origin would not be held by the frame's sandbox.
function websiteShown(face) {
  if (face.kind !== 'website') return face;
  let sameSite = true;
  try { sameSite = new URL(face.url).origin === location.origin || new URL(face.url).origin === top.location.origin; } catch { sameSite = true; }
  if (!person && !sameSite) return face;
  return { ...face, live: false, icon: 'mdi mdi-web', reason: person ? 'Shown on their Home page' : 'Shown on Home' };
}
// Home's grid cell on this screen, in pixels: Home's own grid when it is on the page, else Home's width less its menu bar.
// startFaces draws at no more than this.
function homeCell() {
  for (const doc of [top?.document, document]) {
    try { const grid = doc?.querySelector('.ep-box-grid-content'); if (grid?.clientWidth) return grid.clientWidth / COLUMNS; } catch { /* another origin */ }
  }
  let width = innerWidth;
  try { width = top.innerWidth; } catch { /* another origin */ }
  return Math.max(60, (width - 90) / COLUMNS);
}
// The loader address for an app tile's live preview: the address of an app tile frame Home has drawn, with its tile
// replaced (the loader reads its tile from its one literal atob('...'), web/home-tiles/loader.js). It joins the Home
// page's app channel as each Home tile does, and asks tiles.open, which checks access. On a screen other than Home there
// is no such channel to join.
// Only Inlay's own loader is taken (faces.mjs loaderTemplate).
function homeLoader() {
  try {
    for (const frame of top.document.querySelectorAll('khp-website-tile iframe')) {
      const template = loaderTemplate(frame.getAttribute('src'));
      if (template) return template;
    }
  } catch { /* another origin */ }
  return null;
}
// Whether the app is open over the Home page (Edit Home), where app tiles can run.
function overHome() {
  try { return window.parent === top && !!top.document.querySelector('.ep-box-grid-content'); } catch { return false; }
}
function appAddress(face) {
  if (!overHome()) return { reason: 'Shown live when you open Edit Home on the Home page.' };
  // tiles.list sends the template (Inlay libraries from build.4's pin on); an older library does not, and then a frame
  // Home has drawn gives it.
  const template = listedLoader(listing?.loader) ?? homeLoader();
  if (!template) return { reason: 'Shown live once Home has drawn an app tile. Home shows this tile as usual.' };
  const bytes = new TextEncoder().encode(JSON.stringify({ app: face.app, tile: face.tile, refresh: face.refresh }));
  const args = btoa(String.fromCharCode(...bytes));
  return { url: template.replace('__ARGS__', () => args) };
}
function startFaces() {
  const grid = $('grid'), host = make('div', { id: 'faces' });
  host.setAttribute('aria-hidden', 'true');
  host.inert = true;
  grid.before(host);
  // Faces are drawn as Home draws them on a screen whose cell is at most 1.6 editor cells (and at least 72 pixels), so
  // titles stay readable when scaled down; Home lays tiles out the same way on a smaller screen.
  const reference = Math.min(homeCell(), Math.max(72, grid.clientWidth / COLUMNS * 1.6)), fit = () => {
    const pixels = grid.clientWidth / COLUMNS;
    if (!pixels) return;
    $('board').style.setProperty('--cell', `${pixels}px`);
    $('board').style.setProperty('--scale', String(pixels / reference));
  };
  new ResizeObserver(fit).observe(grid);
  fit();
  faces = createFaces({ host, make, glyphs: document, homeCell: reference, loader: appAddress, readImage: id => (services ??= kineticServices(epicor)).readImage(id) });
}

function card(item, tab) {
  const kinetic = item.app === KINETIC, type = kinetic ? typeOf(item.row) : null;
  const title = kinetic ? item.row.Title || type?.name || 'Tile' : definitionOf(item).title;
  const note = kinetic ? type?.name ?? `Kinetic tile (${item.row.Type})` : { fixed: 'Fixed', default: 'Default' }[item.mode] ?? definitionOf(item).appName;
  // The face shows the tile; the button over it carries the name (shown on hover, focus and selection) and the handles.
  const node = make('button', { type: 'button', className: kinetic ? 'tile kinetic' : 'tile', disabled: busy }, make('strong', { textContent: title }), make('small', { textContent: note }));
  const full = tab?.Type === 'A', box = full ? { x: 0, y: 0, w: COLUMNS, h: 8 } : item;
  node.title = `${title} (${note})`;
  if (!full && item.h <= 1) node.classList.add('short');
  node.dataset.key = node.dataset.face = keyOf(item);
  faces?.ensure(keyOf(item), websiteShown(kinetic ? faceOf(item, true) : faceOf({ ...item, title }, false)), box);
  position(node, box);
  node.setAttribute('aria-pressed', String(selected === keyOf(item)));
  node.onclick = () => { selected = keyOf(item); draw(); document.querySelector(`.tile[data-key="${CSS.escape(selected)}"]`)?.focus(); };
  if (full || fixedKinetic(item)) { node.classList.add('still'); return node; }
  const size = kinetic ? sizeOf(type) : definitionOf(item).size;
  // Drag the tile to move it, or its lower right corner to size it. The Place fields do the same from the keyboard.
  node.onpointerdown = down => {
    if (down.button !== 0) return;
    const box = node.getBoundingClientRect(), column = $('grid').clientWidth / COLUMNS;
    const sizing = box.right - down.clientX < 18 && box.bottom - down.clientY < 18;
    let values = null, ghost = null;
    node.setPointerCapture(down.pointerId);
    node.onpointermove = move => {
      const across = Math.round((move.clientX - down.clientX) / column), along = Math.round((move.clientY - down.clientY) / cell());
      if (!values && !across && !along) return;
      values = sizing ? { w: item.w + across, h: item.h + along } : { x: item.x + across, y: item.y + along };
      ghost ??= $('grid').appendChild(make('div', { className: 'drop-ghost' }));
      // The other tiles move to where letting go would put them, and a dashed box shows the cells this one will take,
      // which can be lower than the pointer when a tile that cannot move is in the way. A dragged tile follows the
      // pointer; over a tab name an app tile goes to that tab instead: the name is marked and the tab is shown as it is.
      const target = sizing ? null : dropTab(move, item);
      if (sizing) position(node, fit({ ...item, ...values }, size));
      else {
        node.classList.add('dragging');
        node.style.transform = `translate(${move.clientX - down.clientX}px,${move.clientY - down.clientY}px)`;
        faces?.place(node.dataset.face, { transform: node.style.transform, zIndex: '3', opacity: '.85' });
        markDrop(target);
      }
      preview(item, target == null ? placing(item, values) : null, ghost);
    };
    const end = () => { node.onpointermove = node.onpointerup = null; ghost?.remove(); ghost = null; node.classList.remove('dragging'); node.style.transform = ''; faces?.place(node.dataset.face, { transform: '', zIndex: '', opacity: '' }); $('grid').style.minHeight = ''; markDrop(null); };
    node.onpointerup = up => {
      const target = values && !sizing ? dropTab(up, item) : null;
      end();
      if (!values) return;
      selected = keyOf(item);
      if (target != null) return moveToTab(item, target);
      replace(item, values);
    };
    node.onpointercancel = () => { end(); draw(); };
    // The pointer can be taken away without an up or a cancel (a redraw while dragging): nothing is left half dragged.
    node.onlostpointercapture = () => { if (node.onpointermove) { end(); draw(); } };
  };
  return node;
}

// One of a person's app tiles, where Home draws it (tiles.home.for). Shown only: it is not part of the page changed here.
function appCard(one, tab) {
  const full = tab?.Type === 'A';
  // tiles.home.for does not check whether the person may open the app: their own session's security decides that on Home.
  // A fixed tile says why on hover and on focus, so it does not look broken: it can be reached with Tab for that.
  const why = make('span', { className: 'why', textContent: 'App tiles are arranged by each person' });
  why.id = `why-${person.id}-${one.key ?? one.title}`.replace(/[^\w-]/g, '_');
  const shown = `Shown if ${person.id} can open ${one.appName || 'its app'}`;
  const node = make('div', { className: 'tile app still', tabIndex: 0 }, make('strong', { textContent: one.title }), make('small', { textContent: shown }), why);
  node.setAttribute('aria-describedby', why.id);
  node.title = `${one.title}: app tiles are arranged by each person, so this one is not changed here`;
  if (!full && one.h <= 1) node.classList.add('short');
  // Not drawn live: it would read the tile's data as the signed-in manager, not as the person.
  const box = full ? { x: 0, y: 0, w: COLUMNS, h: 8 } : one;
  node.dataset.face = appKey(one);
  faces?.ensure(appKey(one), { kind: 'missing', title: one.title, icon: 'mdi mdi-view-dashboard-outline', reason: shown }, box);
  return position(node, box);
}

function details() {
  const item = (group ? tiles : home ? itemsOn(current) : []).find(one => keyOf(one) === selected);
  $('details').hidden = !item;
  if (!item) return;
  const kinetic = item.app === KINETIC, type = kinetic ? typeOf(item.row) : null, tab = group ? null : tabOf(current);
  const full = tab?.Type === 'A', still = full || fixedKinetic(item);
  $('tile-title').textContent = kinetic ? item.row.Title || type?.name || 'Tile' : definitionOf(item).title;
  $('place-fields').hidden = full;
  for (const [id, name, offset] of [['column', 'x', 1], ['row', 'y', 1], ['width', 'w', 0], ['height', 'h', 0]]) {
    $(id).value = item[name] + offset;
    $(id).disabled = busy || still;
    $(id).onchange = () => replace(item, { [name]: Number($(id).value) - offset });
  }
  // The tab an app tile is on, when Inlay keeps app tiles on any ordinary tab.
  const tabs = !kinetic && !group && !full ? plainTabs() : [];
  $('tab-field').hidden = tabs.length < 2;
  if (tabs.length > 1) {
    $('tile-tab').replaceChildren(...tabs.map(one => make('option', { value: String(one.GroupID), textContent: one.Title || 'Tab' })));
    $('tile-tab').value = String(current);
    $('tile-tab').disabled = busy;
    $('tile-tab').onchange = () => moveToTab(item, Number($('tile-tab').value));
  }
  // Refresh and the group setting belong to Inlay tiles.
  $('refresh-field').hidden = kinetic;
  $('mode-field').hidden = kinetic || !group;
  if (!kinetic) {
    const definition = definitionOf(item);
    const own = { load: 'when Home opens', manual: 'manual', interval: `every ${definition.refresh?.seconds} seconds` }[definition.refresh?.mode ?? 'load'];
    $('refresh').options[0].textContent = `App setting (${own})`;
    $('refresh').value = item.refresh?.mode ?? '';
    $('seconds-field').hidden = item.refresh?.mode !== 'interval';
    // A new interval starts from the app's own interval when it has one, so the two numbers shown agree.
    const startSeconds = definition.refresh?.mode === 'interval' && definition.refresh.seconds ? definition.refresh.seconds : 300;
    $('seconds').value = $('seconds').dataset.shown = String(item.refresh?.seconds ?? startSeconds);
    const setRefresh = () => {
      const mode = $('refresh').value, seconds = Math.min(2147483, Math.max(1, Math.round(Number($('seconds').value)) || startSeconds));
      const { refresh, ...rest } = item;
      const next = mode ? { ...rest, refresh: mode === 'interval' ? { mode, seconds } : { mode } } : rest;
      changeInlay(tiles.map(one => keyOf(one) === keyOf(item) ? next : one));
    };
    $('refresh').onchange = $('seconds').onchange = setRefresh;
    $('mode').value = item.mode;
    $('mode').onchange = () => changeInlay(tiles.map(one => keyOf(one) === keyOf(item) ? { ...one, mode: $('mode').value } : one));
  } else $('seconds-field').hidden = true;
  // An administrator's own query behind an app tile, for every user. It is saved at once, apart from the layout.
  const queryable = !kinetic && listing.overrides && definitionOf(item)?.queryable;
  $('query-field').hidden = !queryable;
  if (queryable) {
    const key = item.app + '/' + item.tile, current = listing.overrides[key];
    $('query').value = current ? (current.source === 'query' ? 'query:' : '') + current.id : '';
    $('query-reset').disabled = busy || !current;
    $('query-save').disabled = $('query').disabled = busy;
    // Only the overrides are taken from the answer: the layout and group assignments being edited keep the state they
    // were read in, so their own save still sees a change made elsewhere. The registry hash moves on only when the
    // stored assignments are still the ones this page holds.
    const put = (data, message) => work(message, async () => {
      const fresh = await call('tiles.override.put', { app: item.app, tile: item.tile, data, expectedHash: listing.hash, ...pageBoxes() });
      listing.overrides = fresh.overrides;
      if (JSON.stringify(fresh.assignments) === JSON.stringify(listing.assignments)) listing.hash = fresh.hash;
      say(data ? 'Saved. Every user now sees this query in the tile.' : 'Saved. The tile uses its app\'s query again.');
    });
    $('query-save').onclick = () => {
      const text = $('query').value.trim(), app = /^query:/i.test(text);
      if (!text) return say('Enter a BAQ ID, or query: and the ID of one of the app\'s queries.');
      put({ source: app ? 'query' : 'baq', id: app ? text.slice(6).trim() : text }, 'Checking the query...');
    };
    $('query-reset').onclick = () => put(null, 'Saving...');
  }
  const fixed = !kinetic && !group && item.mode === 'fixed';
  $('fixed-note').hidden = !fixed;
  // Data Discovery, IoT and KPI widgets and Collaborate need services Kinetic reaches only from Home itself.
  $('edit-tile').hidden = !kinetic || !type || ['Y', 'O', 'D', 'W', 'I', 'Q', 'N'].includes(type.type);
  $('edit-note').hidden = !kinetic || !$('edit-tile').hidden;
  $('edit-note').textContent = type ? `Kinetic needs a service this page does not use to edit a ${type.name}. Edit it on Home; here you can move, size or remove it.` : 'This page does not know this kind of tile. Edit it on Home; here you can move, size or remove it.';
  const canTab = !group && !full && tab?.Type !== 'A' && (!kinetic || canPromote(item.row, type));
  const canBack = !kinetic || canDemote(item.row, type);
  // A tab of its own is one of the Kinetic rows, so neither works on a published layout.
  // Not on a person's page, which changes its Kinetic tiles and tabs only.
  $('promote').hidden = !canTab || readOnly || !!person;
  $('demote').hidden = group || !!person || !full || readOnly || !canBack;
  $('remove').hidden = !canRemove(item);
  for (const id of ['refresh', 'seconds', 'mode', 'remove', 'edit-tile', 'promote', 'demote']) $(id).disabled = busy || (kinetic && readOnly);
  $('edit-tile').onclick = () => editKinetic(item.row);
  $('promote').onclick = () => promoteItem(item);
  $('demote').onclick = () => demoteItem(item);
  $('remove').onclick = () => removal(item);
}

// Kinetic re-creates a tile it edits: the old row goes and the tile takes the next ID and sequence.
function store(row, edited) {
  // A tile made in the editor (RowMod "A") stays a new tile when it is edited.
  if (row.RowMod !== 'A') replaced.set(edited, replaced.get(row) ?? row.TileID);
  home.HomeTile = home.HomeTile.filter(one => one !== row);
  edited.TileID = nextTileId(home);
  edited.Sequence = nextTileSequence(numbered(), edited.GroupID);
  edited.WebProperties.kinetic = true;
  home.HomeTile.push(edited);
  made.push(edited);
  const tab = tabOf(edited.GroupID);
  if (tab?.Type === 'A') tab.Title = edited.Title;
  selected = keyOf(kineticItem(edited));
}
async function editKinetic(row) {
  const full = tabOf(row.GroupID)?.Type === 'A';
  const edited = await editTile($('kt-dialog'), row, typeOf(row), services, { tab: full });
  if (!edited) return;
  // On a person's page Inlay writes the page and keeps every row's number (pageToStore), so the tile keeps its own.
  if (person) {
    Object.assign(row, edited, { TileID: row.TileID, GroupID: row.GroupID, Sequence: row.Sequence });
    if (full) tabOf(row.GroupID).Title = row.Title;
    selected = keyOf(kineticItem(row));
  } else store(row, edited);
  changeKinetic();
}
async function addKinetic(type) {
  // A new tile on a person's page never takes a number a stored row uses (admin.mjs reserveNumbers).
  const fresh = person ? reservePersonRow(newTile(home, type, current), 'HomeTile', person.read.page) : newTile(numbered(), type, current);
  const row = await editTile($('kt-dialog'), fresh, type, services, { adding: true });
  if (!row) return;
  home.HomeTile.push(row);
  if (!person) made.push(row);
  selected = keyOf(kineticItem(row));
  // A new tile takes its smallest size in the first free place, as a new app tile does, so no other tile moves.
  setBox(row, freePlace(itemsOn(current).filter(one => keyOf(one) !== keyOf(kineticItem(row))), type.min[0], type.min[1]));
  kineticChanged = true;
  replace(kineticItem(row), {});
  focusSelected();
}
// The selected tile takes the focus, so the keys work on it at once and a narrow page scrolls to it.
const focusSelected = () => $('grid').querySelector(`.tile[data-key="${CSS.escape(selected ?? '')}"]`)?.focus();
function addInlay(definition) {
  selected = keyOf(definition);
  if (group) return changeInlay(add(tiles, definition, 'default', null));
  // On the tab shown when it is an ordinary tab and Inlay keeps tiles there; else on the first tab.
  if (!plainTabs().some(one => one.GroupID === current)) current = firstTab().GroupID;
  const all = itemsOn(current);
  apply(current, readOnly ? add(all.filter(one => !fixedKinetic(one)), definition, 'user', all.filter(fixedKinetic)) : add(all, definition, 'user', []));
  focusSelected();
}
function promoteItem(item) {
  if (item.app === KINETIC) {
    current = promote(home, item.row).GroupID;
    return changeKinetic();
  }
  const tab = reserveTab(newGroup(home.HomeTileGroup, definitionOf(item).title, 'A'));
  home.HomeTileGroup.push(tab);
  current = tab.GroupID;
  kineticChanged = true;
  changeInlay(tiles.map(one => { if (keyOf(one) !== keyOf(item)) return one; const { onTab, ...rest } = one; return { ...rest, tab: tab.GroupID }; }));
}
// Moves an app tile to another ordinary tab, into the first free place there; that tab is shown.
function moveToTab(item, target) {
  if (item.app === KINETIC || target === current || !plainTabs().some(one => one.GroupID === target)) return draw();
  const { tab, onTab, ...rest } = item;
  tiles = tiles.filter(one => keyOf(one) !== keyOf(item));
  current = target;
  selected = keyOf(item);
  const all = itemsOn(target), moved = { ...rest, ...freePlace(all, rest.w, rest.h) };
  apply(target, readOnly ? place(all.filter(one => !fixedKinetic(one)), moved, all.filter(fixedKinetic)) : place(all, moved, []));
  sayUndo(`Moved to the tab ${tabName(target)}. ${unsavedText()}`);
  focusSelected();
}
// The tab name under the pointer while an app tile is dragged: where it would go. null when there is none.
function dropTab(event, item) {
  if (group || item.app === KINETIC) return null;
  // The dragged tile is under the pointer, so the tab name is looked for below it.
  const id = Number(document.elementsFromPoint(event.clientX, event.clientY).map(node => node.closest?.('.kt-tab')).find(Boolean)?.dataset.tab);
  return id !== current && plainTabs().some(one => one.GroupID === id) ? id : null;
}
const markDrop = id => { for (const node of document.querySelectorAll('.kt-tab')) node.classList.toggle('drop-target', Number(node.dataset.tab) === id); };
function demoteItem(item) {
  const tab = tabOf(current);
  if (item.app === KINETIC) {
    // Kinetic puts the tile back at the top left; the tiles it covers give way, as they do for an app tile.
    const back = demote(home, tab);
    if (!back) { current = shownFirst(); return changeKinetic(); }
    current = back.GroupID;
    kineticChanged = true;
    return replace(kineticItem(item.row), {});
  }
  home.HomeTileGroup = home.HomeTileGroup.filter(one => one !== tab);
  kineticChanged = true;
  current = firstTab().GroupID;
  const { tab: gone, ...back } = item;
  tiles = tiles.filter(one => keyOf(one) !== keyOf(item));
  inlayChanged = true;
  const all = itemsOn(current);
  apply(current, readOnly ? place(all.filter(one => !fixedKinetic(one)), back, all.filter(fixedKinetic)) : place(all, back, []));
}
function removeItem(item) {
  selected = null;
  const tab = group ? null : tabOf(current);
  if (tab?.Type === 'A') {
    // The tab of its own goes with its tile, as Remove tab removes a tab: a page left with no tab gets a new Home tab.
    home.HomeTile = home.HomeTile.filter(row => row.GroupID !== tab.GroupID);
    const added = removeTab(home, tab);
    if (added) reserveTab(added);
    current = shownFirst();
    kineticChanged = true;
  } else if (item.app === KINETIC) {
    home.HomeTile = home.HomeTile.filter(row => row !== item.row);
    return changeKinetic();
  }
  if (item.app !== KINETIC) return changeInlay(tiles.filter(one => keyOf(one) !== keyOf(item)));
  changeKinetic();
}

// One step at a time: a step asked for while another runs is not started, so two steps never interleave their reads and
// writes (for example a person's page read while the signed-in user's own page is copied).
async function work(message, run) {
  if (busy) return;
  busy = true;
  say(message);
  if (listing) draw();
  // An open History turns its buttons off too while the step runs.
  if ($('history').open) drawHistory();
  try { await run(); } catch (error) {
    say(error.message, true);
    // A save Kinetic refused keeps the changes; Try again saves them again.
    if (error.retry) $('status').append(' ', make('button', { type: 'button', className: 'link-button', textContent: 'Try again', onclick: () => $('save').click() }));
  } finally {
    busy = false;
    if (listing) draw();
    // An open History shows the page now arranged, and its buttons follow the step that ended.
    if ($('history').open) drawHistory();
    whenIdle();
  }
}
// Switching to another page reads it into the editor's state. If a read fails part way, the page shown before is put
// back whole, so the editor never holds one page under another's name.
async function switching(run) {
  const before = { person, group, home, loaded, readOnly, readOnlyUnknown, readOnlyReason, current, storedTabs, readFirst, inlayRows, made, listing,
    inlayChanged, kineticChanged };
  try { await run(); } catch (error) {
    ({ person, group, home, loaded, readOnly, readOnlyUnknown, readOnlyReason, current, storedTabs, readFirst, inlayRows, made, listing,
      inlayChanged, kineticChanged } = before);
    throw error;
  }
}
// Runs waiting steps once the editor has no work running and no tile or tab form open, one at a time: a step that
// starts work leaves the rest waiting until that work ends.
const idleWaiters = [];
function whenIdle(step) {
  if (step) idleWaiters.push(step);
  while (idleWaiters.length && !busy && !$('kt-dialog').open && !$('ask-dialog').open) idleWaiters.shift()();
}
$('kt-dialog').addEventListener('close', () => setTimeout(whenIdle));
$('ask-dialog').addEventListener('close', () => setTimeout(whenIdle));
// Asks a question in the editor's own dialog and answers whether the person chose yes. The browser's confirm() blocks the
// whole page until answered, and inside the Kinetic frame it can be left with no visible box, which freezes the page.
// One question at a time: a question asked while one is open is declined. The answer comes from the dialog's own close event.
let asking = null;
function ask(title, text, yes) {
  if (asking) return Promise.resolve(false);
  const dialog = $('ask-dialog');
  $('ask-title').textContent = title; $('ask-text').textContent = text; $('ask-go').textContent = yes;
  dialog.returnValue = '';
  asking = new Promise(done => dialog.addEventListener('close', () => { asking = null; done(dialog.returnValue === 'yes'); }, { once: true }));
  dialog.showModal();
  return asking;
}
$('ask-go').onclick = () => $('ask-dialog').close('yes');
$('ask-cancel').onclick = () => $('ask-dialog').close('');
keepTabInside($('ask-dialog'));
// Reads the signed-in user's own page and their tiles. A security group's arrangement uses this page too: Inlay places a
// group's tiles around its Kinetic tiles.
// ownStamp: for a security manager, the revision and app tiles digest of their own page (homelayout.read), read by
// readPage before the page and its tiles each time they are read (load, save, put back), so Publish publishes only the
// page shown: a change made after it was read refuses the publish.
let ownStamp = null;
async function readStamp() {
  // Only a security manager can read it; once the listing says the user is not one, it is not asked for again. The
  // signed-in user's ID comes from homelayout.users, read here the first time.
  if (listing?.admin === false) return null;
  if (!me) {
    const answer = await call('homelayout.users', {}).catch(() => null);
    if (answer) { users = answer.users ?? []; me = typeof answer.me === 'string' ? answer.me : ''; }
  }
  return me ? call('homelayout.read', { user: me }).catch(() => null) : null;
}
async function readOwn() {
  await readPage();
  // The stamp read with the page holds only together with the app tiles read now: if they cannot be read, the stamp is
  // dropped, so Publish is refused until the page and its tiles are read again (the tiles shown may be older).
  try { listing = await call('tiles.list', { ...pageBoxes() }); }
  catch (error) { ownStamp = null; throw error; }
  // A tab this page added is numbered only now that the stored tiles are known; the tiles are asked for again. If that
  // fails the editor is not shown, so nothing is saved from a page drawn without its tiles.
  try { if (reserveAdded()) listing = await call('tiles.list', { ...pageBoxes() }); }
  catch (error) { listing = null; ownStamp = null; throw error; }
}
const load = () => work('Loading tiles...', async () => {
  await readOwn();
  services ??= kineticServices(epicor);
  show();
  say('Ready.');
});
// Reads a person's page into the editor, with the changes administrators made to it. Nothing changes until both are read.
async function readPersonPage(id) {
  // A person who follows a published layout sees that layout: it is shown, read-only, so the page is not blank.
  const next = await readShown(id);
  const changes = await call('homelayout.audit', { user: next.read.user });
  person = { id: next.read.user, read: next.read, apps: next.apps, appTabs: next.appTabs, highestTab: next.highestTab, appsNote: next.appsNote,
    blocked: personBlocked(next), history: { entries: changes.entries ?? [], next: changes.next, more: !!changes.more } };
  group = '';
  home = next.home;
  personApps = [];
  readOnly = !!person.blocked; readOnlyUnknown = false; readOnlyReason = '';
  made = []; inlayRows = []; storedTabs = new Set(); loaded = '';
  // The page as read has no changes, so its app tiles and their tabs are shown, and the first of all its tabs is shown.
  inlayChanged = kineticChanged = false;
  current = home ? shownFirst() : null;
}

// Reads a published layout into the editor, read-only, as people who follow it see it (without anyone's app tiles).
async function readLayoutPage(one) {
  const shown = await call('homelayout.layout', { tenant: one.tenant, layout: one.layout });
  const layout = { tenant: shown.tenant, layout: shown.layout, description: shown.description, code: shown.code, row: shown.row, system: !!one.system, allowed: shown.allowed };
  person = { id: '', layout, read: { user: '', supported: !!shown.supported, published: shown.layout, page: shown.page ?? null, revision: '' },
    apps: [], appTabs: [], highestTab: null, appsNote: '',
    blocked: shown.supported ? 'A published layout is not changed in place. To change it, copy it to your own page, change it there and publish it again.' // A layout stored in a form this version does not read (the Kinetic system layouts, for one) can still be given
      // to people as it is; only a copy of it needs its tiles read.
      : 'Kinetic stores this layout in a form Home Tiles does not read, so its tiles are not shown here. It can still be given to people as it is, but not as a copy.',
    history: { entries: [], more: false } };
  group = '';
  home = shown.supported ? readHome(shown.page) : null;
  personApps = [];
  readOnly = true; readOnlyUnknown = false; readOnlyReason = '';
  made = []; inlayRows = []; storedTabs = new Set(); loaded = '';
  inlayChanged = kineticChanged = false;
  current = home ? shownFirst() : null;
}
const layoutName = one => one.description && one.description !== one.layout ? `${one.description} (${one.layout})` : one.layout;
// Who a security code lets pick a layout, in words (homelayout.allowed).
function allowedText(allowed) {
  if (!allowed) return '';
  if (allowed.everyone) return `Security code ${allowed.code} lets everyone pick it.`;
  const parts = [allowed.groups.length && `the security group${allowed.groups.length === 1 ? '' : 's'} ${allowed.groups.map(groupLabel).join(', ')}`,
    allowed.users.length && `${allowed.users.length === 1 ? 'the person' : 'the people'} ${allowed.users.map(plainName).join(', ')}`].filter(Boolean);
  return parts.length ? `Security code ${allowed.code} lets ${parts.join(' and ')} pick it, and every security manager.`
    : `Security code ${allowed.code} names no one, so only security managers can pick it.`;
}
async function loadLayouts() {
  try { layouts = (await call('homelayout.layouts', {})).layouts ?? []; layoutsNote = ''; }
  catch (error) { layouts = []; layoutsNote = `Published layouts could not be read: ${error.message}`; }
}

// A save of a security manager's own page (its Kinetic rows, its app tiles or both), listed in History with a backup of
// both so it can be put back (homelayout.own). The entry is opened before anything is saved and closed after. A save that fails keeps its entry open,
// listed as one that may not have finished, because a lost answer does not prove the page was not changed. If History
// cannot take the entry, the page is still saved and historyNote says why it is not listed.
let historyNote = '';
// The time of a save that changed the signed-in user's Home. Edit Home's script on the Home page reads it and reloads
// Home once when Home was read before it (web/home-tiles/edit-home.js).
const homeChanged = () => { try { localStorage.setItem('inlay.home.saved', String(Date.now())); } catch { /* Home then shows it after a reload. */ } };
// When Home shows a saved change: over Home (Edit Home's panel, which marks the app's body, src/home-host.mjs) Home reloads
// as the panel closes; in the whole app the person sees it on going back to Home.
const homeShowsIt = () => document.body?.hasAttribute('data-inlay-over-home') ? 'when you close the editor' : 'when you go back to Home';
// counts: what the editor changed (admin.mjs ownChanges), which History shows for the save.
async function recorded(save, counts) {
  historyNote = '';
  if (!listing?.admin) { const saved = await save(); homeChanged(); return saved; }
  let entry = null;
  try { entry = (await call('homelayout.own', { step: 'begin' })).entry; }
  catch (error) { historyNote = ` History could not list this save: ${error.message}`; }
  let answer;
  try { answer = await save(); }
  catch (error) { if (entry) refreshAudit(); throw error; }
  homeChanged();
  if (entry) {
    try { await call('homelayout.own', { step: 'done', entry, ...(counts ? { counts } : {}) }); }
    catch (error) { historyNote = ` History lists this save as one that may not have finished: ${error.message}`; }
  }
  refreshAudit();
  return answer;
}
// Saves the user's own page: first the Inlay tiles (Inlay refuses if they changed elsewhere), then the Kinetic rows, after
// checking that nothing changed them since this page read them. Kinetic replaces the whole page with what it is sent.
async function saveOwn() {
  if (kineticChanged && fingerprint(await readStored()) !== loaded)
    throw Error('Your Home page was changed somewhere else after this page read it. Nothing was saved. Reload this page and make your changes again.');
  // From the page as read to the page as changed here. Saving numbers tabs and new tiles again, which the counts leave out,
  // so a save tried again after a failure counts the same.
  const counts = kineticChanged ? ownChanges(JSON.parse(savedKinetic), [home.HomeTileGroup, home.HomeTile], row => replaced.get(row))
    : { added: 0, changed: 0, removed: 0 };
  await recorded(saveOwnParts, counts);
  await readPage();
  // What Kinetic stored is the saved page now, so a failed read below does not send it again.
  savedKinetic = kineticText();
  // An app tile on a tab that became the first in this save is a first-tab tile at its place now: the Home save directive
  // stored it so, and this answer draws it so.
  listing = await call('tiles.list', { ...pageBoxes() });
}
async function saveOwnParts() {
  let inlaySaved = false;
  if (inlayChanged) {
    listing = await call('tiles.user.put', { layout: userLayout(listing, tiles), userRevision: listing.userRevision, ...pageBoxes() });
    inlaySaved = true;
    // Stored now, even if the rest is not: undoing back past this is a change again.
    savedTiles = JSON.stringify(tiles);
    homeChanged();
  }
  if (kineticChanged) {
    // Checked again here: Home in another window could have saved while the Inlay tiles were being saved.
    if (inlaySaved && fingerprint(await readStored()) !== loaded)
      throw Error('Your Inlay tiles were saved, but your Home page was changed somewhere else after this page read it, so the rest was not saved. Reload this page and make those changes again.');
    renumber(numbered(), made);
    try {
      await epicor.bo.call('Ice.BO.ShellLayoutSvc', 'UpdateHomePageForUser', { ...PAGE, homePageData: homePageData(home, new Set(tiles.filter(one => one.tab != null).map(one => one.tab))) });
      savedKinetic = kineticText();
    } catch (error) {
      // The changes stay in the editor, so Save can be tried again: the Inlay tiles are stored and only the Kinetic rows
      // are sent again. App tiles on a tab Kinetic has not saved yet are drawn on the first tab of Home until it does.
      const stranded = tiles.filter(one => tabOf(one.tab ?? one.onTab)?.RowMod === 'A').map(one => definitionOf(one).title);
      const where = stranded.length
        ? ` Until it does, Home shows ${stranded.join(', ')} on its first tab, because ${stranded.length === 1 ? 'its' : 'their'} new tab is not saved yet.` : '';
      throw Object.assign(Error(inlaySaved
        ? `Your app tiles were saved, but Kinetic did not save the rest of your Home page: ${error.message}${where} Your changes are still here: try again, or choose Discard changes to go back to what is stored.`
        : `Kinetic did not save your Home page: ${error.message} Your changes are still here: try again, or choose Discard changes.`), { retry: true });
    }
  }
}

async function loadGroups() {
  const answer = await epicor.bo.call('Ice.BO.SecGroupSvc', 'GetList', { whereClause: '', pageSize: 0, absolutePage: 0 });
  const rows = answer?.returnObj?.SecGroupList ?? answer?.returnObj?.SecGroup ?? answer?.SecGroupList;
  if (!Array.isArray(rows)) throw Error('Kinetic returned no security group list.');
  // An assignment for a group that no longer exists stays reachable, so it can be removed.
  const found = new Map([...listing.assignments.filter(one => one.group).map(one => [one.group.toLowerCase(), { code: one.group, name: one.group }]),
    ...rows.map(row => [row.SecGroupCode.toLowerCase(), { code: row.SecGroupCode, name: row.SecGroupDesc || row.SecGroupCode }])]);
  groups = [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
const groupLabel = code => { const one = groups.find(each => each.code.toLowerCase() === code.toLowerCase()); return !one || one.name === one.code ? code : `${one.name} (${one.code})`; };

attachThemeSwitch($('theme-toggle'));
$('undo').onclick = () => work('Discarding...', async () => {
  // The page and the app tiles are read again together, so the publish stamp read with the page matches the tiles shown.
  if (person) await readPersonPage(person.id); else if (kineticChanged) await readOwn();
  show(); say('Changes discarded.');
});
// Saves a person's page: Inlay keeps the page it replaces as a backup and refuses if the page changed since it was read.
async function savePerson() {
  // App tiles of tabs added here, on tabs the page still has: given to the person with the page (homelayout.write apps). A
  // tab of its own that holds only such a tile is stored with the page, so the tile has its tab.
  const apps = pendingApps();
  const who = person.id, answer = await call('homelayout.write', { user: who, revision: person.read.revision,
    page: pageToStore(home, person.read.page, new Set(apps.filter(one => one.tab != null).map(one => one.tab))), ...(apps.length ? { apps } : {}) });
  // Stored now, even if reading it again fails: undoing back past this is a change again.
  savedKinetic = kineticText();
  await readPersonPage(who);
  refreshAudit();
  show();
  say(answer.unchanged ? 'Nothing changed, so nothing was saved.'
    : `Saved. ${plainName(who)} sees the change the next time Home opens. If they have Home open now, Home asks them to reload before they can save a change of their own.`);
}
// Saves what the editor shows: a person's page, a security group's tiles, or the user's own page. Used by Save and by
// the leave question.
async function saveEditor() {
  if (person) return savePerson();
  historyNote = '';
  if (group) {
    listing = await call('tiles.site.put', { assignments: groupAssignments(listing.assignments, group, tiles), expectedHash: listing.hash, ...pageBoxes() });
    savedTiles = JSON.stringify(tiles);
    // A group the signed-in user is in changes the Inlay rows on their own page.
    homeChanged();
    await readPage();
  } else await saveOwn();
  show();
  say(`Saved. Home shows the change ${homeShowsIt()}.${historyNote}`);
}
$('save').onclick = () => work('Saving...', saveEditor);
$('copy-layout').onclick = () => work('Making a copy of the published layout...', async () => {
  // As Kinetic does it: the copy is made into the user's own page ("Default"), not into the published layout.
  await recorded(() => epicor.bo.call('Ice.BO.ShellLayoutSvc', 'SaveShellLayoutAsPersonal', PAGE));
  await readPage();
  show();
  say(readOnly ? 'Kinetic made no copy you can change.' : `Your Home page is now a copy of the published layout. You can change its Kinetic tiles.${historyNote}`, readOnly);
});
$('add-tab').onclick = async () => {
  const values = await editTab($('kt-dialog'), { Title: '', Retain: false }, [], { adding: true });
  if (!values) return;
  const tab = reserveTab(Object.assign(newGroup(home.HomeTileGroup, values.Title, 'L'), { Retain: values.Retain }));
  home.HomeTileGroup.push(tab);
  current = tab.GroupID;
  changeKinetic();
};
$('edit-tab').onclick = async () => {
  const tab = tabOf(current), values = await editTab($('kt-dialog'), tab, home.HomeTile.filter(row => row.GroupID === tab.GroupID));
  if (!values) return;
  Object.assign(tab, values);
  changeKinetic();
};
$('tab-left').onclick = () => { moveTab(home, tabOf(current), -1); changeKinetic(); };
$('tab-right').onclick = () => { moveTab(home, tabOf(current), 1); changeKinetic(); };
// Delete or Backspace on a focused tile removes it, as its Remove button does. The grid takes the focus afterwards.
$('grid').tabIndex = -1;
const arrowRun = createArrowRun();
// An arrow key moves the focused tile one cell, Shift and an arrow sizes it, as dragging does; the tile keeps the focus.
$('grid').addEventListener('keydown', event => {
  const node = event.target.closest?.('.tile');
  const step = arrowStep(event);
  if (!node || busy || !(step || isRemoveKey(event))) return;
  const item = (group ? tiles : itemsOn(current)).find(one => keyOf(one) === node.dataset.key);
  if (!item) return;
  if (step) {
    event.preventDefault();
    if (!group && tabOf(current)?.Type === 'A' || fixedKinetic(item)) return;
    selected = keyOf(item);
    // Each step of a run of arrow moves places from the tab as it was before the run (comforts.mjs createArrowRun).
    const context = group ? `group:${group}` : `tab:${current}`, now = () => group ? tiles : itemsOn(current);
    replace(item, stepped(item, step), arrowRun.from(context, keyOf(item), now()));
    arrowRun.placed(now());
    $('grid').querySelector(`.tile[data-key="${CSS.escape(selected)}"]`)?.focus();
    return;
  }
  if (!canRemove(item)) return;
  event.preventDefault();
  removal(item);
});
$('readonly-retry').onclick = () => work('Checking whether your Kinetic tiles can be changed...', async () => {
  await checkReadOnly();
  say(readOnlyUnknown ? 'Still could not tell whether your Kinetic tiles can be changed.' : 'Ready.', readOnlyUnknown);
});
$('arrange').onclick = arrangeTiles;
$('step-undo').onclick = stepUndo;
$('step-redo').onclick = stepRedo;
// Ctrl+Z and Ctrl+Y anywhere in this editor; the section below handles its own. Not while a form is open.
document.addEventListener('keydown', event => {
  const which = historyKey(event);
  if (!which || event.defaultPrevented || busy || $('editor').hidden || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  if (which === 'undo') stepUndo(); else stepRedo();
});
$('remove-tab').onclick = async () => {
  const tab = tabOf(current), items = itemsOn(current);
  if (items.length && !await ask('Remove a tab', `The tab ${tab.Title || ''} and its ${items.length} tile${items.length === 1 ? '' : 's'} are removed from this page. Nothing is saved until you choose Save.`, 'Remove')) return;
  // The page could have changed while the question was open (a reload after the section below changed it).
  if (tabOf(tab.GroupID) !== tab || busy) return;
  const inlay = items.filter(item => item.app !== KINETIC);
  const added = removeTab(home, tab);
  // The Home tab a page with no tab left gets is a new tab: numbered as Add tab numbers one.
  if (added) reserveTab(added);
  kineticChanged = true;
  current = shownFirst();
  selected = null;
  // The app tiles on the removed tab go with it, as Remove takes them off the page. When the first tab went, another tab
  // is first now, and its app tiles are on it without naming it.
  const next = settleTabs(tiles.filter(one => !inlay.some(item => keyOf(item) === keyOf(one))), home.HomeTileGroup, firstTab().GroupID, firstBoxes());
  if (JSON.stringify(next) !== JSON.stringify(tiles)) return changeInlay(next);
  changeKinetic();
};

// Tabs from another page or a file, and tabs to a file (bundle.mjs, docs/HOME-TILES.md "Copying, exporting and importing
// tabs"). Added tabs are unsaved changes like any other: Save stores them by the page's own route, and on a person's page
// their app tiles are given to that person when the page is saved (personApps).
let tabsMode = '', tabsSource = null, tabsReady = null;
// The app tiles added to a person's page since it was read, given to them when the page is saved (homelayout.write apps).
let personApps = [];
// Those whose tab the page still has: an undone or removed tab takes its app tiles with it.
const pendingApps = () => personApps.filter(one => home?.HomeTileGroup.some(tab => tab.GroupID === (one.tab ?? one.onTab)));
const tabsTitle = one => one.Title || 'Tab';
// The page shown, as a source of tabs: its tabs, its app tiles and the first tab.
const shownSource = () => ({ home, tabs: shownTabs(), apps: person ? (appsShown() ? person.apps : []) : tiles, firstId: firstTab().GroupID, tabOf });
function drawTabsPick(tabs) {
  $('tabs-pick').replaceChildren(...tabs.map(one => make('li', {}, make('label', {},
    make('input', { type: 'checkbox', value: String(one.GroupID ?? one.index), checked: tabsMode === 'out' ? one.GroupID === current : true }), ` ${tabsTitle(one)}`))));
  $('tabs-pick-area').hidden = !tabs.length;
}
const pickedTabs = () => [...$('tabs-pick').querySelectorAll('input:checked')].map(box => box.value);
// tabsRound: changes with every new source, file or choice of tabs, so the answer of a check made for an earlier one is
// dropped when it comes in (checkTabs).
let tabsRound = 0;
function tabsReset() { tabsRound++; tabsReady = null; $('tabs-check-area').hidden = true; clearPictures($('tabs-picture')); $('tabs-error').textContent = ''; $('tabs-note').textContent = ''; }
$('tabs-out').onclick = () => {
  tabsMode = 'out'; tabsReset();
  $('tabs-title').textContent = 'Export tabs';
  $('tabs-source-area').hidden = true;
  $('tabs-pick-legend').textContent = 'Tabs to put in the file';
  drawTabsPick(shownTabs());
  $('tabs-note').textContent = 'The file holds the tabs, their tiles, the pictures of image tiles and the app tiles on them. It holds no user, password or company.';
  $('tabs-go').textContent = 'Export';
  $('tabs-dialog').showModal();
};
$('tabs-in').onclick = () => {
  tabsMode = 'in'; tabsReset(); tabsSource = null;
  $('tabs-title').textContent = person ? `Add tabs to ${plainName(person.id)}'s Home page` : 'Add tabs to your Home page';
  $('tabs-source-area').hidden = false;
  // A security manager may take tabs from anyone's page; everyone may take them from a file.
  const others = listing?.admin ? users.filter(user => user.id.toLowerCase() !== (person?.id ?? me).toLowerCase()) : [];
  $('tabs-source').replaceChildren(make('option', { value: '', textContent: 'A tab file' }),
    ...(person && me ? [make('option', { value: me, textContent: 'My Home page' })] : []),
    ...others.filter(user => user.id.toLowerCase() !== me.toLowerCase()).map(user => make('option', { value: user.id, textContent: `${nameOf(user.id)}'s Home page` })));
  $('tabs-file').value = '';
  $('tabs-file-field').hidden = false;
  $('tabs-pick-legend').textContent = 'Tabs to add';
  drawTabsPick([]);
  $('tabs-go').textContent = 'Next';
  $('tabs-dialog').showModal();
};
$('tabs-cancel').onclick = () => $('tabs-dialog').close();
$('tabs-dialog').addEventListener('close', () => setTimeout(whenIdle));
keepTabInside($('tabs-dialog'));
// The source chosen: a file read into a bundle, or a person's page read as the editor reads one.
$('tabs-source').onchange = async () => {
  tabsReset(); tabsSource = null; drawTabsPick([]);
  const who = $('tabs-source').value;
  $('tabs-file-field').hidden = !!who;
  if (!who) return;
  $('tabs-note').textContent = `Reading ${plainName(who)}'s Home page...`;
  try {
    const read = await readPerson({ call, epicor, user: who });
    if (!read.home) throw Error(personBlocked(read) || 'That page cannot be read here.');
    if ($('tabs-source').value !== who) return;
    const appTabs = read.appTabs.filter(one => read.apps.some(app => app.tab === one.GroupID));
    const tabs = [...tabsOf(read.home), ...appTabs].sort((a, b) => (Number(a.WebProperties.sequence) || 0) - (Number(b.WebProperties.sequence) || 0));
    const firstId = [...read.home.HomeTileGroup].sort((a, b) => (Number(a.Sequence) || 0) - (Number(b.Sequence) || 0) || a.GroupID - b.GroupID)[0]?.GroupID;
    tabsSource = { home: read.home, tabs, apps: read.apps, firstId, tabOf: id => read.home.HomeTileGroup.find(one => one.GroupID === id) ?? appTabs.find(one => one.GroupID === id) };
    $('tabs-note').textContent = '';
    drawTabsPick(tabs);
  } catch (error) { $('tabs-note').textContent = ''; $('tabs-error').textContent = `That page could not be read: ${error.message}`; }
};
$('tabs-file').onchange = async () => {
  tabsReset(); tabsSource = null; drawTabsPick([]);
  const file = $('tabs-file').files?.[0];
  if (!file) return;
  try {
    const bundle = readBundle(await file.text());
    tabsSource = { bundle };
    drawTabsPick(bundle.tabs.map((one, index) => ({ ...one, index })));
  } catch (error) { $('tabs-error').textContent = error.message; }
};
$('tabs-pick').onchange = () => { if (tabsMode === 'in') { tabsRound++; tabsReady = null; $('tabs-check-area').hidden = true; clearPictures($('tabs-picture')); $('tabs-go').textContent = 'Next'; } };
const sourceImages = () => (services ??= kineticServices(epicor)).readImage;
// The chosen tabs of the source as a bundle.
async function chosenBundle(source, picked) {
  if (source.bundle) return { ...source.bundle, tabs: picked.map(index => source.bundle.tabs[Number(index)]) };
  return makeBundle({ home: source.home, apps: source.apps, tabIds: picked.map(Number), firstId: source.firstId, tabOf: source.tabOf, readImage: sourceImages() });
}
$('tabs-go').onclick = async () => {
  $('tabs-error').textContent = '';
  const picked = pickedTabs();
  if (!picked.length) { $('tabs-error').textContent = 'Choose at least one tab.'; return; }
  if (busy) return;
  if (tabsMode === 'out') {
    $('tabs-dialog').close();
    return work('Exporting tabs...', async () => {
      const bundle = await chosenBundle(shownSource(), picked);
      const link = make('a', { href: URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })),
        download: `home-tabs-${bundle.tabs.length === 1 ? (bundle.tabs[0].Title || 'tab').replace(/[^\w-]+/g, '-').toLowerCase() : 'page'}.json` });
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      say(`Exported ${bundle.tabs.length} tab${bundle.tabs.length === 1 ? '' : 's'}.`);
    });
  }
  if (!tabsSource) { $('tabs-error').textContent = 'Choose a tab file or a page first.'; return; }
  if (!tabsReady || tabsReady.round !== tabsRound || tabsReady.picked.join(',') !== picked.join(',')) return checkTabs(picked);
  const ready = tabsReady;
  $('tabs-dialog').close();
  work('Adding tabs...', async () => {
    const added = await addBundle({ home, bundle: ready.bundle, reserveTab, nextTile: () => nextTileId(home), saveImage: blob => (services ??= kineticServices(epicor)).saveImage(blob) });
    const left = placeApps(added.apps, ready.blocked);
    current = added.tabs[0]?.GroupID ?? current;
    selected = null;
    kineticChanged = true;
    draw();
    const parts = [`Added ${added.tabs.length} tab${added.tabs.length === 1 ? '' : 's'}. Nothing is saved until you choose Save.`];
    if (ready.problems.length) parts.push(`${ready.problems.length} tile${ready.problems.length === 1 ? '' : 's'} cannot be opened by ${person ? plainName(person.id) : 'you'}; they show as not available.`);
    if (left.length) parts.push(`Not added, already on the page: ${left.join(', ')}.`);
    report(parts.join(' '), () => { if (!$('step-undo').disabled) stepUndo(); }, 'Undo');
  });
};
// Checks the chosen tabs against what the page's owner can open (homelayout.access), then lists what does not pass. The
// tabs are added with those tiles too: each shows as not available, as on Home, and the list says why.
async function checkTabs(picked) {
  const round = tabsRound, source = tabsSource;
  $('tabs-note').textContent = 'Checking what the tabs need...';
  $('tabs-go').disabled = true;
  try {
    const bundle = await chosenBundle(source, picked);
    const tilesAll = bundle.tabs.flatMap(one => one.tiles), appsAll = bundle.tabs.flatMap(one => one.apps);
    const answer = await call('homelayout.access', { ...(person ? { user: person.id } : {}),
      menus: [...new Set(tilesAll.flatMap(menusOf))], queries: [...new Set(tilesAll.map(one => one.BaqId).filter(Boolean))],
      apps: [...new Set(appsAll.map(one => `${one.app}/${one.tile}`))] });
    // The source or the choice changed while this ran: this answer is for tabs no longer chosen.
    if (round !== tabsRound || source !== tabsSource) return;
    const lower = list => new Set((list ?? []).map(one => String(one).toLowerCase()));
    const noMenus = lower(answer.menus), noQueries = lower(answer.queries), noApps = lower(answer.apps);
    const asked = list => new Set(list.map(one => String(one).toLowerCase()));
    const access = {
      menus: new Set([...asked(tilesAll.flatMap(menusOf))].filter(one => !noMenus.has(one))),
      queries: new Set([...asked(tilesAll.map(one => one.BaqId).filter(Boolean))].filter(one => !noQueries.has(one))),
      apps: new Set([...asked(appsAll.map(one => `${one.app}/${one.tile}`))].filter(one => !noApps.has(one)))
    };
    const problems = unmatched(bundle, access);
    $('tabs-check-area').hidden = false;
    // Kinetic 2024.2 cannot check another person's security codes, so those tiles are named, not judged.
    const notChecked = (answer.unchecked ?? []).length;
    $('tabs-check-lead').textContent = problems.length
      ? `${person ? plainName(person.id) : 'You'} cannot open ${problems.length === 1 ? 'this tile' : `these ${problems.length} tiles`}. The tabs are added with ${problems.length === 1 ? 'it' : 'them'}, shown as not available, and nothing is changed for them until you save.`
      : notChecked
        ? `${person ? plainName(person.id) : 'You'} can open every tile on ${bundle.tabs.length === 1 ? 'this tab' : 'these tabs'} that could be checked.`
        : `${person ? plainName(person.id) : 'You'} can open every tile on ${bundle.tabs.length === 1 ? 'this tab' : 'these tabs'}.`;
    if (notChecked) $('tabs-check-lead').textContent += ` This Kinetic version cannot check ${notChecked === 1 ? 'one menu or app' : `${notChecked} menus and apps`} for ${person ? plainName(person.id) : 'you'} (${answer.unchecked.join(', ')}); Kinetic still decides when ${person ? 'they open' : 'you open'} ${notChecked === 1 ? 'it' : 'them'}.`;
    $('tabs-check').replaceChildren(...problems.map(one => make('li', {}, make('div', {}, make('strong', { textContent: `${one.title} (${one.tab})` }), make('small', { textContent: one.reason })))));
    // The page after the tabs are added, opened on the first new tab: an app tile the owner cannot have, or one already
    // on the page, is not added (placeApps), so it is not shown.
    const shown = shownSource(), top = Math.max(0, ...shown.tabs.map(one => Number(one.WebProperties?.sequence) || 0));
    const extra = bundlePage(bundle, -1, top), plan = planApps(extra.apps, noApps, appKeysOnPage());
    clearPictures($('tabs-picture'));
    $('tabs-picture').replaceChildren(pictures(drawPicture(`${person ? `${plainName(person.id)}'s page` : 'Your page'} with the new ${bundle.tabs.length === 1 ? 'tab' : 'tabs'}`,
      pictureOf({ home: { HomeTileGroup: [...home.HomeTileGroup, ...extra.home.HomeTileGroup], HomeTile: [...home.HomeTile, ...extra.home.HomeTile] },
        apps: [...shown.apps, ...plan.added], firstId: shown.firstId, extraTabs: person && appsShown() ? person.appTabs.filter(one => appTabOf(one.GroupID)) : [],
        added: extra.ids, titleOf: appTitle }))));
    // Ready only once the whole review is drawn: a review that failed part way is reviewed again, never added.
    tabsReady = { bundle, problems, blocked: noApps, round, picked };
    $('tabs-go').textContent = `Add ${bundle.tabs.length} tab${bundle.tabs.length === 1 ? '' : 's'}`;
    $('tabs-note').textContent = '';
  } catch (error) {
    if (round !== tabsRound) return;
    tabsReady = null;
    $('tabs-check-area').hidden = true; clearPictures($('tabs-picture')); $('tabs-go').textContent = 'Next';
    $('tabs-note').textContent = ''; $('tabs-error').textContent = `The tabs could not be checked: ${error.message} Choose Next to check them again.`;
  } finally { $('tabs-go').disabled = false; }
}
// Puts the app tiles of added tabs on the page. On the signed-in user's own page they join the app tiles saved with Save,
// at their place on their new tab; on a person's page they are given to the person when the page is saved. An app tile
// already on the page stays where it is: a page holds each app tile once. An app tile the owner cannot open is not added
// (it is listed before adding). Answers the titles of the tiles not added because the page has them.
// The review draws the same plan (picture.mjs planApps), from the same app tiles on the page (appKeysOnPage).
const appKeysOnPage = () => (person ? [...person.apps, ...personApps] : tiles).map(keyOf);
function placeApps(apps, blocked) {
  const { added, left } = planApps(apps, blocked, appKeysOnPage());
  if (person) personApps.push(...added);
  else if (added.length) { tiles = [...tiles, ...added.map(placed => fit(placed, definitionOf(placed).size))]; inlayChanged = true; }
  return left.map(one => definitionOf(one).title);
}
// The header: whose page is arranged (Arranging), History and About.
const INTRO = {
  own: 'Add, change, arrange and remove the tiles and tabs on your own Home page: the Kinetic tiles and the tiles of your apps.',
  group: 'Everyone in this security group who can open the app gets these Inlay tiles. A user can remove a default tile, but not a fixed one.',
  person: "Change, arrange and remove the Kinetic tiles and tabs on this person's Home page, as they see it. Their app tiles are shown, not changed.",
  layout: 'A published layout, as the people who pick it see it. Give it to people, change who can pick it, or unpublish it.'
};
function drawHeader() {
  const label = isLayout() ? `Published layout ${layoutName(person.layout)}` : person ? plainName(person.id) : group ? `Security group ${groupLabel(group)}` : 'My Home page';
  $('who-name').textContent = $('who-fixed').textContent = label;
  // Not while a step runs: a switch, a save or a put-back changes what History shows.
  $('who').disabled = $('history-open').disabled = busy;
  // Publishing publishes the signed-in manager's own page, so it is offered on My Home page.
  $('publish-open').hidden = !listing?.admin || !!person || !!group;
  $('publish-open').disabled = busy || changed() || readOnly;
  $('publish-open').title = changed() ? 'Save or discard your changes first.' : readOnly ? 'Your page is a published layout: make your own copy first.' : 'Publish this page as a layout people can pick.';
  $('intro').textContent = INTRO[isLayout() ? 'layout' : person ? 'person' : group ? 'group' : 'own'];
  drawBanner();
}
// The question before a put back, as title, text and button. Putting back a change that was itself a put back undoes
// that put back, so the question says so, in the same words as its button.
function putBackQuestion(entry, page) {
  // A publish or a security code change puts back the layout, not a page, and says exactly what it does.
  if (entry.action === 'publish') return ['Take a published layout off',
    `${entry.detail?.layout ?? 'The layout'} is unpublished, if it is still the layout this change published, and the app tiles this change gave are removed where they are still as it gave them. App tiles added, changed or removed since are left as they are. Kinetic keeps no copy of an unpublished layout, so this cannot be undone.`,
    'Take it off'];
  if (entry.action === 'layout-code') return ['Put a security code back',
    `${entry.detail?.layout ?? 'The layout'} gets its security code ${entry.detail?.from || 'before the change'} again, if it still has the code this change set. This is kept in History and can be put back too.`,
    'Put back'];
  const undo = entry.action === 'restore';
  return [undo ? 'Undo put back' : 'Put a Home page back',
    `${page} goes back to how it was before the ${undo ? 'put back' : 'change'} of ${when(entry.at)}. The page as it is now is kept as a backup.`,
    undo ? 'Undo put back' : 'Put back'];
}
// The latest change to the person's page that finished: Put back returns the page to how it was before it.
const lastChange = () => person?.history.entries.find(entry => entry.status === 'done' || entry.status === 'partial');
// Putting back replaces the page, so it is turned off for a page this version cannot change, or over unsaved changes.
// A person whose row follows a published layout can be put back too: the row is put back whole (homelayout.restore).
const canPutBack = () => !busy && !changed() && person && !isLayout() && person.read.supported;
function drawBanner() {
  $('person-banner').hidden = !person;
  if (!person) return;
  const layout = isLayout();
  for (const id of ['person-restore', 'person-copy', 'person-layout', 'person-kept']) $(id).hidden = layout;
  for (const id of ['layout-give', 'layout-code', 'layout-unpublish']) $(id).hidden = !layout;
  if (layout) {
    const one = person.layout;
    $('person-title').textContent = `Published layout ${layoutName(one)}${one.system ? ', one of the Kinetic system layouts' : ''}.`;
    $('person-state').textContent = allowedText(one.allowed);
    $('person-blocked').hidden = false;
    $('person-blocked').textContent = person.blocked;
    $('layout-give').disabled = busy;
    $('layout-code').disabled = $('layout-unpublish').disabled = busy || one.system;
    $('layout-code').title = $('layout-unpublish').title = one.system ? 'A Kinetic system layout is not changed here.' : '';
    return;
  }
  $('person-layout').disabled = busy || changed();
  $('person-title').textContent = `You're editing ${plainName(person.id)}'s Home page.`;
  $('person-state').textContent = `${nameOf(person.id)}: ${personState(person.read, when)}.`;
  $('person-blocked').hidden = !person.blocked;
  $('person-blocked').textContent = person.blocked;
  const last = lastChange();
  const already = alreadyBefore(last, person.read);
  $('person-restore').disabled = !canPutBack() || !last || already;
  // When the latest change was itself a put-back, Put back undoes it: the page it replaced comes back. The button says so.
  const undoesPutBack = last?.action === 'restore' && !already;
  $('person-restore').textContent = undoesPutBack ? 'Undo put back' : 'Put back';
  $('person-restore').title = !last ? 'No change made here can be put back yet.' : changed() ? 'Save or discard your changes first.'
    : already ? 'The page is already as it was before the latest change.'
    : undoesPutBack ? `Brings back the page that the put back of ${when(last.at)} replaced.`
    : `Puts the page back as it was before the change of ${when(last.at)}.`;
  $('person-copy').disabled = busy || changed() || !home || !!person.read.published || !person.read.supported;
}

// The Arranging menu: My Home page, a person, or a security group. For security managers only.
function drawPeople() {
  const text = $('who-find').value.trim().toLowerCase();
  // The signed-in manager is not listed: their own page is My Home page, above.
  const found = users.filter(user => user.id.toLowerCase() !== me.toLowerCase()
    && (!text || user.id.toLowerCase().includes(text) || (user.name ?? '').toLowerCase().includes(text)));
  $('who-people').replaceChildren(...found.map(user => {
    const button = make('button', { type: 'button', className: 'who-option', textContent: nameOf(user.id) + (user.disabled ? ' - disabled' : ''),
      onclick: () => choose({ person: user.id }) });
    if (person && person.id.toLowerCase() === user.id.toLowerCase()) button.setAttribute('aria-current', 'true');
    return make('li', {}, button);
  }));
  $('who-people-note').textContent = usersNote || (found.length ? `${found.length} ${found.length === 1 ? 'person' : 'people'}` : 'No one has that name or user ID.');
}
function openWho() {
  if (busy) return;
  if (!person && !group) $('who-mine').setAttribute('aria-current', 'true'); else $('who-mine').removeAttribute('aria-current');
  $('who-people-area').hidden = !listing?.admin;
  $('who-layouts-area').hidden = !listing?.admin || !layouts.length && !layoutsNote;
  $('who-layouts-note').textContent = layoutsNote || 'Shown as people see them. A published layout is not changed in place.';
  $('who-layouts').replaceChildren(...layouts.map(one => {
    const button = make('button', { type: 'button', className: 'who-option', textContent: layoutName(one) + (one.system ? ' - Kinetic' : ''),
      onclick: () => choose({ layout: one }) });
    if (isLayout() && person.layout.layout === one.layout && person.layout.tenant === one.tenant) button.setAttribute('aria-current', 'true');
    return make('li', {}, button);
  }));
  $('who-groups-area').hidden = !listing?.admin || !groups.length;
  $('who-groups').replaceChildren(...groups.map(one => {
    const button = make('button', { type: 'button', className: 'who-option', textContent: one.name === one.code ? one.code : `${one.name} (${one.code})`,
      onclick: () => choose({ group: one.code }) });
    if (!person && group.toLowerCase() === one.code.toLowerCase()) button.setAttribute('aria-current', 'true');
    return make('li', {}, button);
  }));
  $('who-find').value = '';
  drawPeople();
  $('who').setAttribute('aria-expanded', 'true');
  $('who-menu').showModal();
  (listing?.admin ? $('who-find') : $('who-mine')).focus();
}
$('who').onclick = openWho;
$('who-find').oninput = drawPeople;
$('who-mine').onclick = () => choose({});
$('who-close').onclick = () => $('who-menu').close();
$('who-menu').addEventListener('close', () => { $('who').setAttribute('aria-expanded', 'false'); setTimeout(whenIdle); });
keepTabInside($('who-menu'));
// Arranges another page. Unsaved changes are discarded only after asking. The editor changes only once the page is read.
async function choose({ person: id, group: code, layout }) {
  $('who-menu').close();
  if (changed() && !await ask('Discard changes', 'Your unsaved changes are discarded.', 'Discard')) return;
  const message = layout ? `Opening the layout ${layoutName(layout)}...` : id ? `Opening ${plainName(id)}'s Home page...` : 'Loading tiles...';
  work(message, async () => {
    await switching(async () => {
      if (layout) await readLayoutPage(layout);
      else if (id) await readPersonPage(id);
      else {
        // A group's tiles are placed around the signed-in user's own page, so leaving a person's page reads it again.
        if (person || kineticChanged) { person = null; await readOwn(); }
        group = code ?? '';
      }
    });
    show();
    say(id && person.blocked ? person.blocked : 'Ready.', !!(id && person.blocked));
  });
}
// Opens the published layout again after a change to it, or My Home page when it is gone.
async function reopenLayout(id) {
  await loadLayouts();
  const one = layouts.find(each => each.layout === id);
  if (one) await readLayoutPage(one); else { person = null; await readOwn(); }
  show();
}

// Put back, from the banner (the latest change) or from History (any change to the person's page).
async function restoreTo(entry) {
  const who = person.id, revision = person.read.revision;
  if ($('history').open) $('history').close();
  if (!await ask(...putBackQuestion(entry, `The Home page of ${nameOf(who)}`))) return;
  if (!person || person.id !== who || person.read.revision !== revision || changed()) return say('Nothing was put back: the page changed while the question was open.', true);
  if (busy) return say('Nothing was put back: another step was still running. Try again when it ends.', true);
  work('Putting the page back...', async () => {
    await call('homelayout.restore', { user: who, entry: entry.id, revision });
    await readPersonPage(who);
    refreshAudit();
    show();
    say(`The Home page of ${plainName(who)} is back as it was before that change. They see it the next time Home opens.`);
  });
}
$('person-restore').onclick = () => { const last = lastChange(); if (last && canPutBack() && !alreadyBefore(last, person.read)) restoreTo(last); };

// Copy: the person's page replaces another person's. That page is kept as a backup and can be put back.
$('person-copy').onclick = () => {
  $('people-copy-from').textContent = nameOf(person.id);
  $('people-copy-to').replaceChildren(make('option', { value: '', textContent: 'Choose a person' }),
    // The signed-in manager may take a copy for their own page, so they are listed, marked as themselves.
    ...users.filter(user => user.id.toLowerCase() !== person.id.toLowerCase()).map(user => make('option', { value: user.id,
      textContent: nameOf(user.id) + (user.id.toLowerCase() === me.toLowerCase() ? ' (you)' : '') + (user.disabled ? ' - disabled' : '') })));
  copyReset();
  $('people-copy-dialog').showModal();
};
$('people-copy-cancel').onclick = () => $('people-copy-dialog').close();
// Review first: the chosen person's page as it is now and what replaces it. The copy is made from the page as reviewed,
// so a page that changes after the review refuses it.
let copyReady = null, copyRound = 0;
function copyReset() {
  copyRound++; copyReady = null;
  $('people-copy-go').textContent = 'Review'; $('people-copy-go').disabled = false;
  $('people-copy-error').textContent = '';
  clearPreview($('people-copy-preview'));
}
$('people-copy-to').onchange = copyReset;
$('people-copy-go').onclick = async () => {
  const to = $('people-copy-to').value;
  if (!to) { $('people-copy-error').textContent = 'Choose who gets the page.'; return; }
  if (busy) return;
  const from = person.id, fromRevision = person.read.revision;
  if (!copyReady || copyReady.to !== to) {
    const round = ++copyRound;
    $('people-copy-error').textContent = '';
    $('people-copy-go').disabled = true;
    drawPreview($('people-copy-preview'), 'Reading...', [`Reading the Home page of ${plainName(to)}...`]);
    try {
      // Their page as it is now with their app tiles, and where Home will draw those app tiles on the copied page.
      const now = await readPerson({ call, epicor, user: to }), target = now.read;
      if (round !== copyRound) return;
      const blocked = target.published != null
        ? `${plainName(to)} follows the published layout ${target.published}, so a page cannot be copied over it. Open their page and choose Change layout to give them the default layout or a copy of one, then copy again.`
        : !target.supported ? `${target.message || 'Home Tiles cannot read that page.'} Choose someone else.` : '';
      // The copied page keeps the source's tabs of its own; an app tile of theirs stays on its tab only if the page has it.
      const theirApps = blocked ? null : await appsOn(to, home, person.appTabs);
      if (round !== copyRound) return;
      drawPreview($('people-copy-preview'), `What ${plainName(to)} will see`, [
        blocked ? null : pictures(nowPicture(now),
          drawPicture(`After: ${plainName(from)}'s page`, pagePicture(home, theirApps ?? [], person.appTabs))),
        { list: [`Now: ${personState(target, when).toLowerCase()}.`,
          `After: ${plainName(from)}'s page, ${pageWords(home)}. They can change it as their own.`,
          theirApps ? 'Their app tiles stay as they are, placed around the new tiles as shown.' : 'Their app tiles stay as they are; Home places them around the new tiles.'] },
        blocked ? { text: blocked, warn: true } : `Their page as it is now is kept, and Put back returns to it.`]);
      if (blocked) return;
      copyReady = { to, revision: target.revision };
      $('people-copy-go').textContent = `Copy to ${plainName(to)}`;
    } catch (error) {
      if (round !== copyRound) return;
      clearPreview($('people-copy-preview'));
      $('people-copy-error').textContent = `${plainName(to)}'s page could not be read: ${error.message} Choose Review to try again.`;
    } finally { if (round === copyRound) $('people-copy-go').disabled = false; }
    return;
  }
  const ready = copyReady;
  $('people-copy-dialog').close();
  work(`Copying to ${plainName(to)}...`, async () => {
    const answer = await call('homelayout.copy', { from, fromRevision, to, revision: ready.revision });
    if (to.toLowerCase() === me.toLowerCase()) homeChanged();
    refreshAudit();
    const reread = async () => { await switching(() => readPersonPage(to)); show(); };
    const missed = await rereadAfter(reread);
    report(`${plainName(to)} now has ${plainName(from)}'s Home page.${missed || ' You are on their page now.'}`,
      answer?.entry?.id ? () => putBackNow([{ user: to, entry: answer.entry.id, revision: answer.revision }], reread) : null);
  });
};
$('people-copy-dialog').addEventListener('close', () => setTimeout(whenIdle));
keepTabInside($('people-copy-dialog'));

// Change layout: gives one or many people a published layout, a copy of one as their own page, or the default layout
// again (homelayout.assign). Each person's page is kept first, so each change can be put back.
let assignPicked = new Set();
const assignAction = () => $('assign-dialog').querySelector('input[name="assign-action"]:checked')?.value ?? 'assign';
function drawAssign() {
  const text = $('assign-find').value.trim().toLowerCase();
  $('assign-layout-field').hidden = assignAction() === 'reset';
  const found = users.filter(user => !text || user.id.toLowerCase().includes(text) || (user.name ?? '').toLowerCase().includes(text));
  $('assign-people').replaceChildren(...found.map(user => {
    const box = make('input', { type: 'checkbox', value: user.id, checked: assignPicked.has(user.id) });
    box.onchange = () => { if (box.checked) assignPicked.add(user.id); else assignPicked.delete(user.id); drawAssignCount(); assignReset(); };
    return make('li', {}, make('label', {}, box, ` ${nameOf(user.id)}${user.id.toLowerCase() === me.toLowerCase() ? ' (you)' : ''}${user.disabled ? ' - disabled' : ''}`));
  }));
  drawAssignCount();
}
const drawAssignCount = () => { $('assign-count').textContent = `${assignPicked.size} ${assignPicked.size === 1 ? 'person' : 'people'} chosen`; };
function openAssign(people, layout) {
  assignPicked = new Set(people);
  $('assign-layout').replaceChildren(...layouts.map(one => make('option', { value: `${one.tenant}\u0000${one.layout}`, textContent: layoutName(one) + (one.system ? ' - Kinetic' : '') })));
  if (layout) $('assign-layout').value = `${layout.tenant}\u0000${layout.layout}`;
  $('assign-dialog').querySelector('input[value="assign"]').checked = true;
  $('assign-find').value = '';
  drawAssign();
  assignReset();
  $('assign-dialog').showModal();
}
// Review first (homelayout.assigncheck): each person's page as it is now, what they will have, and anyone the layout's
// security code does not let in. The change is made from the pages as reviewed, so a page that changes after the review
// refuses it for everyone.
let assignReady = null, assignRound = 0;
function assignReset() {
  assignRound++; assignReady = null;
  $('assign-go').textContent = 'Review'; $('assign-go').disabled = false;
  $('assign-error').textContent = '';
  clearPreview($('assign-preview'));
}
for (const radio of $('assign-dialog').querySelectorAll('input[name="assign-action"]')) radio.onchange = () => { drawAssign(); assignReset(); };
$('assign-layout').onchange = assignReset;
$('assign-find').oninput = drawAssign;
$('person-layout').onclick = () => { if (person && !isLayout()) openAssign([person.id]); };
$('layout-give').onclick = () => { if (isLayout()) openAssign([], person.layout); };
$('assign-cancel').onclick = () => $('assign-dialog').close();
const assignKey = (action, tenant, layout, people) => JSON.stringify([action, action === 'reset' ? '' : tenant, action === 'reset' ? '' : layout, [...people].sort()]);
async function reviewAssign(action, tenant, layout, people) {
  const round = ++assignRound;
  $('assign-error').textContent = '';
  $('assign-go').disabled = true;
  drawPreview($('assign-preview'), 'Reading...', [`Reading ${people.length === 1 ? `the Home page of ${plainName(people[0])}` : `${people.length} Home pages`}...`]);
  try {
    // One answer for the people and the layout, so the review shows the very layout that was checked.
    const check = await call('homelayout.assigncheck', { action, ...(action === 'reset' ? {} : { tenant, layout }), people });
    if (round !== assignRound) return;
    const one = check.layout, name = one ? layoutName(one) : '';
    const page = one?.supported && one.page ? readHome(one.page) : null;
    const after = action === 'reset' ? 'the default Home page. Their own page is removed.'
      : action === 'copy' ? `their own copy of ${name}${page ? `: ${pageWords(page)}` : ''}. They can change it.`
      : `${name} as published${page ? `: ${pageWords(page)}` : ''}. They cannot change it, but can make their own copy.`;
    const denied = check.people.filter(each => each.may === false), unknown = check.people.filter(each => each.may === null);
    const unreadable = action === 'copy' && one && !one.supported;
    const list = check.people.map(each => ({ text: `${nameOf(each.user)}: now ${personState(each, when).toLowerCase()}`
      + (each.may === false ? ` - the security code ${one.code} does not let them pick ${name}.`
        : each.may === null ? ` - this Kinetic version cannot check whether the security code ${one.code} lets them pick ${name}.`
        : action === 'assign' && each.published === one?.layout ? ' - already has it.' : ''), warn: each.may !== true && each.may !== undefined }));
    const blocked = denied.length || unknown.length;
    // The page they will see: the layout's page, or the default page. For one person, their page now beside it, and
    // their app tiles on both as Home will draw them; for several, the page alone, since each keeps their own app tiles.
    let shown = null;
    if (!blocked && !unreadable) {
      const single = people.length === 1 ? people[0] : null;
      const [afterPage, nowRead] = await Promise.all([
        (action === 'reset' ? basePage() : Promise.resolve(page ? { home: page, appTabs: appTabsOf(one.page) } : null)).catch(() => null),
        single ? readShown(single).catch(() => null) : null]);
      const afterApps = single && afterPage ? await appsOn(single, afterPage.home, afterPage.appTabs) : null;
      if (round !== assignRound) return;
      const label = action === 'reset' ? 'the default layout' : action === 'copy' ? `their own copy of ${name}` : name;
      shown = pictures(
        single ? nowPicture(nowRead) : null,
        afterPage ? drawPicture(`After: ${label}${single ? '' : ', with each person\'s own app tiles around it'}`, pagePicture(afterPage.home, afterApps ?? [], afterPage.appTabs))
          : make('p', { className: 'note', textContent: `${label[0].toUpperCase()}${label.slice(1)} cannot be pictured here; the list below says what changes.` }));
    }
    const untick = blocked ? make('button', { type: 'button', className: 'secondary', textContent: `Untick ${denied.length + unknown.length === 1 ? 'them' : `these ${denied.length + unknown.length}`}`,
      onclick: () => { for (const each of [...denied, ...unknown]) assignPicked.delete(each.user); drawAssign(); assignReset(); } }) : null;
    drawPreview($('assign-preview'), `${people.length === 1 ? plainName(people[0]) : `${people.length} people`} will see ${after}`, [
      shown,
      { list },
      unreadable ? { text: `Home Tiles cannot read ${name}, so it cannot be given as a copy. Choose "A published layout" instead.`, warn: true } : null,
      blocked ? { text: `${name} can be given only to people its security code lets in${unknown.length ? ', and on this Kinetic version only when the code lets everyone in' : ''}. Untick the people marked`
        + (layouts.find(each => each.layout === one.layout && each.tenant === one.tenant)?.system
          ? '. A Kinetic system layout keeps its own code; to let them in, add them to that code in Kinetic security.'
          : `, or open ${name} under Arranging and change its security code.`), warn: true } : null,
      untick,
      blocked || unreadable ? null : 'Their app tiles stay as they are. Each page as it is now is kept, and Put back returns to it.']);
    if (blocked || unreadable) return;
    assignReady = { key: assignKey(action, tenant, layout, people), people: check.people.map(each => ({ user: each.user, revision: each.revision })), name, row: one?.row };
    $('assign-go').textContent = action === 'reset' ? `Reset ${people.length === 1 ? plainName(people[0]) : `${people.length} people`}`
      : `Give to ${people.length === 1 ? plainName(people[0]) : `${people.length} people`}`;
  } catch (error) {
    if (round !== assignRound) return;
    clearPreview($('assign-preview'));
    $('assign-error').textContent = `The change could not be reviewed: ${error.message} Choose Review to try again.`;
  } finally { if (round === assignRound) $('assign-go').disabled = false; }
}
$('assign-go').onclick = () => {
  const action = assignAction(), people = [...assignPicked];
  const [tenant, layout] = $('assign-layout').value.split('\u0000');
  if (!people.length) { $('assign-error').textContent = 'Choose at least one person.'; return; }
  if (action !== 'reset' && !layout) { $('assign-error').textContent = 'Choose a layout. If there is none, publish one first: open My Home page and choose Publish.'; return; }
  if (busy) return;
  if (!assignReady || assignReady.key !== assignKey(action, tenant, layout, people)) return reviewAssign(action, tenant, layout, people);
  const ready = assignReady;
  $('assign-dialog').close();
  const back = isLayout() ? person.layout.layout : null, open = person && !isLayout() ? person.id : null;
  // Reads again what the editor shows: the layout, or the person's page.
  const reread = async () => { if (back) await reopenLayout(back); else if (open) { await readPersonPage(open); show(); } };
  work(`Changing the layout of ${people.length === 1 ? plainName(people[0]) : `${people.length} people`}...`, async () => {
    const answer = await call('homelayout.assign', { action, ...(action === 'reset' ? {} : { tenant, layout, row: ready.row }), people: ready.people });
    if (people.some(user => user.toLowerCase() === me.toLowerCase())) homeChanged();
    refreshAudit();
    const done = (answer.done ?? []).filter(one => one?.entry?.id);
    const what = action === 'reset' ? 'the default layout' : action === 'copy' ? `their own copy of ${ready.name}` : `the layout ${ready.name}`;
    const missed = await rereadAfter(reread);
    report(`${done.length === 1 ? plainName(done[0].user) : `${done.length} people`} now ${done.length === 1 ? 'has' : 'have'} ${what}. They see it the next time Home opens.${missed}`,
      done.length ? () => putBackNow(done.map(one => ({ user: one.user, entry: one.entry.id, revision: one.revision })), reread) : null,
      done.length > 1 ? 'Put them all back' : 'Put back');
  });
};
$('assign-dialog').addEventListener('close', () => setTimeout(whenIdle));
keepTabInside($('assign-dialog'));

// Publish (My Home page) and Security code (a published layout) share one dialog. Who can pick the layout is shown before
// anything is done: publishing gives the page's app tiles to those security groups and people.
let publishMode = 'publish', publishChecked = null;
// The app tiles My Home page shows, as publishing gives them: each with its tab, or the tab it is drawn on.
const publishApps = () => tiles.map(({ app, tile, x, y, w, h, refresh, tab, onTab }) => ({ app, tile, x, y, w, h, ...(refresh ? { refresh } : {}),
  ...(tab != null ? { tab } : { onTab: onTab ?? firstTab().GroupID }) }));
function openPublish(mode) {
  publishMode = mode; publishChecked = null;
  const code = mode === 'code';
  $('publish-title').textContent = code ? `Security code of ${layoutName(person.layout)}` : 'Publish your Home page';
  $('publish-lead').textContent = code ? 'The security code decides who can pick this layout. The app tiles already given are not changed.'
    : 'Your Home page becomes a layout that people can pick. Its app tiles are given to the security groups and people its security code lets in, as tiles they can remove.';
  $('publish-name-field').hidden = code;
  $('publish-name').value = '';
  $('publish-code').value = code ? person.layout.code : '';
  publishReset();
  $('publish-dialog').showModal();
}
// Review first: who the code lets pick the layout and what they get. Any change to the name or code asks for it again.
let publishRound = 0;
function publishReset() {
  publishRound++; publishChecked = null;
  $('publish-go').textContent = 'Review'; $('publish-go').disabled = false;
  $('publish-error').textContent = '';
  clearPreview($('publish-who'));
}
async function checkPublishCode() {
  const code = $('publish-code').value.trim(), name = $('publish-name').value.trim(), round = ++publishRound;
  $('publish-error').textContent = '';
  if (!code) { $('publish-error').textContent = 'Enter a security code. Its groups and people decide who can pick the layout.'; return null; }
  $('publish-go').disabled = true;
  try {
    const allowed = await call('homelayout.allowed', { code });
    if (round !== publishRound) return null;
    if (publishMode === 'code') {
      const before = person.layout.allowed;
      drawPreview($('publish-who'), `Who can pick ${layoutName(person.layout)}`, [
        pictures(drawPicture(`${layoutName(person.layout)}, not changed`, pagePicture(home))),
        { list: [`Now: ${before ? allowedText(before) : `security code ${person.layout.code || 'none'}.`}`, `After: ${allowedText(allowed)}`] },
        'People who already follow it keep it, and the app tiles already given stay. You can put the old code back afterwards.']);
      $('publish-go').textContent = 'Change code';
    } else {
      const apps = tiles.length, named = allowed.groups.length || allowed.users.length;
      // What they see: the page, and the app tiles publishing gives. A person named in the code gets each where your page
      // has it; a security group gets them on the first tab, below its Kinetic tiles (homelayout.publish).
      const given = apps && named && !allowed.everyone, first = firstTabOf(home)?.GroupID;
      const bottom = Math.max(0, ...home.HomeTile.filter(row => row.GroupID === first && !row.WebProperties.hidden).map(row => { const at = boxOf(row); return at.y + at.h; }));
      drawPreview($('publish-who'), `Publishing ${name}`, [
        pictures(
          !given ? drawPicture('What they see: your page', pagePicture(home)) : null,
          given && allowed.users.length ? drawPicture(`What ${allowed.groups.length ? 'the people named' : 'they'} see: your page and its app tiles`, pagePicture(home, publishApps())) : null,
          given && allowed.groups.length ? drawPicture(`What ${allowed.users.length ? 'the security groups' : 'they'} see: your page, its app tiles on the first tab`, pagePicture(home, groupPlaces(publishApps(), bottom))) : null),
        { list: [allowedText(allowed), `They see ${pageWords(home)}.`,
          !apps ? 'Your page has no app tiles to give.'
            : allowed.everyone ? `Its ${apps === 1 ? 'app tile is' : `${apps} app tiles are`} given to no one, because the code lets everyone in. Give them to a security group under Arranging.`
            : named ? `They get its ${apps === 1 ? 'app tile' : `${apps} app tiles`}, as tiles they can remove; a group's go on its first tab. One they already have stays as it is.`
            : `Its ${apps === 1 ? 'app tile is' : `${apps} app tiles are`} given to no one, because the code names no one.`] },
        apps && named && !allowed.everyone ? 'Afterwards, Take it off removes the layout and the app tiles this publish gave, except any changed since.'
          : 'Afterwards, Take it off removes the layout.']);
      $('publish-go').textContent = 'Publish';
    }
    publishChecked = { ...allowed, name };
    return allowed;
  } catch (error) {
    if (round !== publishRound) return null;
    publishChecked = null; clearPreview($('publish-who'));
    $('publish-error').textContent = `${error.message} Check the security code and choose Review again.`;
    return null;
  } finally { if (round === publishRound) $('publish-go').disabled = false; }
}
$('publish-code').oninput = publishReset;
$('publish-name').oninput = publishReset;
$('publish-open').onclick = () => { if (!person && !group && !changed() && !readOnly) openPublish('publish'); };
$('layout-code').onclick = () => { if (isLayout() && !person.layout.system) openPublish('code'); };
$('publish-cancel').onclick = () => $('publish-dialog').close();
$('publish-go').onclick = async () => {
  const name = $('publish-name').value.trim(), code = $('publish-code').value.trim();
  if (publishMode === 'publish' && !name) { $('publish-error').textContent = 'Name the layout. People see this name when they pick it.'; return; }
  if (busy) return;
  // Nothing is done until the person has seen who the code lets in and what they get.
  if (!publishChecked || publishChecked.code.toLowerCase() !== code.toLowerCase() || publishChecked.name !== name) return checkPublishCode();
  const checked = publishChecked;
  $('publish-dialog').close();
  if (publishMode === 'code') {
    // The layout and code as shown: another layout published under the name, or a code changed meanwhile, is refused.
    const id = person.layout.layout, row = person.layout.row, from = person.layout.code;
    return work('Changing the security code...', async () => {
      const answer = await call('homelayout.code', { layout: id, code, ...(row ? { row } : {}), from: from ?? '' });
      refreshAudit();
      const missed = await rereadAfter(() => reopenLayout(id));
      // Putting the code back is itself kept in History, so it is done at once.
      report(`${id} now has the security code ${code}.${missed}`, answer?.entry?.id ? () => work('Putting the security code back...', async () => {
        // A security code change is put back on the layout, so no page revision is needed.
        const back = await call('homelayout.restore', { user: me, entry: answer.entry.id });
        refreshAudit();
        const again = await rereadAfter(() => reopenLayout(id));
        say(`${id} has the security code ${back?.entry?.detail?.code || 'it had before'} again.${again}`);
      }) : null);
    });
  }
  work('Publishing your Home page...', async () => {
    // The page as shown: its revision and app tiles digest as read with it, and the app tiles the publish step counted.
    if (!ownStamp || person || group || changed()) throw Error('Your Home page could not be read for publishing. Reload this page and try again.');
    // who: who the code let in when it was reviewed; the server refuses if that changed since.
    const answer = await call('homelayout.publish', { layout: name, code, revision: ownStamp.revision, tiles: ownStamp.tiles, apps: publishApps(),
      ...(checked.key ? { who: checked.key } : {}) });
    refreshAudit();
    await loadLayouts();
    // Taking a layout off cannot be undone (Kinetic keeps no copy), so that Put back still asks first.
    report(`Published your Home page as ${name}.${answer.given ? ` ${answer.given} app tile assignment${answer.given === 1 ? '' : 's'} given.` : ''} People its code lets in can pick it now.`,
      answer?.entry?.id ? () => restoreOwn(answer.entry) : null, 'Take it off');
    drawHeader();
  });
};
$('publish-dialog').addEventListener('close', () => setTimeout(whenIdle));
keepTabInside($('publish-dialog'));

// Unpublish: Kinetic keeps no copy of the layout, so this is said before it is done.
$('layout-unpublish').onclick = async () => {
  if (!isLayout() || person.layout.system) return;
  const one = person.layout;
  if (!await ask('Unpublish a layout', `${layoutName(one)} is taken off. People who follow it see the default layout. Kinetic keeps no copy of it, so this cannot be put back. The app tiles it gave stay; Put back of its publish in History removes those not changed since.`, 'Unpublish')) return;
  work('Unpublishing...', async () => {
    await call('homelayout.unpublish', { layout: one.layout });
    refreshAudit();
    await reopenLayout(one.layout);
    say(`${layoutName(one)} is no longer published. People who followed it see the default layout the next time Home opens.`);
  });
};

// History: the changes made to the person's page, and every change made from this company (homelayout.audit), each read
// a page at a time. Reading them never blocks or unblocks a save: they have their own state.
let audit = null, auditLoading = false, auditRound = 0, auditAgain = false;
// The page whose own changes History lists with Put back: the person's, or on My Home page the security manager's own
// (mine: its read and history, read when History opens).
const historySubject = () => isLayout() ? null : person ? { id: person.id, read: person.read, history: person.history, own: false }
  : !group && mine ? { id: me, read: mine.read, history: mine.history, own: true } : null;
// Put back on one entry: a change that finished, on a page that can be put back, and only when it would change something.
// A change marked final (an unpublish, or taking a published layout back off) cannot be put back: Kinetic keeps no copy.
// A change that reached the page only in part ("partial", read back after a failure) can be put back like a finished one.
// On the manager's own page, a page that follows a published layout can be put back too: Inlay puts such a row back whole.
const canPutBackEntry = (subject, entry) => (entry.status === 'done' || entry.status === 'partial') && !entry.final && !alreadyBefore(entry, subject.read)
  && (subject.own ? !busy && !changed() && subject.read.supported : canPutBack());
function drawHistory() {
  const subject = historySubject();
  $('person-history-area').hidden = !subject;
  if (subject) {
    const { entries, more } = subject.history;
    $('person-history-title').textContent = subject.own ? 'Changes to your Home page' : `Changes to ${nameOf(subject.id)}'s Home page`;
    $('person-history-empty').textContent = subject.own ? 'No change to your page has been saved here yet.' : 'No administrator has changed this page here.';
    $('person-history-empty').hidden = entries.length > 0;
    $('person-history-more').hidden = !more;
    $('person-history-more').disabled = busy;
    $('person-history').replaceChildren(...entries.map(entry => {
      const done = entry.status === 'done';
      const note = entry.status === 'partial' ? 'This change stopped part way; what it changed is kept with its backup, and Put back returns the page as it was.'
        : entry.status === 'failed' ? `This change failed and nothing was changed${entry.error ? `: ${entry.error}` : '.'}`
        : 'This change may not have finished. Its backup is kept; choose the person again to see what is stored.';
      const undoes = entry.action === 'restore' && !alreadyBefore(entry, subject.read);
      const back = make('button', { type: 'button', className: 'secondary', textContent: undoes ? 'Undo put back' : 'Put back', disabled: !canPutBackEntry(subject, entry),
        title: alreadyBefore(entry, subject.read) ? 'The page is already as it was before this change.'
          : undoes ? 'Brings back the page that this put back replaced.' : '',
        ariaLabel: `Put back the page as it was before the change of ${when(entry.at)}`, onclick: () => subject.own ? restoreOwn(entry) : restoreTo(entry) });
      return make('li', {},
        make('div', {}, make('strong', { textContent: describeChange(entry, nameOf, when) }),
          make('small', { textContent: `${when(entry.at)} by ${nameOf(entry.by)}${entry.company ? ` in ${entry.company}` : ''}` }),
          done ? '' : make('small', { className: 'people-warn', textContent: note })),
        back);
    }));
  }
  const entries = audit?.entries ?? [];
  $('audit-empty').hidden = !audit || entries.length > 0;
  $('audit-more').hidden = !audit?.more;
  $('audit-more').disabled = auditLoading;
  $('audit-note').textContent = auditLoading ? 'Reading changes...' : audit?.error ?? '';
  $('audit').replaceChildren(...entries.map(entry => make('tr', {},
    make('td', { textContent: when(entry.at) }), make('td', { textContent: nameOf(entry.user) }),
    make('td', { textContent: describeChange(entry, nameOf, when) }),
    make('td', { textContent: nameOf(entry.by) }), make('td', { textContent: { done: 'Done', partial: 'Stopped part way', failed: 'Failed, nothing changed' }[entry.status] ?? 'May not have finished' }))));
}
// Reads the first page of every change, or the next one. A refresh while a read is running starts the list again once
// that read ends; the older answer is dropped.
async function loadAudit(more = false) {
  if (auditLoading) { if (!more) auditAgain = true; return; }
  const round = auditRound, before = more ? audit?.next : null, earlier = more ? audit?.entries ?? [] : [];
  auditLoading = true; drawHistory();
  try {
    const answer = await call('homelayout.audit', before ? { before } : {});
    if (round === auditRound) audit = { entries: [...earlier, ...(answer.entries ?? [])], next: answer.next, more: !!answer.more };
  } catch (error) {
    if (round === auditRound) audit = { ...(audit ?? { entries: [] }), error: `The changes could not be read: ${error.message}` };
  } finally {
    auditLoading = false; drawHistory();
    if (auditAgain) { auditAgain = false; loadAudit(); }
  }
}
function refreshAudit() { auditRound++; audit = null; mine = null; if ($('history').open) { loadAudit(); loadMine(); } }
$('audit-more').onclick = () => loadAudit(true);
$('person-history-more').onclick = () => {
  const subject = historySubject();
  if (!subject) return;
  const who = subject.id, before = subject.history.next, own = subject.own;
  work('Reading earlier changes...', async () => {
    const answer = await call('homelayout.audit', { user: who, before });
    const now = own ? (person || group ? null : mine) : person?.id === who ? person : null;
    if (!now) return;
    now.history = { entries: [...now.history.entries, ...(answer.entries ?? [])], next: answer.next, more: !!answer.more };
    drawHistory();
    say('Ready.');
  });
};
// On My Home page, the security manager's own page and its changes, read when History opens. Reading them never blocks
// anything: if they cannot be read, History says so and the list of every change still shows.
async function loadMine() {
  if (!me || person || group || mine) return;
  const round = auditRound;
  try {
    const [read, changes] = await Promise.all([call('homelayout.read', { user: me }), call('homelayout.audit', { user: me })]);
    if (round === auditRound && !person && !group) mine = { read, history: { entries: changes.entries ?? [], next: changes.next, more: !!changes.more } };
  } catch (error) {
    if (round === auditRound) audit = { ...(audit ?? { entries: [] }), error: `Your own changes could not be read: ${error.message}` };
  }
  drawHistory();
}
// Put back on the security manager's own page. The page is written by Inlay, as for another person, and read again here.
async function restoreOwn(entry) {
  const revision = mine?.read.revision;
  if ($('history').open) $('history').close();
  if (!await ask(...putBackQuestion(entry, 'Your Home page'))) return;
  if (person || group || mine?.read.revision !== revision || changed()) return say('Nothing was put back: the page changed while the question was open.', true);
  if (busy) return say('Nothing was put back: another step was still running. Try again when it ends.', true);
  work('Putting your page back...', async () => {
    const answer = await call('homelayout.restore', { user: me, entry: entry.id, revision });
    homeChanged();
    refreshAudit();
    // A put back of a publish or a security code change changes the published layouts, not the page.
    if (['publish', 'layout-code'].includes(entry.action)) await loadLayouts();
    await readOwn();
    show();
    const detail = answer?.entry?.detail ?? {}, removed = Number(detail.removed) || 0, kept = Number(detail.kept) || 0;
    if (entry.action === 'publish') say(`${entry.detail?.layout} ${detail.unpublished ? 'is unpublished' : 'was already unpublished'}.`
      + (removed ? ` ${removed} app tile assignment${removed === 1 ? '' : 's'} it gave ${removed === 1 ? 'was' : 'were'} removed.` : '')
      + (kept ? ` ${kept} changed or removed since ${kept === 1 ? 'was' : 'were'} left as ${kept === 1 ? 'it is' : 'they are'}.` : ''));
    else if (entry.action === 'layout-code') say(`${entry.detail?.layout} has the security code ${entry.detail?.from || 'it had'} again.`);
    else say(`Your Home page is back as it was before that change. Home shows it ${homeShowsIt()}.`);
  });
}
$('history-open').onclick = () => { drawHistory(); $('history').showModal(); if (!audit) loadAudit(); loadMine(); };
$('history-close').onclick = () => $('history').close();
$('history').addEventListener('close', () => setTimeout(whenIdle));
keepTabInside($('history'));

// About: Inlay's shared About card, with the build's own facts (the About section the builder puts in), as Applications
// shows its own. Without the card (an older Inlay) the facts open in a dialog of this page.
$('about-open').onclick = () => {
  const facts = [...$('about-facts').querySelectorAll('dt')].map(term => {
    const value = term.nextElementSibling, link = value?.querySelector('a');
    return { label: term.textContent, value: value?.textContent ?? '', ...(link ? { href: link.href } : {}) };
  });
  if (typeof globalThis.inlay?.about?.show === 'function') {
    try {
      return globalThis.inlay.about.show({ product: 'Home Tiles', lead: facts.find(row => row.label === 'Description')?.value ?? '',
        rows: facts.filter(row => !['Product', 'Description', 'Author'].includes(row.label)) });
    } catch { /* The page's own dialog below. */ }
  }
  const details = $('about-facts').querySelector('details');
  if (details) details.open = true;
  $('about-dialog').showModal();
};
$('about-close').onclick = () => $('about-dialog').close();
keepTabInside($('about-dialog'));

// Leaving with unsaved changes asks first: Inlay's own question when the host offers it, else the browser's. Choosing to
// leave clears the question for the changes it was asked about; a later change asks again. The changes can be saved
// from the question, as Save does, whoever's page they are on.
function watchLeaving() {
  const editorUnsaved = () => listing ? changed() || typedSeconds() : false;
  if (typeof inlay.lifecycle?.participate === 'function') {
    try {
      inlay.lifecycle.participate({
        id: 'home-tiles',
        snapshot: () => ({ dirty: generation !== discarded && editorUnsaved(), generation, busy,
          summary: person ? `Changes to ${plainName(person.id)}'s Home page` : 'Changes in the Home Tiles editor' }),
        save: async ({ generation: asked }) => {
          // Another step is running, or something changed since the question was asked: nothing is saved, and the
          // screen stays.
          if (busy || asked !== generation) {
            say('Nothing was saved: Home Tiles was busy, or the changes moved on. Save again when it is ready.', true);
            throw Error('Home Tiles was busy. Nothing was saved.');
          }
          if (typedSeconds()) $('seconds').dispatchEvent(new Event('change'));
          let saved = false;
          await work('Saving...', async () => { await saveEditor(); saved = true; });
          if (!saved) throw Error('Home Tiles could not save. The changes are still here.');
          return { status: 'resolved', generation: asked };
        },
        discard: async ({ generation: asked }) => { if (asked === generation) discarded = asked; return { status: 'resolved', generation: asked }; }
      });
      return;
    } catch { /* The host refused it: the browser's question below still covers a reload. */ }
  }
  addEventListener('beforeunload', event => { if (editorUnsaved()) { event.preventDefault(); event.returnValue = ''; } });
}
(async () => {
  if (!globalThis.inlay) return say('Open this app from the Kinetic menu.', true);
  try { epicor = await inlay.ready(); } catch (error) { return say(error.message, true); }
  watchLeaving();
  await load();
  if (!listing) { $('retry').hidden = false; $('retry').onclick = () => location.reload(); return; }
  $('editor').hidden = false;
  startFaces();
  // Security managers choose whose page to arrange; everyone else arranges their own.
  $('who').hidden = $('history-open').hidden = !listing.admin;
  $('who-fixed').hidden = !!listing.admin;
  draw();
  if (!listing.admin) return;
  const problems = [];
  try { await loadGroups(); } catch (error) { problems.push(`Security groups could not be read: ${error.message}`); }
  // Already read with the page (readStamp), unless that failed.
  if (!me) try { const answer = await call('homelayout.users', {}); users = answer.users ?? []; me = typeof answer.me === 'string' ? answer.me : ''; } catch (error) { usersNote = `People could not be read: ${error.message}`; problems.push(usersNote); }
  await loadLayouts();
  if (layoutsNote) problems.push(layoutsNote);
  drawHeader();
  if (problems.length) say(problems.join(' '), true);
})();
