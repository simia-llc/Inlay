// inlay.tiles: the views an app offers for the Kinetic Home page (docs/HOME-TILES.md). The server repeats the checks
// that protect it (tileProblem in server/execute.cs); this module gives package builders the full answer.
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim() !== '';
const field = value => typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(value);
const identifier = /^[A-Za-z][A-Za-z0-9_-]*$/;
// The Kinetic Home grid is 12 columns wide.
export const HOME_COLUMNS = 12;
// A browser timer holds its delay in a signed 32-bit count of milliseconds; a longer one fires at once.
export const MAX_REFRESH_SECONDS = 2147483;
export const TILE_FORMATS = Object.freeze(['text', 'integer', 'number', 'percent', 'date']);

function only(value, allowed, what) {
  const unknown = Object.keys(value).find(name => !allowed.includes(name));
  if (unknown) throw Error(`${what}: unknown field ${unknown}`);
}
function format(value, what) {
  if (value !== undefined && !TILE_FORMATS.includes(value)) throw Error(`${what}: format must be one of ${TILE_FORMATS.join(', ')}`);
}

export function validateTileRefresh(value, what = 'Tile refresh') {
  if (!object(value) || !['load', 'interval', 'manual'].includes(value.mode)) throw Error(`${what}: mode must be load, interval or manual`);
  only(value, value.mode === 'interval' ? ['mode', 'seconds'] : ['mode'], what);
  if (value.mode === 'interval' && (!Number.isInteger(value.seconds) || value.seconds < 1 || value.seconds > MAX_REFRESH_SECONDS))
    throw Error(`${what}: an interval needs whole seconds from 1 to ${MAX_REFRESH_SECONDS}`);
  return value;
}

function validateSize(size, what) {
  if (!object(size)) throw Error(`${what}: size needs width and height`);
  only(size, ['width', 'height', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight'], `${what} size`);
  for (const [name, value] of Object.entries(size))
    if (!Number.isInteger(value) || value < 1 || name.endsWith('idth') && value > HOME_COLUMNS)
      throw Error(`${what}: ${name} must be a whole number of Home grid units (the grid is ${HOME_COLUMNS} wide)`);
  for (const axis of ['Width', 'Height']) {
    const value = size[axis.toLowerCase()];
    if (value === undefined) throw Error(`${what}: size needs width and height`);
    if (value < (size['min' + axis] ?? 1) || value > (size['max' + axis] ?? Infinity))
      throw Error(`${what}: the default ${axis.toLowerCase()} is outside its own minimum and maximum`);
  }
}

function validateData(data, queries, what) {
  if (!object(data)) throw Error(`${what}: data must be an object`);
  const fields = { baq: ['id'], query: ['id'], function: ['library', 'function', 'rows'], bo: ['service', 'method', 'rows'], content: [] }[data.source];
  if (!fields) throw Error(`${what}: data source must be baq, query, function, bo or content`);
  if (data.source === 'content') return only(data, ['source'], `${what} data`);
  only(data, ['source', 'parameters', ...fields], `${what} data`);
  if (data.parameters !== undefined && !object(data.parameters)) throw Error(`${what}: data parameters must be an object`);
  if (data.source === 'baq' && !/^[A-Za-z0-9_-]+$/.test(data.id ?? '')) throw Error(`${what}: name the BAQ`);
  if (data.source === 'query' && !queries.some(query => query.id === data.id)) throw Error(`${what}: the query is not declared in inlay.queries`);
  if (data.source === 'function' && [data.library, data.function].some(name => !/^[A-Za-z][A-Za-z0-9_-]*$/.test(name ?? '')))
    throw Error(`${what}: name the Function library and Function`);
  if (data.source === 'bo' && (!/^(?:Ice|Erp)\.(?:BO|Lib|Proc|Rpt)\.[A-Za-z0-9]+Svc$/.test(data.service ?? '') || !/^[A-Za-z][A-Za-z0-9]*$/.test(data.method ?? '')))
    throw Error(`${what}: name the service (for example Erp.BO.PartSvc) and its method`);
  if (data.rows !== undefined && !field(data.rows)) throw Error(`${what}: data rows must be a path of field names`);
}

// summary: count the rows, or add up a field, over all rows (kpi) or the rows of each label (chart).
function summary(view, what) {
  if (view.summary !== undefined && !['count', 'sum'].includes(view.summary)) throw Error(`${what}: summary must be count or sum`);
  if (view.summary === 'count' ? view.value !== undefined : !field(view.value)) throw Error(`${what}: name the value field, except with summary count`);
}
// thresholds: when a number is good, in warning or in alarm. With better "higher", the alarm level is at or below the
// warning level; with "lower", at or above it.
function validateThresholds(value, what) {
  if (!object(value)) throw Error(`${what}: thresholds must be an object`);
  only(value, ['better', 'warning', 'alarm'], `${what} thresholds`);
  if (!['higher', 'lower'].includes(value.better)) throw Error(`${what}: thresholds say whether higher or lower is better`);
  if (![value.warning, value.alarm].every(Number.isFinite)) throw Error(`${what}: thresholds need a warning and an alarm number`);
  if (value.better === 'higher' ? value.alarm > value.warning : value.alarm < value.warning)
    throw Error(`${what}: with ${value.better} better, the alarm level must be ${value.better === 'higher' ? 'at or below' : 'at or above'} the warning level`);
}
const KINDS = {
  kpi(view, what) {
    only(view, ['kind', 'value', 'summary', 'caption', 'format', 'thresholds'], `${what} view`);
    if (view.caption !== undefined && !text(view.caption)) throw Error(`${what}: a caption must be text`);
    summary(view, what);
    format(view.format, what);
    if (view.thresholds !== undefined) validateThresholds(view.thresholds, what);
  },
  list(view, what) {
    only(view, ['kind', 'columns'], `${what} view`);
    if (!Array.isArray(view.columns) || !view.columns.length) throw Error(`${what}: a list view needs columns`);
    for (const column of view.columns) {
      if (!object(column) || !field(column.field) || column.label !== undefined && typeof column.label !== 'string') throw Error(`${what}: invalid list column`);
      only(column, ['field', 'label', 'format'], `${what} list column`);
      format(column.format, what);
    }
  },
  chart(view, what) {
    only(view, ['kind', 'type', 'label', 'labelFormat', 'value', 'summary', 'format'], `${what} view`);
    if (!['bar', 'line'].includes(view.type)) throw Error(`${what}: a chart type is bar or line; use a custom view for others`);
    if (!field(view.label)) throw Error(`${what}: a chart names its label field`);
    summary(view, what);
    format(view.format, what);
    format(view.labelFormat, what);
  },
  custom(view, what) {
    only(view, ['kind', 'module', 'providers'], `${what} view`);
    if (!/^tiles\/[A-Za-z0-9][A-Za-z0-9._-]*\.js$/.test(view.module ?? '')) throw Error(`${what}: a custom view module is tiles/<name>.js`);
    if (view.providers !== undefined && (!Array.isArray(view.providers) || !view.providers.every(name => identifier.test(name ?? ''))
      || new Set(view.providers).size !== view.providers.length))
      throw Error(`${what}: providers lists the names of providers the app declares`);
  },
  // A number always, with a chart from one size and a list from a larger one. Sizes are in Home grid units; the
  // defaults (chart from 4x2, list from 6x4) are a starting point, not limits.
  adaptive(view, what) {
    only(view, ['kind', 'kpi', 'chart', 'list', 'at'], `${what} view`);
    for (const part of ['kpi', 'chart', 'list']) {
      if (view[part] === undefined && part !== 'kpi') continue;
      if (!object(view[part]) || view[part].kind !== undefined) throw Error(`${what}: the adaptive ${part} part is an object without a kind`);
      KINDS[part]({ ...view[part], kind: part }, `${what} adaptive ${part}`);
    }
    if (view.at === undefined) return;
    if (!object(view.at)) throw Error(`${what}: at gives the sizes a part shows from`);
    only(view.at, ['chart', 'list'], `${what} at`);
    for (const [part, size] of Object.entries(view.at)) {
      if (view[part] === undefined) throw Error(`${what}: at names the ${part} part, which the view does not have`);
      if (!object(size)) throw Error(`${what}: at.${part} needs width and height`);
      only(size, ['width', 'height'], `${what} at.${part}`);
      if (![size.width, size.height].every(value => Number.isInteger(value) && value >= 1) || size.width > HOME_COLUMNS)
        throw Error(`${what}: at.${part} needs a width from 1 to ${HOME_COLUMNS} and a height, in Home grid units`);
    }
  }
};
export const ADAPTIVE_AT = Object.freeze({ chart: Object.freeze({ width: 4, height: 2 }), list: Object.freeze({ width: 6, height: 4 }) });
function validateView(view, what) {
  if (!object(view)) throw Error(`${what}: view must be an object`);
  if (!Object.hasOwn(KINDS, view.kind)) throw Error(`${what}: view kind must be adaptive, chart, kpi, list or custom`);
  KINDS[view.kind](view, what);
}

// content: values an administrator edits in the tile. Each field has a type and a label.
export const CONTENT_TYPES = Object.freeze(['number', 'text', 'date', 'messages', 'links']);
function validateContent(content, what) {
  if (!object(content)) throw Error(`${what}: content must be an object`);
  only(content, ['fields'], `${what} content`);
  if (!object(content.fields) || !Object.keys(content.fields).length) throw Error(`${what}: content lists its fields`);
  for (const [name, spec] of Object.entries(content.fields)) {
    if (!identifier.test(name) || !object(spec)) throw Error(`${what}: invalid content field ${name}`);
    only(spec, ['type', 'label'], `${what} content field ${name}`);
    if (!CONTENT_TYPES.includes(spec.type)) throw Error(`${what}: content field ${name} has type ${CONTENT_TYPES.join(', ')}`);
    if (!text(spec.label)) throw Error(`${what}: content field ${name} needs a label`);
  }
}

// open: where a click goes (docs/HOME-TILES.md "Open on a record").
//   { app, parameters? }: an Inlay app; parameters are names with text, number or true/false values.
//   { menuId, value? }: a Kinetic menu item; value opens its screen on that record (valueIn, as Kinetic passes it).
//   menuId may itself be { field: '<column>' } where values may: each row then names its own menu item.
// A value may be { field: '<column>' } only where the tile shows a list (a list tile, or an adaptive tile with a list
// part): the clicked row supplies it. Elsewhere values are constants.
const constant = value => typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value);
export const opensByRow = view => object(view) && (view.kind === 'list' || view.kind === 'adaptive' && object(view.list));
function validateOpen(open, view, what) {
  const fromRow = value => object(value) && Object.keys(value).length === 1 && field(value.field);
  const valueProblem = value => constant(value) ? null : !fromRow(value) ? 'a value is text, a number, true or false, or { field } naming a list column'
    : !opensByRow(view) ? 'only a tile that shows a list (a list, or an adaptive view with a list part) can take a value from the clicked row ({ field }); use a constant' : null;
  if (!object(open)) throw Error(`${what}: open names one app ({app}) or one Kinetic menu item ({menuId})`);
  if (open.app !== undefined) {
    only(open, ['app', 'parameters'], `${what} open`);
    if (typeof open.app !== 'string' || !/^[a-z0-9][a-z0-9.-]*$/.test(open.app)) throw Error(`${what}: open names one app ({app}) or one Kinetic menu item ({menuId})`);
    if (open.parameters !== undefined) {
      if (!object(open.parameters)) throw Error(`${what}: open parameters must be an object`);
      for (const [name, value] of Object.entries(open.parameters)) {
        if (!identifier.test(name)) throw Error(`${what}: open parameter ${name} must start with a letter and use letters, digits, _ or -`);
        const problem = valueProblem(value);
        if (problem) throw Error(`${what}: open parameter ${name}: ${problem}`);
      }
    }
  } else if (open.menuId !== undefined) {
    only(open, ['menuId', 'value'], `${what} open`);
    // menuId: a constant, or { field } on a tile that shows a list, so each row names the menu item that opens it (a
    // list that mixes quotes and orders, for example).
    if (fromRow(open.menuId)) {
      if (!opensByRow(view)) throw Error(`${what}: open menuId: only a tile that shows a list (a list, or an adaptive view with a list part) can take the menu item from the clicked row ({ field }); use a constant`);
    } else if (typeof open.menuId !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(open.menuId)) throw Error(`${what}: open names one app ({app}) or one Kinetic menu item ({menuId})`);
    const problem = open.value === undefined ? null : valueProblem(open.value);
    if (problem) throw Error(`${what}: open value: ${problem}`);
  } else throw Error(`${what}: open names one app ({app}) or one Kinetic menu item ({menuId})`);
}

export function validateTiles(value = [], queries = []) {
  if (!Array.isArray(value)) throw Error('inlay.tiles must be an array');
  const ids = new Set();
  for (const tile of value) {
    if (!object(tile) || !identifier.test(tile.id ?? '') || ids.has(tile.id.toLowerCase())) throw Error('Invalid or duplicate tile identity');
    ids.add(tile.id.toLowerCase());
    const what = `Tile ${tile.id}`;
    only(tile, ['id', 'title', 'description', 'size', 'view', 'data', 'refresh', 'open', 'content'], what);
    if (!text(tile.title) || tile.description !== undefined && !text(tile.description)) throw Error(`${what}: give it a title`);
    validateSize(tile.size, what);
    validateView(tile.view, what);
    if (tile.content !== undefined) validateContent(tile.content, what);
    if (tile.data !== undefined) validateData(tile.data, queries, what);
    else if (tile.view.kind !== 'custom') throw Error(`${what}: a ${tile.view.kind} view needs data`);
    if (tile.data?.source === 'content' && tile.content === undefined) throw Error(`${what}: content data needs the tile's content fields`);
    if (tile.refresh !== undefined) validateTileRefresh(tile.refresh, `${what} refresh`);
    if (tile.open !== undefined) validateOpen(tile.open, tile.view, what);
  }
  return structuredClone(value);
}
