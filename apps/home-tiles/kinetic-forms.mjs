// The forms of the Home Tiles editor for the Kinetic tiles and tabs. Each form asks for what the Kinetic form for that
// tile type asks for, reads its lists from the same services, and checks the same things (kinetic.mjs, problem).
import { COLORS, DEFAULT_COLOR, problem, websitePath, menuFormType, retained } from './kinetic.mjs';

const make = (tag, properties = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
};
const labeled = (text, input, hint) => make('label', {}, text, input, ...hint ? [make('small', { className: 'note', textContent: hint })] : []);
const check = (text, value) => {
  const input = make('input', { type: 'checkbox', checked: !!value });
  return { input, node: make('label', { className: 'check' }, input, text) };
};
const choice = (options, value) => {
  const select = make('select');
  for (const [key, text] of options) select.append(make('option', { value: key, textContent: text }));
  select.value = value ?? options[0]?.[0] ?? '';
  return select;
};
const text = (value, properties = {}) => make('input', { type: 'text', value: value ?? '', ...properties });
const rows = answer => answer?.returnObj ?? answer;

// Keeps Tab inside a dialog. The app runs in a frame, so a modal dialog does not make the Kinetic page around it inert and
// Tab past the last control would leave for that page. A radio group is one Tab stop: its checked button, or its first
// when none is checked.
export function keepTabInside(dialog) {
  if (dialog.dataset.tabInside) return;
  dialog.dataset.tabInside = 'yes';
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const all = [...dialog.querySelectorAll('button, select, input, textarea, a[href], [tabindex]:not([tabindex="-1"])')]
      .filter(one => !one.disabled && one.type !== 'hidden' && one.getClientRects().length);
    const stops = all.filter(one => {
      if (one.type !== 'radio' || !one.name) return true;
      const group = all.filter(other => other.type === 'radio' && other.name === one.name);
      return one.checked || (!group.some(other => other.checked) && group[0] === one);
    });
    if (!stops.length) return;
    const at = dialog.getRootNode().activeElement, first = stops[0], last = stops.at(-1);
    const onFirst = at === first || (first.type === 'radio' && at?.type === 'radio' && at.name === first.name);
    const onLast = at === last || (last.type === 'radio' && at?.type === 'radio' && at.name === last.name);
    if (event.shiftKey ? onFirst : onLast) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
  });
}

// Opens a form dialog. The browser focuses the first control, which in the tile form is the first color swatch even
// when another is chosen, so its focus ring marked the wrong color: focus goes to the chosen one instead.
function openForm(dialog) {
  keepTabInside(dialog);
  dialog.showModal();
  const at = dialog.getRootNode().activeElement;
  if (at?.type === 'radio' && !at.checked) dialog.querySelector(`input[type=radio][name="${CSS.escape(at.name)}"]:checked`)?.focus();
}

// Lists read once per page and kept: menus, companies, sites, BAQs, BAQ columns and Grow metrics.
export function kineticServices(epicor) {
  const kept = new Map();
  const once = (key, read) => { if (!kept.has(key)) kept.set(key, read().catch(error => { kept.delete(key); throw error; })); return kept.get(key); };
  const quote = value => String(value).replaceAll("'", "''");
  // The signed-in user.
  const user = () => once('user', async () => {
    const found = (await epicor.bo.call('Ice.BO.UserFileSvc', 'GetCurrentUserId', {}))?.returnObj;
    if (!found) throw Error('Kinetic did not say who is signed in.');
    return found;
  });
  return {
    // The menu items the user may open, as the Kinetic App Link form lists them. Folders cannot be linked.
    menus: () => once('menus', async () => (rows(await epicor.bo.call('Ice.BO.MenuSvc', 'GetMenuForLicenseType', { licenseType: 'Default', filterForWebAccess: false, filterKineticOnly: false }))?.Menu ?? [])
      .filter(item => item.OptionType !== 'S').sort((a, b) => String(a.MenuDesc).localeCompare(String(b.MenuDesc)))),
    companies: () => once('companies', async () => rows(await epicor.bo.call('Ice.BO.UserFileSvc', 'GetByID', { userID: await user() }))?.UserComp ?? []),
    sites: company => once(`sites/${company}`, async () => rows(await epicor.bo.call('Erp.BO.PlantSvc', 'GetList', { whereClause: `Company = '${quote(company)}' by Name`, pageSize: 0, absolutePage: 0 }))?.PlantList ?? []),
    // The BAQs the user wrote and the shared ones, as the Kinetic grid form lists them.
    baqs: () => once('baqs', async () => (rows(await epicor.bo.call('Ice.BO.BAQDesignerSvc', 'GetList', { whereClause: `(AuthorID = '${quote(await user())}' or IsShared=1)`, pageSize: 0, absolutePage: 0 }))?.DynamicQueryDesignerList ?? [])
      .sort((a, b) => String(a.QueryID).localeCompare(String(b.QueryID)))),
    columns: queryID => once(`columns/${queryID}`, async () => {
      const found = rows(await epicor.bo.call('Ice.BO.DynamicQuerySvc', 'GetQueryResultSetMetadataByID', { queryID }));
      return (Array.isArray(found) ? found : []).filter(one => !['SysRowID', 'RowMod', 'SysRevID'].includes(one.caption))
        .sort((a, b) => a.seq - b.seq)
        .map(one => ({ alias: one.alias, caption: one.caption || one.alias.replace('_', ''), updatable: one.attributes?.UpdateFormat !== undefined }));
    }),
    growMetrics: () => once('grow', async () => (await epicor.bo.call('Ice.BO.KineticErpSvc', 'GetGrowMetrics', {}))?.returnObj?.data ?? []),
    growUrl: async id => (await epicor.bo.call('Ice.BO.KineticErpSvc', 'GetEmbedGrowMetricUrl', { id }))?.returnObj?.data,
    saveImage: async imageBlob => rows(await epicor.bo.call('Ice.BO.ShellLayoutSvc', 'SaveImageForTile', { fileName: '', imageBlob })),
    readImage: async imageId => rows(await epicor.bo.call('Ice.BO.ShellLayoutSvc', 'GetImageForTile', { imageId }))
  };
}

// Kinetic opens a web application's relative path under its application server, the part of the page address
// before /Apps/ERP/.
function appServer() {
  let page = location.href;
  try { page = window.top.location.href; } catch { /* another origin: use this frame's address */ }
  const at = page.search(/\/apps\/erp\//i);
  return at > 0 ? page.slice(0, at) : location.origin;
}

// Kinetic accepts an image file under 5 megabytes (its own form's limit).
const IMAGE_BYTES = 5e6;
function imagePicker(row, services) {
  const preview = make('img', { alt: '', className: 'kt-image' }), status = make('small', { className: 'note' });
  const show = () => {
    preview.hidden = !row.ImageBlob;
    if (row.ImageBlob) preview.src = `data:image/png;base64,${row.ImageBlob}`;
    status.textContent = row.ImageBlob ? '' : 'No image.';
  };
  // Each choice (stored image, new file, clear) takes a new number; an answer that arrives after a later choice is dropped.
  let picked = 0;
  if (!row.ImageBlob && row.ImageRowID && !/^0{8}-/.test(row.ImageRowID)) {
    const mine = picked;
    services.readImage(row.ImageRowID).then(blob => { if (mine === picked && typeof blob === 'string' && !row.ImageBlob) { row.ImageBlob = blob; show(); } }).catch(() => {});
  }
  const file = make('input', { type: 'file', accept: 'image/*' });
  file.onchange = () => {
    const chosen = file.files[0], mine = ++picked;
    if (!chosen) return;
    if (!chosen.type.startsWith('image/') || chosen.size >= IMAGE_BYTES) { status.textContent = 'Choose an image file smaller than 5 megabytes.'; return; }
    const reader = new FileReader();
    reader.onload = () => { if (mine !== picked) return; row.ImageBlob = String(reader.result).split(',')[1] ?? ''; row.ImageRowID = ''; show(); };
    reader.readAsDataURL(chosen);
  };
  const clear = make('button', { type: 'button', className: 'secondary', textContent: 'Clear image', onclick: () => { picked++; row.ImageBlob = ''; row.ImageRowID = ''; file.value = ''; show(); } });
  show();
  return make('div', { className: 'kt-picker' }, labeled('Image', file), make('div', { className: 'kt-image-row' }, preview, status, clear));
}

function colorPicker(value) {
  const group = make('div', { className: 'kt-colors', role: 'radiogroup', ariaLabel: 'Color' });
  for (const color of COLORS) {
    const input = make('input', { type: 'radio', name: 'kt-color', value: color.id, checked: (value || DEFAULT_COLOR) === color.id, ariaLabel: color.id.replace('FaveColor', 'Color ') });
    group.append(make('label', { className: 'kt-swatch', style: `background:${color.background};color:${color.text}` }, input));
  }
  return { node: make('fieldset', { className: 'kt-fieldset' }, make('legend', { textContent: 'Color' }), group), value: () => group.querySelector('input:checked')?.value ?? DEFAULT_COLOR };
}

// The fields of one tile type. build(body, row) adds the fields and returns finish(), which writes them into row and
// returns a message when something is missing (or a Promise of one, when a service must be asked first).
const FORMS = {
  'K/F': (body, row, services) => {
    const color = colorPicker(row.Color), path = make('select'), title = text(row.Title), search = text('', { placeholder: 'Search apps', ariaLabel: 'Search apps' });
    const current = check('Always use the current company and site', !row.Company);
    const company = make('select'), site = make('select'), newTab = check('Open in a new browser tab', row.OpenInNewTab);
    let menus = [];
    const listMenus = () => {
      const word = search.value.trim().toLowerCase(), chosen = path.value || row.Path;
      const shown = menus.filter(item => !word || String(item.MenuDesc).toLowerCase().includes(word) || String(item.OldProgram ?? '').toLowerCase().includes(word) || item.MenuID === chosen);
      path.replaceChildren(make('option', { value: '', textContent: 'Choose an app' }), ...shown.map(item => make('option', { value: item.MenuID, textContent: `${item.MenuDesc} (${item.MenuID})` })));
      path.value = chosen;
    };
    search.oninput = listMenus;
    path.onchange = () => { const item = menus.find(one => one.MenuID === path.value); if (item) title.value = item.MenuDesc; };
    // The sites shown always belong to the company shown: an answer for a company no longer chosen is dropped.
    let sitesFor = '';
    const listSites = async () => {
      site.replaceChildren();
      sitesFor = '';
      const asked = company.value;
      if (!asked) return;
      const found = await services.sites(asked).catch(() => []);
      if (asked !== company.value) return;
      sitesFor = asked;
      const codes = found.length ? found.map(one => [one.Plant, `${one.Plant} | ${one.Name}`]) : [];
      site.replaceChildren(...codes.map(([value, label]) => make('option', { value, textContent: label })));
      site.value = codes.some(([value]) => value === row.Plant) ? row.Plant : codes[0]?.[0] ?? '';
    };
    company.onchange = listSites;
    const toggle = () => { company.disabled = site.disabled = current.input.checked; };
    current.input.onchange = toggle;
    body.append(color.node, labeled('Search', search), labeled('App', path), labeled('Title', title), current.node, labeled('Company', company), labeled('Site', site), newTab.node, imagePicker(row, services));
    path.append(make('option', { value: '', textContent: 'Loading apps...' }));
    services.menus().then(found => { menus = found; listMenus(); }).catch(error => { path.replaceChildren(make('option', { value: '', textContent: `Apps could not be read: ${error.message}` })); });
    services.companies().then(found => {
      company.replaceChildren(...found.map(one => make('option', { value: one.Company, textContent: `${one.Company} | ${one.CompanyName ?? one.Company}` })));
      company.value = row.Company || found[0]?.Company || '';
      return listSites();
    }).catch(() => {});
    toggle();
    return () => {
      const item = menus.find(one => one.MenuID === path.value);
      Object.assign(row, { Color: color.value(), Path: path.value || (menus.length ? '' : row.Path), Title: title.value.trim(), DisplayType: 'D', OpenInNewTab: newTab.input.checked,
        Company: current.input.checked ? '' : company.value, Plant: current.input.checked ? '' : site.value });
      if (item) { row.MenuFormType = menuFormType(item); row.WebProperties.menuformtype = row.MenuFormType; }
      if (!current.input.checked && (!company.value || !site.value || sitesFor !== company.value)) return 'Choose a company and a site, or use the current ones.';
    };
  },
  'K/P': (body, row, services) => {
    const color = colorPicker(row.Color), path = text(row.Path), title = text(row.Title);
    body.append(color.node, labeled('Path', path), labeled('Title', title), imagePicker(row, services));
    return () => { Object.assign(row, { Color: color.value(), Path: path.value.trim(), Title: title.value.trim() }); };
  },
  'K/U': (body, row, services, { tab }) => {
    const display = choice([['U', 'Link to website'], ['D', 'Embed website']], tab ? 'D' : row.DisplayType === 'D' ? 'D' : 'U');
    display.disabled = !!tab;
    const color = colorPicker(row.Color), path = text(row.Path, { placeholder: 'https://' }), title = text(row.Title);
    const token = check('Send ERP token', row.WebProperties.token), context = check('Send ERP context', row.WebProperties.context);
    const warning = make('p', { className: 'note', textContent: 'Some sites may not allow embedding.' }), picker = imagePicker(row, services);
    const toggle = () => { const link = display.value === 'U'; color.node.hidden = picker.hidden = !link; warning.hidden = link; };
    display.onchange = toggle;
    body.append(labeled('Display', display), color.node, labeled('Address', path), labeled('Title', title), token.node, context.node, warning, picker);
    toggle();
    return () => {
      Object.assign(row, { DisplayType: display.value, Path: path.value.trim(), Title: title.value.trim() });
      if (display.value === 'U') row.Color = color.value(); else row.ImageBlob = row.ImageBlob ?? '';
      row.WebProperties.token = token.input.checked;
      row.WebProperties.context = context.input.checked;
      if (row.Path) websitePath(row);
    };
  },
  'K/I': (body, row, services) => {
    body.append(imagePicker(row, services));
    return () => { row.DisplayType = 'I'; };
  },
  'L/': (body, row) => {
    const [across = 'left', down = 'bottom'] = String(row.DisplayPath || 'left~bottom').split('~');
    // The Kinetic size box: arrows step by 2 from 8 to 48, a typed size is kept, and a size outside 8 to 48 is brought inside
    // it. Kinetic reads the stored size as a whole number.
    const label = text(row.Title), size = make('input', { type: 'number', min: 8, max: 48, step: 2, value: String(parseInt(row.Path, 10) || 18) });
    const horizontal = choice([['left', 'Left'], ['center', 'Center'], ['right', 'Right']], across), vertical = choice([['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']], down);
    body.append(labeled('Label', label), labeled('Font size', size), labeled('Horizontal alignment', horizontal), labeled('Vertical alignment', vertical));
    return () => {
      const points = Number(size.value);
      if (size.value.trim() === '' || !Number.isFinite(points)) return 'Enter a font size from 8 to 48.';
      Object.assign(row, { Title: label.value.trim(), Path: String(Math.min(48, Math.max(8, points))), DisplayPath: `${horizontal.value}~${vertical.value}` });
    };
  },
  'C/': (body, row) => {
    const path = text(row.Path), title = text(row.Title), complete = make('small', { className: 'note' });
    const modes = [['0', 'Widget'], ['1', 'Full size'], ['2', 'Full size or widget']];
    const mode = choice(row.Path && row.WebProperties.appTabMode != null ? modes.filter(([value]) => value === String(row.WebProperties.appTabMode)) : modes, String(row.WebProperties.appTabMode ?? 2));
    const show = () => { complete.textContent = path.value && !path.value.includes('://') ? `Opens ${appServer()}/apps/${path.value.replace(/^\/+/, '')}` : ''; };
    path.oninput = show;
    body.append(labeled('Path or address', path), complete, labeled('Title', title), labeled('Display style', mode));
    show();
    return () => { Object.assign(row, { Path: path.value.trim(), Title: title.value.trim() }); row.WebProperties.appTabMode = Number(mode.value); };
  },
  'B/N': (body, row, services) => gridForm(body, row, services, false),
  'U/N': (body, row, services) => gridForm(body, row, services, true),
  'G/': (body, row, services) => {
    const metric = make('select'), title = text(row.Title);
    const modes = [['0', 'Widget'], ['1', 'Full size'], ['2', 'Full size or widget']];
    const mode = choice(row.Path && row.WebProperties.appTabMode != null ? modes.filter(([value]) => value === String(row.WebProperties.appTabMode)) : modes, String(row.WebProperties.appTabMode ?? 2));
    let metrics = [];
    metric.append(make('option', { value: '', textContent: 'Loading metrics...' }));
    services.growMetrics().then(found => {
      metrics = found;
      metric.replaceChildren(make('option', { value: '', textContent: 'Choose a metric' }), ...found.map(one => make('option', { value: one.id, textContent: one.title })));
      metric.value = row.MetricId ?? '';
    }).catch(error => metric.replaceChildren(make('option', { value: '', title: error.message, textContent: 'Grow metrics could not be read. Grow may not be set up for this company.' })));
    metric.onchange = () => { const one = metrics.find(item => item.id === metric.value); if (one) title.value = one.title; };
    body.append(labeled('Metric', metric), labeled('Title', title), labeled('Display style', mode));
    return async () => {
      Object.assign(row, { MetricId: metric.value || row.MetricId || '', Title: title.value.trim() });
      row.WebProperties.appTabMode = Number(mode.value);
      if (metric.value && !problem(row)) row.Path = await services.growUrl(metric.value);
    };
  }
};

function gridForm(body, row, services, updatable) {
  const grid = row.WebProperties.gridConfiguration ?? {};
  const baq = make('select'), title = text(row.Title), refresh = make('input', { type: 'number', min: 0, step: 1, value: Math.max(0, Number(row.RefreshInterval) || 0) });
  const filterable = check('Show filter row', grid.filterable), groupable = check('Show group', grid.groupable);
  const columns = make('fieldset', { className: 'kt-fieldset kt-columns' }, make('legend', { textContent: 'Columns to show' }));
  // shown holds the columns of shownFor, the BAQ they were read for; an answer for a BAQ no longer chosen is dropped.
  let shown = [], shownFor = '';
  const listColumns = async () => {
    columns.replaceChildren(columns.firstChild);
    shown = [];
    shownFor = '';
    const asked = baq.value;
    if (!asked) return;
    columns.append(make('small', { className: 'note', textContent: 'Loading columns...' }));
    let found;
    try { found = await services.columns(asked); } catch (error) { if (asked === baq.value) columns.lastChild.textContent = `Columns could not be read: ${error.message}`; return; }
    if (asked !== baq.value) return;
    shown = found;
    shownFor = asked;
    const was = new Map((grid.baqId === baq.value ? grid.columns ?? [] : []).map(one => [one.name, one]));
    columns.replaceChildren(columns.firstChild, ...shown.map(one => {
      const picked = check(one.caption, was.has(one.alias)), edit = check('Editable', was.get(one.alias)?.updatable);
      picked.input.dataset.alias = one.alias;
      edit.input.dataset.alias = one.alias;
      edit.input.className = 'kt-editable';
      edit.node.hidden = !updatable || !one.updatable;
      return make('div', { className: 'kt-column' }, picked.node, edit.node);
    }));
    if (!shown.length) columns.append(make('small', { className: 'note', textContent: 'This BAQ has no columns.' }));
  };
  baq.onchange = async () => {
    const one = (await services.baqs()).find(item => item.QueryID === baq.value);
    if (one) title.value = one.Description || one.QueryID;
    listColumns();
  };
  baq.append(make('option', { value: '', textContent: 'Loading BAQs...' }));
  services.baqs().then(found => {
    const usable = found.filter(one => !updatable || one.Updatable);
    baq.replaceChildren(make('option', { value: '', textContent: 'Choose a BAQ' }), ...usable.map(one => make('option', { value: one.QueryID, textContent: one.Description ? `${one.QueryID} - ${one.Description}` : one.QueryID })));
    baq.value = grid.baqId ?? '';
    listColumns();
  }).catch(error => baq.replaceChildren(make('option', { value: '', textContent: `BAQs could not be read: ${error.message}` })));
  body.append(labeled('BAQ', baq), labeled('Title', title), columns, filterable.node, groupable.node, labeled('Refresh interval (minutes, 0 for none)', refresh));
  return () => {
    const picked = [...columns.querySelectorAll('input[type=checkbox]:not(.kt-editable):checked')].map(input => input.dataset.alias);
    const editable = new Set([...columns.querySelectorAll('input.kt-editable:checked')].map(input => input.dataset.alias));
    // The Kinetic interval box holds whole numbers and refuses an empty or negative one.
    const minutes = Number(refresh.value);
    if (refresh.value.trim() === '' || !Number.isFinite(minutes) || minutes < 0) return 'Enter a refresh interval of 0 or more.';
    Object.assign(row, { Title: title.value.trim(), RefreshInterval: Math.round(minutes) });
    // The stored columns are kept only for the BAQ they belong to.
    const ready = baq.value && shownFor === baq.value && shown.length;
    const kept = !baq.value || baq.value === grid.baqId ? grid.columns ?? [] : [];
    row.WebProperties.gridConfiguration = {
      ...grid, baqId: baq.value || grid.baqId || '', updatable, filterable: filterable.input.checked, groupable: groupable.input.checked,
      columns: ready ? picked.map(name => ({ name, updatable: updatable && editable.has(name) })) : kept, customActions: grid.customActions ?? []
    };
    if (baq.value && baq.value !== grid.baqId && shownFor !== baq.value) return 'Wait for the columns of this BAQ to load.';
  };
}

// Opens the form for a tile. resolve gets the changed copy of the row, or null when the form was closed.
export function editTile(dialog, row, type, services, { adding = false, tab = false } = {}) {
  const copy = structuredClone(row), body = make('div', { className: 'kt-body' }), error = make('p', { className: 'kt-error', role: 'alert' });
  const build = FORMS[`${row.Type}/${row.LinkType ?? ''}`];
  return new Promise(resolve => {
    if (!build) { resolve(null); return; }
    const finish = build(body, copy, services, { tab });
    const ok = make('button', { type: 'submit', textContent: 'OK' }), cancel = make('button', { type: 'button', className: 'secondary', textContent: 'Cancel' });
    // The form's own checks speak, as the Kinetic forms do; the browser's would refuse sizes Kinetic keeps.
    const form = make('form', { method: 'dialog', noValidate: true }, make('h2', { textContent: `${adding ? 'Add' : 'Edit'} ${type?.name ?? 'tile'}` }), body, error, make('div', { className: 'kt-buttons' }, ok, cancel));
    let done = false;
    const close = value => { if (done) return; done = true; dialog.close(); resolve(value); };
    cancel.onclick = () => close(null);
    dialog.oncancel = () => close(null);
    form.onsubmit = async event => {
      event.preventDefault();
      ok.disabled = true;
      try {
        const message = await finish() ?? problem(copy, tab);
        if (message) { error.textContent = message; return; }
        if (copy.ImageBlob && !copy.ImageRowID) copy.ImageRowID = await services.saveImage(copy.ImageBlob);
        close(copy);
      } catch (failure) { error.textContent = failure.message; } finally { ok.disabled = false; }
    };
    dialog.replaceChildren(form);
    openForm(dialog);
  });
}

// Opens the form for a tab: its title, and whether Home keeps it loaded while another tab is shown. A tab whose tiles
// would lose what the user did in them is always kept.
export function editTab(dialog, group, tiles, { adding = false } = {}) {
  const must = tiles.some(retained), title = text(group.Title), keep = check('Keep this tab loaded while another tab is shown', must || group.Retain);
  keep.input.disabled = must;
  const keepNote = make('small', { className: 'note', textContent: must
    ? 'Always on for this tab: a tile on it would lose what was entered in it.'
    : 'Its tiles keep what was entered in them when you come back to the tab.' });
  return new Promise(resolve => {
    const ok = make('button', { type: 'submit', textContent: 'OK' }), cancel = make('button', { type: 'button', className: 'secondary', textContent: 'Cancel' }), error = make('p', { className: 'kt-error', role: 'alert' });
    const form = make('form', { method: 'dialog' }, make('h2', { textContent: adding ? 'Add a tab' : 'Edit tab' }), labeled('Title', title), keep.node, keepNote, error, make('div', { className: 'kt-buttons' }, ok, cancel));
    let done = false;
    const close = value => { if (done) return; done = true; dialog.close(); resolve(value); };
    cancel.onclick = () => close(null);
    dialog.oncancel = () => close(null);
    form.onsubmit = event => {
      event.preventDefault();
      if (!title.value.trim()) { error.textContent = 'Enter a title.'; return; }
      close({ Title: title.value.trim(), Retain: keep.input.checked });
    };
    dialog.replaceChildren(form);
    openForm(dialog);
  });
}
