# Inlay contracts for agents

Paths are relative to the Inlay source. The human references are the [developer guide](../../../docs/DEVELOPER-GUIDE.md), the [SDK reference](../../../docs/SDK.md) and the [native host API](../../../docs/HOST-API.md); when this page and they differ, they win.

## Dependency boundary

- Call and Ferry are installed and released on their own. Inlay pins no version or commit of either; it checks the contracts it needs.
- Inlay gets the installed Ferry client from `FerryClient.Get` under `ferry/browser-client/1`. Its browser code contains no Ferry SDK.
- Inlay's own server protocol is separate from Ferry's: the `Execute` Function takes `iRequest` (Base64 JSON) and returns `oResponse` (Base64 JSON). Do not convert one into the other.
- Build targets are the keys of `native/build-targets.json`, one per supported Kinetic release. `scripts/build-native-lane.mjs` builds Inlay for one target and company.

## SDK surface

`src/inlay-sdk.mjs` defines it; `src/child-entry.mjs` installs it as `inlay`.

```text
inlay.ready() -> Promise<epicor bridge>          wait for this before any server call
inlay.epicor                                     the same bridge
inlay.application.bindings()                     installed components of the running version
inlay.application.configuration()                saved settings merged with region configuration
inlay.application.region()                       { id, widgetId, appId }
inlay.application.data.read() / .update(change)  saved settings and records, with a concurrency hash
inlay.application.queries.read(request, options) / .pages({ queryId, parameters, pageSize, signal })
inlay.application.state.read() / .write(state)   native document state; needs capabilities.nativeEditor.stateVersion === 1
inlay.licence.get({ refresh }) / .keys()         licence status for display; the app's stored keys for its own check
inlay.about.show(options)                        the shared About card (no declaration needed)
inlay.ferry                                      Ferry storage and transfer; returns { ok, value } or { ok: false, error }
inlay.client                                     shared providers (editor, accessibility, html, charts) and helpers
inlay.local                                      local bridge: hello, supports, call, subscribe (absent on old builds)
inlay.transport.get() / .configure(value)        transfer chunk preferences
inlay.diagnostics                                captureConsole, exportConsoleRecords, responses, forgetResponse, recoverResponse
inlay.lifecycle, navigation, commands, focus, preferences, drafts, theme   optional; check before use
```

The bridge (`src/epicor-client.mjs`):

```text
functions.call(library, functionId, parameters = {}, options = {})
bo.call(service, method, parameters = {}, options = {})
http.request(payload, options)
services.get(name) / dataViews.get(name) / transaction: call, callWithOptions, read, observe
events.on(event, onValue, onError) / events.broadcast(event, payload)
workflows.withNativeResultSlots(asyncRun)
```

- `options.native` goes to the native transport; `signal` and `timeoutMs` belong to the client request. Canceling stops the wait, not the server's work.
- Native methods return plain values or throw. Ferry returns `{ ok, value }` or `{ ok: false, error }`. Handle each form explicitly.
- Event observers take `options.pick`, a list of event fields to copy; never send live native objects between windows.

Package files are read-only and synchronous at `inlayHost.files`: `resolve`, `exists`, `stat`, `list`, `readBytes`, `readText`, `readJSON`, `dataURL`. Paths cannot leave the package; reading a file does not run it.

## Host services an app may call

Through `inlayHost.services.call(name, payload, options)`; prefer the SDK wrappers above where they exist. Source: `src/native-installed-launch.mjs`.

| Group | Services |
|---|---|
| App context and data | `app.catalog`, `app.data.read`, `app.data.update`, `app.data.inspect`, `app.data.reconcile`, `app.userstate` |
| Packaged queries and reports | `app.query.read`, `app.query.update`, `app.report.render` (the host binds the app and version) |
| License | `app.licence.status`, `app.licence.keys` (always the calling app's own) |
| Navigation | `app.launch { appId, configuration }`, `app.kinetic.open { menuId, ... }` |
| Diagnostics | `app.diagnostics.startup`, `app.diagnostics.responses`, `app.diagnostics.response.recover`, `app.diagnostics.response.forget` |
| Administration | `app.install`, `app.activate.preview` / `app.activate`, `app.inspect`, `app.repair.preview` / `app.repair`, `app.disable.preview` / `app.disable`, `app.delete.preview` / `app.delete`, `app.version.delete.preview` / `app.version.delete`, `app.menu.preview` / `app.menu.apply`, `app.job.status`, `app.jobs`, `app.job.recovery.preview` / `app.job.recover` |

- Administration services check the Security Manager flag on the server; exposing a route grants nothing.
- Each change previews a plan first. The plan carries `registryHash` and `planHash`; the apply call sends them back as `expectedHash` and `planHash` with the typed confirmation, and is refused if anything changed.
- Confirmation is the app ID, or for a delete that also removes saved data (`removeData: true`), the app ID followed by ` and its data`. Job recovery confirms with the job ID.
- Queued responses carry a `jobId`; follow it with `app.job.status`. Enable is activation of the active version; there is no separate enable service.
- License key management, the site loading-screen brand and registry repair are available only to Applications itself, never to an installed app.

## App package

Build with `packageAssetTree` (format 2), then check the final ZIP with `inspectPackage`.

```text
format: 2   protocol: 1   loader: 2   backend: 1   entrypoint: "index.html"
appId:    /^[a-z0-9][a-z0-9.-]*$/, not starting with "inlay."
revision: /^[A-Za-z0-9][A-Za-z0-9._-]*$/
files:    every file except manifest.json -> { bytes, sha256 }
slots:    [{ name: /^HOST_[A-Z0-9_]+$/, type: "script" | "style", files: [...] }]
inlay:    the app's metadata and components
```

- One `<!--PACKAGE_DATA-->` marker and one marker per slot; a file sits in at most one slot; `.js` and `.css` match the slot type.
- Paths are relative, ASCII letters, digits, `.`, `_`, `-` and `/`, with no empty, `.` or `..` segments and no names that differ only in case.
- Inlay sets no limit on package size or on the number of declarations. Kinetic field limits still apply where a value becomes a Kinetic field.
- The full field list and identifier patterns are in the developer guide's "Manifest reference".

## Components

Declared in the `inlay` block: `dependencies`, `backends` (complete Function library exports), `queries` (`baq` or `ubaq`), `reports` (BAQ reports), `searches`, `nativeApps`, `menus`, `menu`, `launch`, `layers`, `configuration`, `seedData`, `dataHistory`, `schedules`, `bpm`, `requires`, `capabilities`, `icon`, `brand`, `licence`, `target`.

- Each component kind has its validator: `src/*-contract.mjs` and `src/*-package.mjs`.
- Menus need an existing parent menu; schedules need an existing Task Agent; layers bind the exact base they were made for.
- Shared Function libraries referenced by a package are prerequisites, never owned by the app.
- An updatable query (`ubaq`) has its update directive compiled at install; a compile failure is reported with the Kinetic reason.

### Host entries and menus

```text
menu (short form): true or { title, parentMenu, order, enabled, id, nativeAppId }; expand with expandAppMenu before writing manifest.json
nativeApps[]: { id: /^[A-Za-z][A-Za-z0-9]*$/, title, hostEntry: { contract: "inlay/native-editor-entry/1", selector: "active" } }   no path, no template file
menus[]: { id, title, parentMenu, enabled, order, target: { kind: "native-app" | "layer", id }, entryContract: "inlay/entry/2" }
```

- `inlay/entry/2` keeps one menu item per logical entry across versions and switches its route on activation.
- After an Inlay update that changes the host-entry template, Inspect shows "Host entry template outdated" for each app with a host entry; Repair or activate its active version to update the view. Content someone customized is drift and is never overwritten.
- Generated IDs (menu `IM…`, launch route `IA…`, view `Ice.UIDbd.InlayA…`) come from the installation. Read them from the registry (`apps.<appId>.versions.<revision>.bindings`, `apps.<appId>.entries.<id>.installedMenu`) or Inspect; never derive them from the manifest. A delete records each entry's menu ID, and a reinstall of the same app reuses it.

### Licenses

```text
licence: { default: "free" | "required", entitlements: ["vendor.product.edition"], roots: [{ id, publicKey }], deny: [], trialUrl: "https://...", renewUrl: "https://..." }
```

- Entitlements match `^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$`. With no roots, no key counts for the app.
- The app verifies in its own code: `checkLicence(inlay, { roots, deny })` from `src/licence-check.mjs`, bundled into the app's script. It never rejects; any failure answers free with `error` set.
- Server code that does paid work calls the `LicenceKeys` Function with its app ID and verifies with `server/licence-verify.cs` against its roots.
- Key format and verifier: `src/licence-format.mjs`, `src/licence-verify.mjs` (`simia-licence/1`).

### Loading-screen brand

```text
brand: { mark: "<package path to an SVG>", motion: "breathe" | "spin" | "sweep" | "draw" | "weave" | "fill" | "still" | "own", palette: { light: {...}, dark: {...} }, tagline }
```

Palette keys are `background`, `text`, `muted`, `accent`, `track`, each `#rgb` or `#rrggbb`. The server validates the brand at install; any problem while drawing it falls back to Inlay's look.

### Fields from a newer Inlay

In `licence`, `brand` (and its palette), `transport` and `dataHistory`, unknown fields are ignored, kept in the stored manifest and returned as `manifestWarnings`. Native component contracts stay strict. Anything the app cannot run without is declared in `requires`: `"kinetic-client"`, `"local:<operation>@<major>"`, or a token of the general form `<kind>` or `<kind>:<value>` (for example `inlay-feature:<name>`) that a later Inlay meets. An Inlay that does not know a token still installs the package but counts the token as unmet, and an unmet token stops the app with `HOST_REQUIREMENT_UNMET` (`src/launch-requirements.mjs`).

## Saved data and ownership

- Saved data belongs to the company and app ID, not to a version. `update` takes `{ expectedHash, settings?, upsert?, remove? }`; changing settings needs an administrator.
- Defaults and seed records fill only missing values; a seed record a user deleted stays deleted.
- Delete keeps saved data, users' saved state and shared resources unless the administrator chooses to remove the app's saved data; even then other apps' data and shared libraries stay.
- Ownership comes from install receipts and fingerprints, never from a name.

## Transfer

- Packages up to 8,388,608 bytes go to the browser inline; larger ones come through Ferry. This affects speed only.
- Ferry download and upload chunks default to 8,388,608 bytes, with a 2,097,152-byte download fallback; the build option `--ferry-chunk-bytes` changes the default.
- Native bridge calls have no automatic time limit. An explicit timeout or `AbortSignal` does not undo server work.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
