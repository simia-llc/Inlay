// Layout rules of the Home Tiles editor, without any page code. A placed tile is {app, tile, x, y, w, h, refresh?, mode?}.
// On the user's own page y counts from the top of Home, and taken lists the boxes of the Home tiles that are not Inlay's.
// In a group's arrangement there is no such page (taken is null): y counts from the first row below those tiles.
export const COLUMNS = 12; // The Kinetic Home grid.
export const keyOf = placed => `${placed.app}/${placed.tile}`.toLowerCase();

const overlaps = (a, b) => a !== b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Keeps a tile inside the grid and inside the size range its app declares.
export function fit(placed, size = {}) {
  const whole = (value, least, most) => Math.min(most, Math.max(least, Math.round(Number(value)) || 0));
  const w = whole(placed.w, size.minWidth ?? 1, size.maxWidth ?? COLUMNS);
  return {
    ...placed, w, h: whole(placed.h, size.minHeight ?? 1, size.maxHeight ?? 2147483647),
    x: whole(placed.x, 0, COLUMNS - w), y: whole(placed.y, 0, 2147483647)
  };
}

// Rows that are empty across the whole page are closed up, as the server does (server/home-tiles.cs).
function close(tiles) {
  let bottom = 0, shift = 0;
  return tiles.sort((a, b) => a.y - b.y || a.x - b.x).map(tile => {
    shift += Math.max(0, tile.y - shift - bottom);
    bottom = Math.max(bottom, tile.y - shift + tile.h);
    return shift ? { ...tile, y: tile.y - shift } : tile;
  });
}

const drop = (tile, settled) => {
  const next = { ...tile };
  for (let under; (under = settled.find(one => overlaps(next, one)));) next.y = under.y + under.h;
  return next;
};

// Tiles that sat right under the cells a moved tile left rise into them, as far as the space allows, and the tiles right
// under those follow. So a tile pushed down by an earlier move comes back when the moved tile goes back, also after a
// save. A gap that was already there stays: only a tile touching the freed cells rises, never above them.
function rise(settled, left, still) {
  const openings = [left];
  for (const tile of settled.slice(1).sort((a, b) => a.y - b.y || a.x - b.x)) {
    const under = openings.filter(open => open.y + open.h === tile.y && tile.x < open.x + open.w && open.x < tile.x + tile.w);
    if (!under.length) continue;
    const top = Math.min(...under.map(open => open.y)), was = tile.y;
    while (tile.y > top && ![...still, ...settled].some(other => other !== tile && overlaps({ ...tile, y: tile.y - 1 }, other))) tile.y--;
    if (tile.y < was) openings.push({ x: tile.x, y: tile.y, w: tile.w, h: was + tile.h - tile.y });
  }
}

// The moved tile keeps its place, unless a Home tile is there; any tile it would cover moves down, and so on.
export function place(tiles, moved, taken = null) {
  const settled = [drop(moved, taken ?? [])];
  for (const tile of tiles.filter(one => keyOf(one) !== keyOf(moved)).sort((a, b) => a.y - b.y || a.x - b.x)) settled.push(drop(tile, [...taken ?? [], ...settled]));
  const before = tiles.find(one => keyOf(one) === keyOf(moved));
  if (before) rise(settled, { x: before.x, y: before.y, w: before.w, h: before.h }, taken ?? []);
  return taken ? settled.sort((a, b) => a.y - b.y || a.x - b.x) : close(settled);
}

// The first place a w by h tile fits without covering another, reading the grid row by row from row `from`. The first
// row that fits is `from` or a row where a tile ends (a box one row higher is blocked only by a tile ending there), so
// only those rows are tried: a very tall tile costs no more than a short one.
export function freePlace(tiles, w, h, from = 0) {
  // A box wider than the grid, or without a size, is placed as the grid allows; otherwise no row would ever fit it.
  w = Math.min(COLUMNS, Math.max(1, Math.round(Number(w)) || 1));
  h = Math.max(1, Math.round(Number(h)) || 1);
  const start = Math.max(0, Math.round(Number(from)) || 0);
  // Places are numbers, also when given as text; a tile without a usable place blocks nothing.
  const boxes = tiles.map(({ x, y, w, h }) => ({ x: Number(x), y: Number(y), w: Number(w), h: Number(h) }))
    .filter(one => [one.x, one.y, one.w, one.h].every(Number.isFinite));
  // A tile ending part way through a row frees the next whole row.
  const ends = boxes.map(one => Math.ceil(one.y + one.h)).filter(y => y > start);
  const rows = [...new Set([start, ...ends])].sort((a, b) => a - b);
  for (const y of rows) for (let x = 0; x + w <= COLUMNS; x++) {
    const box = { x, y, w, h };
    if (!boxes.some(one => overlaps(box, one))) return box;
  }
  // Unreachable: below the lowest tile every row is free. Kept so the function always answers.
  return { x: 0, y: Math.max(start, ...ends), w, h };
}

// A new tile goes to the first free place below the Home tiles, reading the grid row by row.
export function add(tiles, definition, mode, taken = null) {
  const { width: w, height: h } = definition.size;
  const box = freePlace(tiles, w, h, Math.max(0, ...(taken ?? []).map(one => one.y + one.h)));
  return place(tiles, { app: definition.app, tile: definition.tile, ...box, mode }, taken);
}

// tab: the Home tab the user promoted the tile to (server/home-tiles.cs). onTab: another ordinary tab the tile is on, with
// x, y, w and h its place there.
const stored = ({ app, tile, x, y, w, h, from, refresh, tab, onTab }) => ({ app, tile, x, y, w, h, ...(from ? { from } : {}), ...(refresh ? { refresh } : {}),
  ...(tab != null ? { tab } : {}), ...(onTab != null && tab == null ? { onTab } : {}) });

// Puts each app tile whose tab is gone, or is a tab of its own, back on the first tab below everything there, in reading
// order. A tile on a tab that has become the first tab in this edit keeps onTab and its place: until Kinetic stores the
// page that tab may not be first, and once it is, Inlay takes the tile as a first-tab tile at its place
// (server/home-tiles.cs, payload first). tabs: the page's tab rows.
// firstId: the first tab's GroupID. firstBoxes: the boxes of the Kinetic tiles on the first tab. Returns the tiles,
// changed or not.
export function settleTabs(tiles, tabs, firstId, firstBoxes = []) {
  const ordinary = new Set(tabs.filter(one => one.Type !== 'A').map(one => one.GroupID));
  const stays = one => one.onTab == null || ordinary.has(one.onTab);
  if (tiles.every(stays)) return tiles;
  const onFirst = one => one.tab == null && (one.onTab == null || one.onTab === firstId);
  let bottom = Math.max(0, ...firstBoxes.map(one => one.y + one.h), ...tiles.filter(onFirst).map(one => one.y + one.h));
  const moved = new Map();
  for (const one of tiles.filter(one => !stays(one)).sort((a, b) => a.y - b.y || a.x - b.x)) {
    const { onTab, ...rest } = one;
    moved.set(one, { ...rest, x: 0, y: bottom });
    bottom += one.h;
  }
  return tiles.map(one => moved.get(one) ?? one);
}

// The lowest GroupID a new tab may take: above every tab a stored app tile names, as well as every tab on the page. A tile
// saved onto a new tab whose Kinetic save then failed names a tab that does not exist; a later new tab must not take it.
export const tabIdFloor = (listing, groups) => 1 + Math.max(0, ...groups.map(one => Number(one.GroupID) || 0),
  ...(listing?.user?.tiles ?? []).flatMap(one => [one.tab, one.onTab]).map(Number).filter(Number.isFinite));
const same = (a, b) => JSON.stringify(stored({ ...a, from: null })) === JSON.stringify(stored({ ...b, from: null }));

// What to save for a user. listing is the answer the page was built from. An assigned tile the user never changed is not
// stored, so it keeps following its assignment. Every other tile is stored with its row on the page, as a save in Home does.
export function userLayout(listing, tiles) {
  const before = new Map(listing.layout.map(one => [keyOf(one), one])), own = new Set(listing.user.tiles.map(keyOf)), now = new Set(tiles.map(keyOf));
  const removed = [...listing.user.removed, ...listing.layout.filter(one => one.mode === 'default').map(one => `${one.app}/${one.tile}`)];
  return {
    tiles: tiles.filter(one => own.has(keyOf(one)) || !before.has(keyOf(one)) || !same(one, before.get(keyOf(one)))).map(one => stored({ ...one, from: 'top' })),
    removed: [...new Map(removed.map(id => [id.toLowerCase(), id]))].filter(([id]) => !now.has(id)).map(([, id]) => id)
  };
}

// The whole assignment list with one group's tiles replaced. Tiles assigned to one person (user) are kept as they are.
export const groupAssignments = (assignments, group, tiles) => [
  ...assignments.filter(one => !one.group || one.group.toLowerCase() !== group.toLowerCase()),
  ...tiles.map(one => ({ ...stored({ ...one, tab: null, onTab: null }), group, mode: one.mode }))
];
