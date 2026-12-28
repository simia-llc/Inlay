// The Kinetic Home tiles in the Home Tiles editor (docs/HOME-TILES.md, "Kinetic tiles"), without any page code.
// The rules here match how the Kinetic Home page behaves in Kinetic 2024.2, 2025.2 and 2026.100: its tile
// types and their size limits, how it numbers new tiles and tabs, what it does to a page it loads, and the page it sends
// to ShellLayout.UpdateHomePageForUser. Kinetic saves the whole page: a tile or tab left out is deleted.

export const INLAY_FIRST_ID = -200000; // apps/home-tiles/directive.cs: Inlay's rows have IDs from here down.
export const isInlayTile = row => row.TileID <= INLAY_FIRST_ID;
export const isInlayGroup = row => row.GroupID <= INLAY_FIRST_ID;

// tab: whether the tile can be on the page ('widget'), on a tab of its own ('tab') or both. offer: Kinetic offers it in
// the Add list of its browser client without add-on services. Data Discovery, IoT and KPI widgets, Collaborate and the
// updatable grid need services or settings Kinetic checks first, and a program link needs its Windows client.
export const TYPES = [
  { id: 'form-link', name: 'App Link', about: 'A link to an app on the Kinetic menu.', type: 'K', link: 'F', min: [2, 1], max: [6, 4], tab: 'widget', offer: true },
  { id: 'program-link', name: 'Local Application or Document', about: 'A program or document on the computer.', type: 'K', link: 'P', min: [2, 1], max: [6, 4], tab: 'widget', offer: false },
  { id: 'website-link', name: 'Website', about: 'A link to a website, or a website shown in the tile.', type: 'K', link: 'U', min: [2, 1], max: [12, 30], tab: 'both', offer: true },
  { id: 'image', name: 'Image', about: 'A picture.', type: 'K', link: 'I', min: [2, 2], max: [12, 30], tab: 'widget', offer: true },
  { id: 'grid', name: 'BAQ Grid', about: 'A grid of the results of a BAQ.', type: 'B', link: 'N', min: [4, 4], max: [12, 30], tab: 'both', offer: true },
  { id: 'updatable-grid', name: 'Updatable Grid', about: 'A grid of an updatable BAQ.', type: 'U', link: 'N', min: [4, 4], max: [12, 30], tab: 'both', offer: false },
  { id: 'discovery-view', name: 'Discovery Chart View', about: 'A Data Discovery chart.', type: 'Y', link: '', min: [2, 2], max: [12, 30], tab: 'both', offer: false },
  { id: 'discovery-kpi', name: 'Discovery Card', about: 'A Data Discovery KPI card.', type: 'O', link: '', min: [2, 2], max: [12, 30], tab: 'widget', offer: false },
  { id: 'discovery-dashboard', name: 'Discovery Dashboard', about: 'A Data Discovery dashboard.', type: 'D', link: '', min: [2, 2], max: [12, 30], tab: 'tab', offer: false },
  { id: 'discovery-iotwidget', name: 'Discovery IoT Widget', about: 'A Data Discovery IoT widget.', type: 'W', link: '', min: [2, 2], max: [12, 30], tab: 'widget', offer: false },
  { id: 'discovery-iotwidget-setup', name: 'Discovery IoT Widget', about: 'A Data Discovery IoT widget.', type: 'I', link: '', min: [2, 2], max: [12, 30], tab: 'widget', offer: false },
  { id: 'discovery-kpiwidget-setup', name: 'Discovery KPI Widget', about: 'A Data Discovery KPI widget.', type: 'Q', link: '', min: [2, 2], max: [12, 30], tab: 'widget', offer: false },
  { id: 'text-label', name: 'Text Label', about: 'A line of text.', type: 'L', link: '', min: [2, 2], max: [12, 30], tab: 'widget', offer: true },
  { id: 'customApp', name: 'Web Application', about: 'A web application shown in the tile.', type: 'C', link: '', min: [4, 4], max: [12, 30], tab: 'both', offer: true },
  { id: 'synergy', name: 'Collaborate', about: 'An Epicor Collaborate stream.', type: 'N', link: '', min: [4, 4], max: [12, 30], tab: 'both', offer: false, title: 'Collaborate' },
  { id: 'grow', name: 'Grow Metric', about: 'A Grow metric.', type: 'G', link: '', min: [4, 4], max: [12, 30], tab: 'both', offer: true }
];
// The tile type of a row, as Kinetic finds it: a type without link types matches an empty LinkType only. Kinetic does not
// draw a row of any other type; the editor keeps such a row as it is.
export const typeOf = row => TYPES.find(one => one.type === row.Type && (one.link || '') === (row.LinkType ?? ''));
// The colors Kinetic offers, with the colors it draws them in. FaveColor5 is its default.
export const COLORS = [
  ['FaveColor1', 'hsl(154 42% 69%)', '#000'], ['FaveColor2', 'hsl(194 34% 73%)', '#000'], ['FaveColor3', 'hsl(19 97% 81%)', '#000'],
  ['FaveColor4', 'hsl(201 85% 44%)', '#fff'], ['FaveColor5', 'hsl(192 96% 20%)', '#fff'], ['FaveColor6', 'hsl(172 95% 32%)', '#fff'],
  ['FaveColor7', 'hsl(9 100% 73%)', '#000'], ['FaveColor8', 'hsl(199 89% 18%)', '#fff']
].map(([id, background, text]) => ({ id, background, text }));
export const DEFAULT_COLOR = 'FaveColor5';

const parse = text => { if (text && typeof text === 'object') return text; try { return JSON.parse(text || '{}') ?? {}; } catch { return {}; } };
const flag = value => typeof value === 'string' ? value === 'true' : value === true;

// The page as the Kinetic client holds it after loading: WebProperties parsed, tabs without a tile dropped, older layouts
// brought up to date. answer is what ShellLayout.GetHomePageForUser returned, Inlay's rows included.
export function readHome(answer) {
  const home = structuredClone(answer?.returnObj ?? answer);
  if (!Array.isArray(home?.HomeTile) || !Array.isArray(home.HomeTileGroup)) throw Error('Kinetic returned no Home page.');
  for (const row of [...home.HomeTileGroup, ...home.HomeTile]) { row.WebProperties = parse(row.WebProperties); row.WebProperties.hidden = flag(row.WebProperties.hidden); }
  // A tab of its own (Type "A") with no tile is not drawn and not kept. Inlay's tiles count: a tab can hold one of them.
  home.HomeTileGroup = home.HomeTileGroup.filter(group => group.Type !== 'A' || home.HomeTile.some(row => row.GroupID === group.GroupID));
  upgradeGroups(home.HomeTileGroup);
  upgradeTiles(home.HomeTileGroup, home.HomeTile);
  return home;
}

// Layouts saved by older clients: tabs without a place, a type or a sequence.
function upgradeGroups(groups) {
  if (groups.length && groups[0].WebProperties.x === undefined) {
    const width = groups.length === 1 ? 12 : groups.length === 2 ? 6 : groups.length % 3 === 0 ? 4 : 3;
    let x = 0, y = 0;
    for (const group of groups) {
      group.WebProperties = { x, y, height: 8, width, hidden: group.WebProperties.hidden };
      x += width;
      if (x + width > 12) { x = 0; y += 8; }
      if (!group.Title) group.Title = 'Home';
    }
  }
  for (const group of groups) if (!group.Type) group.Type = 'L';
  if (groups.length && groups[0].WebProperties.sequence === undefined)
    [...groups].sort((a, b) => a.WebProperties.y - b.WebProperties.y || a.WebProperties.x - b.WebProperties.x).forEach((group, index) => { group.WebProperties.sequence = index; });
}

// Tiles saved by older clients: heights in another scale, older display types, and tiles outside any tab.
function upgradeTiles(groups, tiles) {
  for (const group of groups) for (const row of tiles.filter(one => one.GroupID === group.GroupID && !one.WebProperties.hidden)) {
    const at = row.WebProperties;
    if (at.height && at.kinetic === undefined) {
      at.height = Math.floor(at.height / group.WebProperties.height * 8);
      at.kinetic = true;
      if (row.Type === 'K' && row.LinkType === 'U' && row.DisplayType === 'U' && /^https/i.test(row.Path ?? '')) row.DisplayType = 'D';
      else if (row.Type === 'K' && row.LinkType === 'U' && row.DisplayType === 'I') row.DisplayType = 'U';
    }
  }
  if (tiles.some(row => row.GroupID === -1)) {
    const id = nextGroupId(groups);
    if (!groups.some(group => group.GroupID === -1)) groups.push({ GroupID: id, Title: 'Home', Type: 'L', WebProperties: { sequence: -1, x: 0, y: 8, height: 8, width: 12, kinetic: true, hidden: false } });
    for (const one of groups.filter(group => group.GroupID === -1)) one.GroupID = id;
    for (const row of tiles.filter(one => one.GroupID === -1)) row.GroupID = id;
  }
  if (!groups.some(group => !group.WebProperties.hidden)) groups.push(newGroup(groups, 'Home', 'L'));
}

// The Kinetic numbering: the highest ID on the page plus one, for tiles, tabs and sequences. Inlay's negative IDs are left
// out (directive.cs), so a page that holds only Inlay's rows starts at 1.
const highest = values => Math.max(0, ...values.map(Number).filter(Number.isFinite));
export const nextTileId = home => highest(home.HomeTile.map(row => row.TileID)) + 1;
export const nextTileSequence = (home, groupId) => highest(home.HomeTile.filter(row => row.GroupID === groupId).map(row => row.Sequence)) + 1;
// Numbers the tiles made or re-created since the page was read once more, in the order they were made, above every other
// row on their tab: app tiles added after them can raise the numbers Inlay's rows take. Other tiles keep their numbers.
export function renumber(page, made) {
  for (const row of made.filter(one => page.HomeTile.includes(one)))
    row.Sequence = nextTileSequence({ HomeTile: page.HomeTile.filter(one => one !== row) }, row.GroupID);
}
const nextGroupId = groups => highest(groups.map(group => group.GroupID)) + 1;
export function newGroup(groups, title, type) {
  const sequence = groups.length ? highest(groups.map(group => Number(group.WebProperties.sequence) || 0)) + 1 : 1;
  // Sequence (the row's own number, which Home does not show) stays above every other tab's, so a new tab never becomes
  // the tab Inlay's tiles go on (page.cs).
  return { GroupID: nextGroupId(groups), Sequence: highest(groups.map(group => Number(group.Sequence) || 0)) + 1, Title: title, Type: type, Retain: false,
    WebProperties: { x: 0, y: 0, width: 12, height: 8, hidden: false, kinetic: true, sequence }, RowMod: 'A' };
}

// The tabs in the order Home shows them.
// The first tab as Home takes it: the lowest stored Sequence, then GroupID (page.cs), whatever order the tabs are shown in.
export const firstTabOf = home => [...(home?.HomeTileGroup ?? [])].sort((a, b) => (Number(a.Sequence) || 0) - (Number(b.Sequence) || 0) || a.GroupID - b.GroupID)[0];
export const tabsOf = home => home.HomeTileGroup.filter(group => !group.WebProperties.hidden)
  .sort((a, b) => (Number(a.WebProperties.sequence) || 0) - (Number(b.WebProperties.sequence) || 0));

// A new tile as the Kinetic Add makes it, before its form is filled in.
export function newTile(home, type, groupId) {
  return {
    TileID: nextTileId(home), GroupID: groupId, Sequence: nextTileSequence(home, groupId), Type: type.type, LinkType: type.link,
    Color: DEFAULT_COLOR, DefaultWidth: 1, DefaultHeight: 1, MaxWidth: 1, MaxHeight: 1, ExpandedFlag: false, Title: type.title ?? '',
    Path: '', DisplayType: '', DisplayPath: '', RefreshInterval: 0, Company: '', Appserver: '', Plant: '', WebProperties: { kinetic: true, hidden: false },
    OpenInNewTab: false, RowMod: 'A'
  };
}

// Where a tile is on its tab, in grid cells from 0, as Kinetic stores it (xx, yy, width, height).
export const boxOf = row => {
  const at = row.WebProperties, type = typeOf(row), whole = (value, missing) => Number.isFinite(Number(value)) && value !== '' && value != null ? Math.round(Number(value)) : missing;
  return { x: whole(at.xx, 0), y: whole(at.yy, 0), w: whole(at.width, Math.max(type?.min[0] ?? 1, row.DefaultWidth || 1)), h: whole(at.height, Math.max(type?.min[1] ?? 1, row.DefaultHeight || 1)) };
};
export function setBox(row, { x, y, w, h }) { Object.assign(row.WebProperties, { xx: x, yy: y, width: w, height: h }); }

// A copy of the Kinetic rows that changes when anything Kinetic stores changes: compared before a save, so the editor does
// not overwrite a layout changed in another tab or in Home itself after it was loaded.
export function fingerprint(answer) {
  const home = answer?.returnObj ?? answer;
  const rows = [
    ...(home?.HomeTileGroup ?? []).filter(group => !isInlayGroup(group)).sort((a, b) => a.GroupID - b.GroupID),
    ...(home?.HomeTile ?? []).filter(row => !isInlayTile(row)).sort((a, b) => a.TileID - b.TileID),
    ...(home?.LayoutInfo ?? [])
  ].map(row => { const { SysRowID, RowMod, ...rest } = row; return rest; });
  return JSON.stringify(rows, (key, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
}

// What the editor sends to UpdateHomePageForUser: the Kinetic rows only. Inlay's rows are left out; the save directive
// takes only the Inlay tiles a save shows and removes none that are missing (apps/home-tiles/save.cs), and Inlay's own
// layout is saved by tiles.user.put. A tab of its own that holds an Inlay tile is a Kinetic row and stays. An image is
// sent once, then kept by its ImageRowID, as Kinetic does. inlayTabs: the tabs of their own that hold an Inlay tile in the
// layout being saved; any other tab of its own without a tile is dropped, as Kinetic drops it. Tabs are stored in the
// order Home shows them, with sequence numbers from 8, as Kinetic stores them.
export function homePageData(home, inlayTabs = new Set()) {
  const order = tabsOf(home).filter(group => !isInlayGroup(group));
  order.forEach((group, index) => { group.WebProperties.sequence = index + 8; });
  const groups = [...order, ...home.HomeTileGroup.filter(group => !order.includes(group))]
    .filter(group => !isInlayGroup(group) && (group.Type !== 'A' || inlayTabs.has(group.GroupID) || home.HomeTile.some(row => row.GroupID === group.GroupID && !isInlayTile(row))));
  const plain = row => {
    const copy = structuredClone(row);
    copy.WebProperties = JSON.stringify({ ...copy.WebProperties, hidden: JSON.stringify(!!copy.WebProperties.hidden) });
    if (copy.ImageBlob && copy.ImageRowID && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(copy.ImageRowID)) copy.ImageBlob = '';
    if (!copy.RowMod) copy.RowMod = 'A';
    return copy;
  };
  return {
    HomeTileGroup: groups.map(plain),
    HomeTile: home.HomeTile.filter(row => !isInlayTile(row) && groups.some(group => group.GroupID === row.GroupID)).map(plain),
    LayoutInfo: structuredClone(home.LayoutInfo ?? []),
    ExtensionTables: structuredClone(home.ExtensionTables ?? [])
  };
}

// Kinetic keeps a tab loaded while it is hidden (Retain) when its tile would lose what the user did in it.
export const retained = row => row.Type === 'U' || row.Type === 'N' || row.Type === 'C' || (row.Type === 'K' && row.LinkType === 'U');

// Kinetic offers Promote only for a kind that can be a widget or a tab, for a website only when it is shown in the tile,
// and never for a tile set to widget only (appTabMode 0).
export function canPromote(row, type = typeOf(row)) {
  return type?.tab === 'both' && row.WebProperties?.appTabMode !== 0 && (type.id !== 'website-link' || row.DisplayType === 'D');
}
// Kinetic puts a tile on a tab of its own back as a widget when the tile is set to either (appTabMode 2) or, with no
// setting, when its kind can be either. A tile set to full size only (1) stays a tab.
export function canDemote(row, type = typeOf(row)) {
  const mode = row.WebProperties?.appTabMode;
  return mode ? mode === 2 : type?.tab === 'both';
}

// Moves a tile to a tab of its own, as Promote does: the tab takes the tile's title and remembers where the tile was.
export function promote(home, row) {
  const box = boxOf(row), tab = newGroup(home.HomeTileGroup, row.Title, 'A');
  home.HomeTileGroup.push(tab);
  row.WebProperties.originalGroup = row.GroupID;
  row.WebProperties.width = box.w;
  row.WebProperties.height = box.h;
  row.GroupID = tab.GroupID;
  return tab;
}

// Puts a promoted tile back, as Demote does: on the tab it came from if that is still there, else the tab becomes an
// ordinary one holding the tile.
export function demote(home, tab) {
  const row = home.HomeTile.find(one => one.GroupID === tab.GroupID && !isInlayTile(one));
  if (!row) return null;
  const back = home.HomeTileGroup.find(group => group.GroupID === row.WebProperties.originalGroup && group.Type === 'L');
  if (back) {
    home.HomeTileGroup = home.HomeTileGroup.filter(group => group !== tab);
    row.GroupID = back.GroupID;
    row.WebProperties.xx = 0;
    row.WebProperties.yy = 0;
    return back;
  }
  tab.Type = 'L';
  row.WebProperties.xx = 0;
  row.WebProperties.yy = 0;
  return tab;
}

// Removes a tab and its tiles, as Remove Tab does. With no tab left, Home gets an empty one, which is returned so the
// caller can number it as it numbers any new tab (above the tabs stored app tiles name); otherwise returns null.
export function removeTab(home, tab) {
  home.HomeTile = home.HomeTile.filter(row => row.GroupID !== tab.GroupID || isInlayTile(row));
  home.HomeTileGroup = home.HomeTileGroup.filter(group => group !== tab);
  if (home.HomeTileGroup.some(group => !group.WebProperties.hidden)) return null;
  const added = newGroup(home.HomeTileGroup, 'Home', 'L');
  home.HomeTileGroup.push(added);
  return added;
}

// Moves a tab one place left (-1) or right (1). Kinetic stores the order as sequence numbers from 8.
export function moveTab(home, tab, step) {
  const tabs = tabsOf(home), at = tabs.indexOf(tab), to = at + step;
  if (at < 0 || to < 0 || to >= tabs.length) return;
  [tabs[at], tabs[to]] = [tabs[to], tabs[at]];
  tabs.forEach((one, index) => { one.WebProperties.sequence = index + 8; });
}

// The checks each form makes before it accepts a tile, as the Kinetic forms make them. Returns a message or null.
export function problem(row, tab) {
  const has = value => typeof value === 'string' ? value.trim() !== '' : value != null;
  switch (`${row.Type}/${row.LinkType ?? ''}`) {
    case 'K/F': return has(row.Path) && has(row.Title) ? null : 'Choose an app and enter a title.';
    case 'K/P': return has(row.Path) && has(row.Title) ? null : 'Enter a path and a title.';
    case 'K/U': {
      if (!has(row.Path)) return 'Enter the address of the website.';
      if (row.DisplayType !== 'U' && row.Path.includes('://') && !/^https:\/\//i.test(row.Path)) return 'A website shown in a tile must use https.';
      if (row.DisplayType !== 'U' && row.Path.length < 9) return 'Enter the address of the website.';
      return tab && !has(row.Title) ? 'Enter a title.' : null;
    }
    case 'K/I': return has(row.ImageBlob) || has(row.ImageRowID) && !/^0{8}-/.test(row.ImageRowID) ? null : 'Choose an image.';
    case 'B/N': case 'U/N': {
      const grid = row.WebProperties.gridConfiguration;
      if (!has(grid?.baqId)) return 'Choose a BAQ.';
      if (!has(row.Title)) return 'Enter a title.';
      if (!grid.columns?.length) return 'Choose at least one column to show.';
      return Number.isFinite(row.RefreshInterval) && row.RefreshInterval >= 0 ? null : 'The refresh interval must be 0 or more.';
    }
    case 'L/': return has(row.Title) ? null : 'Enter the text of the label.';
    case 'C/': {
      if (!has(row.Path)) return 'Enter the address of the web application.';
      if (row.Path.includes('://') && !/^https:\/\//i.test(row.Path)) return 'A web application must use https.';
      return has(row.Title) ? null : 'Enter a title.';
    }
    case 'G/': return has(row.MetricId) ? has(row.Title) ? null : 'Enter a title.' : 'Choose a metric.';
    default: return has(row.Title) || !tab ? null : 'Enter a title.';
  }
}

// A website address without a scheme gets one: http for a link, https for a website shown in the tile.
export function websitePath(row) {
  if (!/^https?:\/\//i.test(row.Path)) row.Path = (row.DisplayType === 'U' ? 'http://' : 'https://') + row.Path;
  return row;
}

// The kind of screen an App Link opens, from its menu item, as Kinetic records it (MenuFormType). OptionType S is a
// folder and B a report.
export function menuFormType(item) {
  if (item.OptionType === 'S') return 'GEN';
  if (item.OptionType === 'B') return 'REPORT';
  return { F: '', M: 'MAINT', P: 'PROCESS', R: 'REPORT', T: 'TRACKER', C: 'GEN', U: 'URL' }[item.OptionSubType] ?? 'GEN';
}
