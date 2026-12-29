# Native host API

[Documentation home](../README.md) · [SDK reference](SDK.md)

The native host supplies these optional objects to the app SDK. **Check that each object exists before you use it**: older hosts do not have every one. Start with [the SDK reference](SDK.md).

## Lifecycle: save, discard and cleanup

```js
const unregister = inlay.lifecycle.participate({
  id: 'document',
  snapshot: () => ({ dirty, generation, summary: 'Document changes' }),
  save: async ({ generation: requested, signal }) => {
    await saveExactGeneration(requested, signal); // app business transaction
    if (generation === requested) dirty = false;
    return { status: 'resolved', generation: requested };
  },
  discard: async ({ generation: requested }) => {
    discardExactGeneration(requested);
    return { status: 'resolved', generation: requested };
  }
});
inlay.lifecycle.defer(disposeEditor, { label: 'document-editor' });
```

- A handler resolves the generation it was given and updates its snapshot. Newer edits stay dirty.
- `beforeLeave(handler)` returns `{decision:'allow'}` or a veto. It is a precondition hook, not the unsaved-work dialog.
- The host asks the leave question (Save all, Stay, Discard all; Save all only when every participant with unsaved work registered `save`) when the app is closed through Inlay and when Kinetic navigates away (a menu item, Home, Back), on Kinetic versions that offer the routing hook. The screen stays unless every dirty participant resolved. When a snapshot throws or is invalid, the question offers Stay or Leave anyway instead.
- `signal` ends work when the owner goes away.
- Cleanup callbacks are independent. A rejected or pending cleanup is reported; the host does not invent a timeout.
- The host waits for its own SDK close or navigation response before teardown.

## Navigation

`inlay.navigation.openApp(...)` and `openNative(...)` default to `disposition:'preserve', lifetime:'independent'`.

- The adapter implements `context`, destination preparation, `prepare`, validation and opening.
- An unsupported presentation returns an explicit unsupported result and leaves the caller open.
- An independent destination belongs to the native container, not to the opener's DOM.
- `result`, `focus()` and `close()` handles stop working when the opener goes away. A dependent destination is told when its owner is lost.
- A legacy replacing launch still replaces.
- `navigation.close(result)` uses the owned region-close service and the departure coordinator.

## Commands and focus

- `inlay.commands.register({id, shortcut, scope, allowInEditable, when, execute})` returns a registration or an inspectable conflict. App controls can consume a native event first.
- Commands run while focus is inside the app. Epicor Kinetic software can also leave focus on the native editor that hosts the app; there, app-scoped commands (`scope` omitted or `'app'`) registered with `allowInEditable: true` still run (that element is editable), and region-scoped ones do not. Use a command, not a page-level `keydown` listener, for keys such as Escape that must work wherever focus is.
- Register focus regions with `inlay.focus.registerRegion`. `focus.modal` returns a release function that restores the previous focus where possible.
- The container owns shell fallback.
- Cross-document calls must use the exact peer window, origin, container, instance, generation and channel. A child cannot gain an ancestor's authority by naming it in a message.
- Forwarding native shell commands depends on the container's own contract.

## Shell controls

**The native host supports no shell controls today.** It reports every `inlayHost.shell.configure` control as unsupported: title bar, overflow menu, environment information and main menu (`src/native-editor-host.mjs`). The Kinetic page keeps its own chrome as it is. Do not ask the host to hide its title bar, and do not offer app buttons that depend on a shell menu.

## Preferences

```js
const prefs = await inlay.preferences.open({
  namespace: 'ui', schemaVersion: 1,
  declarations: {
    layout: { scope: 'browser-company-user' },
    color: { scope: 'browser-user' },
    strictSetting: { scope: 'browser-company-user', policy: 'strict' }
  },
  defaults: { color: 'dark' }
});
await prefs.set('layout', { panel: 'editor' });
const committed = await prefs.get('layout');
```

- Scopes include the app identity and the signed-in environment, user and company as declared. A missing identity fails; it is never guessed from URLs or business fields.
- Values are JSON. Migrations are explicit and keep the previous revision.
- A stale strict write returns both the proposed and the committed value.
- Reset is a revisioned operation, not deletion.
- Subscriptions are hints to read the store again.
- `server-company-user` uses an authenticated server helper. A host without it returns `SERVER_PREFERENCES_UNAVAILABLE` and never silently uses a narrower scope.
- Server preference writes queued during a read or a previous drain are sent without waiting for a focus event. Conflicts and authorization failures stay explicit.

## Theme

`inlay.theme` is present when the host supplies preferences (`src/host-theme.mjs`). Theme values are `light`, `dark` or `system`. The host applies scoped tokens at once: it sets `data-inlay-theme` and `data-inlay-reduced-motion` on the app root and `--inlay-*` CSS custom properties (`surface`, `foreground`, `muted`, `border`, `accent`, `danger`, `focus`).

```js
const theme = inlay.theme;
theme?.current();              // { contract: 'inlay/theme/1', choice, resolved, inherited, reducedMotion, tokens }
theme?.subscribe(value => {}); // returns an unsubscribe function
await theme?.set('light');     // this app only
await theme?.inherit();        // drop the app override
theme?.setSharedDefault('dark'); // the light/dark choice every Inlay page shares
```

- **Follow the shared choice** unless your app has a reason not to. Without an override the app inherits it, and the host re-applies it when it changes.
- The shared choice lives in browser storage under the key `inlay.theme` (`light` or `dark`; anything else means dark). `setSharedDefault` writes it and fires the window event `inlay:theme-default`; Applications and every open host listen for that event and for storage changes from other tabs. `system` is resolved to light or dark before it is stored.
- `set` changes the app's override; `inherit` removes it.
- `persistWith(store, key)` restores and saves the override in a preferences store you opened.
- `reduceMotion(true)` asks for reduced motion in addition to the system setting.

Remote preferences are never shown as available before they are read. The host does not patch the global Storage API.

## Drafts

```js
const drafts = await inlay.drafts.open({
  namespace: 'documents', schemaVersion: 1, replication: 'off'
});
const branch = await drafts.begin({
  documentKey, baseRevision,
  serialize: ({ changeGeneration }) => ({
    changeGeneration, payload: serializeExactGeneration(changeGeneration)
  })
});
branch.changed(generation);
const checkpoint = await branch.checkpoint();
// Only after the app confirms the matching business save:
await branch.saved({ ...checkpoint, saveOperationId });
```

- `drafts.list`, `choose`, `export` and `discard` keep alternative branches. Retiring one needs its exact checkpoint identity.
- Recovery returns a candidate for the app to validate. The host never overwrites or merges documents.
- Serialization coalesces within a microtask and while a write is in flight. There is no debounce, count or size cap. Measure your own workload.
- `replication:'server'` uses the installed server adapter. A host without it fails with `SERVER_DRAFTS_UNAVAILABLE`.
- A local checkpoint commits independently of server replication. A late or failed server acknowledgement never retires newer work. Check local and server status separately.
- **A checkpoint is not a business save.**

## Diagnostics

`inlay.diagnostics` offers `snapshot`, `register`, `prepareExport`, `extraSections` and `exportSnapshot`.

- `snapshot()` holds technical metadata.
- Default collectors return counts, booleans or enum values and must be synchronous. Asynchronous defaults are marked partial.
- Content collectors use `extra:true` and a visible description. They run only when the user selects them for an export.
- `prepareExport` returns a base report at once while selected collectors finish.
- `exportSnapshot()` opens the inspect, copy and download view.

Exceptions, console history and business rows are never added automatically. Response recovery is in the [SDK reference](SDK.md).

## Shared providers

Inlay ships six shared providers: Monaco (code editor), axe (accessibility), DOMPurify (HTML sanitizing), Apache ECharts (charts), three.js (3D scenes) and Nexus (diagrams). They are installed as resource packages in every environment that runs Inlay.

```js
const editor = await inlay.client.editor.acquire({ provider: 'monaco' });
const monaco = editor.monaco; // upstream API, scoped to this app and artifact
const scanner = await inlay.client.accessibility.acquire({ provider: 'axe' });
const html = await inlay.client.html.acquire({ provider: 'html' });
const clean = html.sanitize(untrustedHTML);
const safeMarkdown = await inlay.client.markdown.renderSafe(text, { provider: 'html' });
const charts = await inlay.client.charts.acquire({ provider: 'charts' }); // contract inlay/charts/1
// Release leases when done; closing the app also releases them.
```

The Monaco provider includes Monaco's own syntax grammars (about 80 languages) and a JSON tokenizer. Language services such as completion and diagnostics stay with the app. An app that registers its own tokenizer replaces the built-in one for that language.

How a provider is declared and selected:

- Each artifact has a descriptor, an inventory of byte counts and hashes, a profile, version, contract, entry, styles, workers and license notices. Its descriptor digest is its identity.
- Inventory files are hashed at acquire. A file marked `"verify": "on-read"` (never the entry, a style, a worker or a license) is checked for size at acquire and hashed on its first `readText` or `readBytes`; no byte is returned before the hash matches, and a mismatch fails with `PROVIDER_INTEGRITY` on that read and every later one.
- Shared declarations use a `manifest.packages` alias with an exact resource revision. Active selection must be explicit in both the alias and the provider declaration.
- Bundled declarations select the same artifact directly.
- Automatic fallback to a bundled copy happens only for an identical declared artifact and only on `RESOURCE_MISSING` or `RESOURCE_TRANSPORT_UNAVAILABLE`. Disabled, denied, recovery, integrity, cancellation, CSP and initialization failures never fall back.

HTML sanitizing:

- DOMPurify's default profile keeps its upstream HTML, SVG and MathML rules. `html` selects `USE_PROFILES:{html:true}`.
- Custom policies have their own digests and cannot change the defaults or other policies.
- `sanitizeDOM` and `sanitizeTrusted` are methods on a policy handle. TrustedHTML needs an explicitly supplied policy.
- If CSP blocks factory evaluation or workers, the call fails. It never returns raw output or falls back to a weaker path.

Compressed provider size is not memory use or a supported maximum.

## Native presentation

- Opening an independent native page that the host cannot preserve returns `UNSUPPORTED_PRESENTATION` and leaves the source open.
- Full-page replacement supports a bare menu identity. Replacement with parameters fails before departure.
- For the native slider, call `inlayHost.services.call('app.kinetic.open', payload)` with the full menu row and native arguments.
- In-editor launch supports configuration and revision-pinned packages. Unsupported routes never drop inputs or pick another revision.

**Configuration across a native-app launch.** `app.launch` with `configuration`, to an app that opens as a native app, carries the configuration across the page replacement:

- The source leaves a one-time handoff in the tab's `sessionStorage`, bound to the destination app and the route's fresh channel ID.
- The destination's `inlay.application.configuration()` includes it, merged over saved settings.
- Only that app on that route reads it, and reading removes it. A handoff from a navigation that never arrived is discarded.
- Values must be nonsecret finite scalars, or the call fails with `INVALID_CONFIGURATION`.
- A route that cannot carry it refuses with `UNSUPPORTED_PRESENTATION` before departure.
- Code: `src/native-launch-handoff.mjs`.

Applications **Open**, and replacing navigation to a declared native app, put the verified menu and view identities in the native URL with a fresh channel. The native window then starts a new document. The company and site route is preserved; rich launch arguments are not allowed.

Controlled SDK close, replacement and Applications Open go through the departure coordinator. Native Home, raw routes, Back and Forward, and forced context loss cannot wait for an asynchronous save. Browser close and reload show their synchronous warning. The legacy `inlay:close` notification is synchronous cleanup and cannot stop departure.

## What this page does and does not promise

This is an API contract. It does not say that every host has every adapter, or that a given installation passed acceptance. Feature-detect optional APIs, match the installed host and resource manifests, and check the intended users' real workflows after installation.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
