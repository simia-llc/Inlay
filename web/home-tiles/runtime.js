// The shared Home tile runtime (docs/HOME-TILES.md). The loader calls inlayTile(home, opened) once in each tile's frame:
// home is the loader's connection to the Home page, opened is the answer to tiles.open.
window.inlayTile = (home, opened) => {
  const element = (tag, properties, ...children) => {
    const node = Object.assign(document.createElement(tag), properties);
    node.append(...children);
    return node;
  };
  const shape = (tag, attributes, text) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  // Light or dark follows the Home page behind the tile.
  const dark = () => {
    for (let node = window.frameElement; node; node = node.parentElement) {
      const color = (parent.getComputedStyle(node).backgroundColor.match(/[\d.]+/g) || []).map(Number);
      if (color.length >= 3 && color[3] !== 0) return color[0] * 0.299 + color[1] * 0.587 + color[2] * 0.114 < 128;
    }
    return false;
  };
  document.documentElement.dataset.theme = dark() ? 'dark' : 'light';
  document.documentElement.lang = home.context.languageCulture || 'en';
  document.head.append(element('style', { textContent: `
    :root{--ink:#202630;--muted:#5b6470;--line:#d7dce3;--surface:#fff;--mark:#2a6fcf;color-scheme:light}
    :root[data-theme=dark]{--ink:#eceef2;--muted:#adb3bd;--line:#3b414b;--surface:#20242b;--mark:#5d94e8;color-scheme:dark}
    *{box-sizing:border-box}html,body{height:100%}body{margin:0;padding:10px 12px;display:flex;flex-direction:column;font:14px/1.4 "Segoe UI",system-ui,sans-serif;color:var(--ink);background:var(--surface);overflow:hidden}
    header{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex:none}
    header small{color:var(--muted);font-size:12px;white-space:nowrap}button{font:inherit;color:inherit;background:none;border:1px solid var(--line);border-radius:4px;cursor:pointer;padding:2px 8px}
    tr.opens{cursor:pointer}tr.opens:hover td{background:color-mix(in srgb,var(--mark) 10%,transparent)}button.row-open{border:0;border-radius:2px;padding:0;text-align:left;color:var(--mark);text-decoration:underline}
    button:focus-visible,#content:focus-visible,.kpi.opens:focus-visible{outline:2px solid var(--mark);outline-offset:1px}button:disabled{opacity:.5}.kpi.opens{cursor:pointer}
    #content{flex:1;min-height:0;overflow:auto;margin-top:6px;position:relative}#content.opens{cursor:pointer}#problem{color:var(--muted);font-size:12px;margin:4px 0 0;flex:none}
    .kpi{height:100%;display:flex;flex-direction:column;justify-content:center}.kpi strong{font-size:36px;font-weight:600;line-height:1.15}.kpi span{color:var(--muted)}
    table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:4px 8px 4px 0;border-bottom:1px solid var(--line)}th{color:var(--muted);font-weight:600;font-size:12px;position:sticky;top:0;background:var(--surface)}.number{text-align:right}
    svg{display:block;width:100%;height:100%}svg text{fill:var(--muted);font-size:11px}.view{height:100%}.empty{color:var(--muted)}
    .tip{position:absolute;top:0;padding:2px 8px;border:1px solid var(--line);border-radius:4px;background:var(--surface);font-size:12px;white-space:nowrap;pointer-events:none}
    .state{display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:600;margin-top:2px}.state svg{width:14px;height:14px;flex:none}
    :root{--warning:#8a5a00;--alarm:#b42318}:root[data-theme=dark]{--warning:#f0b44c;--alarm:#ff8a80}.state.warning{color:var(--warning)}.state.alarm{color:var(--alarm)}
    .parts{height:100%;display:flex;flex-direction:column;gap:6px}.parts>.kpi{flex:none;height:auto}.parts>.part{flex:1;min-height:0;position:relative;overflow:hidden}
    .pager{display:flex;align-items:center;justify-content:flex-end;gap:6px;color:var(--muted);font-size:12px;padding-top:4px}
    .lines{margin:0;padding:0;list-style:none}.lines li+li{margin-top:2px}.lines button{border:none;padding:0;color:var(--mark);text-decoration:underline;text-align:left}
    form{display:grid;gap:8px}form label{display:grid;gap:2px;font-size:12px;color:var(--muted)}form input,form textarea{font:inherit;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:4px;padding:4px 6px}
    form textarea{min-height:56px;resize:vertical}form .actions{display:flex;gap:8px;justify-content:flex-end}form small{color:var(--muted)}` }));
  // Home draws the tile's title above the frame.
  const updated = element('small'), problem = element('p', { id: 'problem', hidden: true });
  problem.setAttribute('role', 'status');
  const again = element('button', { type: 'button', textContent: 'Refresh' }), content = element('div', { id: 'content' });
  const edit = element('button', { type: 'button', textContent: 'Edit', hidden: true, title: 'Edit what this tile shows' });
  document.body.removeAttribute('style');
  document.body.replaceChildren(element('header', {}, updated, again, edit), content, problem);
  // Home does not make the frame smaller for that title, so the tile cuts off the frame's lower edge. The tile is the
  // nearest clipping element no taller than the frame; a taller one is the page's scroll area.
  const fit = () => {
    const frame = window.frameElement && window.frameElement.getBoundingClientRect();
    for (let node = window.frameElement && window.frameElement.parentElement; node; node = node.parentElement) {
      if (parent.getComputedStyle(node).overflowY === 'visible') continue;
      const box = node.getBoundingClientRect();
      document.body.style.height = 'calc(100% - ' + (box.height <= frame.height + 1 ? Math.max(0, frame.bottom - box.bottom) : 0) + 'px)';
      return;
    }
  };
  fit();
  window.addEventListener('resize', fit);

  const culture = () => home.context.formatCulture || home.context.languageCulture || undefined;
  const format = (value, kind) => {
    if (value === null || value === undefined) return '';
    try {
      if (kind === 'date') return new Date(value).toLocaleDateString(culture());
      const options = { integer: { maximumFractionDigits: 0 }, number: {}, percent: { style: 'percent', maximumFractionDigits: 1 } }[kind];
      if (options && Number.isFinite(Number(value))) return Number(value).toLocaleString(culture(), options);
    } catch (error) { /* An unknown culture name shows the plain value. */ }
    return String(value);
  };
  const at = (value, path) => path.split('.').reduce((found, name) => found === null || found === undefined ? undefined : found[name], value);
  const field = (row, name) => row !== null && typeof row === 'object' && Object.hasOwn(row, name) ? row[name] : at(row, name);

  // Data: always a list of rows. A Function that answers with JSON text is read as that JSON.
  const read = async (data, parameters) => {
    const company = encodeURIComponent(home.context.company), given = { ...data.parameters, ...parameters };
    const rowsOf = value => {
      let found = data.rows ? at(value, data.rows) : value;
      if (typeof found === 'string') found = JSON.parse(found);
      return Array.isArray(found) ? found : found === null || found === undefined ? [] : [found];
    };
    if (data.source === 'baq') {
      const query = Object.entries(given).map(([name, value]) => encodeURIComponent(name) + '=' + encodeURIComponent(value)).join('&');
      return (await home.call('/api/v2/odata/' + company + '/BaqSvc/' + encodeURIComponent(data.id) + '/Data' + (query ? '?' + query : ''))).value;
    }
    // Epicor can answer a query whose SQL fails with no rows and the failure in its errors, so the tile shows it.
    if (data.source === 'query') {
      const answer = await home.inlay('query.read', { appId: tile.appId, revision: tile.revision, queryId: data.id, parameters: given });
      const failed = (answer.errors || []).map(one => one && one.ErrorText).filter(text => text && String(text).trim());
      if (failed.length) throw Error('This tile\'s query failed: ' + failed.join('; '));
      return answer.rows;
    }
    // An administrator's values, as one row. The load that asked keeps the stored hash, if it is still current.
    if (data.source === 'content') {
      const stored = await home.inlay('tiles.content', { appId: tile.appId, tileId: tile.tileId });
      return Object.assign([stored.values], { stored });
    }
    if (data.source === 'function')
      return rowsOf(await home.call('/api/v2/efx/' + company + '/' + encodeURIComponent(data.library) + '/' + encodeURIComponent(data.function), given));
    return rowsOf(await home.call('/api/v2/odata/' + company + '/' + encodeURIComponent(data.service) + '/' + encodeURIComponent(data.method), given));
  };

  // summary: count or sum over all rows (kpi) or over the rows of each label (chart). Without one, values are used as read.
  const total = (view, list) => view.summary === 'count' ? list.length : list.reduce((sum, row) => sum + (Number(field(row, view.value)) || 0), 0);
  // A threshold state is shown with an icon and a word, never by color alone.
  const level = (view, value) => {
    const limits = view.thresholds;
    // An empty value has no state: Number would read null or blank text as zero.
    if (!limits || value === null || value === undefined || String(value).trim() === '' || !Number.isFinite(Number(value))) return null;
    const worse = (amount, limit) => limits.better === 'higher' ? amount <= limit : amount >= limit;
    return worse(Number(value), limits.alarm) ? 'alarm' : worse(Number(value), limits.warning) ? 'warning' : null;
  };
  const badge = state => {
    const icon = shape('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' });
    icon.append(state === 'alarm' ? shape('circle', { cx: 8, cy: 8, r: 7, fill: 'currentColor' }) : shape('path', { d: 'M8 1 15 14H1Z', fill: 'currentColor' }));
    icon.append(shape('path', { d: state === 'alarm' ? 'M8 4v5M8 11v1.5' : 'M8 6v4M8 11.5v1', stroke: 'var(--surface)', 'stroke-width': 1.8, 'stroke-linecap': 'round' }));
    return element('span', { className: 'state ' + state }, icon, state === 'alarm' ? 'Alarm' : 'Warning');
  };
  // A cell holds a value, a list of messages (one per line) or a list of links, which open a Kinetic menu item or an
  // https address in a new window.
  const cell = (value, kind) => {
    if (!Array.isArray(value)) return format(value, kind);
    return element('ul', { className: 'lines' }, ...value.map(item => element('li', {}, item !== null && typeof item === 'object'
      ? element('button', { type: 'button', textContent: item.label, onclick: event => { event.preventDefault(); follow(item); } })
      : String(item))));
  };
  const follow = link => {
    if (link.menuId) home.send('launch.application', { menuId: link.menuId, externalWindow: false });
    else if (/^https:\/\//i.test(link.url || '')) window.open(link.url, '_blank', 'noopener');
  };
  const views = {
    kpi(view, rows, into = content) {
      if (!rows.length && !view.summary) return into.replaceChildren(empty());
      const value = view.summary ? total(view, rows) : field(rows[0], view.value), state = level(view, value);
      into.replaceChildren(element('div', { className: 'kpi' },
        element('strong', { textContent: format(value, view.format || 'number') }),
        // The space keeps number and caption apart in the name a screen reader gives a tile that opens as a whole.
        ' ', element('span', { textContent: view.caption || '' }), ...state ? [badge(state)] : []));
    },
    list(view, rows, into = content) {
      // While the keyboard is on a row's button, a refresh waits until focus leaves the list, so the row the user is
      // on is not taken away under them (rows can move or go, so focus cannot follow by position).
      const focused = document.activeElement;
      if (focused && focused.classList && focused.classList.contains('row-open') && into.contains(focused)) { heldList = () => views.list(view, rows, into); return; }
      heldList = null;
      if (!rows.length) return into.replaceChildren(empty());
      // A content tile always has its one row; until an administrator enters something, it says so instead of
      // drawing a blank row.
      const blank = value => value === undefined || value === null || value === '' || Array.isArray(value) && !value.length;
      if (tile.data && tile.data.source === 'content' && rows.every(row => view.columns.every(column => blank(field(row, column.field)))))
        return into.replaceChildren(element('p', { className: 'empty', textContent: tile.content && tile.content.canEdit
          ? 'Nothing here yet. Select Edit to add it.' : 'Nothing here yet. An administrator can add it.' }));
      const numeric =column => ['integer', 'number', 'percent'].includes(column.format) ? 'number' : '';
      const body = element('tbody'), pager = element('div', { className: 'pager' });
      // A column's label names it; a label of "" leaves its heading blank, and a list whose labels are all "" has no
      // heading row (a list of notices or links needs none). Without a label the field name is the heading.
      const heading = column => column.label === undefined ? column.field : column.label.trim();
      const headed = view.columns.some(column => heading(column) !== '');
      const table = element('table', {},
        ...headed ? [element('thead', {}, element('tr', {}, ...view.columns.map(column => element('th', { scope: 'col', className: numeric(column), textContent: heading(column) }))))] : [], body);
      // The row buttons of the page shown.
      let buttons = [];
      const line = row => {
        const cells = view.columns.map(column => {
          const shown = cell(field(row, column.field), column.format);
          return typeof shown === 'string' ? element('td', { className: numeric(column), textContent: shown }) : element('td', { className: numeric(column) }, shown);
        });
        const tr = element('tr', {}, ...cells);
        // A row that opens its own record: a click anywhere on the row, or the button in its first cell, which is
        // what the keyboard and screen readers reach. A row that names no menu item is plain text.
        if (byRow() && menuOf(row)) {
          tr.className = 'opens';
          tr.onclick = event => { if (!event.target.closest('button')) openTarget(row); };
          const go = element('button', { type: 'button', className: 'row-open', textContent: cells[0].textContent || 'Open' });
          go.setAttribute('aria-label', 'Open ' + cells.map(one => one.textContent).filter(Boolean).join(', '));
          go.onclick = () => openTarget(row);
          // One Tab stop for the whole list (the first row of the page); the arrow keys, Home and End move between rows.
          go.tabIndex = buttons.length ? -1 : 0;
          // Focus from the pointer moves the list's one Tab stop to this row too.
          go.onfocus = () => rove(go);
          buttons.push(go);
          // A first cell of messages or links keeps them, with the row's button before them.
          if (cells[0].children && cells[0].children.length) { go.textContent = 'Open'; cells[0].prepend(go); }
          else cells[0].replaceChildren(go);
        }
        return tr;
      };
      function rove(target) { for (const each of buttons) each.tabIndex = each === target ? 0 : -1; }
      rowKeys = event => {
        const at = buttons.indexOf(event.target);
        if (at < 0) return false;
        const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
        if (next === undefined) return false;
        event.preventDefault();
        const target = buttons[Math.max(0, Math.min(buttons.length - 1, next))];
        rove(target); target.focus();
        return true;
      };
      // A page holds the rows that fit from its first row: rows are added one at a time until the table, with room for
      // the pager, would overflow. Each page is measured when it is shown, so taller rows later make shorter pages. At
      // least one row is always shown. Every draw (a new read or a new size) starts at the first page.
      pager.append(element('button', { type: 'button', textContent: 'Next' }));
      into.replaceChildren(table, pager);
      const room = into.clientHeight, below = pager.offsetHeight;
      const fill = (start, reserve) => {
        body.replaceChildren();
        buttons = [];
        let end = start;
        for (; end < rows.length; end++) {
          body.append(line(rows[end]));
          if (room && end > start && table.offsetHeight + reserve > room) {
            const last = body.lastChild;
            last.remove();
            if (last.querySelector && last.querySelector('.row-open')) buttons.pop();
            break;
          }
        }
        return end;
      };
      if (fill(0, 0) >= rows.length || !room) { pager.remove(); return; }
      const starts = [0];
      let page = 0;
      const show = () => {
        const first = starts[page], end = fill(first, below);
        starts[page + 1] = end;
        const back = element('button', { type: 'button', textContent: 'Previous', disabled: page === 0, onclick: event => { event.preventDefault(); page--; show(); } });
        const next = element('button', { type: 'button', textContent: 'Next', disabled: end >= rows.length, onclick: event => { event.preventDefault(); page++; show(); } });
        pager.replaceChildren(element('span', { textContent: (first + 1) + '\u2013' + end + ' of ' + rows.length }), back, next);
      };
      show();
    },
    // The number always; a chart and a list join it when the tile is large enough (ADAPTIVE_AT in src/tile-contract.mjs).
    adaptive(view, rows) {
      // Every part is drawn again, so while the keyboard is on a row or on the number the whole redraw waits until
      // focus leaves the tile, as a list tile does.
      const focused = document.activeElement;
      if (focused && focused !== content && focused.classList && (focused.classList.contains('row-open') || focused.classList.contains('opens'))
        && content.contains(focused)) { heldList = () => views.adaptive(view, rows); return; }
      heldList = null;
      const units = gridSize(), fits = part => view[part] && units.width >= (view.at?.[part]?.width ?? AT[part].width) && units.height >= (view.at?.[part]?.height ?? AT[part].height);
      const parts = [element('div', { className: 'kpi' })];
      views.kpi({ ...view.kpi, kind: 'kpi' }, rows, parts[0]);
      // With no rows only the number is drawn: a count or sum shows its total (0), and a number read from a row says
      // "No data." once, where the chart and the list would each have said it again.
      const shown = rows.length ? ['chart', 'list'].filter(fits) : [];
      for (const name of shown) parts.push(element('div', { className: 'part' }));
      content.replaceChildren(element('div', { className: 'parts' }, ...parts));
      // With rows that open their own records, the number is the button that opens the target without a record, at
      // every size; the chart opens nothing. When each row names its menu item there is no target without a row, so
      // the number opens nothing either.
      if (byRow() && !menuFromRow()) {
        const number = parts[0];
        number.className = 'kpi opens';
        number.tabIndex = 0;
        number.setAttribute('role', 'button');
        number.onclick = () => openTarget();
        number.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openTarget(); } };
      }
      let at = 1;
      for (const name of shown) views[name]({ ...view[name], kind: name }, rows, parts[at++]);
    },
    chart(view, rows, into = content) {
      const label = row => format(field(row, view.label), view.labelFormat), groups = new Map();
      if (view.summary) for (const row of rows) {
        if (!groups.has(label(row))) groups.set(label(row), []);
        groups.get(label(row)).push(row);
      }
      let points = view.summary ? [...groups].map(([label, list]) => ({ label, value: total(view, list) }))
        : rows.map(row => ({ label: label(row), value: Number(field(row, view.value)) }));
      points = points.filter(point => Number.isFinite(point.value));
      if (!points.length) return into.replaceChildren(empty());
      const width = Math.max(into.clientWidth, 80), height = Math.max(into.clientHeight, 60);
      const low = points.reduce((least, point) => Math.min(least, point.value), 0), high = points.reduce((most, point) => Math.max(most, point.value), 0), range = high - low || 1;
      const name = value => format(value, view.format || 'number');
      const left = Math.max(name(low).length, name(high).length) * 6.5 + 8, top = 10, bottom = height - 20, step = (width - left) / points.length;
      const y = value => bottom - (value - low) / range * (bottom - top), x = index => left + step * (index + 0.5);
      const drawing = shape('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': tile.title + ': ' + points.length + ' values, highest ' + name(points.reduce((most, point) => Math.max(most, point.value), -Infinity)) });
      for (const value of new Set([low, 0, high])) {
        drawing.append(shape('line', { x1: left, x2: width, y1: y(value), y2: y(value), stroke: 'var(--line)' }));
        drawing.append(shape('text', { x: left - 6, y: y(value) + 4, 'text-anchor': 'end' }, name(value)));
      }
      if (view.type === 'line')
        drawing.append(shape('polyline', { points: points.map((point, index) => x(index) + ',' + y(point.value)).join(' '), fill: 'none', stroke: 'var(--mark)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
      const tip = element('div', { className: 'tip', hidden: true });
      // A label needs about 70 pixels; the pointer shows the others.
      const every = Math.ceil(70 / step), letters = Math.max(3, Math.floor(step * every / 6.5) - 1);
      points.forEach((point, index) => {
        if (view.type === 'line') {
          if (step > 12) drawing.append(shape('circle', { cx: x(index), cy: y(point.value), r: 4, fill: 'var(--mark)', stroke: 'var(--surface)', 'stroke-width': 2 }));
        } else {
          // Rounded at the value, square at the zero line.
          const half = Math.min(24, Math.max(0.5, (step - 2) / 2)), end = y(point.value), zero = y(0), round = Math.min(4, half, Math.abs(end - zero)), turn = end < zero ? round : -round;
          drawing.append(shape('path', { fill: 'var(--mark)', d: `M${x(index) - half} ${zero}V${end + turn}q0 ${-turn} ${round} ${-turn}H${x(index) + half - round}q${round} 0 ${round} ${turn}V${zero}Z` }));
        }
        if (index % every === 0) drawing.append(shape('text', { x: x(index), y: height - 5, 'text-anchor': 'middle' }, point.label.length > letters ? point.label.slice(0, letters - 1) + '.' : point.label));
      });
      drawing.onpointermove = event => {
        const box = drawing.getBoundingClientRect(), index = Math.floor((event.clientX - box.left - left) / step), point = points[index];
        tip.hidden = !point;
        if (!point) return;
        tip.textContent = point.label + ': ' + name(point.value);
        tip.style.left = Math.max(0, Math.min(x(index) - tip.offsetWidth / 2, width - tip.offsetWidth)) + 'px';
      };
      drawing.onpointerleave = () => { tip.hidden = true; };
      into.replaceChildren(drawing, tip);
    },
    // A package's own view: a classic script that calls InlayTiles.register({ mount }). Home's content security policy
    // blocks module addresses, so the text runs as an inline script.
    // A view's providers start before it mounts; a draw that comes meanwhile waits for the same start. Closing the view
    // drops that start, so the next draw begins its own even while the old one is still waiting on a provider.
    async custom(view, rows) {
      if (!custom) {
        if (!mounting) {
          const run = mounting = mountView();
          run.then(() => { if (mounting === run) mounting = null; }, () => { if (mounting === run) mounting = null; });
        }
        // A draw from before a close returns: its rows belong to the old company or site.
        const mine = mounted;
        await mounting;
        if (!custom || mounted !== mine) return;
      }
      if (custom.update) return custom.update(rows);
    }
  };
  let mounting = null;
  const mountView = async () => {
    let registered = null;
    window.InlayTiles = { register: value => { registered = value; } };
    const script = element('script', { textContent: tile.module });
    document.head.append(script);
    script.remove();
    if (!registered || typeof registered.mount !== 'function') throw Error('This tile\'s view did not start.');
    // A view has its own element and callbacks. Once it is closed, work it still has running changes and reads nothing.
    const box = element('div', { className: 'view' }), mine = mounted = {}, held = leases;
    content.replaceChildren(box);
    let providers;
    try { providers = await started(box, mine); } catch (error) { held.splice(0).forEach(release => release()); throw error; }
    if (mounted !== mine) return;
    custom = registered.mount(box, {
      tile: { app: tile.appId, id: tile.tileId, title: tile.title }, theme: document.documentElement.dataset.theme, providers,
      context: { company: home.context.company, site: home.context.site, user: home.context.user, language: home.context.languageCulture },
      format, read: async (data, parameters) => { if (mounted !== mine) throw Error('This view is closed.'); return read(data, parameters); },
      refresh: () => { if (mounted === mine) load(); }, open: target => { if (mounted === mine) openFromView(target); }
    }) || {};
  };
  const empty = () => element('p', { className: 'empty', textContent: 'No data.' });
  // Providers a custom view declares (tiles.open sends each entry script once per revision; the Home page keeps it for
  // the other tiles). Each view gets its own instance, closed with the view. A provider in a tile reads no files of its
  // own: tiles.open delivers only the entry script.
  const AT = { chart: { width: 4, height: 2 }, list: { width: 6, height: 4 } };
  let leases = [];
  const factories = new Map();
  // Each instance is a lease, listed before its factory runs: closing the view releases it whether the factory has
  // finished, failed or is still running, and a factory that finishes after the release is disposed at once.
  const lease = () => {
    const stop = new AbortController(), cleanups = [];
    let made = null, released = false;
    const dispose = list => { for (const one of list) try { if (one) one(); } catch (error) { /* A failed cleanup does not stop the others. */ } };
    const release = () => { if (released) return; released = true; stop.abort(); dispose([made && made.dispose, ...cleanups.reverse()]); };
    leases.push(release);
    return {
      signal: stop.signal, release,
      own: cleanup => { if (released) dispose([cleanup]); else cleanups.push(cleanup); return cleanup; },
      take: result => { made = result; if (released) dispose([result && result.dispose]); return !released; }
    };
  };
  const started = async (root, mine) => {
    const held = parent.inlayTileProviders = parent.inlayTileProviders || {}, api = {};
    for (const [alias, given] of Object.entries(tile.providers || {})) {
      if (mounted !== mine) return api;
      if (given.text) held[given.key] = { text: given.text, descriptor: given.descriptor };
      const known = held[given.key];
      if (!known) throw Error('Reload Home to load this tile\'s ' + alias + ' provider.');
      // The Home page keeps the text; each tile frame runs it in its own window.
      if (!factories.has(given.key)) {
        const script = element('script', { textContent: 'window.inlayTileFactory = (' + known.text + ');' });
        document.head.append(script);
        script.remove();
        factories.set(given.key, window.inlayTileFactory);
        delete window.inlayTileFactory;
      }
      const factory = factories.get(given.key);
      if (typeof factory !== 'function') throw Error('The ' + alias + ' provider did not start.');
      const one = lease();
      let made;
      try {
        made = await factory({ root, signal: one.signal, descriptor: known.descriptor, own: one.own,
          readText: name => { throw Error('A tile cannot read the provider file ' + name + '.'); },
          readBytes: name => { throw Error('A tile cannot read the provider file ' + name + '.'); } });
      } catch (error) { one.release(); throw error; }
      if (!one.take(made)) return api;
      if (!made || !made.api) { one.release(); throw Error('The ' + alias + ' provider did not start.'); }
      api[alias] = made.api;
    }
    return api;
  };
  // The tile's size in Home grid units. The grid is 12 columns across the tab; rows are taken to be as tall as a
  // column is wide.
  const gridSize = () => {
    const frame = window.frameElement, tab = frame && frame.closest('.khp-home-tabpanel-contents, .khp-home-tabpanel');
    const column = (tab ? tab.getBoundingClientRect().width : parent.innerWidth) / 12;
    const box = frame ? frame.getBoundingClientRect() : { width: innerWidth, height: innerHeight };
    return { width: Math.round(box.width / column), height: Math.round(box.height / column) };
  };
  let tile = opened, custom = null, mounted = null, rows = null, request = 0, stale = false, timer, heldList = null, rowKeys = null;
  content.addEventListener('focusout', event => {
    if (heldList && !content.contains(event.relatedTarget)) { const run = heldList; heldList = null; run(); }
  });

  const draw = () => views[tile.view.kind](tile.view, rows);
  // Open on a record (docs/HOME-TILES.md). tile.open: { app, parameters } or { value }, from tiles.open. A value is a
  // constant, or { field } naming a list column, which only the clicked row supplies.
  const fromRow = value => value !== null && typeof value === 'object';
  const valueOf = (value, row) => fromRow(value) ? (row ? field(row, value.field) : undefined) : value;
  const scalar = value => typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value);
  // The menu item may come from the row too ({ field } menuId): a row whose menu field is blank or not a menu ID opens
  // nothing, and neither does anything outside the rows.
  const menuFromRow = () => Boolean(tile.open && fromRow(tile.open.menuId));
  const menuOf = row => {
    if (!menuFromRow()) return tile.menuId;
    const found = row ? field(row, tile.open.menuId.field) : undefined;
    return typeof found === 'string' && /^[A-Za-z0-9_.-]+$/.test(found.trim()) ? found.trim() : null;
  };
  // With a { field } value or menu item, each list row opens its own record and the rest of the tile opens nothing.
  const byRow = () => Boolean((tile.menuId || menuFromRow()) && tile.open
    && [...Object.values(tile.open.parameters || {}), tile.open.value, tile.open.menuId].some(fromRow));
  // Same record as src/native-launch-handoff.mjs. Home's launch gives the route a channel the tile cannot know, so the
  // record names the menu item and a one-time token, and the launch carries the same token as its launch value; the app
  // takes the record only from the launch that carries it.
  const HANDOFF = 'inlay.native-launch-handoff.v1', TOKEN_KEY = 'inlayTile';
  const newToken = () => {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  };
  // given: what a custom view passes to api.open, { parameters } for an app or { value } for a Kinetic screen; it is
  // added to, or replaces, the tile's own.
  const openTarget = (row, given = {}) => {
    const menuId = menuOf(row);
    if (!menuId) return;
    const open = tile.open || {}, args = { menuId, externalWindow: false };
    if (open.app) {
      // A value the row does not have, or one that is not text, a number or true/false, is left out.
      const parameters = {};
      for (const [name, value] of Object.entries(open.parameters || {})) { const found = valueOf(value, row); if (scalar(found)) parameters[name] = found; }
      for (const [name, value] of Object.entries(given.parameters || {})) parameters[name] = value;
      // Written for every click on this app, even with no parameters, so an earlier click that never arrived is replaced.
      const token = newToken();
      try {
        parent.sessionStorage.setItem(HANDOFF, JSON.stringify({ appId: open.app, channel: null, menuId, configuration: parameters, from: 'tile', token }));
        args.valueIn = [{ value: { [TOKEN_KEY]: token } }];
      } catch (error) {
        if (Object.keys(parameters).length) return fail(Error('This browser tab cannot pass the record to the app. Open the app from its menu.'));
      }
    } else if (given.value !== undefined || open.value !== undefined) {
      // valueIn, as Kinetic passes it between screens: one value, which the screen reads as its main key.
      const found = given.value !== undefined ? given.value : valueOf(open.value, row);
      if (scalar(found)) args.valueIn = [{ value: String(found) }];
    }
    home.send('launch.application', args);
  };
  // api.open from a custom view (docs/HOME-TILES.md "A custom view"). Nothing: the tile's own target. { value } or
  // { parameters }: the tile's target on that record. { menuId, value }: that Kinetic menu item, as a links field opens
  // one; the menu security in Kinetic applies when it launches. Anything else is refused, so a view finds its mistake.
  const openFromView = target => {
    if (target === undefined || target === null) return openTarget();
    const problem = message => { throw Error('api.open: ' + message); };
    if (typeof target !== 'object' || Array.isArray(target)) problem('pass { value }, { parameters } or { menuId, value }.');
    const unknown = Object.keys(target).find(name => !['menuId', 'value', 'parameters'].includes(name));
    if (unknown !== undefined) problem('unknown field ' + unknown + '.');
    if (target.value !== undefined && !scalar(target.value)) problem('a value is text, a number, true or false.');
    if (target.menuId !== undefined) {
      if (typeof target.menuId !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(target.menuId)) problem('menuId names one Kinetic menu item.');
      if (target.parameters !== undefined) problem('a menu item takes a value, not parameters.');
      const args = { menuId: target.menuId, externalWindow: false };
      if (target.value !== undefined) args.valueIn = [{ value: String(target.value) }];
      return home.send('launch.application', args);
    }
    const open = tile.open || {};
    if (target.parameters !== undefined) {
      if (!open.app) problem('parameters need a tile that opens an app.');
      if (typeof target.parameters !== 'object' || Array.isArray(target.parameters)) problem('parameters must be an object.');
      for (const [name, value] of Object.entries(target.parameters))
        if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name) || !scalar(value)) problem('parameter ' + name + ' needs a name of letters, digits, _ or - and a text, number or true/false value.');
    }
    if (target.value !== undefined && open.app) problem('a tile that opens an app takes parameters, not a value.');
    openTarget(undefined, target);
  };
  const describe = () => {
    document.title = tile.title;
    const whole = tile.menuId && !byRow();
    content.className = whole ? 'opens' : '';
    // A tile that opens as a whole is a button whose name is what it shows (the number and its caption, or the
    // chart's summary), so a screen reader reads the value, not only the title.
    if (whole) { content.tabIndex = 0; content.setAttribute('role', 'button'); content.removeAttribute('aria-label'); }
    else { content.removeAttribute('tabindex'); content.removeAttribute('role'); content.removeAttribute('aria-label'); }
    edit.hidden = !(tile.content && tile.content.canEdit);
  };
  // A security manager edits a content tile here. Each field has an input for its type; messages take one per line and
  // links one per line as "label | menu item or https address".
  const linkText = list => (list || []).map(link => link.label + ' | ' + (link.menuId || link.url)).join('\n');
  const linksOf = text => text.split('\n').map(line => line.trim()).filter(Boolean).map(line => {
    const cut = line.lastIndexOf('|'), label = (cut < 0 ? line : line.slice(0, cut)).trim(), target = cut < 0 ? '' : line.slice(cut + 1).trim();
    return /^https:\/\//i.test(target) ? { label, url: target } : { label, menuId: target };
  });
  // The form saves against the hash of the values it shows, so a save made elsewhere since is refused, not overwritten.
  const editor = () => {
    const fields = tile.content.fields, values = tile.content.values || {}, hash = tile.content.hash, inputs = {};
    clearTimeout(timer);
    request++;
    again.disabled = edit.disabled = true;
    const note = element('small', { role: 'status' });
    const form = element('form', { noValidate: true }, ...Object.entries(fields).map(([name, spec]) => {
      const value = values[name];
      inputs[name] = ['messages', 'links'].includes(spec.type)
        ? element('textarea', { value: spec.type === 'links' ? linkText(value) : (value || []).join('\n') })
        : element('input', { type: spec.type === 'number' ? 'number' : spec.type === 'date' ? 'date' : 'text', step: 'any', value: value ?? '' });
      return element('label', {}, spec.label + (spec.type === 'links' ? ' (one per line: label | menu item or https address)' : spec.type === 'messages' ? ' (one per line)' : ''), inputs[name]);
    }), note, element('div', { className: 'actions' },
      element('button', { type: 'button', textContent: 'Cancel', onclick: () => finish() }),
      element('button', { type: 'submit', textContent: 'Save' })));
    // The form took the custom view's place, so the view is closed and mounted again in the tile.
    // A view whose own cleanup fails still makes way: the error is shown and the view is mounted again.
    const finish = () => {
      again.disabled = edit.disabled = false;
      if (custom || mounted) try { close(); } catch (error) { fail(error); }
      describe(); load();
    };
    form.onsubmit = async event => {
      event.preventDefault();
      const given = {};
      for (const [name, spec] of Object.entries(fields)) {
        const text = String(inputs[name].value ?? '');
        // Text that is not a number goes as text, so Inlay refuses it rather than clearing the field.
        given[name] = spec.type === 'number' ? (text.trim() === '' ? null : Number.isFinite(Number(text)) ? Number(text) : text)
          : spec.type === 'messages' ? text.split('\n').map(line => line.trim()).filter(Boolean)
          : spec.type === 'links' ? linksOf(text) : text === '' && spec.type === 'date' ? null : text;
      }
      note.textContent = 'Saving\u2026';
      try {
        Object.assign(tile.content, await home.inlay('tiles.content.put', { appId: tile.appId, tileId: tile.tileId, values: given, expectedHash: hash }));
        finish();
      } catch (error) { note.textContent = error.message; }
    };
    // While the editor is open the tile is not a button: no role, no Tab stop of its own.
    content.className = '';
    content.removeAttribute('role'); content.removeAttribute('tabindex');
    content.replaceChildren(form);
    (Object.values(inputs)[0] || form).focus();
  };
  edit.onclick = editor;
  const fail = error => { problem.textContent = error.message; problem.hidden = false; };
  // The next interval starts when a load ends, so a slow query is never run twice at once. A hidden page waits.
  const schedule = () => {
    clearTimeout(timer);
    const refresh = home.tile.refresh || tile.refresh;
    if (refresh && refresh.mode === 'interval') timer = setTimeout(() => {
      if (!document.hidden) return load();
      document.addEventListener('visibilitychange', () => load(), { once: true });
    }, refresh.seconds * 1000);
  };
  const close = () => {
    const open = custom, held = leases;
    custom = mounted = rows = mounting = null;
    leases = [];
    try { if (open && open.destroy) open.destroy(); } finally { held.forEach(release => release()); content.replaceChildren(); }
  };
  // A manual tile reads nothing until the user asks.
  const wait = () => content.replaceChildren(element('p', { className: 'empty', textContent: 'Select Refresh to load.' }));
  const refreshMode = () => (home.tile.refresh || tile.refresh || { mode: 'load' }).mode;
  // stale: the company, site or session changed, so nothing is read until Inlay has checked access there and returned
  // the definition again. A refused or failed check leaves it set, and the next load starts with the check.
  const load = async () => {
    const current = ++request;
    clearTimeout(timer);
    again.disabled = true;
    try {
      if (stale) {
        close();
        const found = await home.open();
        if (current !== request) return;
        tile = found;
        stale = false;
        describe();
      }
      const found = tile.data ? await read(tile.data) : [];
      if (current !== request) return;
      // An administrator's query in place of the tile's own must still return what the view shows.
      const names = found.length && found[0] && typeof found[0] === 'object' ? Object.keys(found[0]).map(name => name.toLowerCase()) : null;
      const missing = names ? (tile.fields || []).filter(name => !names.includes(name.toLowerCase())) : [];
      if (missing.length) throw Error('This tile\'s query no longer returns ' + missing.join(', ') + '. An administrator can change or remove it in Home Tiles.');
      if (found.stored) Object.assign(tile.content, found.stored);
      rows = found;
      await draw();
      if (current !== request) return;
      problem.hidden = true;
      updated.textContent = new Date().toLocaleTimeString(culture(), { hour: '2-digit', minute: '2-digit' });
    } catch (error) { if (current === request) fail(error); } finally {
      if (current === request) { again.disabled = false; schedule(); }
    }
  };
  // After a failed first read the definition is read again too: the app may have been updated.
  again.onclick = () => { stale = stale || rows === null && !problem.hidden; load(); };
  // A control inside a custom view keeps its own click.
  content.onclick = event => { if (!byRow() && !event.defaultPrevented && !event.target.closest('button,a,input,select,textarea,label,form')) openTarget(); };
  content.onkeydown = event => {
    if (rowKeys && rowKeys(event)) return;
    // A tile that opens as a whole is a button: Enter and Space press it.
    if ((event.key === 'Enter' || event.key === ' ') && event.target === content) { event.preventDefault(); openTarget(); }
  };
  home.changed = () => {
    stale = true;
    if (refreshMode() !== 'manual') return load();
    // What a manual tile shows belongs to the old company or site. An answer still on its way is dropped.
    request++;
    close();
    again.disabled = false;
    problem.hidden = true;
    updated.textContent = '';
    wait();
  };
  // Charts, lists, adaptive and custom views are drawn for a size. An error counts only while the same load is shown.
  let drawn = '';
  new ResizeObserver(() => {
    const size = content.clientWidth + 'x' + content.clientHeight;
    const current = request;
    if (drawn && drawn !== size && rows !== null && !edit.disabled && tile.view.kind !== 'kpi') Promise.resolve().then(draw).catch(error => { if (current === request) fail(error); });
    drawn = size;
  }).observe(content);
  describe();
  if (refreshMode() === 'manual') wait(); else load();
};
