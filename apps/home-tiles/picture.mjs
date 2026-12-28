// A picture of a Home page for a review before a change, or before Put back: the page's tabs and, on
// each, its tiles where Home draws them, each with the face the editor's grid gives it (faces.mjs). The review dialogs
// show the page as it will be after a change, and as it is now where that is known, before anything is done.
import { boxOf, tabsOf, firstTabOf } from './kinetic.mjs';
import { faceOf } from './faces.mjs';
import { keyOf } from './layout.mjs';

// The fewest rows a picture shows, so a page with few tiles still reads as a page.
export const MIN_ROWS = 4;

// The picture of a page. home: the page in the editor's form (readHome), or null for none. apps: app tiles as the editor
// holds them ({ app, tile, x, y, w, h, refresh, tab, onTab }); one with neither tab nor onTab is on the first tab, which is
// firstId, else the first tab as Home takes it (stored order, not the order shown). titleOf(app): an app tile's name.
// added: tab IDs to mark as new; open: the tab shown first (the first added tab, else the first tab shown). extraTabs:
// tabs not in home that hold an app tile (a tab of its own).
// Answers { tabs: [{ id, title, added, items: [{ key, box, face }], rows }], open } with tabs in Home's order.
export function pictureOf({ home, apps = [], firstId, titleOf = one => `${one.app}/${one.tile}`, added = [], open, extraTabs = [] }) {
  const isNew = new Set(added);
  const tabs = [...(home ? tabsOf(home) : []), ...extraTabs.filter(one => !one.WebProperties?.hidden)]
    .sort((a, b) => (Number(a.WebProperties?.sequence) || 0) - (Number(b.WebProperties?.sequence) || 0));
  const first = firstId ?? firstTabOf(home)?.GroupID ?? tabs[0]?.GroupID;
  const shown = tabs.map(tab => {
    const items = [
      ...(home?.HomeTile ?? []).filter(row => row.GroupID === tab.GroupID && !row.WebProperties?.hidden)
        .map(row => ({ key: `k:${row.TileID}`, box: boxOf(row), face: faceOf({ row }, true) })),
      ...apps.filter(one => (one.tab ?? one.onTab ?? first) === tab.GroupID)
        .map(one => ({ key: `a:${tab.GroupID}:${keyOf(one)}`, box: { x: one.x, y: one.y, w: one.w, h: one.h },
          face: faceOf({ title: titleOf(one), app: one.app, tile: one.tile, refresh: one.refresh ?? null }, false) }))
    ];
    // A page holds each app tile once; should one come twice, the first is drawn.
    const seen = new Set(), unique = items.filter(one => !seen.has(one.key) && seen.add(one.key));
    const rows = Math.max(MIN_ROWS, ...unique.map(one => one.box.y + one.box.h));
    return { id: tab.GroupID, title: tab.Title || 'Tab', added: isNew.has(tab.GroupID), items: unique, rows };
  });
  const start = open ?? added.find(id => shown.some(one => one.id === id)) ?? shown[0]?.id;
  return { tabs: shown, open: shown.some(one => one.id === start) ? start : shown[0]?.id };
}

// A bundle's tabs (bundle.mjs) as a page of their own, so the tabs a review would add can be pictured before they are.
// Each tab is numbered from base down, below any tab a page has, and shown after the page's tabs (sequences after `after`).
// Its app tiles are answered as addBundle answers them ({ ...app tile, tabId, own }), for planApps.
export function bundlePage(bundle, base = -1, after = 0) {
  const home = { HomeTileGroup: [], HomeTile: [] }, apps = [];
  bundle.tabs.forEach((tab, index) => {
    const id = base - index;
    home.HomeTileGroup.push({ GroupID: id, Title: tab.Title, Type: tab.Type ?? 'L', Sequence: Number.MAX_SAFE_INTEGER, WebProperties: { ...tab.WebProperties, hidden: false, sequence: after + index + 1 } });
    tab.tiles.forEach((tile, at) => home.HomeTile.push({ ...tile, TileID: id * 1000 - at, GroupID: id, WebProperties: { ...tile.WebProperties, hidden: false } }));
    for (const { own, ...one } of tab.apps) apps.push({ ...one, tabId: id, own: !!own });
  });
  return { home, apps, ids: home.HomeTileGroup.map(one => one.GroupID) };
}

// Which app tiles of added tabs go on the page (app.mjs placeApps): not one the owner cannot have (blocked: lower-case
// "app/tile" keys), and not one the page already has (onPage: keys), counting those added before it, so a page holds each
// app tile once. apps: [{ ...app tile, tabId, own }]. Answers { added: placed tiles (own: on their tab of their own, else
// on the new tab, from its top), left: the app tiles the page already has }.
export function planApps(apps, blocked, onPage) {
  const seen = new Set(onPage), added = [], left = [];
  for (const one of apps) {
    const key = keyOf(one);
    if (blocked.has(key)) continue;
    if (seen.has(key)) { left.push(one); continue; }
    seen.add(key);
    const { tabId, own, ...box } = one;
    added.push(own ? { ...box, tab: tabId } : { ...box, onTab: tabId, from: 'top' });
  }
  return { added, left };
}

// Where a security group's app tiles land when a page is published to it (server/home-layout.cs, homelayout.publish): on
// the first tab, each at its column from the first row below the Kinetic tiles there (kineticBottom), moved down past any
// placed before it, as Home places a group's tiles.
export function groupPlaces(apps, kineticBottom) {
  const placed = [];
  for (const one of [...apps].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const next = { app: one.app, tile: one.tile, x: one.x, y: kineticBottom, w: one.w, h: one.h, ...(one.refresh ? { refresh: one.refresh } : {}) };
    for (let under; (under = placed.find(other => next.x < other.x + other.w && other.x < next.x + next.w && next.y < other.y + other.h && other.y < next.y + next.h));) next.y = under.y + under.h;
    placed.push(next);
  }
  return placed;
}
