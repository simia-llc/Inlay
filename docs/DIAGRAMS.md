# Diagrams with Nexus

Nexus draws interactive diagrams of linked things: a bill of materials, a lot's path from receipt to shipment, orders and the jobs that make them, or the services a system depends on. It lays the cards out, routes the links, follows a path up and down, and exports pictures. It installs with Inlay as the shared provider `inlay-provider-nexus` (contract `inlay/nexus/1`), so your app carries only a small helper.

## Set up

1. Switch it on in `inlay-app.json`: `"nexus": true`.
2. Copy `sdk/helpers/nexus/inlay-nexus.js` from this repository into your app, and list it in `scripts` before your own script.
3. Give the diagram's element a definite height in CSS.

```json
{ "scripts": ["inlay-nexus.js", "app.js"], "nexus": true }
```

An app with a bundler can import `sdk/helpers/nexus/inlay-nexus.mjs` instead. The `.d.mts` files beside it are the full typed reference.

## Draw a diagram

```js
(async () => {
const nexus = await globalThis.InlayNexus.acquireNexus(inlay);

// The engine carries its stylesheet; add it to your page once.
const style = document.createElement('style');
style.textContent = nexus.engine.css;
document.head.append(style);

const diagram = nexus.create({ container: document.getElementById('map'), theme: 'dark', layout: 'hierarchical' });
diagram.on('nodeSelected', node => showDetails(node.id));

const card = (id, kind, title, subtitle) => ({ id, kind, title, subtitle, x: 0, y: 0, detail: '', status: 'recorded', facts: {} });
const link = (from, to, label) => ({ id: `${from}-${to}`, from, to, label, detail: '', status: 'recorded', facts: {} });
diagram.setData({
  nodes: [card('SO-1001', 'order', 'Order 1001', 'Acme Packaging'), card('J-2040', 'job', 'Job 2040', 'Cabinet, 40 each'), card('P-77', 'purchase', 'PO 77', 'Steel sheet')],
  edges: [link('P-77', 'J-2040', 'supplies'), link('J-2040', 'SO-1001', 'ships on')]
});

addEventListener('inlay:close', () => nexus.release(), { once: true });
})();
```

The scripts in `inlay-app.json` run as one ordinary function that is given `inlay`, so `await` needs an async function around it. Write `globalThis.InlayNexus`, which is found wherever your script runs, Home tiles included.

`acquireNexus(inlay, { alias = 'nexus', signal })` waits for Inlay itself. It fails with `RESOURCE_MISSING` when Nexus is not installed, `RESOURCE_DISABLED` when it is switched off, `PROVIDER_CONTRACT` when the contract differs and `CAPABILITY_UNAVAILABLE` outside Inlay. Show your app without the diagram then.

## The data

- **Cards** (`nodes`) need `id`, `kind`, `title`, `subtitle`, `x`, `y`, `detail`, `status` and `facts`. Give numbers for `x` and `y` even when a layout places the cards. `facts` holds text values only.
- **Links** (`edges`) need `id`, `from`, `to`, `label`, `detail`, `status` and `facts`.
- **`status`** says how sure a record is: `recorded`, `derived`, `inferred`, `reversed` or `unresolved`.
- **`groups`** (`{ id, title, parent }`) put cards in boxes; a card names its box with `group`.
- **IDs are shared** by cards, links and groups, so keep them distinct. Links that form a loop are fine. A link to a card that is not there, or a group inside itself, is refused.
- Optional on a card: `width`, `height`, `layer`, `locked`, `pinned`, `ports` and `style`. Optional on a link: `route` (`orthogonal`, `straight`, `curved`, `stepped`), `waypoints` and `style`.

## Layouts

`layout` in `create`, or `diagram.layout(mode, options)` later: `hierarchical`, `tree`, `radial`, `force`, `layered`, `swimlane`, `timeline`, `grid` or `manual` (your own `x` and `y`). `timeline` reads a date from the card's facts. Options are `direction` (`right`, `down`, `left`, `up`), `spacing` (pixels between cards; without it there is room for the widest link label), `ids` (only these cards), `incremental` (keep cards where they are unless they collide) and `iterations` (for `force`).

## The diagram

| Member | What it does |
|---|---|
| `setData(data)` | Replaces the diagram, lays it out and fits it. |
| `getData()` | A copy of the current data. |
| `update(draft => { … })` | Edits a copy and draws it, without a new layout. The function must be synchronous. |
| `select(id)`, `focus(id)`, `fit()`, `zoom(factor)` | Select, center, fit everything, or zoom. |
| `trace({ from, direction })` | Highlights what leads to a card (`backward`), what follows from it (`forward`) or both (`full`), and returns the IDs. |
| `layout(mode, options)` | Lays the cards out again. |
| `on(event, handler)` | `nodeSelected`, `edgeSelected`, `selectionChanged`, `change`, `connect` and `action`. Returns a function that stops listening. |
| `registerNodeType(kind, node => html)` | Your own card contents for one kind. |
| `registerAction(name, handler)`, `invoke(name, payload)` | Named actions your buttons can call. |
| `viewport()`, `restoreViewport(view)` | Save and restore the camera, for example around a refresh. |
| `exportSVG(options)`, `exportPNG(options)` | A picture of the whole diagram, or of the view with `{ scope: 'viewport' }`. PNG also takes `scale`. |
| `destroy()` | Closes this diagram. `nexus.release()` closes every diagram made through it. |

With `design: true` people can move cards and draw links. A moved card is in `getData()` and raises `change`. A drawn link is only a request: your app decides whether to add it.

```js
diagram.on('connect', ({ from, to }) => diagram.update(draft => { draft.edges.push(link(from, to, 'new')); }));
```

## Questions about the data

`nexus.engine` also answers questions without drawing: `shortestPath`, `allSimplePaths`, `weightedPath`, `temporalPath`, `impact`, `commonAncestors`, `commonDescendants`, `cycles`, `connectedComponents`, `aggregate`, `filterGraph`, `clusterGraph` and `compareGraphs`. Each takes the graph from `getData()`.

```js
const path = nexus.engine.shortestPath(diagram.getData(), 'P-77', 'SO-1001', { direction: 'forward' });
// { nodes: ['P-77', 'J-2040', 'SO-1001'], edges: [...] }
```

## Keep it safe

- **Escape record text in your own card contents.** `registerNodeType` takes HTML: use `nexus.engine.escapeText(value)` for anything that came from data.
- **Cropping a picture does not remove data.** An SVG of the view can still hold text from outside it. Leave sensitive records out before you draw.
- **Ignore late answers.** When the user changes the question while a read is running, drop the old result instead of drawing it.
- **Open a hidden pane, then call `fit()`.** A diagram cannot measure itself while its element is hidden.
