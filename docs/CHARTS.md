# Charts

Inlay ships one chart library for every app: 53 kinds of chart, from a bar chart to a globe, built on Apache ECharts and installed as the shared provider `inlay-provider-charts` (contract `inlay/charts/1`). You describe a chart as plain data; the library draws it in the light or dark Kinetic theme. Every chart can be used from the keyboard, read by a screen reader, shown as a table and exported as PNG, CSV or JSON. All but the ones drawn with WebGL (the 3D kinds and `gpu: true`) also export as SVG.

## Set up

Switch charts on in `inlay-app.json`. There is nothing to copy into your app.

```json
{ "charts": true }
```

| Setting | What your app can draw |
|---|---|
| `"charts": true` | The standard profile: 41 kinds. |
| `"charts": { "profile": "maps" }` | Those, plus the four map kinds with US states and counties, the world, every country's states or provinces, and postal codes. |
| `"charts": { "profile": "3d" }` | The standard kinds, the map kinds with the US and world layers, and the eight 3D kinds. Needs WebGL. |

Declare a larger profile only in an app that draws those charts.

```js
(async () => {
await inlay.ready();
const charts = await inlay.client.charts.acquire();

const chart = charts.create(document.getElementById('chart'), {
  kind: 'bar', title: 'Shipments by week',
  data: [{ Week: 'W1', Shipped: 162, Late: 4 }, { Week: 'W2', Shipped: 171, Late: 9 }],
  x: { field: 'Week' }, series: ['Shipped', 'Late']
});

const stopTheme = inlay.theme?.subscribe?.(() => charts.refreshThemes());
addEventListener('inlay:close', () => { stopTheme?.(); chart.dispose(); charts.release(); }, { once: true });
})();
```

The scripts in `inlay-app.json` run as one ordinary function that is given `inlay`, so `await` needs an async function around it.

Give the chart's element a height in CSS. When charts are optional and not installed, `acquire` fails with `RESOURCE_MISSING`; show the app without them.

Types for every option are in `sdk/helpers/charts/`: point TypeScript at `inlay-charts.d.ts`, and a JSON editor at `chart-spec.schema.json`. An app that brings a bundler can import `acquireCharts` from `inlay-charts.mjs` there, which also follows theme changes for you.

## Every kind of chart

The second column names the keys a chart cannot do without, beside `kind` and `data`. Most name a column of your data; `x`, `y` and `z` are written `{ field: 'Week' }`, `layer` names a map and `plan` a floor plan you registered. With `drill`, bar, pie and donut take their categories from it.

### Everyday charts

| Kind | Needs | Good for |
|---|---|---|
| `line` | `x` | A value over time. |
| `area` | `x` | The same, filled; stacked for a mix. |
| `bar` | `x`, or `drill` | Comparing categories, upright or `horizontal`. |
| `scatter` | `x` | How two numbers relate. |
| `pie` | `value`, and `category` or `drill` | Shares of a whole. |
| `donut` | `value`, and `category` or `drill` | Shares, with room in the middle. |
| `funnel` | `category`, `value` | What is left after each stage. |
| `heatmap` | `x`, `y`, `value` | A value in every cell of a grid. |
| `gauge` | `value`: a number (no `data`), or a column with `category` for one per row | One number against its limits: dial, half dial, ring or linear, one per row if you like. |

### Numbers and quality

| Kind | Needs | Good for |
|---|---|---|
| `kpi` | `value` | One big number with its change, target, status and trend. |
| `bullet` | `category`, `value` | Actual against target, compactly. |
| `sparkline` | `value` | A tiny trend for a table cell. |
| `pareto` | `category`, `value` | The few causes behind most of the trouble. |
| `histogram` | `value` | How values are spread. |
| `boxplot` | `value`, or `group`, `min`, `q1`, `median`, `q3`, `max` | Median, quartiles and outliers per group, from raw rows or your own five numbers. |
| `violin` | `value` | The shape of each group's spread. |
| `ridgeline` | `value` | Spreads stacked, for example month by month. |
| `beeswarm` | `value` | Every single reading as a dot. |
| `control` | `value` | Control charts that flag the Western Electric rules. |
| `radar` | `category` | Several scores at once. |
| `parallel` | `dimensions` | Many measures per row, side by side. |
| `pictorial` | `x` | Bars made of small pictures. |

### Compare and rank

| Kind | Needs | Good for |
|---|---|---|
| `dumbbell` | `category`, `from`, `to` | Before and after, or plan and actual. |
| `slope` | `item`, `period`, `value` | Change between two periods. |
| `lollipop` | `category`, `value` | A ranking with less ink than bars. |
| `bump` | `item`, `period`, `value` | Rank over time. |
| `barrace` | `item`, `period`, `value` | A ranking that plays through time. |

### Time and flow

| Kind | Needs | Good for |
|---|---|---|
| `gantt` | `task`, `start`, `end` | A schedule with progress and dependencies. |
| `statetimeline` | `lane`, `start`, `end`, `state` | What each machine was doing, and when. |
| `timeline` | `date`, `label` | Events and periods on one line. |
| `calendar` | `date`, `value` | A value for every day. |
| `waterfall` | `category`, `value` | How one total became another. |
| `stream` | `x`, `group`, `value` | A mix that changes over time. |
| `candlestick` | `x`, `open`, `close`, `low`, `high` | Price movement. |
| `sankey` | `source`, `target`, `value` | Where material or money goes. |

### Structure

| Kind | Needs | Good for |
|---|---|---|
| `treemap` | `value`, and `path` or `id` with `parent` | Parts of a whole, nested. |
| `sunburst` | `value`, and `path` or `id` with `parent` | The same, in rings. |
| `tree` | `id`, `parent` | A bill of materials or an organization. |
| `graph` | `source`, `target` | Things and the links between them. |
| `chord` | `source`, `target` | Traffic between a few places. |

For larger maps of linked records that people explore card by card, use [diagrams](DIAGRAMS.md).

### Maps

`tilemap` is in the standard profile. The others need `maps` or `3d`.

| Kind | Needs | Good for |
|---|---|---|
| `tilemap` | `region`, `value` | Every state or country the same size. |
| `map` | `layer`, `region`, `value` | Regions colored by a value. |
| `pointmap` | `layer`, and one of `zip`, `postal` with `country`, or `lat` with `lon` | Bubbles placed by ZIP code, postal code, or latitude and longitude. |
| `flowmap` | `layer`, `from`, `to` | Freight between places. |
| `floorplan` | `plan`, and `region` with `value`, or `x` with `y` for points | Your own plant or warehouse drawing, colored by a value. |

### 3D

These need the `3d` profile.

| Kind | Needs | Good for |
|---|---|---|
| `bar3d` | `x`, `y`, `value` | A value over two categories. |
| `scatter3d` | `x`, `y`, `z` | How three numbers relate. |
| `line3d` | `x`, `y`, `z` | A path through space. |
| `surface` | `x`, `y`, `value` | A response over two settings. |
| `globe` | `zip`, or `lat` with `lon`, for places; `from` with `to` for routes | Places and routes around the world. |
| `map3d` | `layer`, `region`, `value` | A map with height. |
| `layout3d` | `id`, `polygon`, `height` | Bays and floors as blocks. |
| `vectorfield` | `x`, `y`, `dx`, `dy` | Air or liquid flow. |

`scatter`, `line` and `graph` also take `gpu: true` in this profile, for very many points. To build your own 3D scene, use [3D views](3D-VIEWS.md).

## Everyday tasks

In these examples `charts` came from `inlay.client.charts.acquire()` and `el` is an element with a height.

### Rows from a query

Rows can be objects, or `{ columns, rows }`, which is lighter for large results:

```js
const data = { columns: ['Week', 'Shipped', 'Late'], rows: [['W1', 162, 4], ['W2', 171, 9]] };
charts.create(el, { kind: 'bar', title: 'Shipments by week', data, x: { field: 'Week' } });
```

Leave out `series` and every numeric column except `x` and `group` is plotted. For one series per value of a column, use `group`:

```js
const output = [{ Week: 'W1', Plant: 'North', Output: 420 }, { Week: 'W1', Plant: 'South', Output: 380 }, { Week: 'W2', Plant: 'North', Output: 455 }, { Week: 'W2', Plant: 'South', Output: 401 }];
charts.create(el, { kind: 'line', title: 'Output by plant', data: output, x: { field: 'Week' }, series: ['Output'], group: 'Plant' });
```

### Refresh, or stream readings in

```js
chart.setData(newRows);                             // same chart, new rows
chart.update({ ...spec, title: 'Last 90 days' });   // a changed chart
chart.append([reading], { keep: 300 });             // add rows, keep the newest 300
```

`append` works on line, area, bar, scatter, sparkline, KPI, gauge, heatmap and state timeline.

### Open a record when someone chooses a point

```js
chart.on('select', choice => { if (choice.row) openOrder(choice.row); });   // a click, or Enter from the keyboard
```

`choice.row` is your own row. It is `null` when the mark stands for several, such as a histogram bar or the "Other" slice.

### Filter several charts together

```js
const unlink = charts.link([byRegion, byMonth, orders], { field: 'Region' });
```

Choosing a region in one filters the others; Escape clears it. Add `mode: 'highlight'` to highlight instead.

### Drill down

```js
charts.create(el, { kind: 'bar', title: 'Sales', data: orderLines, drill: ['Region', 'State', 'Customer'], series: ['Sales'] });
```

Click or Enter opens a level and Backspace goes back. Works on bar, pie and donut.

### Mark a target, a range or an event

```js
annotations: [
  { type: 'line', value: 420, label: 'Target' },
  { type: 'band', from: 400, to: 450, label: 'Normal range' },
  { type: 'note', x: 'Wed', text: 'Die change' }
]
```

On line, area, bar and scatter.

### One small chart per plant

```js
facet: { field: 'Plant', columns: 2 }
```

The panels share one scale unless you add `sharedScale: false`. Works on line, area, bar, scatter, pie, donut and gauge.

### Show one number

```js
charts.create(el, { kind: 'kpi', title: 'On time', data: history, value: 'OnTime', target: 'Goal', trend: { x: 'Week' } });
charts.create(el, { kind: 'gauge', title: 'Line utilization', value: 72, label: 'Utilization %',
  bands: [{ to: 60, color: 'good' }, { to: 85, color: 'warning' }, { to: 100, color: 'critical' }] });
```

A KPI shows the last row.

### Put data on a map

```js
charts.create(el, { kind: 'map', title: 'Sales by state', layer: 'us-states', region: { field: 'State' }, value: 'Sales', data });
charts.create(el, { kind: 'pointmap', title: 'Stores', layer: 'us-states', zip: 'Zip', value: 'Sales', group: 'Type', label: 'Store', data });
charts.registerFloorPlan('order-desk.plant', svgText);
charts.create(el, { kind: 'floorplan', title: 'Output by bay', plan: 'order-desk.plant', region: { field: 'Bay' }, value: 'Output', data });
```

- **Layers:** `us-states`, `us-counties`, `world`, and in the `maps` profile `regions:<country>`, such as `regions:CA`. Register your own with `charts.registerMap(name, geojson)`; the name needs a dot.
- **Regions** match by code or name: `TN`, `47` and `Tennessee` are the same state. Give one row per region.
- **Rows that cannot be placed** are listed in `chart.unmatched`.
- **Floor plans** are your own SVG. An area is any shape with an `id`; its `<title>` is what people see and hear.

### Change shape with animation

```js
chart.update({ kind: 'pie', title: 'Sales by region', data, category: 'Region', value: 'Sales' }, { transition: 'morph' });
```

Bar, pie, donut, funnel, treemap, sunburst and lollipop turn into each other when they share categories. Motion follows the user's reduced-motion setting.

### Fit a tile, a wall screen or paper

```js
preset: 'compact'        // small tiles
preset: 'presentation'   // wall screens
preset: 'print'          // light theme, patterns, labels on, no animation
```

### Format numbers

```js
format: { number: { style: 'currency', currency: 'USD', maximumFractionDigits: 0 } }
y: { field: 'Weight', format: '{value} kg' }
labels: '{name}: {percent}'
```

Use `Intl` options or a text template. Templates can be saved with a chart; functions cannot.

### Export

```js
const png = await chart.export.png({ scale: 2 });
const csv = chart.export.csv();
await chart.download('png', 'shipments');
chart.showTable(true);                                                             // the data as a table
const svg = charts.renderSVG(spec, { width: 640, height: 300, theme: 'light' });   // no page needed; not for WebGL charts
```

### Use your own colors

Set the `--inlay-chart-*` CSS custom properties on the chart's element or above it; `charts.tokens` lists them. After changing them, call `charts.refreshThemes()`.

## Recipes

A recipe turns a few options into a finished chart:

```js
const spec = charts.template('top-n', { data: rows, category: 'Customer', value: 'Sales', n: 10, title: 'Top customers' });
charts.create(el, spec);
```

| Recipe | Options | Makes |
|---|---|---|
| `top-n` | `category`, `value`, `n`, `other` | The largest, first; the rest as "Other". |
| `actual-vs-target` | `x`, `actual`, `target` | Bars with a target line; one row alone becomes a bullet chart. |
| `trend-with-target` | `x`, `value`, `target` (a number, a column, or `{ low, high }`) | A line with its target, or with a line at each limit. |
| `mix-over-time` | `x`, `group`, `value`, `percent` | Stacked shares over time. |
| `pareto` | `category`, `value` | A Pareto chart. |
| `kpi-tile` | `value`, `label`, `previous`, `target`, `status`, `trend` | A KPI. |
| `spread-by-group` | `group`, `value` | Box plots from raw rows. |
| `variance-bridge` | `start`, `end`, `changes` | A waterfall from one total to another. |
| `schedule` | `task`, `start`, `end`, `group`, `status`, `id`, `dependsOn`, `progress`, `milestone`, `today` | A Gantt chart in lanes. |
| `sales-map` | `region`, `value`, `level` (`state`, `county` or `zip`), `scale` | A US map, with rows summed per region. |

`charts.templates` lists them with their options. Add your own with `charts.registerTemplate('order-desk.late-orders', { … })`.

## Save a chart

```js
const definition = charts.toDefinition(spec, { id: 'late-orders', source: { query: 'LateOrders' } });
// store the JSON; later, with fresh rows:
charts.create(el, charts.fromDefinition(definition, rows));
```

A definition is plain JSON without the data. `source` is yours: the library keeps it and never reads it.

## When a chart is refused

A mistake is never drawn as something else. The error has a `code` and a message that names the key:

| Code | Meaning |
|---|---|
| `CHART_SPEC` | A key or value the chart cannot use, for example `"drill" is not a property of a line chart`. |
| `CHART_KIND_UNAVAILABLE` | The kind needs another profile. |
| `CHART_3D_UNAVAILABLE` | The browser has no WebGL for a 3D chart. |
| `CHART_EXPORT` | The chart cannot be exported that way, for example a 3D chart as SVG. |
