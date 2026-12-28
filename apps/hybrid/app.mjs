import { totals, buckets, normalized } from './data.mjs';
import { quantitySaveEvent, createStatePublisher, onPageExit } from './coordination.mjs';

const $ = id => document.getElementById(id);
const make = (tag, text = '', cls = '') => {
  const e = document.createElement(tag);
  e.textContent = text;
  e.className = cls;
  return e;
};
const fmt = n => Math.round(Number(n) || 0).toLocaleString('en-US');

let table, stop, keyPublisher;
let sequence = 0, itemsJSON = '', nativeRow = {};
let ready = false, syncSelection = false, disposed = false;

const show = text => ($('status').textContent = text);

async function start() {
  const epicor = await inlay.ready();
  const config = await inlay.application.configuration();
  const view = epicor.dataViews.get(config.dataView || 'HybridState');
  // A catalog launch has no dashboard transaction or HybridState. Offer the
  // native dashboard before creating a grid or subscribing to its DataView.
  let initial;
  try {
    initial = await view.read('curDataRow');
  } catch {}
  if (typeof initial?.Items !== 'string') {
    $('title').textContent = 'Production grid & analytics';
    $('subtitle').textContent = 'A grouped production worklist, summaries and a linked graph.';
    $('badge').textContent = 'DEMO DASHBOARD';
    $('content').append(make('p', 'Open the production dashboard to load its sample jobs, native filters, editable grid and graph together.'));
    $('content').append(make('p', 'Open this application from Applications to launch its installed native dashboard.'));
    show('Ready to open the complete dashboard.');
    return;
  }
  document.body.dataset.role = config.role;
  const set = (key, value) => view.call('set', key, value);
  const safe = p => p.catch(e => show(e.message));
  $('title').textContent = config.role === 'grid' ? 'Production worklist' : 'Output by department';
  $('subtitle').textContent = config.role === 'grid'
    ? 'Group, filter and explore the shift. Double-click Completed to edit.'
    : 'Linked to the grid’s filtered rows. Click a bar to focus a department.';
  $('badge').textContent = config.role === 'grid' ? 'TABULATOR 6.5.3' : 'LINKED GRAPH';

  if (config.role === 'grid') {
    const metrics = make('div', '', 'metrics');
    metrics.id = 'metrics';
    $('content').append(metrics);

    const toolbar = make('div', '', 'toolbar');
    const label = make('label', 'Group by ');
    const select = make('select');
    select.id = 'group-by';
    select.setAttribute('aria-label', 'Group rows by');
    const groupings = [
      ['department', 'Department'],
      ['shift', 'Shift'],
      ['status', 'Status'],
      ['department,shift', 'Department → Shift'],
      ['', 'No grouping'],
    ];
    for (const [value, text] of groupings) {
      const o = make('option', text);
      o.value = value;
      select.append(o);
    }
    label.append(select);
    toolbar.append(label);

    const button = (text, id, fn) => {
      const b = make('button', text);
      b.id = id;
      b.onclick = fn;
      toolbar.append(b);
    };
    button('Expand all', 'expand', () => walkGroups(true));
    button('Collapse all', 'collapse', () => walkGroups(false));
    button('Reset filters', 'reset', () => {
      table.clearHeaderFilter();
      safe(set('Filter', ''));
      safe(set('ChartFilter', ''));
    });
    button('Export CSV', 'export', () => table.download('csv', 'inlay-production-worklist.csv', {}, 'active'));

    const cols = make('details', '', 'columns');
    cols.append(make('summary', 'Columns'));
    const menu = make('div', '', 'column-menu');
    cols.append(menu);
    toolbar.append(cols);
    $('content').append(toolbar);

    const mount = make('div');
    mount.id = 'grid';
    $('content').append(mount);

    const numeric = (title, field, editable = false) => ({
      title,
      field,
      sorter: 'number',
      hozAlign: 'right',
      minWidth: 95,
      bottomCalc: 'sum',
      bottomCalcFormatter: cell => fmt(cell.getValue()),
      formatter: cell => fmt(cell.getValue()),
      ...(editable ? {
        editor: 'number',
        editorParams: { min: 0, step: 1 },
        validator: ['required', 'integer', 'min:0', (_cell, value) => Number.isSafeInteger(Number(value))],
        cssClass: 'editable',
      } : {}),
    });
    const statusClass = value => value === 'At risk' ? 'risk' : value === 'Complete' ? 'complete' : 'running';

    table = new globalThis.Tabulator(mount, {
      index: 'key',
      data: [],
      height: '100%',
      layout: 'fitColumns',
      placeholder: 'No jobs match the current filters.',
      movableColumns: true,
      selectableRows: 1,
      selectableRowsPersistence: true,
      groupBy: 'department',
      groupStartOpen: true,
      groupToggleElement: 'header',
      columnCalcs: 'both',
      groupClosedShowCalcs: true,
      validationMode: 'blocking',
      editTriggerEvent: 'dblclick',
      downloadRowRange: 'active',
      groupHeader: (value, count, data) => {
        const t = totals(data);
        const e = make('span', `${value} `);
        e.append(make('span', `${count} jobs · ${fmt(t.completed)} / ${fmt(t.planned)} kg`, 'group-summary'));
        return e;
      },
      columnDefaults: {
        headerSort: true,
        resizable: true,
        headerFilter: 'input',
        headerFilterPlaceholder: 'Filter…',
        minWidth: 95,
      },
      columns: [
        { title: 'Job', field: 'key', frozen: true, width: 125, bottomCalc: values => `${values.length} jobs` },
        { title: 'Department', field: 'department', minWidth: 110 },
        { title: 'Shift', field: 'shift', width: 85, visible: false },
        { title: 'Line', field: 'line', width: 95, visible: false },
        { title: 'Product', field: 'product', minWidth: 125 },
        {
          title: 'Status',
          field: 'status',
          minWidth: 95,
          formatter: cell => make('span', cell.getValue(), 'status-pill ' + statusClass(cell.getValue())),
        },
        numeric('Plan (kg)', 'planned'),
        numeric('Completed', 'completed', true),
        numeric('Scrap (kg)', 'scrap'),
        {
          title: 'To plan',
          field: 'attainment',
          sorter: 'number',
          hozAlign: 'right',
          width: 85,
          headerFilter: false,
          formatter: cell => `${cell.getValue()}%`,
          bottomCalc: (values, data) => {
            const t = totals(data);
            return t.planned ? Math.round(t.completed / t.planned * 100) : 0;
          },
          bottomCalcFormatter: cell => `${cell.getValue()}%`,
        },
      ],
    });

    function walkGroups(open) {
      // Changing visibility regenerates GroupComponents. Resolve each path afresh.
      const paths = [];
      const collect = (groups, parent = []) => groups.forEach(g => {
        const path = [...parent, g.getKey()];
        paths.push(path);
        collect(g.getSubGroups() || [], path);
      });
      collect(table.getGroups());
      paths.sort((a, b) => open ? a.length - b.length : b.length - a.length);
      for (const path of paths) {
        let groups = table.getGroups(), group;
        for (const key of path) {
          group = groups.find(g => g.getKey() === key);
          if (!group) break;
          groups = group.getSubGroups() || [];
        }
        if (group) {
          if (open) group.show();
          else group.hide();
        }
      }
    }

    select.onchange = () => table.setGroupBy(select.value ? select.value.split(',') : false);
    keyPublisher = createStatePublisher({
      write: keys => set('VisibleKeys', keys),
      read: async () => (await view.read('curDataRow')).VisibleKeys,
      onError: e => show('Graph sync needs retry: ' + e.message),
    });
    button('Retry graph sync', 'retry-sync', () => publishActive());
    $('retry-sync').hidden = true;

    function publishActive() {
      if (!ready || disposed) return;
      const rows = table.getData('active'), t = totals(rows);
      metrics.replaceChildren();
      const cards = [
        ['Visible jobs', t.count],
        ['Planned kg', fmt(t.planned)],
        ['Completed kg', fmt(t.completed)],
        ['Scrap kg', fmt(t.scrap)],
      ];
      for (const [name, value] of cards) {
        const card = make('div');
        card.append(make('small', name), make('strong', String(value)));
        metrics.append(card);
      }
      const keys = JSON.stringify(rows.map(r => r.key).sort());
      keyPublisher.publish(keys).then(() => {
        if (!disposed) $('retry-sync').hidden = !keyPublisher.state.reconcile;
      });
      show(`${rows.length} of ${table.getDataCount()} sample jobs · totals include filtered rows, even when groups are collapsed`);
    }

    table.on('tableBuilt', () => {
      ready = true;
      for (const column of table.getColumns()) {
        const def = column.getDefinition();
        if (def.field === 'key') continue;
        const l = make('label'), c = make('input');
        c.type = 'checkbox';
        c.checked = column.isVisible();
        c.onchange = () => column.toggle();
        l.append(c, document.createTextNode(def.title));
        menu.append(l);
      }
      refresh();
    });
    // Tabulator emits dataFiltered before replacing its active-row array.
    // Read active rows after the synchronous filter/render pipeline completes.
    let publishPending = false;
    const schedulePublish = () => {
      if (publishPending) return;
      publishPending = true;
      queueMicrotask(() => {
        publishPending = false;
        publishActive();
      });
    };
    table.on('dataFiltered', schedulePublish);
    table.on('dataProcessed', schedulePublish);
    table.on('dataChanged', schedulePublish);
    table.on('rowSelected', row => {
      if (!syncSelection) safe(set('Selected', row.getData().key));
    });
    table.on('validationFailed', () => show('Completed must be a nonnegative whole number represented exactly by JavaScript.'));
    table.on('cellEdited', async cell => {
      const key = cell.getRow().getData().key, value = cell.getValue();
      try {
        await epicor.services.get('MetaFxEventManagementService')
          .call('executeEvent', quantitySaveEvent(key, value, config.dataView || 'HybridState'));
        if (disposed) return;
        await refresh();
        show(key + ' completed: ' + value + ' kg');
      } catch (error) {
        if (!disposed) {
          itemsJSON = '';
          await refresh();
          show('Save was not confirmed: ' + error.message);
        }
      }
    });
  }

  let lastFilter = '';
  async function refresh() {
    const current = ++sequence;
    try {
      const row = await view.read('curDataRow');
      if (current !== sequence || disposed) return;
      nativeRow = row;
      const items = normalized(JSON.parse(row.Items || '[]'));
      if (config.role === 'grid') {
        if (!ready) return;
        if (itemsJSON !== row.Items) {
          itemsJSON = row.Items;
          await table.replaceData(items);
          if (current !== sequence || disposed) return;
        }
        const filterKey = JSON.stringify([row.Filter, row.ChartFilter]);
        if (filterKey !== lastFilter) {
          lastFilter = filterKey;
          table.setFilter(data => {
            const query = String(nativeRow.Filter || '').toLowerCase();
            const fields = [data.key, data.department, data.shift, data.line, data.product, data.status];
            return (!query || fields.some(v => String(v).toLowerCase().includes(query))) &&
              (!nativeRow.ChartFilter || data.department === nativeRow.ChartFilter);
          });
        }
        const selected = table.getSelectedData()[0]?.key;
        if (selected !== row.Selected) {
          syncSelection = true;
          try {
            table.deselectRow();
            if (row.Selected && table.getRow(row.Selected)) table.selectRow(row.Selected);
          } finally {
            syncSelection = false;
          }
        }
      } else {
        const keys = row.VisibleKeys ? new Set(JSON.parse(row.VisibleKeys)) : null;
        const active = keys ? items.filter(x => keys.has(x.key)) : items;
        renderChart(active, items.find(x => x.key === row.Selected), row.ChartFilter);
      }
    } catch (e) {
      if (current === sequence) show(e.message);
    }
  }

  function renderChart(rows, selected, filter) {
    const target = $('content');
    target.replaceChildren();
    const t = totals(rows);
    const hero = make('div', '', 'chart-hero');
    hero.append(make('strong', fmt(t.completed)), make('span', 'kg completed'));
    target.append(hero);

    const legend = make('div', '', 'legend');
    legend.append(make('span', 'Completed', 'actual-key'), make('span', 'Plan', 'plan-key'));
    target.append(legend);

    const groups = buckets(rows);
    const maximum = Math.max(1, ...groups.map(g => Math.max(g.planned, g.completed)));
    for (const g of groups) {
      const button = make('button', '', 'graph-bar');
      button.setAttribute('aria-label', `Filter ${g.label}`);
      button.setAttribute('aria-pressed', String(filter === g.label));
      button.onclick = () => safe(set('ChartFilter', filter === g.label ? '' : g.label));
      const labels = make('div', '', 'bar-label');
      labels.append(make('strong', g.label), make('span', `${g.count} jobs`));
      const plot = make('div', '', 'plot'), plan = make('span', '', 'plan'), actual = make('span', '', 'actual');
      plan.style.width = `${g.planned / maximum * 100}%`;
      actual.style.width = `${g.completed / maximum * 100}%`;
      plot.append(plan, actual);
      button.append(labels, plot, make('small', `${fmt(g.completed)} / ${fmt(g.planned)} kg`));
      target.append(button);
    }
    if (!rows.length) target.append(make('p', 'No jobs match the current filters.', 'empty'));
    if (filter) {
      const clear = make('button', 'Clear chart filter', 'clear-chart');
      clear.onclick = () => safe(set('ChartFilter', ''));
      target.append(clear);
    }

    const detail = make('section', '', 'selection');
    detail.append(make('small', 'SELECTED JOB'));
    if (selected) {
      detail.append(make('h2', selected.key), make('p', `${selected.product} · ${selected.line}`));
      const fields = [
        ['Department', selected.department],
        ['Shift', selected.shift],
        ['Completed', `${fmt(selected.completed)} kg`],
        ['To plan', `${selected.attainment}%`],
      ];
      for (const [k, v] of fields) {
        const d = make('div', '', 'detail');
        d.append(make('span', k), make('strong', v));
        detail.append(d);
      }
      if (!rows.some(r => r.key === selected.key)) {
        detail.append(make('p', 'Selected job is outside the current filter.', 'muted'));
      }
    } else {
      detail.append(make('p', 'Select a grid row to inspect it.'));
    }
    target.append(detail);
    show(`${rows.length} filtered sample jobs · graph and grid use the same native data`);
  }

  stop = await view.observe('onColumnChangeCompleted', [], refresh, e => show(e.message), { pick: ['column', 'value', 'oldValue'] });
  await refresh();
}

onPageExit(() => {
  disposed = true;
  sequence++;
  keyPublisher?.close();
  stop?.();
  table?.destroy();
});
start().catch(e => show(e.message));
