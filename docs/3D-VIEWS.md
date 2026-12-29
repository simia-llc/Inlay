# 3D views with three.js

Inlay ships three.js as the shared provider `inlay-provider-three` (contract `inlay/three/1`), so an app can show a rack, a floor, an assembly or a network in 3D without carrying a 3D engine. The provider adds what three.js leaves to you: light and dark colors that match Kinetic, framing, picking, tooltips, labels, keyboard use, a text fallback and careful use of the browser's graphics contexts.

## Set up

1. Switch it on in `inlay-app.json`: `"three": true`.
2. Copy `sdk/helpers/three/inlay-three.js` from this repository into your app, and list it in `scripts` before your own script.
3. Give the view's element a height in CSS (without one it takes 360 pixels).

```json
{ "scripts": ["inlay-three.js", "app.js"], "three": true }
```

An app with a bundler can import `sdk/helpers/three/inlay-three.mjs` instead. The `.d.ts` and `.d.mts` files beside it hold the types.

## A first view

```js
(async () => {
const three = await globalThis.InlayThree.acquireThree(inlay);
const view = three.create(document.getElementById('stage'), { title: 'Pallets', ground: true });
view.instances({
  shape: 'rounded-box',
  items: pallets.map(p => ({ position: [p.x, 0.5, p.z], color: p.late ? 'critical' : 'good', data: p })),
  tooltip: pick => ({ title: pick.data.name, rows: [['Weight', pick.data.weight]] })
});
view.on('select', pick => showDetails(pick?.data ?? null));
addEventListener('inlay:close', () => three.release(), { once: true });
})();
```

The scripts in `inlay-app.json` run as one ordinary function that is given `inlay`, so `await` needs an async function around it. Write `globalThis.InlayThree`, which is found wherever your script runs, Home tiles included.

Every call below is part of the contract `inlay/three/1`. New members may be added; existing ones keep their meaning.

## The leased api (`three`)

`acquireThree(inlay, { alias = 'three', signal })` returns it. It rejects with Inlay's codes: `RESOURCE_MISSING` when the provider is not installed, `PROVIDER_CONTRACT` on a contract mismatch, `CAPABILITY_UNAVAILABLE` outside Inlay.

| Member | What |
|---|---|
| `contract`, `version`, `engine` | `'inlay/three/1'`, the provider revision, `{ name: 'three.js', version: '0.187.0', revision: '187', … }` |
| `create(element, options)` | A view drawing in `element` (below). |
| `webgl()` | `{ available, reason }`, plus `version`, `maxTextureSize` and `renderer` when available. three.js needs WebGL 2. A yes is remembered for the page; a no is asked again next time, since it can come from a device that is resetting. While views made with `sleep: false` hold every place in the budget, the answer is no with a reason saying so, as a new ordinary view would find. |
| `layout.tree(root, options)` | Tree layout (below). |
| `layout.graph(nodes, links, options)` | Graph layout (below). |
| `palette(mode)` | `{ series, status, sequential, surface, text, muted, grid, axis }` for `'light'` or `'dark'`. |
| `THREE` | The three.js namespace. Objects added to a view must be made with this one. |
| `addons` | `OrbitControls`, `RoundedBoxGeometry`, `LineSegments2`, `LineSegmentsGeometry`, `LineMaterial`, `mergeGeometries`, `mergeVertices`. |
| `dispose(object)` | Frees an object's geometries, materials and textures (for objects the app removed itself), each once, and its skinned meshes' bone textures, except for a skeleton a mesh still shown in one of the provider's views uses. Every dispose listener is called even if one throws; the first error is thrown after. |
| `tokens` | The CSS tokens a view reads (the `--inlay-chart-*` tokens). |
| `fallbackHeight` | The height (px) a view takes when its element has none: 360. |
| `refreshThemes()` | Re-reads the theme of every view. The helper calls it when Inlay's theme changes. |
| `count` | Live views. |
| `contexts` | The WebGL contexts the page's 3D views share: `budget` (settable, a whole number from 1; default 12), `awake`, `views`. See "Many views on one page" below. |
| `release()` | Ends the lease; every view made through it is disposed, even while another lease of the same app keeps the provider loaded. `create()` on a released lease throws `HOST_CLOSED`. |
| `descriptor` | The provider descriptor Inlay leased (from `acquireThree`; read only). |

## View options

`three.create(element, options)`. An unknown option throws `THREE_OPTIONS` naming the valid ones.

| Option | Default | What |
|---|---|---|
| `title` | none | The accessible name, also shown in the fallback. |
| `description` | counts the items | Text, or a function `view => text`, for screen readers and the fallback. |
| `theme` | `'auto'` | `'auto'`, `'light'`, `'dark'` or `{ mode, tokens: { accent: '#…' } }`. Token colors are resolved where the view sits, like the page's own tokens (any CSS color, `var()` included); a color token the browser does not take as a color is left out and the stock color shows. |
| `background` | `'transparent'` | `'transparent'` (the app's own surface shows), `'surface'` or any CSS color; a color's own opacity is kept (`'rgb(255 0 0 / 25%)'` lets the page show through). |
| `camera` | frames the content | `{ position: [x, y, z], target: [x, y, z], fov: 45 }`. With a position, the view does not frame the content by itself. |
| `fit` | `true` | The view frames its content as it changes until the user moves the camera or the app calls `fit()` or `focus()`. `false` turns that off from the start. |
| `controls` | all on but `autoRotate` | Reduced motion also turns off `damping` and `autoRotate`. `{ enabled, rotate, pan, zoom, damping, autoRotate, autoRotateSpeed, zoomToCursor, minDistance, maxDistance, minPolarAngle, maxPolarAngle, minAzimuthAngle, maxAzimuthAngle }`. |
| `ground` | off | `true` or `{ size, divisions, y, center }`: a grid under the content in the theme's grid colors, sized to the content. Its default spacing is a round number (1, 2 or 5 times a power of ten) giving about 20 cells across, so it looks alike in any units; `divisions` overrides it. |
| `lights` | `true` | The original studio rig. Use `false` to light the scene yourself or `'sculpted'` for stronger top and side contrast, and a cool bounce and fill. Same three lights, instance finish and shadow policy; instance material settings still apply as given. In TypeScript, `'sculpted'` is typed on `SculptedViewOptions` and `SculptedThree` (`(three as SculptedThree).create(el, { lights: 'sculpted' })`); `ViewOptions` and `Three` are unchanged. |
| `shadows` | `false` | `true` turns on soft shadow maps (set `castShadow` and `receiveShadow` on what should take part). The shadow area follows the content's size and place, and with `ground` on, the ground catches the shadows. |
| `antialias` | `true` | |
| `motion` | `'auto'` | `'auto'` follows the user's reduced-motion setting and `[data-inlay-reduced-motion="true"]` on any ancestor, including the host of a shadow root the view is in; `'reduce'` or `'full'` force it. |
| `tooltip` | the item's name | `pick => text \| { title, rows: [[label, value, color?]] } \| null` (a row's color takes anything `color()` takes, `'warning'` included), or `false` for no visual tooltips at all (a group's or object's own tooltip included; keyboard announcements still name the item). |
| `highlight` | `true` | Outline the hovered, focused and selected item in the accent color. |
| `keyboard` | `true` | The view's `element` takes focus (Tab, or `view.element.focus()`) and the keys: `]` and `[` step through items, Enter selects, Escape clears. `false` takes the view out of the tab order and leaves out the key help (the on-screen hint and the screen-reader description of the keys). |
| `fallback` | title and description | `{ image: url, text, render: (container, view) => {} }`, shown when WebGL is not available. |
| `sleep` | `'auto'` | When the view gives its WebGL context back: `'auto'` only when the page has more views than the budget, `'offscreen'` whenever it is off screen, `false` never (it then keeps a context ahead of every other view). |

## View members

| Member | What |
|---|---|
| `instances({ shape, items, material, pickable, tooltip, name, castShadow, receiveShadow })` | Many items in one draw call. `shape`: `'box'`, `'rounded-box'`, `'soft-box'` (unit box with a wider 0.16 corner radius and two bevel segments), `'sphere'`, `'cylinder'`, `'cone'`, `'octahedron'` or a `THREE.BufferGeometry` (unit size). Each item: `{ position: [x, y, z], scale: n \| [x, y, z], rotation: [x, y, z] (radians), color, data, visible }`. Returns a group: `update(items)`, `set(index, item)`, `item(index)`, `items`, `count`, `mesh`, `visible`, `remove()`. `set` replaces the whole item, so to change one field pass `{ ...group.item(index), visible: false }`; `item(index)` returns the item object last given. `visible` can be set to hide or show the whole group. |
| `links(segments, { color, width, opacity, dashed, name })` | Line segments, `[[from, to], …]` or `[{ from, to, color }, …]`; `width` in pixels (default 1.5). Returns `update(segments)`, `count`, `object`, `remove()`, `recolor()` (rebuild colors from the theme) and `resolution(width, height)` (the pixel size line widths are measured against); the view calls the last two itself on theme changes and resizes. After the view is disposed, `update`, `recolor` and `resolution` throw `HOST_CLOSED`; `remove()` may be called any number of times and does nothing more. |
| `label(text, at, { priority, lift, tone, className, plate })` | Text at `[x, y, z]`, an object, or `{ group, index }` of this view (another view's group, or a removed one, throws `THREE_OPTIONS`). `plate: true` (optional) adds a larger bordered nameplate, avoids clipping at a view edge and avoids the projected bounds of other plate-labeled instances. For `{ group, index }` the plate first tries above the instance, then (with zero lift) beside and below. Beside means the side nearer the view edge first, then the other side. It hides if no position fits. Off by default. `lift` raises it in world units; `tone`: `'muted'` or `'strong'`. Overlapping labels: higher `priority` wins, then the nearer one. Returns `set(text)`, `move(at)`, `visible`, `tone`, `priority`, `element`, `remove()`; `tone` and `priority` can be changed later. `visible` is the app's own switch: a label also hides by itself while its anchor is hidden or its item or group is gone, without changing `visible`. |
| `add(object, { data, tooltip, pickable })` | Adds any `THREE.Object3D`. With `data`, `tooltip` or `pickable: true` it can be picked. |
| `remove(object, { dispose = true })` | Removes an object, or a group or link set given by its handle (the value `instances()` or `links()` returned), and frees it. `dispose: false` keeps the app's own objects for reuse; an instanced group or link set is always retired and freed, as `group.remove()` does. If freeing it throws, the object is still removed and the view still refreshes (a selection on it is cleared); the error is then thrown. |
| `changed()` | Tell the view that content moved, so bounds, framing and picking catch up: moved objects, edited vertex positions (plain or interleaved), the app's own instanced meshes and the current pose of skinned meshes. Bounds a geometry or skinned mesh already had when the view first saw it are the app's own and are kept until its positions change. Skinned (rigged, animated) models are supported at a basic level: one model in one view, posed by moving bones and then calling `changed()`. Handing a rig between views, or swapping its geometry, works, but its bounds may lag until the next `changed()` after the move; an app doing that can reset `boundingBox` and `boundingSphere` to `null` itself. |
| `fit(target, { padding = 1.15, animate = true, direction })` | Frames everything, an object, `{ group, index }`, a `THREE.Box3` or `[[min], [max]]`. Hidden parts do not count, and a hidden target (an item with `visible: false`, a hidden group, or an object under a hidden parent) frames nothing. `direction` `[x, y, z]` points from the target towards the camera (for example `[0, 0.3, 1]`: from the front, a little above); without it the camera keeps its current direction. Returns `false` when there is nothing to frame, otherwise `true`. |
| `focus(target, options)` | `fit` with more room around the target (padding 1.6). |
| `select(target)` | Selects in code (no event). `null` clears. A hidden item clears the selection; another view's group or an index outside the group throws `THREE_OPTIONS`. |
| `pick(x, y)` | What is under a point (pixels from the view's top left), or `null`. |
| `on(event, fn)` | Returns a function that unsubscribes. Events below. |
| `color(value)` | A `THREE.Color` for a CSS color, a series index (0 to 7), `'series-1'` to `'series-8'`, or a theme name: `accent`, `text`, `muted`, `grid`, `axis`, `surface`, `good`, `warning`, `serious`, `critical`, or `faded` (between the surface and muted text, for items pushed into the background). Item and link colors given by name follow theme changes. |
| `onFrame(fn)` | `fn(seconds since last frame, seconds)` on every frame while set; not called with reduced motion. The first value is the real elapsed time, so after a pause it can be large: clamp it if your animation moves by speed. Returns an unsubscribe function. |
| `invalidate()` | Draw again. The view draws only when something changed. |
| `describe(text?)` | Sets or re-reads the description; returns it. |
| `snapshot({ type, quality, background })` | A data URL of the view as it is now. `background` takes the same values as the view option, for this picture only. |
| `stats()` | `{ webgl, asleep, renderMs, fps, calls, triangles, lines, points, geometries, textures, objects, groups, items, labels, pixelRatio, size }`. |
| `refreshTheme()`, `resize()` | Re-read the theme; measure again. A view with `theme: 'auto'` follows the user's light or dark setting by itself. An app that switches its own theme (a `data-theme` attribute, a class, new token values) calls `refreshTheme()` after; inside Inlay the helper does this. |
| `dispose()` | Frees everything, gives the WebGL context back, removes the view's elements. If an app object throws while being freed (a geometry's `dispose` listener, say), the rest is still freed and the view is still closed; the first such error is then thrown. |
| `available` | `true` while the view shows 3D graphics: drawn live, or its last picture while asleep. `false` whenever it shows its fallback instead. |
| `asleep` | `true` while the view has given its WebGL context back (or is waiting for one). It then shows its last picture, or its fallback when it has none; `available` says which. |
| `scene`, `root`, `camera`, `renderer`, `controls`, `THREE` | Raw three.js. App content lives under `root`. |
| `theme`, `motion`, `title`, `description`, `selection`, `hovered`, `focused`, `groups`, `element` | Current state. `selection` is a pick without `how` (that is only on the `select` event). |

In TypeScript, `'soft-box'`, `plate` and `'orbit'` are typed apart: `const t = three as ExtendedThree;` then `t.create(...)` returns an `ExtendedView`, and `t.layout.tree` accepts `'orbit'`.

### What the view owns

The view owns the drawables it makes: an instanced group's `mesh`, a link set's `object`, label elements, the ground, lights and the camera rig. They are exposed for reading (a material setting, a shadow flag, a bounding box) and change only through their handle: `update`, `set`, `visible`, `recolor`, `resolution`, `remove`, and the view's own `changed`, `fit` and `dispose`. Moving them to another parent, transforming them, swapping their geometry or material, or disposing them directly is not supported: the view may replace or free them at any time, and what it does then is not part of `inlay/three/1`. To place a group or link set, give its items or segments the positions you want, or move the camera.

Everything the app makes itself (meshes, groups, its own instanced meshes, skinned models, shader materials) is the app's: it may arrange, transform and nest them freely under `root`, call `changed()` after moving them, and remove them with `remove()`.

### Events

| Event | Value |
|---|---|
| `select` | `{ data, object, group, index, point, how: 'pointer' \| 'keyboard' }`, or `null` when cleared, including when the selected item's group or object is removed from the view. An `update()` that empties or hides the selected slot clears the selection without an event. |
| `hover` | the pick under the pointer, or `null` |
| `theme` | the resolved theme `{ mode, surface, text, muted, grid, axis, accent, series, status, sequential, font }` |
| `motion` | `'reduce'` or `'full'` when the user's setting changes |
| `context` | `'lost'`, `'restored'`, `'unavailable'`, `'asleep'` (the view gave its context back) or `'awake'` (it took one again) |

## Many views on one page

Browsers keep only so many WebGL contexts alive for a page and its same-origin frames, and take the oldest back when one more is made: 16 in Chrome and Edge. A Kinetic Home page with many 3D tiles, each in its own frame, would lose tiles at random.

So views share a budget, `three.contexts.budget`, across the page and every same-origin frame on it (default 12: the browser's 16 less room for contexts this provider does not manage, such as Inlay Charts). When more views want a context than the budget allows, views give theirs back in this order: views off screen, the ones the user used least recently, the ones on show least recently. A view that gives its context back keeps its last picture on show (`asleep`) and takes a context again when it comes on screen with room in the budget, or when the user points at it or focuses it. Its content, camera and selection are kept; app changes made while it sleeps show when it wakes. `view.renderer` is `null` while asleep, so an app that uses the renderer directly reads it each time it needs it.

Room is made before anything takes a context (a view being created or waking, a snapshot of a sleeping view, `three.webgl()`), so many ordinary views created at once never make the browser take one back. Views made with `sleep: false` are never asked to give theirs back and may go past the budget; enough of them can still reach the browser's own limit. When they hold every place, an ordinary new view starts asleep with its fallback and waits for a place, a snapshot of a sleeping view throws `THREE_WEBGL`, and `three.webgl()` answers `available: false` with that reason. When a view is disposed or its frame unloads, a view waiting on show takes its place at once. A page that unloads for good (not kept in the back/forward cache) disposes its views, so a provider that outlives the frame keeps nothing of them; a frame its page removes without running any code is noticed within about 2 seconds while a view waits, as long as any waiting view's frame is still on the page.

If the view could not keep a picture when it gave its context back, it shows its fallback with a short note instead, and `available` is `false` until it wakes.

A view draws only when something changed (content, camera, theme, an `onFrame` callback, a camera move), so an idle page costs nothing. A lost context that does not come back within 2 seconds is given up, and the view tries to take a new one; if that fails (the device is still resetting), it tries again every 2 seconds while it is on show.

## Layouts

### `layout.tree(root, options)`

| Option | Default | What |
|---|---|---|
| `shape` | `'cone'` | `'cone'`: children on a ring below their parent, the ring sized to fit them. `'layered'`: a tidy top-down tree in the x/y plane. `'orbit'`: each depth gets a ring in x/z, descending by `levelGap` per ring. The radial step accommodates `nodeSize + gap` spacing, with sectors in child order clockwise from negative z seen from above. A closed branch occupies one slot; reopening redistributes the sectors. `extent` is the individual node radius as in `layered`. Try a camera direction of `[0, 1, 1]` and a shallow `levelGap`. |
| `children` | `node => node.children` | |
| `id` | `node => node.id` | |
| `collapsed` | none | `(node, id) => boolean`. A collapsed node keeps its place and hides its subtree. |
| `nodeSize`, `gap`, `levelGap` | 1, 0.6, 3 | Sizes in world units. |

Returns `{ nodes: [{ id, node, parentId, depth, x, y, z, extent, childCount, collapsed, cycle }], links: [{ from, to }], bounds: { min, max } }`. A node seen again on its own path is placed once with `cycle: true` and not expanded.

### `layout.graph(nodes, links, options)`

| Option | Default | What |
|---|---|---|
| `id`, `source`, `target` | `n.id`, `l.from`, `l.to` | |
| `layer` | none | `node => number`: holds the node at `y = -layer * layerGap`. |
| `iterations`, `spacing`, `layerGap`, `seed` | 300, 3, 4, 1 | The same input and seed give the same layout. |

Returns `{ nodes: [{ id, node, x, y, z }], links: [{ from, to, link }], bounds }`.

## Errors

| Code | When |
|---|---|
| `THREE_OPTIONS` | An option or argument the provider cannot use, an unknown color name included. The message names it and what is expected. |
| `THREE_WEBGL` | `snapshot()` without WebGL or while the graphics device is being reset. Everything else works without WebGL and shows the fallback. |
| `HOST_CLOSED` | The lease or the view has been released. |

An app's own callbacks (tooltips, the description function, `fallback.render`) that throw after a change has been made are reported to the page (`reportError`) instead of undoing or failing that change; on `create`, a description that throws fails the `create`.
