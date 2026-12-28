// Tabs taken from one Home page to another (docs/HOME-TILES.md, "Copying, exporting and importing tabs"). A bundle holds
// whole tabs: the tab, its Kinetic tiles, the pictures of its image tiles and the app tiles on it. It is made from the
// page shown in the editor and added to the page shown in the editor as unsaved changes, so it is saved by the same
// routes as any other change. A bundle written to a file holds only the layout: no user, company, environment or
// credential, and no row identity.
export const FORMAT = 'inlay-home-tiles/tabs/1';

// The values of a tab and a tile a bundle carries: what Home stores for them, without their identity (GroupID, TileID,
// Sequence, SysRowID, RowMod), the image record (ImageRowID: the picture travels as data) or the company and server a tile
// was made in (Company, Appserver, Plant), which are filled in where the tab is added.
const TAB_VALUES = ['Title', 'Type', 'IsFaveDefault', 'Retain'];
const TILE_VALUES = ['Type', 'Path', 'LinkType', 'DisplayType', 'DisplayPath', 'LineLinkType', 'LinePath', 'BaqId', 'Color', 'Title',
  'DefaultWidth', 'DefaultHeight', 'MaxWidth', 'MaxHeight', 'ListImage', 'FavoriteFolderSeq', 'ExpandedFlag', 'BaqColumnList',
  'RelatedMenuId', 'RefreshInterval', 'BaqContextColumn', 'MetricAggregate', 'MetricTextPrefix', 'MetricTextSuffix', 'MetricImage',
  'MetricTextFontSize', 'ImageFilename', 'OpenInNewTab'];
const pick = (row, names) => Object.fromEntries(names.filter(name => row[name] !== undefined && row[name] !== null).map(name => [name, row[name]]));
const blankId = id => !id || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(id);
const settings = value => {
  if (value && typeof value === 'object' && !Array.isArray(value)) return structuredClone(value);
  try { const parsed = JSON.parse(value || '{}'); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}; } catch { return {}; }
};

// A bundle of the given tabs of a page. home: the page in the editor's form (readHome). apps: the app tiles shown on the
// page, as the editor holds them ({app, tile, x, y, w, h, refresh, tab, onTab}). firstId: the first tab, where an app tile
// with neither tab nor onTab is. readImage(id): a stored picture as base64. Every tab must be on the page.
// tabOf(id): the tab row, when the page shows tabs that are not among home's rows (a person's tab holding only an app tile).
export async function makeBundle({ home, apps = [], tabIds, firstId, readImage, tabOf = id => home.HomeTileGroup.find(one => one.GroupID === id) }) {
  const tabs = [];
  for (const id of tabIds) {
    const tab = tabOf(id);
    if (!tab) throw Error('That tab is not on the page.');
    const { sequence, hidden, ...shown } = settings(tab.WebProperties);
    const tiles = [];
    for (const row of home.HomeTile.filter(one => one.GroupID === id && !settings(one.WebProperties).hidden)) {
      const tile = { ...pick(row, TILE_VALUES), WebProperties: settings(row.WebProperties) };
      if (row.ImageBlob) tile.ImageBlob = row.ImageBlob;
      else if (!blankId(row.ImageRowID)) {
        const blob = await readImage(row.ImageRowID);
        if (typeof blob !== 'string' || !blob) throw Error(`The picture of the tile "${row.Title || 'Image'}" could not be read.`);
        tile.ImageBlob = blob;
      }
      tiles.push(tile);
    }
    const onIt = apps.filter(one => one.tab != null ? one.tab === id : one.onTab != null ? one.onTab === id : id === firstId);
    tabs.push({ ...pick(tab, TAB_VALUES), WebProperties: shown, tiles,
      apps: onIt.map(({ app, tile, x, y, w, h, refresh, tab: own }) => ({ app, tile, x, y, w, h, ...(refresh ? { refresh } : {}), ...(own != null ? { own: true } : {}) })) });
  }
  return { format: FORMAT, tabs };
}

// A bundle read from a file or another page, checked: its format, and each tab and tile in the shape makeBundle writes.
// Anything else in it is left out; a value of the wrong kind refuses the whole bundle.
export function readBundle(value) {
  const bundle = typeof value === 'string' ? (() => { try { return JSON.parse(value); } catch { throw Error('This file is not a Home Tiles tab file.'); } })() : value;
  if (!bundle || bundle.format !== FORMAT || !Array.isArray(bundle.tabs)) throw Error('This file is not a Home Tiles tab file.');
  if (!bundle.tabs.length) throw Error('This file holds no tab.');
  const text = (value, what) => { if (value != null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') throw Error(`The file has an unreadable ${what}.`); return value; };
  const whole = (value, what) => { if (!Number.isInteger(value)) throw Error(`The file has an unreadable ${what}.`); return value; };
  return { format: FORMAT, tabs: bundle.tabs.map(tab => {
    if (!tab || typeof tab !== 'object' || !Array.isArray(tab.tiles) || !Array.isArray(tab.apps ?? [])) throw Error('The file has an unreadable tab.');
    const row = Object.fromEntries(Object.entries(pick(tab, TAB_VALUES)).map(([name, one]) => [name, text(one, 'tab')]));
    return { ...row, Title: String(row.Title ?? 'Tab'), WebProperties: settings(tab.WebProperties),
      tiles: tab.tiles.map(tile => {
        if (!tile || typeof tile !== 'object' || typeof tile.Type !== 'string') throw Error('The file has an unreadable tile.');
        const copy = Object.fromEntries(Object.entries(pick(tile, TILE_VALUES)).map(([name, one]) => [name, text(one, 'tile')]));
        if (tile.ImageBlob != null) { if (typeof tile.ImageBlob !== 'string' || !/^[A-Za-z0-9+/=\s]*$/.test(tile.ImageBlob)) throw Error('The file has an unreadable picture.'); copy.ImageBlob = tile.ImageBlob; }
        return { ...copy, WebProperties: settings(tile.WebProperties) };
      }),
      apps: (tab.apps ?? []).map(one => {
        if (!one || typeof one.app !== 'string' || typeof one.tile !== 'string') throw Error('The file has an unreadable app tile.');
        return { app: one.app, tile: one.tile, x: whole(one.x, 'app tile'), y: whole(one.y, 'app tile'), w: whole(one.w, 'app tile'), h: whole(one.h, 'app tile'),
          ...(one.refresh != null ? { refresh: one.refresh } : {}), ...(one.own ? { own: true } : {}) };
      }) };
  }) };
}

// What in a bundle the page's owner cannot have, before anything is added: each tile that opens a menu they cannot open,
// runs a query that is not here, or is an app tile of an app they cannot open here. access: { menus: Set of menu IDs they
// can open, or null when unknown; queries: Set of query IDs here, or null; apps: Set of "app/tile" keys (lower case) they
// may place }. Answers [{ tab, title, what, reason }].
export function unmatched(bundle, access) {
  const found = [];
  for (const tab of bundle.tabs) {
    for (const tile of tab.tiles) {
      for (const menu of menusOf(tile)) if (access.menus && !access.menus.has(menu.toLowerCase()))
        found.push({ tab: tab.Title, title: tile.Title || menu, what: 'menu', reason: `The menu ${menu} cannot be opened by them here.` });
      if (tile.BaqId && access.queries && !access.queries.has(String(tile.BaqId).toLowerCase()))
        found.push({ tab: tab.Title, title: tile.Title || tile.BaqId, what: 'query', reason: `The query ${tile.BaqId} is not here.` });
    }
    for (const one of tab.apps) if (!access.apps.has(`${one.app}/${one.tile}`.toLowerCase()))
      found.push({ tab: tab.Title, title: `${one.app}/${one.tile}`, what: 'app', reason: 'This app tile is not installed here, or they cannot open its app.' });
  }
  return found;
}
// The menus a tile opens: an App Link's menu (Type K, LinkType F, the menu ID in Path), and the menu a tile names as related.
export const menusOf = tile => [...new Set([tile.Type === 'K' && tile.LinkType === 'F' ? tile.Path : null, tile.RelatedMenuId]
  .filter(one => typeof one === 'string' && one.trim()).map(one => one.trim()))];

// Adds a bundle's tabs to a page in the editor's form, after its last tab, as new rows. reserveTab(row) numbers a new tab
// as the page needs (it is given a row with a GroupID and changes it); nextTile() gives the next TileID. saveImage(blob)
// stores a picture and answers its new ImageRowID, so a copied picture never depends on the record it came from.
// Answers { tabs: the new tab rows, apps: [{ ...app tile, tabId }] } for the page's app tiles; home is changed.
// Every picture is saved first, before anything is added: if one cannot be saved, home is left as it was and the error
// says how many pictures were saved before it (stored records nothing uses; they are never saved again here).
export async function addBundle({ home, bundle, reserveTab, nextTile, saveImage }) {
  const images = new Map();
  for (const tab of bundle.tabs) for (const tile of tab.tiles) {
    if (!tile.ImageBlob) continue;
    try { images.set(tile, await saveImage(tile.ImageBlob)); }
    catch (error) {
      throw Error(`The picture of the tile "${tile.Title || 'Image'}" could not be saved: ${error.message} Nothing was added.`
        + (images.size ? ` ${images.size} picture${images.size === 1 ? ' was' : 's were'} saved before it and ${images.size === 1 ? 'is' : 'are'} not used.` : ''));
    }
  }
  const added = { tabs: [], apps: [] };
  for (const tab of bundle.tabs) {
    const top = Math.max(0, ...home.HomeTileGroup.map(one => Number(one.WebProperties?.sequence) || 0));
    const row = reserveTab({ GroupID: Math.max(0, ...home.HomeTileGroup.map(one => Number(one.GroupID) || 0)) + 1,
      Sequence: Math.max(0, ...home.HomeTileGroup.map(one => Number(one.Sequence) || 0)) + 1, Title: tab.Title, Type: tab.Type ?? 'L', Retain: !!tab.Retain,
      ...(tab.IsFaveDefault != null ? { IsFaveDefault: false } : {}),
      WebProperties: { ...tab.WebProperties, hidden: false, kinetic: true, sequence: top + 1 }, RowMod: 'A' });
    home.HomeTileGroup.push(row);
    added.tabs.push(row);
    let sequence = 0;
    for (const tile of tab.tiles) {
      const { ImageBlob, WebProperties, ...values } = tile;
      const copy = { ...values, TileID: nextTile(), GroupID: row.GroupID, Sequence: ++sequence, Company: '', Appserver: '', Plant: '',
        WebProperties: { ...WebProperties, hidden: false }, RowMod: 'A' };
      if (ImageBlob) { copy.ImageRowID = images.get(tile); copy.ImageBlob = ''; }
      home.HomeTile.push(copy);
    }
    for (const one of tab.apps) {
      const { own, ...placed } = one;
      added.apps.push({ ...placed, tabId: row.GroupID, own: !!own });
    }
  }
  return added;
}
