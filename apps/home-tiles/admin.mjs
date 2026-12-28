// Other people's Home pages, for security managers: the page logic behind arranging a
// person's page in the editor (app.mjs), copying one person's page to another, and putting a page back as it was before
// a change. Inlay writes the page itself (server/home-layout.cs); every change keeps a backup and is listed in History.
import { readHome, homePageData, newGroup, boxOf, tabsOf, isInlayTile, isInlayGroup, firstTabOf } from './kinetic.mjs';

const BASE = { homePageType: 'ERP', subType: 'kinetic', layoutId: '' }; // The page Kinetic shows a person with none of their own.
const ACTIONS = { create: 'Changed the base layout into a page of their own', edit: 'Changed', restore: 'Put back', copy: 'Copied a page',
  own: 'Saved own Home page' };
// Whether putting a page back to before this change would change nothing: the page is already as it was then. read is
// the page as homelayout.read answered it. The stored content decides when both have it: a page put back has the same
// content as before but a new row version. Older entries carry only the revision. A save of the user's own page also
// keeps their app tiles (beforeTiles), and is only already put back when those match too. A change that stopped part way
// after giving a person app tiles (landed.assigned) is never taken as put back from the page alone: the read does not
// carry the person's app tiles, and Put back returns them.
const kineticBefore = (entry, read) => entry?.beforeContent != null && read?.content != null
  ? entry.beforeContent === read.content
  : entry?.before != null && entry.before === read?.revision;
export const alreadyBefore = (entry, read) => entry?.landed?.assigned !== true && kineticBefore(entry, read)
  && (entry?.beforeTiles == null || read?.tiles == null || entry.beforeTiles === read.tiles);
// A change record's ID starts with its time in UTC (yyyyMMddHHmmssfff, home-layout.cs layoutChange).
const idTime = id => { const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d{3})-/.exec(id ?? ''); return m ? new Date(Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6], m[7])).toISOString() : null; };
// What a change did, from its record: the tiles and tabs an edit added, changed and removed, or the change put back.
export function describeChange(entry, nameOf, when) {
  const detail = entry.detail ?? {};
  if (entry.action === 'copy') return `Copied the page of ${nameOf(detail.from)}`;
  const layout = detail.description || detail.layout;
  if (entry.action === 'assign') return `Given the published layout ${layout}`;
  if (entry.action === 'assign-copy') return `Given a copy of the published layout ${layout}`;
  if (entry.action === 'assign-reset') return 'Given the default layout again';
  if (entry.action === 'publish') {
    const who = [...(detail.groups ?? []), ...(detail.users ?? []).map(nameOf)];
    // detail.apps counts assignments: each app tile once for every group and person it went to.
    return `Published the page as ${detail.layout} (security code ${detail.code})${detail.apps > 0 ? `, ${detail.apps} app tile assignment${detail.apps === 1 ? '' : 's'} given to ${who.join(', ')}` : ''}`;
  }
  if (entry.action === 'layout-code') return `Changed the security code of ${detail.layout} from ${detail.from || 'none'} to ${detail.code}`;
  if (entry.action === 'unpublish') return `Unpublished ${layout} (cannot be put back)`;
  if (entry.action === 'restore' && detail.layout) {
    const at = idTime(detail.restored), removed = Number(detail.removed) || 0, kept = Number(detail.kept) || 0;
    return `${detail.unpublished === false ? `Put back the publish of ${detail.layout}${at ? ` of ${when(at)}` : ''} (it was already unpublished)` : `Took ${detail.layout} off${at ? ` (published ${when(at)})` : ''}`}`
      + `, removed ${removed} app tile assignment${removed === 1 ? '' : 's'} it gave${kept ? `, left ${kept} changed since` : ''} (cannot be put back)`;
  }
  if (entry.action === 'restore') { const at = idTime(detail.restored); return at ? `Put back as it was before the change of ${when(at)}` : ACTIONS.restore; }
  if (entry.action === 'edit' || entry.action === 'own') {
    const parts = ['added', 'changed', 'removed'].filter(name => detail[name] > 0).map(name => `${detail[name]} ${name}`);
    if (detail.apps > 0) parts.push(`${detail.apps} app tile${detail.apps === 1 ? '' : 's'} given`);
    if (entry.action === 'own') return parts.length ? `${ACTIONS.own}: ${parts.join(', ')}` : ACTIONS.own;
    return parts.length ? `Changed tiles and tabs: ${parts.join(', ')}` : ACTIONS.edit;
  }
  return ACTIONS[entry.action] ?? entry.action;
}

// What the editor changed on the user's own page, for History: tabs and tiles added, changed and removed, from the page as
// the editor read it to the page it saves (both as the editor holds them, [HomeTileGroup, HomeTile]). A tile counts as
// changed when its box differs, so tiles that gave way to a moved one in the editor count too; numbers a save gives
// again (tab sequences, new tile IDs) do not. These are the counts an administrator's edit gets. Shown only: the server checks them against the
// stored pages and trusts them for nothing else (home-layout.cs, homelayout.own).
// - Rows are matched by GroupID and TileID. A row made in the editor (RowMod "A") is new even when it takes the number of
//   a row removed before it, unless the page as read had it too (the Home tab an empty page is given). A tile the editor
//   re-created to edit it (app.mjs store) is matched to the tile it replaced: origin gives that tile's TileID.
// - What is compared is what Home shows. For a tab, its order among the tabs both pages have: the fewest tabs that moved
//   to give the new order (so one tab moved is one change, and a tab added or removed moves no other), not the sequence
//   numbers a save or a tab move gives every tab. For a tile, its box as Home reads it (boxOf), not how its numbers are
//   written. RowMod, SysRowID and the tiles' own numbers (TileID, Sequence) are not compared, and settings are compared
//   whatever order their keys are written in.
export function ownChanges(before, after, origin = () => undefined) {
  const counts = { added: 0, changed: 0, removed: 0 };
  // originalGroup is where Demote puts a promoted tile back; a tile that is promoted is on another tab, which counts.
  const content = [
    row => { const { RowMod, SysRowID, Sequence, WebProperties, ...rest } = row; const { sequence, ...shown } = WebProperties ?? {}; return canonical([rest, shown]); },
    row => { const { RowMod, SysRowID, TileID, Sequence, WebProperties, ...rest } = row; const { xx, yy, width, height, originalGroup, ...shown } = WebProperties ?? {};
      return canonical([rest, shown, boxOf({ ...row, WebProperties: WebProperties ?? {} })]); }];
  const identity = [row => row.GroupID, row => origin(row) ?? row.TileID];
  for (const at of [0, 1]) {
    const was = (before?.[at] ?? []).filter(Boolean), now = (after?.[at] ?? []).filter(Boolean);
    // A row made in the editor and a row read with the same number are different rows.
    const id = (row, value) => value == null ? null : `${row.RowMod === 'A' ? 'new' : 'read'}:${value}`;
    const read = new Map();
    for (const row of was) { const one = id(row, at ? row.TileID : row.GroupID); if (one == null || read.has(one)) counts.removed++; else read.set(one, row); }
    const pairs = new Map();
    for (const row of now) {
      const one = id(row, identity[at](row));
      if (one == null || !read.has(one) || [...pairs.values()].includes(read.get(one))) { counts.added++; continue; }
      pairs.set(row, read.get(one));
    }
    counts.removed += read.size - pairs.size;
    const changed = new Set([...pairs].filter(([row, old]) => content[at](old) !== content[at](row)).map(([row]) => row));
    if (at === 0) for (const row of moved(was, now, pairs, changed)) changed.add(row);
    counts.changed += changed.size;
  }
  return counts;
}
// Values as text with object keys in order, so the same settings written in another order are the same.
const canonical = value => JSON.stringify(value, (key, one) => one && typeof one === 'object' && !Array.isArray(one)
  ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : one);
// The tabs that changed place: of the tabs shown on both pages and otherwise unchanged, in the new order, those outside
// the longest run that keeps its old order. A changed tab counts already, so it is the one taken to have moved.
function moved(was, now, pairs, changed) {
  const shownOf = rows => tabsOf({ HomeTileGroup: rows.filter(row => row.WebProperties && typeof row.WebProperties === 'object') });
  const oldAt = new Map(shownOf(was).map((tab, index) => [tab, index]));
  const shown = shownOf(now).filter(row => !changed.has(row) && oldAt.has(pairs.get(row)));
  const order = shown.map(row => oldAt.get(pairs.get(row)));
  // Longest increasing run of old places (patience sorting), kept as the tabs that stayed.
  const ends = [], back = new Array(order.length).fill(-1), endAt = [];
  order.forEach((value, index) => {
    let low = 0, high = ends.length;
    while (low < high) { const middle = (low + high) >> 1; if (ends[middle] < value) low = middle + 1; else high = middle; }
    ends[low] = value; endAt[low] = index; back[index] = low ? endAt[low - 1] : -1;
  });
  const stayed = new Set();
  for (let index = ends.length ? endAt[ends.length - 1] : -1; index >= 0; index = back[index]) stayed.add(shown[index]);
  return shown.filter(row => !stayed.has(row));
}

// The page to store: only what the administrator changed. Reading a page into the editor changes rows nobody touched
// (kinetic.mjs readHome and homePageData give an untyped tab "L", renumber tab sequences, clear image data, and drop a
// tab of its own that holds only an app tile). So the editor's page is compared with what the editor makes of the stored
// page untouched: a value the administrator did not change keeps its stored value, a row they removed is removed, and a
// stored row the editor never showed is kept as stored. stored is the page as read (homelayout.read), or null for a person
// with no page of their own, whose whole page is new.
const KEYS = { HomeTileGroup: 'GroupID', HomeTile: 'TileID' };
const INLAY_FIRST = -200000; // Inlay's own rows have IDs from here down (home-layout.cs); they are never stored.
const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const settingsOf = row => { try { return JSON.parse(row.WebProperties || '{}') ?? {}; } catch { return null; } };
const shownTab = row => { const settings = settingsOf(row); return !!settings && row.GroupID > INLAY_FIRST && settings.hidden !== true && settings.hidden !== 'true'; };
// inlayTabs: the tabs of their own added here whose app tile is given with the page (homePageData keeps them).
export function pageToStore(home, stored, inlayTabs = new Set()) {
  const page = homePageData(home, inlayTabs);
  const editorTabs = new Set(page.HomeTileGroup.map(row => row.GroupID));
  const untouched = stored ? homePageData(reserveAddedTabs(readHome(stored), stored)) : { HomeTileGroup: [], HomeTile: [] };
  const orderOf = rows => rows.filter(shownTab).map(row => row.GroupID).join(',');
  const reordered = !stored || orderOf(page.HomeTileGroup) !== orderOf(untouched.HomeTileGroup)
    || page.HomeTileGroup.some(row => shownTab(row) && !stored.HomeTileGroup.some(one => one.GroupID === row.GroupID));
  const storedTabs = new Set((stored?.HomeTileGroup ?? []).map(row => row.GroupID));
  for (const [table, key] of Object.entries(KEYS)) {
    const was = new Map((stored?.[table] ?? []).map(row => [row[key], row]));
    const base = new Map(untouched[table].map(row => [row[key], row]));
    const rows = page[table].map(row => {
      const before = was.get(row[key]), plain = base.get(row[key]);
      if (!before || !plain) return row;
      const merged = {};
      for (const name of new Set([...Object.keys(row), ...Object.keys(plain), ...Object.keys(before)])) {
        const value = sameValue(row[name], plain[name]) ? before[name] : name === 'WebProperties' ? mergeSettings(row[name], plain[name], before[name]) : row[name];
        if (value !== undefined) merged[name] = value;
      }
      // A tile stored outside any tab (GroupID -1, from older clients) is put on a tab when it is read; that tab is kept.
      if (table === 'HomeTile' && !storedTabs.has(before.GroupID)) merged.GroupID = row.GroupID;
      // A tile from an older client is read in the Kinetic scale (kinetic.mjs upgradeTiles: height and display type). Once
      // its settings are saved in that scale they are marked "kinetic"; its display type is then saved as read too, since
      // it is converted only together with the height.
      if (table === 'HomeTile' && merged.WebProperties !== before.WebProperties && marksKinetic(merged.WebProperties, before.WebProperties)) merged.DisplayType = row.DisplayType;
      return merged;
    });
    const shown = new Set(page[table].map(row => row[key]));
    for (const [id, row] of was) if (!base.has(id) && !shown.has(id) && id > INLAY_FIRST) rows.push(structuredClone(row));
    page[table] = rows;
  }
  // Tab order, only when the administrator added, removed or moved a tab: otherwise every tab keeps its stored settings.
  // The editor numbers the tabs it shows from 8, but an untouched tab keeps its stored number and a stored tab the editor
  // does not show keeps its own, so two tabs could share a number. The tabs are put in the order Home will show them: the
  // editor's order, with each tab it does not show placed by its stored number among the stored tabs, and new tabs after
  // every stored one. When the numbers along that order are not strictly increasing, those tabs are numbered again from
  // 8, as Kinetic numbers them. A hidden tab whose number a shown tab then has is given a number after all of them.
  if (reordered) placeTabs(page, stored, editorTabs);
  // A new tab's settings start with "hidden", as Kinetic writes them for its own tabs (seen on 2024.2 and 2026.100).
  const known = new Set((stored?.HomeTileGroup ?? []).map(one => one.GroupID));
  for (const one of page.HomeTileGroup) if (!known.has(one.GroupID)) {
    const { hidden, ...rest } = JSON.parse(one.WebProperties);
    one.WebProperties = JSON.stringify({ hidden, ...rest });
  }
  return page;
}

// A row's settings (WebProperties, a JSON object in text) changed: only the settings the editor changed take its value;
// every other setting keeps its stored value, and the stored order of settings is kept. Text that is not a JSON object
// is taken from the editor whole.
function mergeSettings(row, plain, before) {
  const parse = text => { try { const value = JSON.parse(text); return value && typeof value === 'object' && !Array.isArray(value) ? value : null; } catch { return null; } };
  const now = parse(row), base = parse(plain), was = parse(before);
  if (!now || !base || !was) return row;
  const merged = {};
  for (const name of new Set([...Object.keys(was), ...Object.keys(now), ...Object.keys(base)])) {
    const value = sameValue(now[name], base[name]) ? was[name] : now[name];
    if (value !== undefined) merged[name] = value;
  }
  // Settings from an older client, read in the Kinetic scale: when the administrator changed the height, it is saved in
  // that scale and marked, or reading the page again would convert it a second time. Any other change (a move, a width)
  // keeps the stored height unmarked, so it is converted on every read as before.
  if (was.kinetic === undefined && now.kinetic !== undefined && !sameValue(now.height, base.height)) { merged.kinetic = now.kinetic; if (now.height !== undefined) merged.height = now.height; }
  return JSON.stringify(merged);
}
const marksKinetic = (text, beforeText) => { try { return JSON.parse(text).kinetic !== undefined && JSON.parse(beforeText || '{}').kinetic === undefined; } catch { return false; } };

function placeTabs(page, stored, editorTabs) {
  const storedNumber = new Map((stored?.HomeTileGroup ?? []).map(row => [row.GroupID, Number(settingsOf(row)?.sequence)]));
  const numberOf = row => storedNumber.has(row.GroupID) && Number.isFinite(storedNumber.get(row.GroupID)) ? storedNumber.get(row.GroupID) : Infinity;
  const kept = page.HomeTileGroup.filter(row => !editorTabs.has(row.GroupID) && shownTab(row)).sort((a, b) => numberOf(a) - numberOf(b));
  const ordered = [];
  for (const row of page.HomeTileGroup.filter(one => editorTabs.has(one.GroupID) && shownTab(one))) {
    while (kept.length && numberOf(kept[0]) < numberOf(row)) ordered.push(kept.shift());
    ordered.push(row);
  }
  ordered.push(...kept);
  const numbers = ordered.map(row => Number(settingsOf(row).sequence));
  if (!numbers.every((number, index) => Number.isFinite(number) && (index === 0 || number > numbers[index - 1])))
    ordered.forEach((row, index) => { const settings = settingsOf(row); settings.sequence = index + 8; row.WebProperties = JSON.stringify(settings); });
  const used = new Set(ordered.map(row => Number(settingsOf(row).sequence)));
  for (const row of page.HomeTileGroup.filter(one => one.GroupID > INLAY_FIRST && !shownTab(one) && settingsOf(one))) {
    const settings = settingsOf(row), number = Number(settings.sequence);
    if (!Number.isFinite(number) || !used.has(number)) { if (Number.isFinite(number)) used.add(number); continue; }
    settings.sequence = Math.max(...used) + 1;
    used.add(settings.sequence);
    row.WebProperties = JSON.stringify(settings);
  }
}

// A new tab or tile never takes a number a stored row uses, including rows the editor does not show (a tab of its own
// holding only an app tile) and rows removed in this edit: pageToStore would read a reused ID as a change to the stored
// row and replace it. A new tab's own number (Sequence) goes after every stored tab's, and a new tile's after every stored
// tile's on its tab; pageToStore sets the order Home shows tabs in. row is changed and returned.
export function reserveNumbers(row, table, stored) {
  const rows = stored?.[table] ?? [];
  const highest = values => Math.max(0, ...values.map(Number).filter(Number.isFinite));
  const key = KEYS[table], own = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  row[key] = Math.max(own(row[key]), highest(rows.map(one => one[key])) + 1);
  if (table === 'HomeTile') row.Sequence = Math.max(own(row.Sequence), highest(rows.filter(one => one.GroupID === row.GroupID).map(one => one.Sequence)) + 1);
  if (table === 'HomeTileGroup') {
    row.Sequence = Math.max(own(row.Sequence), highest(rows.map(one => one.Sequence)) + 1);
    const settings = rows.map(one => { try { return JSON.parse(one.WebProperties || '{}') ?? {}; } catch { return {}; } });
    row.WebProperties.sequence = Math.max(row.WebProperties.sequence, highest(settings.map(one => one.sequence)) + 1);
  }
  return row;
}

// readHome drops a stored tab of its own with no tile, then may add a Home tab (no tab left to show, or tiles outside any
// tab) numbered from the tabs it kept, so that number can be a dropped tab's. Such an added tab is numbered again, and
// its tiles move with it. home is the editor's page, stored the page as read.
export function reserveAddedTabs(home, stored) {
  const tabs = stored?.HomeTileGroup ?? [], tiles = stored?.HomeTile ?? [];
  const dropped = new Set(tabs.filter(one => one.Type === 'A' && !tiles.some(row => row.GroupID === one.GroupID)).map(one => one.GroupID));
  const kept = new Set(tabs.map(one => one.GroupID).filter(id => !dropped.has(id)));
  for (const one of home.HomeTileGroup) if (!kept.has(one.GroupID)) {
    const was = one.GroupID;
    reserveNumbers(one, 'HomeTileGroup', stored);
    for (const row of home.HomeTile) if (row.GroupID === was) row.GroupID = one.GroupID;
  }
  return home;
}

// A person's Home page for the editor: their own page when they have one, else the base page
// Kinetic shows them, and their app tiles where Home draws them. call is Inlay's Execute, epicor the SDK's Kinetic calls.
// Answers { read, home, apps, appTabs, highestTab, appsNote }:
//   read: homelayout.read's answer (user, own, page, published, supported, revision, modified, message).
//   home: the page in the editor's form (readHome), without Inlay's rows, or null when it cannot be shown.
//   apps: the person's app tiles as tiles.home.for places them; appTabs: their stored tabs of their own that hold only an
//   app tile, which readHome leaves out. highestTab: the highest tab a stored app tile names, null when unknown (the page
//   is then not editable, since a new tab could take such a tab). appsNote: why the app tiles could not be read.
// The tabs of its own a stored page holds with no Kinetic tile, where an app tile can be (readHome leaves them out), shown
// ones only, with their settings read. page: the page as stored (WebProperties as text), or null.
export function appTabsOf(page) {
  const storedTabs = page?.HomeTileGroup ?? [], storedTiles = page?.HomeTile ?? [];
  return storedTabs.filter(one => one.Type === 'A' && one.GroupID > INLAY_FIRST && !storedTiles.some(row => row.GroupID === one.GroupID))
    .map(one => { let settings = one.WebProperties && typeof one.WebProperties === 'object' ? one.WebProperties : {};
      if (typeof one.WebProperties === 'string') try { settings = JSON.parse(one.WebProperties || '{}') ?? {}; } catch { /* unreadable: shown with no place */ }
      return { ...one, WebProperties: { ...settings, hidden: settings.hidden === true || settings.hidden === 'true' } }; })
    .filter(one => !one.WebProperties.hidden);
}
export async function readPerson({ call, epicor, user }) {
  const read = await call('homelayout.read', { user });
  const appTabs = appTabsOf(read.page);
  // source: the page Kinetic holds for the person, their own or the base page they see. A tab on this page that is not
  // among its tabs (kept) was added here.
  let home = null, source = read.page;
  if (read.supported && read.page) home = readHome(read.page);
  else if (read.supported && !read.published) {
    const answer = await epicor.bo.call('Ice.BO.ShellLayoutSvc', 'GetHomePageForUser', BASE);
    source = answer?.returnObj ?? answer;
    const base = readHome(answer);
    home = { ...base, HomeTile: base.HomeTile.filter(row => !isInlayTile(row)), HomeTileGroup: base.HomeTileGroup.filter(one => !isInlayGroup(one)) };
  }
  if (!home) return { read, home, apps: [], appTabs, highestTab: null, appsNote: '' };
  const sourceTiles = source?.HomeTile ?? [];
  const kept = new Set((source?.HomeTileGroup ?? []).filter(one => one.Type !== 'A' || sourceTiles.some(row => row.GroupID === one.GroupID)).map(one => one.GroupID));
  if (read.page) reserveAddedTabs(home, read.page);
  if (!home.HomeTileGroup.some(one => !one.WebProperties.hidden)) home.HomeTileGroup.push(reserveNumbers(newGroup(home.HomeTileGroup, 'Home', 'L'), 'HomeTileGroup', read.page));
  const firstTab = () => firstTabOf(home);
  const boxesOn = id => home.HomeTile.filter(row => row.GroupID === id && !row.WebProperties.hidden).map(row => { const { x, y, w, h } = boxOf(row); return { x, y, w, h }; });
  // tabs: the tabs of their own with no Kinetic tile, where an app tile can be. pages: the other ordinary tabs and their
  // Kinetic tiles. first: the first tab, when Kinetic holds it. All as Home sends them to tiles.home.
  const ask = () => {
    const first = firstTab().GroupID;
    return call('tiles.home.for', { user: read.user, ...(kept.has(first) ? { first } : {}), page: boxesOn(first),
      tabs: appTabs.map(one => ({ tab: one.GroupID, others: 0 })),
      pages: home.HomeTileGroup.filter(one => one.GroupID !== first && one.Type !== 'A').map(one => ({ tab: one.GroupID, rows: boxesOn(one.GroupID) })) });
  };
  try {
    let answer = await ask();
    const highestTab = Number(answer?.highestTab) || 0;
    // A tab this page added (above) goes above every tab a stored app tile names, as Add tab does; the tabs Kinetic holds
    // keep their numbers. The app tiles are then asked for again with the tabs' final numbers.
    let next = highestTab + 1, renumbered = false;
    for (const one of home.HomeTileGroup) if (!kept.has(one.GroupID) && one.GroupID <= highestTab) {
      const was = one.GroupID;
      while (home.HomeTileGroup.some(other => other.GroupID === next)) next++;
      one.GroupID = next; renumbered = true;
      for (const row of home.HomeTile) if (row.GroupID === was) row.GroupID = next;
    }
    if (renumbered) answer = await ask();
    return { read, home, apps: answer?.tiles ?? [], appTabs, highestTab, appsNote: '' };
  } catch (error) {
    // Without the answer a new tab could take a tab a stored app tile names, so the page is not edited.
    return { read, home, apps: [], appTabs, highestTab: null,
      appsNote: `App tiles could not be shown, so this page cannot be changed now: ${error.message} Choose the person again to try again.` };
  }
}

// Numbers a new tab or tile of a person's page: never a number a stored row uses, and a new tab above every tab a stored
// app tile names (highestTab). row is changed and returned.
export function reservePersonRow(row, table, stored, highestTab) {
  if (table === 'HomeTileGroup') row.GroupID = Math.max(Number(row.GroupID) || 0, (Number(highestTab) || 0) + 1);
  return reserveNumbers(row, table, stored);
}

// What the banner says about a person's page: whose it is and what Kinetic holds for them.
export function personState(read, when) {
  if (read.published != null) return `Uses the published layout ${read.published || ''}`.trim();
  return read.own ? `Own page${read.modified ? `, saved ${when(read.modified)}` : ''}` : 'Uses the base layout';
}
// Why a person's page cannot be changed here, or '' when it can.
export function personBlocked(person) {
  const { read, home, highestTab, appsNote } = person;
  if (read.message) return read.message;
  if (read.published != null) return 'This person uses a published layout, which is not changed in place. To give them a page they own, choose Change layout: a copy of a layout, or the default layout.';
  if (!read.supported || !home) return 'This page cannot be changed here.';
  if (highestTab == null) return appsNote || 'App tiles could not be shown, so this page cannot be changed now.';
  return '';
}
