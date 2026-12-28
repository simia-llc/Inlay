# Home tiles

An Inlay app can offer tiles for the Kinetic Home page: a number, a list, a chart, a mix of the three that adapts to the tile's size, or a view the app draws itself. An app can exist only to offer tiles; `examples/home-tiles` is one.

This page is for app developers. The [administrator guide](ADMIN-GUIDE.md) covers installing Home Tiles and who reaches it.

## How users get tiles

- Inlay's Home Tiles app (`inlay-home-tiles`) draws the tiles on Home. It ships with Inlay. Install it in each company that uses tiles: its two directives are company directives.
- **Who can use a tile:** whoever may open the app that offers it. That is decided by the app's menu items: the user must be able to open at least one of them, in folders they may open. A shortcut directly in the **All apps** folder does not count. An app with no other menu item is open to every signed-in user, whatever its access menu. There is no other setting.
- **Who places tiles:** users who may open Home Tiles add, move, resize and remove their own tiles with **Edit Home** on the Home page. Its list offers the tiles of every app they may use. Security managers can also place tiles for Kinetic security groups, either *fixed* (the user can move it, not remove it) or *default* (the user can remove it). A user without access to Home Tiles still sees tiles placed for their groups, from apps they may use.
- Inlay checks access again each time a tile is listed, placed or opened. Data is read with the user's own Kinetic session, so Kinetic security applies to every BAQ, Function and business object a tile reads.

## Declaring tiles

Tiles are a list under `inlay.tiles` in the package manifest. With the starter kit, put them in the `inlay` block of `inlay-app.json`. The package checks refuse an invalid tile with a message that names it and the field, and Applications checks again at install.

```json
{
  "id": "late-jobs",
  "title": "Late jobs",
  "description": "Released jobs past their due date",
  "size": { "width": 6, "height": 4, "minWidth": 3, "minHeight": 2 },
  "view": {
    "kind": "adaptive",
    "kpi": { "summary": "count", "caption": "jobs past their due date", "format": "integer" },
    "list": { "columns": [
      { "field": "JobHead_JobNum", "label": "Job" },
      { "field": "JobHead_PartNum", "label": "Part" },
      { "field": "JobHead_DueDate", "label": "Due", "format": "date" }
    ] }
  },
  "data": { "source": "query", "id": "LateJobs" },
  "refresh": { "mode": "interval", "seconds": 300 },
  "open": { "menuId": "JCGO3003", "value": { "field": "JobHead_JobNum" } }
}
```

| Field | Meaning |
| --- | --- |
| `id` | Required. Starts with a letter; letters, digits, `_` and `-`. Unique in the app, ignoring case. |
| `title` | Required. Shown on the tile and in the Edit Home list. |
| `description` | Optional. Shown in the Edit Home list. |
| `size` | Required. `width` and `height` in Home grid units, plus optional `minWidth`, `minHeight`, `maxWidth` and `maxHeight`. Each is a whole number from 1; widths are at most 12, the width of the grid. The default size must lie within the minimum and maximum. |
| `view` | Required. What the tile shows: `kpi`, `list`, `chart`, `adaptive` or `custom` (below). |
| `data` | Where the rows come from (below). Required except for a custom view. |
| `refresh` | When the tile reads its data (below). |
| `open` | Optional. Where a click goes (see "Open on a record"). Without it a click does nothing. |
| `content` | Values an administrator edits in the tile (see "Content"). |

Field names in a view are the names of the row's fields, such as a BAQ's `JobHead_JobNum`. A dotted path such as `Totals.Open` reads a nested value. Each name in a path starts with a letter or `_` and holds only letters, digits and `_`.

## Data

| `source` | Other fields | Reads |
| --- | --- | --- |
| `query` | `id`, `parameters` | One of the app's own queries, declared in `inlay.queries`. |
| `baq` | `id`, `parameters` | A BAQ by its ID. |
| `function` | `library`, `function`, `rows`, `parameters` | A Kinetic Function. The library must be published: Kinetic does not offer an unpublished one to a page. |
| `bo` | `service`, `method`, `rows`, `parameters` | A business object method, for example `Erp.BO.PartSvc`. |
| `content` | none | The tile's `content` values. |

- `parameters` is an object of names and values, passed to the query, Function or method.
- `rows` is the path to the list in the answer, for example `returnObj.Part`. A Function that answers with JSON text is read as that JSON. A single object counts as one row.
- For a Function of the app's own, give the library and Function names the app declares; Inlay finds the installed ones when the tile opens.
- A tile always works on a list of rows. With no rows, a list or chart says "No data." A number with `summary` `count` or `sum` shows 0, and one without a summary says "No data."

Prefer the app's own queries (`query`) to a BAQ by ID: they install and are checked with the app.

### Another query behind a tile

A security manager can put a BAQ, or another of the app's queries, behind an app tile for every user, in Home Tiles. Write tiles so this can work:

- The new query replaces the whole `data` declaration, so the tile's `parameters` are not passed to it.
- Inlay runs it once when it is saved, and refuses it unless it returns every field the tile's view shows. Fields used only by `open` are not checked, so a replacement that leaves out the record key opens nothing useful.
- On each read, the tile checks the first row for the fields its view needs and says which one is missing. An empty answer cannot show a missing field.
- A tile whose data source is `content`, or that has no `data`, cannot take another query.

## Refresh

| `mode` | When the tile reads |
| --- | --- |
| `load` | When Home opens. The default. |
| `interval` | When Home opens and then every `seconds` (whole seconds, from 1 to 2147483). |
| `manual` | Only when the user selects Refresh. |

An interval starts when the last read ends, and waits while the page is hidden. A user or administrator who places the tile can change its refresh.

## Views

### Numbers (`kpi`)

```json
{ "kind": "kpi", "value": "WeekdaysLeft", "caption": "weekdays left in the period", "format": "integer" }
```

- `value` names the field to show. Without `summary` the tile shows it from the first row.
- `summary` `count` shows how many rows there are (give no `value`). `summary` `sum` adds up `value` over all rows.
- `caption` is a line of text under the number. `format` is one of `text`, `integer`, `number`, `percent` or `date`. `percent` expects a fraction: `0.95` shows as 95%.
- `thresholds` marks the number as in warning or in alarm:

  ```json
  "thresholds": { "better": "higher", "warning": 0.95, "alarm": 0.9 }
  ```

  With `better` `higher`, a value at or below `warning` is a warning, and at or below `alarm` an alarm, so `alarm` must be at or below `warning`. With `lower`, the reverse. The state shows as an icon and the word Warning or Alarm under the number, never as a color alone.

### Lists (`list`)

```json
{ "kind": "list", "columns": [
  { "field": "OrderHed_OrderNum", "label": "Order" },
  { "field": "Customer_Name", "label": "Customer" },
  { "field": "OrderHed_OrderDate", "label": "Ordered", "format": "date" }
] }
```

- Each column names a `field`, with an optional `label` and `format`. A column without `label` is headed by its field name. `"label": ""` leaves its heading blank, and a list whose labels are all blank has no heading row.
- The list shows the rows that fit the tile and pages through the rest, with Previous, Next and a count such as "1-5 of 23".

### Charts (`chart`)

```json
{ "kind": "chart", "type": "bar", "label": "WeekStart", "labelFormat": "date", "value": "OpenValue", "summary": "sum", "format": "integer" }
```

- `type` is `bar` or `line`. For other kinds of chart, use a custom view with the shared charts provider.
- `label` names the field along the axis, and `labelFormat` how to show it. `value` names the field to plot, and `format` how to show it.
- Without `summary` the chart draws one point for each row. With `summary` `count` or `sum`, it draws one point for each label, counting the rows or adding up `value` for that label. With `count`, give no `value`; otherwise `value` is required.

### A number that grows into a chart and a list (`adaptive`)

```json
{
  "kind": "adaptive",
  "kpi": { "value": "Current_ThisWeek", "caption": "earned against clocked hours this week", "format": "percent",
           "thresholds": { "better": "higher", "warning": 0.85, "alarm": 0.7 } },
  "chart": { "type": "line", "label": "Weeks_WeekStart", "labelFormat": "date", "value": "Weeks_Efficiency", "format": "percent" },
  "list": { "columns": [{ "field": "Weeks_WeekStart", "label": "Week of", "format": "date" }] },
  "at": { "chart": { "width": 4, "height": 2 }, "list": { "width": 6, "height": 4 } }
}
```

- `kpi` is required. `chart` and `list` are optional. Each part has the fields of that view, without `kind`.
- The number always shows. The chart joins it once the tile is at least `at.chart` in size, and the list once it is at least `at.list`, in Home grid units (whole numbers from 1; widths at most 12). `at` may name only parts the view has. Without `at`, the chart joins from 4 by 2 and the list from 6 by 4. These are defaults, not limits.
- When a user makes the tile larger or smaller on Home, it shows the parts that fit.
- With no rows, an adaptive tile shows only its number, as a number tile does with no rows.

The pattern that works well for a list of exceptions: a `count` number with a caption, and a list of the rows that opens each record. The tile reads as a number when it is small and as a worklist when it is large.

## Open on a record

`open` takes one of two forms:

```json
"open": { "app": "order-desk", "parameters": { "order": { "field": "OrderHed_OrderNum" }, "mode": "view" } }
"open": { "menuId": "OMGO3002", "value": { "field": "OrderHed_OrderNum" } }
```

- **`app`** opens the first menu item of that Inlay app that the user may open. `parameters` reach the app through `inlay.application.launch()`, with `from` set to `tile`. Parameter names start with a letter and use letters, digits, `_` and `-`.
- **`menuId`** opens that Kinetic menu item. `value` is passed as the screen's main key, the way Kinetic opens a screen on a record from another screen. What the screen does with it is up to the screen.
- A value is a constant (text, a number, true or false) or `{ "field": "<column>" }`.

### Per-row values

`{ "field" }` is allowed only on a tile that shows a list: a `list` tile, or an `adaptive` tile with a `list` part. Each row then opens its own record. A KPI or chart tile takes constants only.

- A click anywhere on a row opens it, and so does the button in the row's first cell, which Enter or Space presses.
- The list is one Tab stop. The Up and Down arrows, Home and End move between rows, and Tab again leaves the list.
- On a `list` tile the rest of the tile opens nothing.
- On an `adaptive` tile the number is a button at every size. It opens the same target without a record: per-row values are left out. The chart opens nothing.
- A parameter is left out when its column is missing in the clicked row, is null, or is not text, a number, or true or false; the app then opens without it. Empty text, zero and false are passed as they are.
- While the keyboard is on a row, a refresh waits until focus leaves the list.

A tile that opens as a whole is announced as a button named by what it shows, and Enter or Space opens it.

### A menu item for each row

`menuId` can also be `{ "field" }`, for a list that mixes records opened by different screens, such as quotes and orders:

```json
"open": { "menuId": { "field": "Mine_MenuID" }, "value": { "field": "Mine_Num" } }
```

Each row opens the menu item its column names, and Kinetic applies the menu's security when it launches. A row whose column is blank, or is not a menu ID (letters, digits, `_`, `.` and `-`), shows as plain text, not a button. On an `adaptive` tile the number then opens nothing, because there is no menu item without a row.

### Parameters for an app

A tile hands an app's parameters over in the browser tab's session storage, bound to the app, the menu item that opens it and a one-time token. The app takes them only from the launch that carries that token. If the browser blocks session storage, a tile with parameters says so and does not open; one without parameters opens as usual.

## Content

`content` declares values that a security manager enters on Home. With `"data": { "source": "content" }` the tile shows those values instead of a query's rows. Use it for notices, links, targets and similar values that change by hand.

```json
{
  "id": "notice-board",
  "title": "Notice board",
  "size": { "width": 4, "height": 3, "minWidth": 2, "minHeight": 2 },
  "content": { "fields": {
    "notices": { "type": "messages", "label": "Notices" },
    "links": { "type": "links", "label": "Links" }
  } },
  "data": { "source": "content" },
  "view": { "kind": "list", "columns": [{ "field": "notices", "label": "" }, { "field": "links", "label": "" }] }
}
```

- Field names start with a letter and use letters, digits, `_` and `-`. Each field has a `type` and a `label`. Types: `number`, `text`, `date` (year-month-day), `messages` (a list of lines) and `links` (a list of `{ label, menuId }` or `{ label, url }` with an `https` address).
- The content becomes one row, with a field for each content field, so a `kpi` can show a `number` field and a list can show the others.
- A list column shows messages one per line and links as buttons.
- Security managers see Edit on the tile. Inlay checks every value against its type before it stores it. Only a security manager can change the values, and a save made from an older read is refused.
- A content list with nothing entered in the fields it shows says an administrator can add it.

## Custom views

A custom view draws the tile itself:

```json
"view": { "kind": "custom", "module": "tiles/status-board.js" }
```

The module is a file in the package, directly in `tiles/`: a name that starts with a letter or digit, uses letters, digits, `.`, `_` and `-`, and ends in `.js`. With the starter kit, list it in `assets` in `inlay-app.json`. It is a classic script, not an ES module: the Home page's content security policy blocks module addresses.

The view runs in a frame in the Home page's origin, under the browser's same-origin rules and the Home page's content security policy. Inlay adds no other sandbox: treat a tile view as trusted code, like the rest of the app. Read data through `api.read`, which calls the Kinetic server with the user's session.

```js
InlayTiles.register({
  mount(element, api) {
    const total = element.appendChild(document.createElement('p'));
    return {
      update(rows) { total.textContent = api.format(rows.length, 'integer') + ' open'; },
      destroy() { total.remove(); }
    };
  }
});
```

- `mount(element, api)` runs once for each instance of the view, with the element to draw in. It returns `update` and `destroy`. A tile can close its view and mount a new one, for example after a company switch or after its content is edited.
- `update(rows)` runs after each read of the tile's `data` and after a resize. A custom view may have no `data`, and then reads what it needs itself.
- `destroy()` runs when Inlay closes that instance. Stop timers and listeners there. It is not called when the browser removes the frame or closes the page.

The `api`:

| Member | What it is |
| --- | --- |
| `tile` | `{ app, id, title }` |
| `theme` | `light` or `dark`, as Kinetic showed when the tile started. The CSS variables `--ink`, `--muted`, `--line`, `--surface` and `--mark` use the same theme. A running tile does not follow a later theme change. |
| `context` | `{ company, site, user, language }` |
| `format(value, kind)` | Text for a value in the user's language, with the same kinds as `format`. |
| `read(data, parameters)` | Reads rows from a `data` source and returns a list of rows. `parameters` are added to the source's own. Unlike a tile's own `data`, a `function` source here is called by the names you give: use the installed library and Function names. |
| `refresh()` | Reads the tile's data again, then calls `update`. |
| `open(target)` | Opens a record for the item the user picked (below). |
| `providers` | The view's shared providers (below). |

### Opening from a custom view

- `open()` opens the tile's own `open` target, as a click on the tile does.
- `open({ value })` opens the tile's Kinetic menu item on that record. It throws on a tile that opens an app, and does nothing on a tile with no menu item to open.
- `open({ parameters })` opens the tile's app with those parameters added to its own. It throws on a tile that does not open an app.
- Values are text, a number, or true or false.
- `open({ menuId, value })` opens that Kinetic menu item, with an optional value. It needs no `open` on the tile. Kinetic applies the menu's security when it launches.
- An unknown field or an invalid value throws, so the view finds its mistake.

Make the item a `button`, so the keyboard reaches it. A click on a button, link or field inside the view does not open the tile's own target. If the view calls `open` from a click on another element, also call `event.preventDefault()`: otherwise a tile with its own `open` also opens as a whole.

### Providers in a custom view

`providers` lists names from the app's own `providers` declaration, for example `"providers": ["charts"]` or `["three"]`. Each must be a shared provider package; an app's own local provider cannot be used in a tile.

```json
"view": { "kind": "custom", "module": "tiles/shipment-globe.js", "providers": ["three"] }
```

Each view gets its own instance as `api.providers.<name>`, closed with the view. Inlay checks the installed provider against the app's declaration before it sends the provider's script. A provider in a tile cannot read its own other files, so the charts provider draws its standard chart kinds there, but not maps.

## Building and trying tiles

- `examples/home-tiles` builds an app that only offers tiles: a chart, a number, a list, a content tile, an adaptive tile, two custom views, and a tile whose BAQ does not exist, to show how a tile reports an error. Build it with `node examples/home-tiles/build.mjs` ([Build](BUILD.md)).
- The sample installs no queries of its own. Its tiles read the BAQs `zmenu` and `zMenuIDsVisible` by ID and use their field names (such as `Menu_Module`, `Menu_MenuID`, `Menu_MenuDesc`, `Menu_OptionType`, `MenuIDsVisibleToCompanyFunc_MenuID`, `MenuIDsVisibleToCompanyFunc_MenuDesc`). If your system has no BAQs by those names, change the sample's `data` and fields to queries you have. Its charts view needs the shared charts provider.
- Install the package in Applications as any app. Its tiles are offered in **Edit Home** to users who may open both Home Tiles and the app.
- A tile with an error says what went wrong, in the tile. The rest of the Home page is not affected.

## Limits

- The Home grid is 12 units wide, so no size or `at` width can exceed 12. A refresh interval is at most 2147483 seconds, the longest delay a browser timer holds.
- When the company, site or session changes, a tile checks access and reads again. A `manual` tile clears what it shows and waits for Refresh. In a company without Inlay a tile says it is not available there. Home does not always fetch its page again on a switch, so tiles can appear in the new company only after a reload.
- A tile sends the user's session token as the Kinetic client does. Epicor does not document that route or the Home page's channel messages; check tiles on each new Kinetic release.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
