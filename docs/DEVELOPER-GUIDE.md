# Inlay developer guide

This guide shows you how to build an app for Inlay, package it, install it and run it. Inlay runs trusted web apps (HTML, CSS and JavaScript) inside Epicor Kinetic software, on the signed-in user's Kinetic session. It also installs the Kinetic components an app declares: Function libraries, BAQ queries, reports, menu items, dashboards, BPM directives, scheduled Functions, and saved settings and records.

You build a ZIP. An administrator uploads it in Inlay's **Applications** page, reviews an activation plan and activates it. Users then open the app from a Kinetic menu item.

The guide follows one path from start to finish:

1. [What you need](#what-you-need)
2. [Your first app](#your-first-app)
3. [A complete app with a menu item and a server Function](#a-complete-app-with-a-menu-item-and-a-server-function)
4. [Manifest reference](#manifest-reference)
5. [Calling native services from the app](#calling-native-services-from-the-app)
6. [Server Function libraries](#server-function-libraries)
7. [Queries and reports](#queries-and-reports)
8. [Settings and saved records](#settings-and-saved-records)
9. [BPM directives and scheduled Functions](#bpm-directives-and-scheduled-functions)
10. [Shared providers: code editor, accessibility, HTML sanitizing, charts](#shared-providers-code-editor-accessibility-html-sanitizing-charts)
11. [The page your app runs in](#the-page-your-app-runs-in)
12. [Licenses for paid apps](#licenses-for-paid-apps)
13. [Versions, updates and rollback](#versions-updates-and-rollback)
14. [Testing and troubleshooting](#testing-and-troubleshooting)
15. [SDK quick reference](#sdk-quick-reference)

## What you need

**On your computer:**

- **Node.js 22 or later.**
- **Python 3.** The packaging scripts use it to read and write ZIP files. If `python` on your PATH is not Python 3, set the environment variable `INLAY_PYTHON` to the full path of a Python 3 executable.
- **Git** (optional). Inlay's own example builders record the source commit. Your builder does not need it.
- **The Inlay source repository**, cloned locally. Your builder imports Inlay's packaging scripts from it. You do not copy Inlay files into your app, and the Inlay repository needs no `npm install` for packaging.

**On the server:**

- A test system running **Inlay 1.0 or later**, which you are allowed to change. Inlay's prerequisites (Call and Ferry) must be installed there, and the Task Agent must be running. See [Installing Inlay](INSTALLING.md).
- An account with the **Security Manager** flag. Only security managers can upload, activate, repair and delete apps.
- Permissions for the components your app installs. For example, an app with a Function library needs Function maintenance rights.

**Folder layout used in this guide.** Put your app's folder next to the Inlay clone:

```text
projects/
  Inlay/            the Inlay source repository
  example-greeter/  your app
```

If your layout differs, pass `--inlay <path to the Inlay clone>` to the builder shown below.

## Your first app

The quickest start is the starter kit: `node sdk/inlay-app.mjs create <folder>` makes a working app with a server Function, a chart and an About card, `npm run dev` runs it live inside Kinetic while you edit, and `npm run package` builds the ZIP. See [Getting started](GETTING-STARTED.md). This section builds the same kind of app by hand.

### How the starter kit's live development works

The development build carries the app's manifest and server code, and a page that holds only a small loader; your page, styles and scripts stay on your computer. While `npm run dev` runs, the kit adds a script to the Kinetic tabs of your test system (the instance in the address you gave) through the browser's DevTools protocol. That script takes part in Inlay's [host hand-off](HOST-HANDOFF.md) for Applications and for screens that show your app, and gives your app a [local bridge](LOCAL-BRIDGE.md) provider. Through it, the loader asks your computer for the page as a package would assemble it, and mounts it the way Inlay mounts a package, inside the page of the development build itself. Your app's elements are therefore elements of the installed build, so Inlay's SDK and the shared providers accept them as they do in a release.

The kit's operations are named `x-inlay-dev.*` and answer only your app. Requests from frames inside the page are ignored, and answers go only to the kit's own script in the page, with a code that exists only for that run. Scripts in the page share one JavaScript world with your app, as in any Kinetic page, so they could still call your app's operations; they can read only what your app could, the files in your app folder that `inlay-app.json` lists. Nothing else changes in Kinetic, and your app calls Kinetic with your own session and permissions.

The kit attaches to a tab when it opens in the system or when its address or title changes. A tab that did not load is left alone until it loads something new; if a tab of your system ever shows no "Attached to" line in the terminal, reload it.

Start from the example in `examples/hello-inlay`. It reads the current company and shows it. It installs no components and changes no data.

### Build the example

From the root of the Inlay clone:

```text
node examples/hello-inlay/build.mjs
```

The result is `dist/hello-inlay-1.0.0.zip`, in the Inlay folder's own `dist/`. The builder checks the ZIP with Inlay's own package inspector before it writes it, and prints the app ID, version, size and SHA-256. Building installs nothing.

**Do not copy this builder for your own app.** It uses helpers that only Inlay's own examples need: an About section that names Inlay and its publisher, and the Inlay source commit. Copy the builder in [A complete app with a menu item and a server Function](#a-complete-app-with-a-menu-item-and-a-server-function) instead. It loads only Inlay's packaging scripts (`runtime/scripts/package-assets.mjs`, `runtime/scripts/offline-zip.mjs` and `scripts/offline-package-input.mjs`), runs the same package check, and writes the ZIP into your app's own `dist/` folder.

### The files

| File | Purpose |
|---|---|
| `index.html` | The page. It holds the startup markers. |
| `app.css` | Styles. |
| `app.js` | Behavior. Inlay supplies the `inlay` object when it loads the page. |
| `build.mjs` | Adds the files to a package, writes `manifest.json`, checks the result and writes the ZIP. |

The page must contain these HTML comments, each exactly once:

| Marker | Where | What Inlay puts there |
|---|---|---|
| `<!--PACKAGE_DATA-->` | In `<head>` | The verified package files. Required in every app. |
| `<!--HOST_CSS-->` | In `<head>` | The contents of `app.css`, as a `<style>` element. |
| `<!--HOST_APP-->` | At the end of `<body>` | The contents of `app.js`, as a `<script>` element. |

`HOST_CSS` and `HOST_APP` are startup slots. You choose slot names in the manifest; each name must match `HOST_[A-Z0-9_]+`. Every slot declared in the manifest needs its marker exactly once, and the page must not contain any other `<!--HOST_...-->` comment.

The example page also has an `<!--INLAY_ABOUT-->` marker. The example's builder replaces it with an About section that names Inlay and its publisher. Leave it out of your own app.

### Inlay is not a web server

Inlay does not serve files by URL. It verifies the package and inserts the startup slots into the page.

- A relative `<script src>`, `<link href>`, CSS `url()` or `<img src>` does not load a file from the ZIP.
- Bundle your JavaScript into the files you put in slots. Scripts run in slot order, as classic scripts (not modules).
- Read other packaged files with `inlayHost.files` (see [Package files](#package-files)), or embed them as data URLs.

### Wait for the connection

```js
const epicor = await inlay.ready();
const company = await epicor.dataViews.get('Constant').call('get', 'CurrentCompany');
```

`inlay.ready()` resolves with the bridge to the Kinetic session once Inlay has connected. A page opened directly in a browser has no `inlay` object. Check for it and show a message, as `examples/hello-inlay/app.js` does.

### Install and open it

1. Sign in to the test system. In the Kinetic menu, open the **Inlay** folder, then **Applications**.
2. Under **Install an application**, choose the ZIP in **Application ZIP**, then select **Validate and upload**.
3. The activity panel shows the upload, then "Verifying and storing on the server". The Task Agent checks the package and stores it as a new version. Uploading changes nothing users see.
4. When it finishes, the message says the version is uploaded and checked, and offers **Activate this version**. You can also open **Manage versions** on the app's card, choose the version and select **Activate version**.
5. Hello Inlay installs no Kinetic components, so a first activation runs without a review. Apps with components show a review first (see [What activation looks like](#what-activation-looks-like)).
6. Select **Open** on the app's card.

The example has no menu item of its own, so it opens from Applications only. It names `INLAY`, the menu of the Applications page itself, as its access menu: a menu item you add later takes that menu's security code. Leave `accessMenu` out of an app that ordinary users open; the administrator picks the folder for its menu item at activation (see [Choosing the access menu](#choosing-the-access-menu)).

## A complete app with a menu item and a server Function

This section builds `example-greeter`. It has its own Kinetic menu item, a server Function written in C#, and one saved setting. Create the folder `projects/example-greeter` with the four files below.

### `index.html`

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Greeter</title>
  <!--HOST_CSS-->
  <!--PACKAGE_DATA-->
</head>
<body>
  <main>
    <h1>Greeter</h1>
    <label for="name">Your name</label>
    <input id="name" type="text" value="World">
    <button id="greet" type="button" disabled>Greet me</button>
    <p id="status" role="status" aria-live="polite">Connecting…</p>
    <pre id="result"></pre>
  </main>
  <!--HOST_APP-->
</body>
</html>
```

### `app.css`

```css
:root { color-scheme: light dark; font-family: system-ui, sans-serif; }
body { margin: 0; padding: 24px; background: var(--inlay-surface, #1e1e1e); color: var(--inlay-foreground, #f0f0f0); }
main { max-width: 640px; display: grid; gap: 8px; }
button, input { font: inherit; padding: 6px 10px; }
pre { white-space: pre-wrap; }
```

The `--inlay-*` custom properties come from the host theme (see [Theme](#theme)).

### `app.js`

```js
(async () => {
  const status = document.getElementById('status');
  const result = document.getElementById('result');
  const button = document.getElementById('greet');
  const nameInput = document.getElementById('name');
  if (!globalThis.inlay) {
    status.textContent = 'Open this app through Inlay.';
    return;
  }
  let closed = false;
  addEventListener('inlay:close', () => { closed = true; }, { once: true });
  try {
    const epicor = await inlay.ready();
    const company = await epicor.dataViews.get('Constant').call('get', 'CurrentCompany');
    const settings = await inlay.application.configuration();
    const bindings = await inlay.application.bindings();
    const greet = bindings.find(b => b.kind === 'function' && b.library === 'Greeter' && b.function === 'Greet');
    if (!greet) throw Error('The Greet Function is not installed. Activate this version in Applications.');
    status.textContent = `Connected to company ${company}.`;
    button.disabled = false;
    button.addEventListener('click', async () => {
      button.disabled = true;
      status.textContent = 'Calling the server…';
      try {
        const answer = await epicor.functions.call(greet.installedLibrary, 'Greet', {
          Name: nameInput.value,
          Salutation: String(settings.salutation ?? 'Hello')
        });
        if (closed) return;
        result.textContent = answer.Greeting;
        status.textContent = 'Done.';
      } catch (error) {
        if (!closed) status.textContent = error.message || 'The call failed.';
      } finally {
        if (!closed) button.disabled = false;
      }
    });
  } catch (error) {
    status.textContent = error.message || 'Unable to connect to Inlay.';
  }
})();
```

Inlay installs your Function library under a name it chooses. The app finds that name in its bindings (`greet.installedLibrary`) and calls the Function by the name you gave it (`Greet`).

### `build.mjs`

```js
// Builds dist/<appId>-<revision>.zip for Inlay.
// Usage: node build.mjs --target <lane> [--revision <version>] [--inlay <path to the Inlay source>]
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const option = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? fallback : process.argv[at + 1];
};
const inlayRoot = resolve(option('--inlay', resolve(here, '../Inlay')));
const revision = option('--revision', '1.0.0');
const targetName = option('--target');
const load = path => import(pathToFileURL(resolve(inlayRoot, path)).href);
const { packageAssetTree } = await load('runtime/scripts/package-assets.mjs');
const { buildOfflineZip } = await load('runtime/scripts/offline-zip.mjs');
const { inspectPackage, expandAppMenu } = await load('scripts/offline-package-input.mjs');

const appId = 'example-greeter';

// The Kinetic release decides the version numbers inside the Function library export.
const targets = JSON.parse(await readFile(resolve(inlayRoot, 'native/build-targets.json'), 'utf8'));
if (!Object.hasOwn(targets, targetName ?? '')) throw Error(`Pass --target with one of: ${Object.keys(targets).join(', ')}`);
const target = targets[targetName];

// One server Function, Greet: two string inputs, one string output.
const parameter = (Response, ArgumentName, Order) =>
  ({ Response, ParameterID: Order, Order, ArgumentName, DataType: 'System.String', Optional: false });
const backend = {
  Mode: 'Backup', Version: target.packageVersion, SystemCode: 'ERP', LibraryId: 'Greeter',
  Library: {
    OriginalID: 'Greeter', Description: 'Greeter example server code', EpicorVersion: target.epicorVersion,
    Revision: 1, Published: false, Private: false, Disabled: false,
    Mode: 0, AllowCustomCodeWidgets: false, AllowCustomCodeFunctions: true, DirectDBAccess: 0,
    LibraryReferences: [],
    // No GlobalID, OwnedByCompany, Owner or LibraryMappings: Inlay sets them when it installs the library.
    Functions: [{
      FunctionID: 'Greet', Description: 'Builds a greeting', Kind: 2,
      RequireTransaction: false, SingleRowMode: false, Private: false, Disabled: false, Invalid: false,
      Notes: 'example-greeter.greet.v1',
      Body: JSON.stringify({ Code: 'Greeting = Salutation + ", " + Name + "!";', Usings: 'using System;' }),
      FunctionSignature: [
        parameter(false, 'Name', 1), parameter(false, 'Salutation', 2),
        parameter(true, 'Greeting', 1)
      ]
    }]
  }
};

const read = async name => (await readFile(resolve(here, name), 'utf8')).replace(/\r\n/g, '\n');
const files = {
  'index.html': Buffer.from(await read('index.html')),
  'app.css': Buffer.from(await read('app.css')),
  'app.js': Buffer.from(await read('app.js')),
  'backend/Greeter.efxj': Buffer.from('\ufeff' + JSON.stringify(backend))
};
const built = await packageAssetTree({
  appId, revision, files,
  slots: [
    { name: 'HOST_CSS', type: 'style', files: ['app.css'] },
    { name: 'HOST_APP', type: 'script', files: ['app.js'] }
  ]
});
built.manifest.inlay = {
  name: 'Greeter',
  framework: 2,
  target: targetName,
  accessMenu: 'INLAY',
  dependencies: [
    { kind: 'function', library: 'Greeter', function: 'Greet', contract: 'example-greeter.greet.v1' }
  ],
  backends: [{ library: 'Greeter', path: 'backend/Greeter.efxj' }],
  configuration: { salutation: 'Hello' },
  menu: true
};
built.manifest = expandAppMenu(built.manifest);

const bytes = buildOfflineZip({ ...files, 'manifest.json': Buffer.from(JSON.stringify(built.manifest)) }, 8);
const inspected = await inspectPackage(bytes);
await mkdir(resolve(here, 'dist'), { recursive: true });
const output = resolve(here, 'dist', `${appId}-${revision}.zip`);
await writeFile(output, bytes);
console.log(JSON.stringify({ output, ...inspected.descriptor }, null, 2));
```

What the builder does:

- `packageAssetTree` records each file's size and SHA-256 in the manifest and checks the slots against the page.
- The `inlay` block declares the app's name, its access menu, its server Function and its menu item. This first test uses access menu `INLAY`, and its item starts in the **Inlay** folder, so only administrators can open it. When ordinary users are to open the app, leave `accessMenu` out; the administrator places the item in a folder they can open when activating, and the item takes that folder's code. See [Choosing the access menu](#choosing-the-access-menu).
- `"framework": 2` is the package format number that Inlay 1.0 or later reads. It is not a product version.
- `expandAppMenu` turns `menu: true` into the full menu declaration. You must call it before you write `manifest.json`; a package that still contains `inlay.menu` is refused.
- `'\ufeff'` puts a UTF-8 byte-order mark at the start of the library file, as library exports from Kinetic software have. It is optional in a package: Inlay removes a leading byte-order mark when it reads the file, and adds one itself when it imports the library.
- `inspectPackage` runs the package checks Applications runs. A broken package fails here, on your computer. It checks only that `inlay.target` is a well-formed name; whether it matches the system's Kinetic release is checked by Applications at upload and by the server at activation.

### Choose the target

`--target` names the Kinetic release your system runs. The Function library export inside the package must match it.

| `--target` | Kinetic software release |
|---|---|
| `epicor-11.3.200-ef6` | 2024.2 |
| `epicor-12.1-ef6` | 2025.2 |
| `epicor-12.2-efcore` | 2026.100 |

The values come from `native/build-targets.json` in the Inlay source. Because the manifest declares `inlay.target`, Inlay refuses the package at upload and at activation on a system that runs another release. Build one ZIP per release you support.

### Build it

From `projects/example-greeter`:

```text
node build.mjs --target epicor-12.2-efcore
```

The builder writes `dist/example-greeter-1.0.0.zip` and prints its app ID, version, size and SHA-256.

### Install it

1. In **Applications**, upload the ZIP as in [Your first app](#install-and-open-it).
2. Select **Activate this version** (or **Manage versions**, the version, **Activate version**).
3. Applications shows **Review activation of version 1.0.0**. It lists what will be created: the Function library, a dashboard view that opens the app, and the menu item **Greeter** in the **Inlay** folder. **Kinetic IDs and what is installed now** shows the generated IDs.
4. Type `example-greeter` in **Type example-greeter to confirm**, then select **Confirm activation**.
5. The Task Agent imports, compiles and publishes the library, creates the view and the menu item, then switches the active version. The activity panel shows each step.
6. Reload the Kinetic home page. The **Greeter** item appears in the **Inlay** folder. Open it, then select **Greet me**. The page shows "Hello, World!".

To change the greeting without a new release: in Applications, open **Manage versions** on the app, then **Settings**, and change `salutation`. Reopen the app.

### What activation looks like

Every activation that adds, changes or switches off a Kinetic component shows a review. The review:

- names the version you are activating and the current active version, and says when you are rolling back;
- lists each component group (Function libraries, queries, reports, dashboards, menu items, scheduled Functions, BPM directives) with what will happen to each item;
- lists the previous version's components that will be switched off;
- marks blocked items **Needs attention**. Then you can only close the review; nothing has changed.

Nothing changes until you type the app ID and confirm. Inlay checks the plan again when the Task Agent starts. If anything changed since you reviewed it, the activation is refused and you review a new plan.

## Manifest reference

A package is a ZIP that contains `manifest.json`, `index.html` and every file the manifest lists. Build it with `packageAssetTree` as shown above; do not write the `files` section by hand.

### Top level

| Field | Type and allowed values | Set by |
|---|---|---|
| `format` | `2` | `packageAssetTree` |
| `protocol` | `1` | `packageAssetTree` |
| `loader` | `2` | `packageAssetTree` |
| `backend` | `1` | `packageAssetTree` |
| `appId` | Lowercase ASCII letters, digits, `.` and `-`; starts with a letter or digit. Must not start with `inlay.`. | You |
| `revision` | The version. ASCII letters, digits, `.`, `_` and `-`; starts with a letter or digit. | You |
| `entrypoint` | `"index.html"` | `packageAssetTree` |
| `files` | `{ "<path>": { "bytes": n, "sha256": "<hex>" } }` for every file except `manifest.json`. Every file in the ZIP must be listed, and every listed file must exist. | `packageAssetTree` |
| `slots` | `[{ "name": "HOST_…", "type": "script" \| "style", "files": [".js or .css files"] }]`. Names are unique. A file is in at most one slot. | You, through `packageAssetTree` |
| `data` | Optional array of non-startup file paths. Leave it `[]`. Every file is readable through `inlayHost.files` either way. | `packageAssetTree` |
| `packages` | Optional. Aliases to resource packages such as the shared providers. See [Shared providers](#shared-providers-code-editor-accessibility-html-sanitizing-charts). | You |
| `providers` | Optional. The shared providers the app uses. | You |
| `inlay` | The app's metadata and components (below). | You |

Neither Inlay nor the app sets a size limit on the package. Packages up to 8 MiB are sent to the browser inline; larger ones are fetched through Ferry. That choice affects speed only.

### The `inlay` block

| Field | Type and rules | Meaning |
|---|---|---|
| `name` | Non-blank string. Defaults to `appId`. | Display name in Applications and the default menu title. |
| `framework` | `2` | Package format number. Any other value is refused. |
| `accessMenu` | Optional. ID of an existing, enabled menu in the company, with a security code. Letters, digits, `_` and `-`. | The security code of the rows Inlay creates for the app. See [Choosing the access menu](#choosing-the-access-menu). |
| `target` | Optional. A key of `native/build-targets.json`, such as `epicor-12.2-efcore`. | The Kinetic release the package was built for. Declare it whenever the package carries a Function library, query or other export tied to a release. |
| `menu` | `true`, or `{ title, parentMenu, order, enabled, id, nativeAppId }`. Builder-only: expand it with `expandAppMenu`. | One Kinetic menu item that opens the app full-page. See [Giving the app its own menu item](#giving-the-app-its-own-menu-item). |
| `nativeApps` | Array. | Dashboards and host entries. |
| `menus` | Array. | Menu items for declared dashboards or layers. |
| `launch` | Optional `{ "kind": "native-app" \| "menu", "id": "<declared id>" }`. | What **Open** in Applications opens. Without it, Applications opens the web app directly. |
| `dependencies` | Array of `{ "kind": "function", "library", "function", "contract" }`. | Server Functions the app calls. See [Server Function libraries](#server-function-libraries). |
| `backends` | Array of `{ "library", "path" }`. | Function libraries the package installs. |
| `queries` | Array of `{ "kind": "baq" \| "ubaq", "id", "path" }`. | BAQs the package installs. |
| `reports` | Array of `{ "kind": "baq-report", "id", "query", "path", "title" }`. | BAQ reports the package installs. |
| `searches` | Array of Quick Search or Named Search declarations. | Searches the package installs. |
| `layers` | Array. | Supported Desktop customization layers (advanced; see `src/layer-package.mjs`). |
| `configuration` | Object. Keys match `^[A-Za-z][A-Za-z0-9_-]*$`; values are strings, finite numbers or booleans. | Default settings. Never store secrets here. |
| `seedData` | Object of collections: `{ "<Collection>": [ { "id": "…", …scalar fields } ] }`. | Saved records and their defaults. |
| `dataHistory` | Optional `{ "keepRevisions": n }`, n a whole number from 0; `0` keeps every revision. Default 10. | How many generations of saved data Inlay keeps. |
| `schedules` | Array. | Scheduled runs of declared Functions. |
| `bpm` | Array. | BPM directives the package installs. |
| `requires` | Optional unique array of tokens: `"kinetic-client"` or `"local:<operation>@<major>"`. | What a host must offer before the app starts. See [Local bridge](LOCAL-BRIDGE.md). |
| `capabilities` | Optional array of unique non-empty strings. | Descriptive only. Grants nothing. |
| `icon` | Optional package path ending in `.svg`, `.png` or `.ico`. | Browser-tab icon while the app is open full-page. |
| `brand` | Optional `{ mark, motion, tagline, palette }`. | The app's loading screen. See [Loading screen and About card](#loading-screen-and-about-card). |
| `licence` | Optional. | License trust for paid apps. See [Licenses for paid apps](#licenses-for-paid-apps). |

### Fields from a newer Inlay

A package built for a newer Inlay should still install on an older one wherever that is safe.

- **Optional blocks ignore fields they do not know.** In `licence`, `brand` (including its palette), `transport` and `dataHistory`, a field this Inlay does not know is ignored. The install still succeeds, the field stays in the stored manifest so a later Inlay uses it without a reinstall, and Applications names the ignored fields after the upload. The install result lists them as `manifestWarnings: [{ field, message }]`.
- **Declare what the app cannot run without in `requires`.** Besides `kinetic-client` and `local:<operation>@<major>`, any token of the form `<kind>` or `<kind>:<value>` (for example `inlay-feature:<name>`) installs on every Inlay. An Inlay that does not offer a token refuses to start the app with `HOST_REQUIREMENT_UNMET`, so the app never runs half-understood.
- **Everything else stays strict.** The component declarations (`nativeApps`, `menus`, `queries`, `reports`, `searches`, `bpm`, `schedules`, `backends`, `dependencies`, `layers`) decide what Inlay writes into Kinetic and refuse what they do not know.

### Choosing the access menu

Who may **open** the app and use its saved data is decided by its menu items and the folders they sit in (see [Who can use an app](ADMIN-GUIDE.md#who-can-use-an-app)): a user needs the codes of one of the app's menu items and every folder above it. An app with no menu item of its own may be used by anyone signed in. None of this decides who may manage the app: uploading, activating, repairing and deleting always need the Security Manager flag.

Inlay checks only its own calls this way: opening the app, its queries, reports, saved data, user state and license status. Calls your app makes with `functions.call` and `bo.call` go straight to Kinetic on the user's session; the security Kinetic sets for that Function library or business object applies to them. A Function of your own that does more than the caller's own permissions allow must check access itself (see [Checking access in your own Functions](#checking-access-in-your-own-functions)).

`accessMenu` is optional and does not gate the app. When it names an existing, enabled menu with a security code, the rows Inlay creates for the app take that code: menu items, saved-data rows and schedules. Without one, or when the menu is missing or disabled, a new menu item takes the **Inlay** folder's code and, once placed at activation, the code of the folder it was placed in; saved-data rows take `SEC000` and schedules `INLAYADM`. A saved-data row's own code is not the access boundary: Inlay's item check is.

Every new menu item starts in the **Inlay** folder (`INLAYMN`), which only security managers can open; `menus[].parentMenu` is only the folder the package suggests. When the administrator activates the app, the review asks **Where should this appear?** for each new stable menu item and offers the suggestion. The chosen folder is checked during the review: a folder that is missing, disabled, not a folder or without a security code is refused by name before anything is written. The Kinetic main menu itself (`MAINMENU`) is refused, because Kinetic does not show items placed directly in it. Kinetic leaves a folder the user cannot use, and every item inside it, out of that user's menu, and Inlay applies the same folder chain on its own calls. Each native app a package declares (`nativeApps`, including the one behind the app's own menu item) also gets a shortcut in the **All apps** folder (`INLAYALL`), with that folder's code, for administrators. A shortcut never counts as one of the app's items.

After installation the administrator owns these settings. Inlay reads the codes and folders at every check, so a change takes effect at once. Activation and repair keep each item's security code, folder, order and name as the administrator left them. See [Changing security, folders and menu items](ADMIN-GUIDE.md#changing-security-folders-and-menu-items).

How to choose:

- **No access menu** is right for an app that ordinary users open. The administrator places its menu item in a folder they can open when activating. In the starter kit, leave `accessMenu` out of `inlay-app.json`; the kit adds nothing, and prints the access each package asks for.
- **`INLAY`** (the Applications menu) is right for administrator tools and for first tests: the app's rows keep the Applications code (`INLAYADM`, security managers only, when Simia Setup created it), wherever its item is placed. The restriction is exactly the Applications menu's: where that menu has a code every user passes, so does the app's new item.
- An administrator can override the package's value under **Package options**, **Access menu**, when uploading. Left empty (it shows "Package default"), the package's value is used.

### Identifier rules

Identifiers for components (`id` fields) follow these rules, checked by `inspectPackage`:

| Field | Pattern |
|---|---|
| `dependencies[].library`, `.function`, `backends[].library`, `nativeApps[].id`, `searches[].id` | `^[A-Za-z][A-Za-z0-9]*$` |
| `dependencies[].contract` | `^[a-z][a-z0-9.-]*$`, unique in the package |
| `queries[].id`, `reports[].id`, `menus[].id`, `menus[].parentMenu`, `schedules[].id`, `bpm[].id` | `^[A-Za-z][A-Za-z0-9_-]*$` |
| `backends[].path` | `backend/<name>.efxj` |
| `queries[].path` | `queries/<name>.baq` |
| `reports[].path` | `reports/<name>.rdl` |
| `searches[].path` | `searches/<name>.json` |
| `nativeApps[].path` | `native/<name>.json` |
| `bpm[].path` | `bpm/<name>.bpm` |

There are no count or length limits on declarations. Kinetic field limits still apply where a value becomes a Kinetic field, for example a menu title of up to 40 characters.

## Giving the app its own menu item

### The short form

Add `menu` to the `inlay` block and call `expandAppMenu` before writing `manifest.json`:

```js
built.manifest.inlay.menu = true;
// or, with a suggested folder: built.manifest.inlay.menu = { title: 'Greeter', parentMenu: 'SALESMN', order: 100 };
built.manifest = expandAppMenu(built.manifest);
```

| Field | Default | Meaning |
|---|---|---|
| `title` | `inlay.name`, else `appId` | Menu text. |
| `parentMenu` | `INLAYMN` | The folder the package suggests. Every new item starts in the **Inlay** folder (`INLAYMN`, security managers only); Applications offers the suggestion when the administrator places the item at activation, if that folder exists on the site. Do not suggest `MAINMENU` (Kinetic does not show items placed directly in it), `INLAYALL` (All apps holds only administrators' shortcuts, and no item may be placed there) or `INLAYAPP` (retired). |
| `order` | `100` | Position in the folder, set when the item is created. Whole number from 0 to 2,147,483,647. |
| `enabled` | `true` | Whether the item shows once the app is active. |
| `id` | `Main` | Logical name of the menu declaration. Keep it stable across versions. |
| `nativeAppId` | `InlayEntry` | Logical name of the view that opens the app. Keep it stable across versions. |

An object may give any of these fields; `expandAppMenu` fills each missing one with its default. For example, `{ title: 'Greeter', parentMenu: 'SALESMN' }` becomes the title `Greeter` suggesting the folder `SALESMN`, order `100`, enabled, with menu `id` `Main` and view `InlayEntry`; without `parentMenu` it suggests the **Inlay** folder (`INLAYMN`). `menu: true` is the same as `{}`, and `menu: false` removes the field and adds nothing. Any other field name is refused.

`expandAppMenu` writes two declarations: a host entry and a menu item that targets it.

```json
"nativeApps": [
  { "id": "InlayEntry", "title": "Greeter",
    "hostEntry": { "contract": "inlay/native-editor-entry/1", "selector": "active" } }
],
"menus": [
  { "id": "Main", "title": "Greeter", "parentMenu": "SALESMN", "enabled": true, "order": 100,
    "entryContract": "inlay/entry/2", "target": { "kind": "native-app", "id": "InlayEntry" } }
]
```

- **Host entry.** A small dashboard view whose only job is to open the app's active version full-page. The package carries no file for it: Inlay builds the view from its own template at activation. `contract` must be `inlay/native-editor-entry/1` and `selector` must be `active`. Do not add `path`.
- **Stable menu item.** `entryContract: "inlay/entry/2"` keeps one menu item across all versions. Each activation points it at the new version's view and applies the title.
- The short form does not set `launch`. Add `"launch": { "kind": "native-app", "id": "InlayEntry" }` if **Open** in Applications should also use the host entry.

Write the full form by hand only when you need more than one menu item or a layer target. A hand-written declaration must not reuse the `id` or `nativeAppId` the short form uses.

### Menu rules

- `parentMenu` is a menu ID the package suggests; it need not exist. The **Inlay** folder (`INLAYMN`) must exist and be enabled, because every new item starts there; Simia Setup creates it.
- `enabled` must be given explicitly, and `order` must be a whole number from 0 to 2,147,483,647.
- `target.kind` is `native-app` or `layer`, and `target.id` must be declared in the same package.
- Inlay generates the Kinetic menu IDs (`IM` plus six hexadecimal characters). The manifest `id` is only a logical name, so it has no eight-character limit. Never hard-code a generated ID: read it from Inspect or the activation review.
- Inlay never changes menu security. A new item takes the access menu's current security code, or the **Inlay** folder's code without one, and an item placed at activation takes its folder's code; an existing item keeps the code the administrator gave it. An administrator's later move in Menu Maintenance is kept.
- Only stable items (`entryContract: "inlay/entry/2"`, which the short form writes) can be placed at activation. A menu without it is created per version and stays in the **Inlay** folder.

### Moving and renaming the item

The item is placed once, when the version that creates it is activated (**Where should this appear?**). Later versions never move or reorder it. An administrator changes the title, folder, order and visibility per system in Applications: **Manage versions**, **Menu**, **Edit menu**, **Review change**, **Apply**. These settings survive later activations. Users see menu changes after they sign out of Kinetic and sign in again.

## Calling native services from the app

Always wait for the connection first:

```js
const epicor = await inlay.ready();
```

Calls run on the signed-in user's Kinetic session, with that user's permissions. Every call is asynchronous. Arguments and results are native Kinetic shapes; Inlay does not reshape them. Only plain data crosses into your app: a live dialog, DOM node or object with methods cannot be a result.

### Functions

```js
const result = await epicor.functions.call('SomeLibrary', 'SomeFunction', { Input1: 'value' });
// result holds the Function's named outputs, for example { Output1: '…' }
```

- For a Function your package installs, take the library name from `inlay.application.bindings()` (see [Server Function libraries](#server-function-libraries)).
- For a Function managed separately on the system, pass its real library and Function IDs.

### Business objects

```js
const parts = await epicor.bo.call('Erp.BO.PartSvc', 'GetList', {
  whereClause: "PartNum = 'NO-SUCH-PART'",
  pageSize: 1, absolutePage: 0
});
```

A failed call rejects with an error that keeps `status`, `nativeCode` and the native response (`error`). To control native error handling, pass `{ native: { suppressException: true, returnErrorObject: true } }` as the fourth argument.

### Native services and DataViews

```js
const company = await epicor.dataViews.get('Constant').call('get', 'CurrentCompany');
const rows = await epicor.services.get('ErpBaqService').call('executeBaq', 'MyQuery', { executeOptions: { topN: 10 } });
```

A service or DataView wrapper has four methods:

| Method | Use |
|---|---|
| `call(method, ...args)` | Call a native method with positional arguments. |
| `callWithOptions(method, args, options)` | The same, with transport options. |
| `read(property)` | A copy of a property, for example `read('curDataRow')`. Editing the copy changes nothing on the server. |
| `observe(method, args, onValue, onError, options)` | Subscribe to a native Observable. Resolves with an asynchronous `stop()` function. `options.pick` selects the event fields to send. |

Which services and DataViews exist depends on the Kinetic screen and release. Use the methods that release provides.

### Events

```js
const stop = await epicor.events.on('MyApp.changed', value => console.log(value));
await epicor.events.broadcast('MyApp.changed', { id: 123 });
await stop();
```

### Toasts and confirmations

```js
await epicor.services.get('EpMessageHandlerService').call('handleMessage', {
  type: 'Toast', level: 'info', message: 'Saved.'
});
const answer = await epicor.services.get('EpMessageHandlerService').call('handleMessage', {
  type: 'Slideout', level: 'info', title: 'Confirm', message: 'Continue?', buttons: 'yesNo'
});
if (answer?.result !== 'Yes') return;
```

The `Toast` message shows in the Kinetic message area outside your app. For notices inside your app, with an action such as Undo, use `inlay.toast` (SDK guide, "Notices").

### Searches and other shared result slots

Native searches and some event actions write the shared `actionResult` and `searchResult` slots. Wrap the whole sequence in `epicor.workflows.withNativeResultSlots(async () => { … })` so another region on the page cannot use the slots at the same time. `apps/reference/workflows.mjs` in the Inlay source has a working Part search.

### More examples

The Reference app in the Inlay source (`apps/reference/`, built by `scripts/build-reference.mjs`) has 27 working examples: BAQs with parameters and paging, an updatable BAQ, Functions, business objects, toasts, confirmations, searches, a tracker in a slider, events, DataView changes, Ferry file transfer and report rendering. The calls are in `apps/reference/workflows.mjs`.

## Server Function libraries

An app can install its own Function library. The app then calls it through its bindings.

### Declare it

```json
"dependencies": [
  { "kind": "function", "library": "Greeter", "function": "Greet", "contract": "example-greeter.greet.v1" }
],
"backends": [
  { "library": "Greeter", "path": "backend/Greeter.efxj" }
]
```

- Each Function the app calls is a `dependency`. `contract` is a name you choose, unique in the package.
- A `backend` installs a library from the package. It must provide at least one declared dependency. The library name must not be `Inlay`.
- A dependency without a backend is a prerequisite: that Function must already exist on the system, with Notes equal to the contract.

### The library file

The file is a Function library export in Backup form (`.efxj`, JSON). `inspectPackage` checks:

- `Mode` is `"Backup"`, and `LibraryId` and `Library.OriginalID` equal the declared `library`.
- `Library.Functions` has at least one Function, and `Library.LibraryReferences` is an array.
- The library is not private and not disabled.
- Each declared Function is public, enabled, not invalid, has `Kind` 2, and its `Notes` equal the dependency's `contract` exactly.

You can produce the file in two ways:

- **Generate it in the builder**, as `example-greeter` does. `Body` is a JSON string with `Code` (the C# body) and `Usings`. `FunctionSignature` lists inputs (`Response: false`) and outputs (`Response: true`), each numbered from 1. `scripts/build-reference.mjs` in the Inlay source generates a larger library the same way.
- **Export it** from Function Maintenance on a development system running the same Kinetic release. Set each called Function's Notes to its contract before you export.

Inlay sets the library's `GlobalID`, `OwnedByCompany`, `Owner`, `LibraryMappings`, `Published`, `Private` and `Disabled` itself before it imports the library. You may leave out `GlobalID`, `OwnedByCompany`, `Owner` and `LibraryMappings`, as the example does; any values you give are replaced.

The server checks more than `inspectPackage` does. At upload it also refuses a library unless:

- every Function in it (not only the declared ones) has `Kind` 2, a unique `FunctionID` of letters and digits, and is enabled and not invalid;
- each `Body` is a JSON string whose `Code` and `Usings` are both strings (`Usings` may be `""`);
- in each signature, every `ArgumentName` is letters and digits starting with a letter, and unique across inputs and outputs ignoring case; `Order` and `ParameterID` start at 1 and are unique per direction; `DataType` is not empty.

### How the Function body sees its inputs and outputs

Kinetic software compiles `Code` as the body of the Function. Each signature entry becomes a C# variable named by its `ArgumentName`, of its `DataType`:

- **Inputs** (`Response: false`) hold the values the caller passed. In the example, `Name` and `Salutation` are `string` variables.
- **Outputs** (`Response: true`) are variables you assign. In the example, `Greeting = …` sets the output, and the caller receives `{ Greeting: '…' }`.
- **Nulls.** A string input can be `null`, for example when the caller passes `null`. Guard it in code, as the Reference app's `Echo` does: `Length = (Message ?? "").Length;`.
- **Usings.** `Usings` is the block of `using` lines for the body, one per line, for example `"using System;\r\nusing System.Linq;"`. Inlay adds none. Which namespaces Kinetic software adds on its own depends on the release, so list every namespace your code uses.
- **References.** To use a business object, another library or an extra assembly, add it to `Library.LibraryReferences`. Inlay's own builders use `{ "ReferenceType": 2, "ReferenceID": "ICE:BO:DynamicReport" }` for a business object service, `{ "ReferenceType": 0, "ReferenceID": "Newtonsoft.Json.dll" }` for an assembly, and `{ "ReferenceType": 3, "ReferenceID": "<LibraryID>", "Updatable": false }` for another Function library. `scripts/build-reference.mjs` shows a library that references three business objects.

### What Inlay does with it

- Each company and app gets **one** library per declared backend. Its name is generated (for example `InlayGreeter`). A new version replaces the code inside that library; it does not add a library per release.
- Activation backs up the previous code, imports, compiles, checks and publishes. A compile error stops activation and keeps the previous version active. Compiler warnings are shown but do not block.
- Each Function gets an internal endpoint per version. The SDK maps your call to it, so you always call the Function by its own name.
- After an update, a window still running the old version gets `BACKEND_RELOAD_REQUIRED` when it calls the server. Reopen the app.

### Call it

```js
const epicor = await inlay.ready();
const bindings = await inlay.application.bindings();
const greet = bindings.find(b => b.kind === 'function' && b.library === 'Greeter' && b.function === 'Greet');
if (!greet) throw Error('The Greet Function is not installed.');
const { Greeting } = await epicor.functions.call(greet.installedLibrary, 'Greet', { Name: 'World', Salutation: 'Hello' });
```

Never copy an installed library name from one system into your code. It can differ on another system or company.

### Referencing shared libraries

A packaged library may reference an existing shared library (for example Ferry) with a normal reference in `LibraryReferences`:

```json
{ "ReferenceType": 3, "ReferenceID": "Ferry", "Updatable": false }
```

Inlay checks that the referenced library exists, is enabled, is not private and is mapped to the company, and lists it in the review. Inlay never changes or deletes a shared library. With the starter kit, list the library under `server.references.libraries` in `inlay-app.json` instead; the kit writes this reference, and one to `Inlay` beside it. A reference from one of the package's own libraries to another is refused.

### Checking access in your own Functions

Your app's Functions are called with `functions.call`, which Inlay does not check. Kinetic lets any signed-in user of the company call a published Function, whoever may open the app. So a Function must check access itself when it returns or changes data beyond what the caller's own Kinetic permissions already allow. **This is required** for, for example, a Function that reads with a direct database query, runs a business object as a different user, writes on another user's behalf or skips a business object's own checks. A Function that only calls business objects and BAQs on the caller's session needs no check: Kinetic applies the caller's own permissions.

Inlay's `AppAccess` Function does the check in one line. Reference the `Inlay` library:

```json
{ "ReferenceType": 3, "ReferenceID": "Inlay", "Updatable": false }
```

and call it first in the Function body, with your app ID:

```csharp
this.EfxLib.Inlay.AppAccess("example-greeter");
// Reached only when the caller may use the app.
```

| | |
|---|---|
| Signature | `AppAccess(iAppId: string) -> oStatus: string` |
| Passes | Returns `{"contract":"inlay/app-access/1","appId":"…","allowed":true}`. |
| Anything else | Throws an `Ice.BLException`; your Function stops there and the caller gets the error. The exception's `Data["Inlay.Code"]` is `ACCESS_DENIED` when the user may not use the app, or another code when the check could not run (for example `ACCESS_UNAVAILABLE`). |

It applies the same rule as Inlay's own calls, read live each time: the app must be installed and enabled in the company, and the user must pass the codes of one of the app's menu items and every folder above it (an app with no menu item passes for anyone signed in) (see [Choosing the access menu](#choosing-the-access-menu)). Do not catch the exception to carry on: an error the check cannot explain also means no.

**`AppAccess` answers one question only: may this user use the app.** It does not decide what the user may see or change inside it. An app placed in a folder every user can open, or with no menu item, admits everyone. So a Function that reads other users' data or manager-only records must also check its own audience after `AppAccess`: for example, that the caller is a security manager, or passes the record's own security code. A Function that reads the database directly must never return more than the caller could read through the normal business object or BAQ.

```csharp
this.EfxLib.Inlay.AppAccess("example-greeter");
// The app is open to everyone; other users' requests are for security managers only.
bool manager = Db.UserFile.Any(u => u.DcdUserID == Session.UserID && u.SecurityMgr);
if (!manager && iUserId != Session.UserID)
    throw new Ice.BLException("You can see only your own requests.");
```

**Unpublished or private is not access control.** Any signed-in user can call a Function in an unpublished library directly, through its staging REST route (`api/v2/efx/staging/<company>/<library>/<function>`); only the company route refuses it. Hiding a library or leaving it unpublished therefore protects nothing. Apply the rules above to every Function in your app's libraries, published or not: where a check is required, call `AppAccess` (or apply your own check) as if any signed-in user may call the Function with any input.

## Queries and reports

### BAQs

```json
"queries": [
  { "kind": "baq", "id": "MyOpenOrders", "path": "queries/MyOpenOrders.baq" },
  { "kind": "ubaq", "id": "MyEditableOrders", "path": "queries/MyEditableOrders.baq" }
]
```

- The file is a BAQ export (`.baq`) from BAQ Designer, from the same Kinetic release as `inlay.target`.
- An ordinary BAQ may contain only `BAQVersion`, `DynamicQuery`, `DynamicQueryDesign` and `QueryDependencies`. An updatable BAQ (`ubaq`) must also contain its update directives (`version` and `BpMethodDataset`).
- Each installed query gets an app-specific ID. Read it from the binding's `installedQuery`.

Read a declared query through Inlay, by its declared `id`:

```js
const result = await inlay.application.queries.read({ queryId: 'MyOpenOrders', parameters: { Customer: 'ABC' } });
// result: { rows, errors, executionInfo, queryId, paging }
```

Page through a large result:

```js
const stop = new AbortController();
for await (const page of inlay.application.queries.pages({ queryId: 'MyOpenOrders', parameters: {}, pageSize: 100, signal: stop.signal })) {
  console.log(page.rows.length, page.paging.hasMore);
}
```

`parameters` keys are BAQ parameter IDs; an unknown parameter is refused. You can also run the installed query with the native service:

```js
const binding = (await inlay.application.bindings()).find(b => b.kind === 'baq' && b.id === 'MyOpenOrders');
const rows = await epicor.services.get('ErpBaqService').call('executeBaq', binding.installedQuery, { executeOptions: { topN: 10 } });
```

To update rows of an updatable BAQ, call `Ice.BO.DynamicQuerySvc` `UpdateByID` with the installed query ID and rows whose `RowMod` is set, then check `returnObj.Errors` as well as exceptions. `apps/reference/workflows.mjs` shows it.

### Reports

```json
"reports": [
  { "kind": "baq-report", "id": "OrdersReport", "query": "MyOpenOrders",
    "path": "reports/OrdersReport.rdl", "title": "Open orders" }
]
```

- `query` must name an ordinary `baq` declared in the same package.
- The RDL must be self-contained and use the system's shared report data source. `apps/query-probe/InlayProbe.rdl` in the Inlay source is a working example.
- Inlay creates the BAQ report, its style and the layout. It never overwrites a report or layout it does not own.

Render a declared report as a PDF:

```js
const pdf = await inlayHost.services.call('app.report.render', { reportId: 'OrdersReport' });
// pdf: { fileName, mediaType: 'application/pdf', base64 }
```

### Searches

- Quick Search: `{ "kind": "quick-search", "id", "query", "path": "searches/<name>.json" }`. `query` names a declared ordinary BAQ.
- Named Search: `{ "kind": "named-search", "id", "path", "quickSearch"? }`. `quickSearch`, when given, names a declared Quick Search.

The JSON file is a complete native tableset for exactly one search, with its related rows only. A search marked as a system or default search is refused.

## Settings and saved records

Settings and records belong to the app ID, not to a version. They survive updates and app deletion.

### Declare them

```json
"configuration": { "salutation": "Hello", "pageSize": 50, "showTotals": true },
"seedData": {
  "Favorites": [ { "id": "Main", "caption": "Main view" } ],
  "Notes": []
}
```

- `configuration` holds default settings: strings, finite numbers or booleans.
- `seedData` declares collections. Each record has a unique string `id` and scalar fields. Declare a collection with `[]` if it starts empty: the app can only write collections the active version declares.
- Activation adds missing settings and new seed records only. It keeps existing values, and it does not recreate a seed record a user deleted.

### Read and write them

```js
const settings = await inlay.application.configuration(); // saved settings, plus region overrides

const current = await inlay.application.data.read();
// current: { hash, settings, collections: { Favorites: [...], Notes: [...] }, ... }
await inlay.application.data.update({
  expectedHash: current.hash,
  upsert: { Notes: [ { id: 'n1', text: 'Check stock' } ] },
  remove: { Favorites: ['Main'] }
});
```

- `upsert` replaces whole records by `id`. It does not merge fields.
- `settings` in an update needs a Security Manager. Administrators normally change settings in **Applications**, **Manage versions**, **Settings**.
- If the data changed since you read it, the update is refused with "Application data changed. Reload before saving." Read again and let the user review. Do not retry automatically.
- If two saves start from the same data, Inlay keeps both. An administrator reconciles them in **Inspect saved data**.
- Do not store secrets or large business datasets here.

### Per-user preferences and drafts

For per-user UI state, use `inlay.preferences` and `inlay.drafts` (see [Native host API](HOST-API.md)). Check that they exist first.

## BPM directives and scheduled Functions

### BPM directives

Put the native `.bpm` export of the directive in the package and declare it exactly:

```json
"bpm": [{
  "id": "CheckExample",
  "path": "bpm/CheckExample.bpm",
  "directiveId": "11111111-2222-4333-8444-555555555555",
  "source": "BO",
  "method": "Ice.BO.UserFile.GetByID",
  "phase": "pre",
  "scope": "company",
  "order": 10,
  "enabled": false
}]
```

| Field | Rule |
|---|---|
| `directiveId` | The directive's GUID in the export. Not all zeros. |
| `source` | `BO` (method directive) or `DB` (data directive). |
| `method` | Starts with `Ice.` or `Erp.`. |
| `phase` | `BO`: `pre`, `base` or `post`. `DB`: `in-transaction` or `standard`. |
| `scope` | `company`, `tenant` or `global`. Global needs native global security. |
| `order` | Whole number from 0 to 2,147,483,647. |
| `enabled` | Must be given. |

Every field must match the export; change the directive and export it again rather than editing the manifest only. Inlay installs the directive disabled, checks that it compiles and reads it back, then applies the declared enabled state. Directives that use form customizations are refused. Query (UBAQ) directives belong in the UBAQ export, not here.

### Scheduled Functions

```json
"schedules": [{
  "id": "Nightly",
  "agentId": "SystemTaskAgent",
  "contract": "example-greeter.greet.v1",
  "enabled": true,
  "startsAt": "2027-01-01T02:00:00Z",
  "frequency": { "kind": "daily", "time": "02:00", "timeZone": "UTC" },
  "parameters": { "Name": "Scheduler", "Salutation": "Hello" }
}]
```

| Field | Rule |
|---|---|
| `agentId` | An existing Task Agent ID. Inlay never creates or restarts an agent. |
| `contract` | A declared Function dependency. |
| `enabled` | Must be given. |
| `startsAt` | Exact UTC time: `YYYY-MM-DDTHH:mm:ssZ` or with `.mmm` milliseconds. |
| `frequency` | `{ "kind": "once" }`; `{ "kind": "interval", "minutes": n }` (n at least 1); `{ "kind": "daily", "time": "HH:mm", "timeZone" }`; or `{ "kind": "weekly", "time", "timeZone", "days": [0-6] }` with unique days. |
| `parameters` | Optional. Named inputs of the Function. |

Use a time zone name the system's schedule service accepts; local validation cannot check that. Schedules are enabled last, after the new version is active. Activation and repair wait while a scheduled run of the app is in progress.

## Shared providers: code editor, accessibility, HTML sanitizing, charts

With the starter kit, switch providers on in `inlay-app.json` (`charts`, `three`, `nexus`, `monaco`, `html`, `axe`; see [Getting started](GETTING-STARTED.md#4-make-it-yours)). This section explains the declarations the kit writes, for apps with a build of their own.

Inlay installs six shared resource packages on every system: `inlay-provider-monaco` (Monaco code editor), `inlay-provider-axe` (axe accessibility checks), `inlay-provider-html` (DOMPurify HTML sanitizing), `inlay-provider-charts` (Apache ECharts charts and maps), `inlay-provider-three` (three.js 3D scenes) and `inlay-provider-nexus` (Nexus diagrams of linked things). Use them instead of bundling your own copy.

Charts, 3D views and diagrams have guides of their own:

| Guide | Acquire with | Copy into your app |
|---|---|---|
| [Charts](CHARTS.md) | `await inlay.client.charts.acquire()` | nothing |
| [3D views](3D-VIEWS.md) | `await globalThis.InlayThree.acquireThree(inlay)` | `sdk/helpers/three/inlay-three.js` |
| [Diagrams](DIAGRAMS.md) | `await globalThis.InlayNexus.acquireNexus(inlay)` | `sdk/helpers/nexus/inlay-nexus.js` |

Charts, three.js and Nexus entries carry more fields than the others. `threeManifest()`, `nexusManifest()` and `chartsManifest()` in the helper modules (`sdk/helpers/*/*.mjs`) return the exact `packages` and `providers` entries. Nexus came with Inlay 1.1.2; on an older system an administrator installs it as a package of its own, so keep it optional if your app must run there.

Declare each provider you use at the top level of the manifest, beside `inlay`:

```js
built.manifest.packages = {
  monaco: { appId: 'inlay-provider-monaco', selection: 'active' },
  html: { appId: 'inlay-provider-html', selection: 'active' }
};
built.manifest.providers = {
  monaco: { source: 'shared', alias: 'monaco', selection: 'active' },
  html: { source: 'shared', alias: 'html', selection: 'active' }
};
```

Add these lines before `expandAppMenu` and the ZIP is written.

- A `packages` alias names an `appId` and `selection: "active"`. Without `optional`, or with `optional: false`, the package is required: Inlay keeps the app staged until the provider is installed, and refuses to remove a provider an enabled app needs. With `optional: true`, which the starter kit writes unless you say otherwise, the app activates without it, and acquiring the missing provider fails with `RESOURCE_MISSING` (`RESOURCE_DISABLED` when it is installed but switched off).
- A `providers` entry's key is the name you pass as `provider`. Use `monaco`, `axe`, `html` and `charts`, which are the SDK's defaults. `source: "shared"` uses the alias named by `alias`. Give `selection: "active"`.
- Acquiring a provider you did not declare fails with `PROVIDER_UNDECLARED`.
- **Who may read a declared package:** anyone who passes your app's own access check. The administrator approved the dependency when activating your app, and a shared package cannot be opened on its own. The package's own access menu (`INLAY` for Inlay's providers) only decides who sees and manages it in Applications. So an app that ordinary users open can use Monaco for users who cannot open Applications.

**Always use `selection: "active"` for Inlay's shared components:** `inlay-provider-monaco`, `inlay-provider-axe`, `inlay-provider-html`, `inlay-provider-charts`, `inlay-provider-three`, `inlay-provider-nexus` and `inlay-about`. Each system runs one build of each, published with Inlay (Monaco and HTML `1.0.0-build.2`, axe and About `1.0.0`, charts `1.3.4`, three.js `1.0.3`, Nexus `1.2.1`; Applications shows a `-build` revision without that ending). Inlay refuses an app version that pins its own build of Monaco, axe, HTML, charts or About: an exact `revision` on a `packages` alias for one of those five packages, or an `artifactDigest` on a `source: "shared"` provider entry that uses such an alias. The refusal applies when the version is uploaded, installed or activated, with error code `SHARED_COMPONENT_PINNED` and this message for the administrator:

> &lt;App name&gt; does not work with this version of Inlay because it was built for a different one. Get an updated &lt;App name&gt; from its publisher and install that.

A version that is already active keeps running. To fix the refusal, change the declarations to `selection: "active"` and publish a new version of the app. Pinning a `revision` or `artifactDigest` of your own resource packages is still allowed.

Use them:

```js
await inlay.ready();
const editor = await inlay.client.editor.acquire();          // provider 'monaco'
const view = editor.monaco.editor.create(document.getElementById('code'), { value: 'select 1', language: 'sql' });

const html = await inlay.client.html.acquire();              // provider 'html'
const clean = html.sanitize('<img src=x onerror=alert(1)>Hello');

const safeMarkdown = await inlay.client.markdown.renderSafe('**Bold**', { provider: 'html' });

// When finished (closing the app also releases them):
view.dispose(); editor.release(); html.release();
```

`inlay.client.accessibility.acquire()` returns the axe provider the same way. A missing, disabled or mismatched provider is an explicit error; nothing falls back silently.

## The page your app runs in

### How the app is mounted

Inlay mounts your page inside an open shadow root, on a host element (a `section`) in the Kinetic page. It is not an iframe. This is the same on every Kinetic version Inlay supports. Inside your scripts:

- `document.getElementById`, `document.querySelector` and `document.querySelectorAll` search your app only.
- `document.body` and `document.head` are your app's own elements.
- `document.addEventListener` listens on your app's shadow root. There, `event.target` is the real element in your app.
- `window.addEventListener` listens on the Kinetic page's window, and receives only events that come from your app. There, an event from inside your app has `event.target` set to the shadow host, not to the element that was clicked or focused. The browser does this for every listener outside a shadow root.
- `document.activeElement` is **not** scoped. It returns the element focused in the Kinetic page, which is the shadow host, not the control that has focus in your app.
- `window.event` is not set while a listener handles an event from inside your app, because the browser leaves it unset for events in a shadow tree. React 18 and later read it to give updates made in plain (non-React) listeners a high priority; here they get the default priority and render a moment later. A library that records a key press as state and acts on the next render (React Flow's `deleteKeyCode`, for example) can then miss a quick press. Handle such keys in your own key handler, or read the key from the event itself.
- `window` in your scripts is your app's own global scope. A value you set as `window.name = …` is found again as `window.name`. A bare `name` looks it up in the Kinetic page instead, and does not find it, so always write `window.` for values you put there yourself.

The local test host (see "Testing your app the way Inlay mounts it") reproduces all of this, so these mistakes fail in your own tests.

### Finding the real target of an event

A `window` listener that checks `menu.contains(event.target)` sees the shadow host, which is never inside your menu. An "outside press closes the menu" check then closes the menu on every press, including presses on the menu's own items, so the items cannot be clicked. Use the first element of the event's path instead:

```js
function eventTarget(event) {
  return event.composedPath ? event.composedPath()[0] : event.target;
}

window.addEventListener('pointerdown', event => {
  if (!menu.contains(eventTarget(event))) closeMenu();
}, true);
```

`event.composedPath()` lists the elements from the real target outwards, through the shadow root, so its first entry is the element the user pressed. It also works in a normal page. Use it in every `window` listener that reads `event.target`, `event.relatedTarget` (for `focusin` and `focusout`, use `event.composedPath()` for the target, and treat a `relatedTarget` equal to the shadow host as "still inside the app"), or calls `contains()` on either. Or register the listener on `document`, where targets are not changed.

So code that reads `document.activeElement` to move focus with the arrow keys finds the wrong element: the keys do nothing, or jump to the wrong item. Follow shadow roots down to the real focused element instead:

```js
function focusedElement() {
  let element = document.activeElement;
  while (element && element.shadowRoot && element.shadowRoot.activeElement) element = element.shadowRoot.activeElement;
  return element;
}
```

Use `focusedElement()` wherever you would read `document.activeElement`. It also works in a normal page, where it returns `document.activeElement` unchanged.

### Keyboard commands

For keys that must work wherever focus is, such as Escape, register a command rather than a page-level `keydown` listener:

```js
const registration = inlay.commands?.register({ id: 'close-panel', shortcut: 'Escape', allowInEditable: true, execute: () => closePanel() });
if (registration?.status === 'conflict') console.warn('Escape is already used by', registration.commands);
```

Focus can stay on the Kinetic editor that hosts the app. App-scoped commands registered with `allowInEditable: true` still run there. See [Native host API](HOST-API.md#commands-and-focus).

How registration works:

- **Return value.** `register` returns `{ status: 'registered', dispose }`, or `{ status: 'conflict', commands, shortcut }` when another command in the same scope already has that shortcut. Call `dispose()` to remove a command while the app stays open.
- **Closing.** You do not need to unregister on close. The host removes every command when the app closes.
- **Shortcut syntax.** Zero or more of `ctrl`, `alt`, `shift` and `meta`, joined with `+`, then the key as the browser's `KeyboardEvent.key` reports it. Case does not matter. Examples: `Escape`, `Enter`, `ArrowDown`, `ctrl+s`, `ctrl+shift+k`, `alt+F2`. An unknown modifier throws `INVALID_SHORTCUT`; a missing `id` or `execute`, or a repeated `id`, throws `INVALID_COMMAND`.
- **Other fields.** `scope` is `'app'` (the default) or the ID of a region registered with `inlay.focus.registerRegion`. `when()` returning false skips the command. Without `allowInEditable: true`, a command does not run while focus is in an editable element such as an input.
- **Ordinary listeners still work.** `keydown` listeners on your own elements are fine. Commands are checked after your listeners; if your listener calls `event.preventDefault()`, no command runs for that key. Use commands for keys that must work wherever focus is.

### Closing: `inlay:close`

```js
const requests = new AbortController();
addEventListener('inlay:close', () => {
  requests.abort();
  // Stop timers, subscriptions and editors here.
}, { once: true });
```

The handler runs once, synchronously, before Inlay removes the app. It cannot delay or cancel the close, and it is not a place for an asynchronous save. After close, check a flag before a late result changes the screen.

For "save before leaving", use `inlay.lifecycle.participate(...)`; see [Native host API](HOST-API.md#lifecycle-save-discard-and-cleanup).

### Theme

`inlay.theme` is present when the host supplies preferences. The host sets `data-inlay-theme` on your app root and CSS custom properties `--inlay-surface`, `--inlay-foreground`, `--inlay-muted`, `--inlay-border`, `--inlay-accent`, `--inlay-danger` and `--inlay-focus`.

```js
const theme = inlay.theme;
const current = theme?.current();        // { choice, resolved: 'light' | 'dark', tokens, ... }
const stop = theme?.subscribe(value => console.log(value.resolved));
```

Follow the shared light/dark choice unless your app has a reason not to. Check every screen in both themes.

### Optional host services

`inlay.lifecycle`, `inlay.navigation`, `inlay.commands`, `inlay.focus`, `inlay.preferences`, `inlay.drafts` and `inlay.theme` exist only when the host provides them. Check each before use. Full details are in [Native host API](HOST-API.md).

The host does not hide or replace the Kinetic title bar or menus. Do not build features that depend on that.

### Package files

`inlayHost.files` reads verified files from your package, synchronously, without a network request:

```js
const config = inlayHost.files.readJSON('/config/defaults.json');
const logo = inlayHost.files.dataURL('/images/logo.svg', { mime: 'image/svg+xml' });
const list = inlayHost.files.list('/images');
```

Methods: `resolve`, `exists`, `stat`, `list`, `readBytes`, `readText`, `readJSON`, `dataURL`. Paths cannot leave the package. Reading a file does not run it.

### The app's identity

```js
const region = await inlay.application.region(); // { id, widgetId, appId }
```

### Loading screen and About card

While the app loads, Inlay shows a loading screen with the app's name and progress. An app can give it its own look in `inlay.brand`:

```json
"brand": {
  "mark": "brand/mark.svg",
  "motion": "breathe",
  "tagline": "Short line under the app name",
  "palette": { "light": { "accent": "#246bbc" }, "dark": { "accent": "#83bfff" } }
}
```

- `mark` is a package path to an SVG, shown in place of Inlay's tiles. It is drawn as an image, so it runs no script and loads nothing external.
- `motion` is one of `breathe` (default), `spin`, `sweep`, `draw`, `weave`, `fill` (follows the real download progress), `still`, or `own` (the SVG animates itself). `draw` and `weave` accept only plain shapes; anything else falls back to `breathe`.
- `palette` sets `background`, `text`, `muted`, `accent` and `track` for `light` and `dark`, each `#rgb` or `#rrggbb`.
- Inlay checks the brand at install and refuses one it cannot use, with a plain message. A brand that fails while drawing falls back to Inlay's look; it never stops the app. With reduced motion, nothing moves.
- An administrator can also set a company look in Applications under **Loading screen**; the company's colors and mark then show alongside the app's. A new brand reaches users with the next installed version; no Repair is needed.
- To check a brand before packaging, run `node scripts/brand-check.mjs manifest.json` (or a brand JSON file) in your Inlay source clone. It applies the same rules as the server and warns about poor contrast.

`inlay.about.show()` opens Inlay's shared About card for your app, with Inlay's animation and sound. It needs no declaration. Without the connection or the shared media package, the card still opens, without the animation.

`inlay.about.app(details)` opens an About card with your own details instead: publisher, support, website, license, notices, plus the Inlay and Kinetic versions the app runs on. It shows no Inlay branding unless you pass `runsOnInlay: true`. See the SDK guide, "About your app".

## Licenses for paid apps

Inlay includes an offline license check (`simia-licence/1`). The publisher signs license keys; administrators add them in Applications; the app decides which features each entitlement unlocks. There is no network call. With no key, or an expired or broken key, the app must still work in its free mode.

Inlay decides no trust of its own. **Your app carries your public signing keys (roots)**, in two places:

1. **The manifest**, so Applications can show which apps accept a key:

   ```json
   "licence": {
     "default": "free",
     "entitlements": ["example.pro"],
     "roots": [ { "id": "example-root-1", "publicKey": "<base64 of the 64-byte P-256 point X then Y, 88 characters>" } ],
     "deny": [],
     "trialUrl": "https://example.com/trial",
     "renewUrl": "https://example.com/renew"
   }
   ```

   `default` is `free` or `required` (the app shows "License required" until a key grants one of its entitlements). Each entitlement matches `^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$`. With no roots, no key counts for the app.

   `trialUrl` is optional: your page for starting a trial. Applications > Licenses shows administrators a **Start a trial** button for it. The button copies the site identity (the `inlay-site-identity/1` JSON) to the clipboard, then opens your page in a new tab exactly as written, with no referrer and nothing added. Your page lets the administrator paste that identity (or upload the saved identity file) and returns a trial site key, which the administrator adds like any other key. It must be an `https` address with no user name or password in it. Inlay ignores license fields it does not know and names them after the upload (see [Fields from a newer Inlay](#fields-from-a-newer-inlay)).

   `renewUrl` is optional: your renewal endpoint, for subscription keys. You can instead put `"renewUrl"` in each license file you issue, beside `key` and `issuer`; Inlay stores it with the key and uses it first, so the address can change without an app update. Applications > Licenses shows **Get renewed key** on a paid key your app accepts. When someone presses it, or once a day when an administrator has turned on "Renew keys automatically", the customer's Epicor server posts `{ "contract": "simia-renew/1", "key", "siteId" (site keys) }` as JSON. Answer `{ "ok": true, "status": "renewed", "licenceFile": { "contract": "simia-licence-file/1", "key", "issuer" } }`, `{ "ok": true, "status": "current", "message" }`, or a refusal `{ "ok": false, "code", "message" }` with an HTTP error status; Inlay shows your message as written. The request comes from the server, not a browser, so no CORS is needed. Inlay adds the renewed file with the usual checks and replaces the old key with it, seats included. Same address rules as `trialUrl`.

2. **Your app's own code**, which does the verifying. Bundle Inlay's checker into your script with Inlay's bundler, so the verdict comes from your code, not from the host:

   ```js
   // src/licence.mjs in your app (the relative path points at your Inlay clone)
   import { checkLicence } from '../../Inlay/src/licence-check.mjs';
   const VENDOR = { roots: [ { id: 'example-root-1', publicKey: '<same key as the manifest>' } ], deny: [] };
   export async function isPro() {
     const licence = await checkLicence(inlay, VENDOR);
     return licence.has('example.pro');
   }
   ```

   In `build.mjs`, produce `app.js` with `const { bundle } = await load('runtime/scripts/bundle-runtime.mjs'); const code = await bundle(entryFile, here);`. The bundler supports named `import { … } from` statements only.

Rules for the check:

- Show the free features at once and switch on paid features when the result arrives. `checkLicence` never rejects; any failure answers free, with `error` set.
- `inlay.licence.get()` returns Inlay's own answer for display. It is not a gate.
- Code on the server that does paid work should check too: call Inlay's `LicenceKeys` Function with your app ID and verify the keys with `server/licence-verify.cs` (included as source in your own Function) against your roots.
- After your server refuses a paid action, call `inlay.licence.get({ refresh: true })` and redraw.

You need your own signing tool that writes `simia-licence/1` keys. The format and the verifier are in `src/licence-format.mjs` and `src/licence-verify.mjs`.

## Versions, updates and rollback

- **Keep the app ID.** Saved data, menu items and owned libraries stay with it. A new app ID is a new app.
- **Change the version for every change to the package.** A stored version never changes. Uploading the same bytes again is harmless; different bytes under an existing version are refused.
- **Update:** build with `--revision 1.0.1`, upload, review and activate. People who have the app open keep the old version until they reopen it.
- **Roll back:** in **Manage versions**, choose an older stored version and **Activate version**. A rollback is always reviewed and confirmed. It restores that version's components; it is not a pointer change.
- **Inspect version** compares a version's components with the system and changes nothing. **Repair version** recreates missing owned components after a review.
- **Disable** turns the app off for all users: menu items, schedules and BPM directives switch off. Versions and data stay.
- **Delete selected version** removes an inactive version and the components only it uses. **Delete app** removes every version and everything the app installed. Saved settings and records are kept and return if the same app ID is installed again in that company. Shared libraries are never deleted.
- If an activation fails, Inlay keeps or restores the previous working version and records what it could not finish. Read the result before trying again.

## Testing and troubleshooting

### Test in this order

1. Build. `inspectPackage` in the builder must pass.
2. Open `index.html` in a browser only to check layout: there is no `inlay` object there, so your "Open this app through Inlay" message should show.
3. Run your UI tests in the local test host (below), so they see the page the way Inlay mounts it.
4. Upload and activate on the test system. Read the whole review.
5. Open the app from its menu item and from **Open** in Applications. Test success, failure, and closing the app mid-call.
6. Check both light and dark themes, and keyboard use.
7. Activate a second version, then roll back, to test your update path.
8. Delete the test app and check the deletion review.

A successful upload is not a test of the app. Native permissions also matter: test with an ordinary user who may open the app's menu item and its folders.

### Testing your app the way Inlay mounts it

A plain browser page has no shadow root, so a bug that only shows inside Inlay's mount passes every local test. Examples are a `window` listener that reads `event.target`, or code that reads `document.activeElement`. The local test host mounts your app the way Inlay does: an open shadow root on a `section`, the same `document` stand-in, the same listener routing, and the same clean-up on close. It uses the same code as Inlay's own host, so the two cannot drift apart.

The test host is `sdk/inlay-test-host.mjs` in the Inlay source: one module with no dependencies, generated from Inlay's host code. Import it from your Inlay source checkout when the tests run, the same way your build finds Inlay (for example a path setting, or a sibling folder). Then your tests always use the mount of the Inlay you build against. If the checkout is not there, make the test fail with a clear message rather than skip, so a missing mount is never mistaken for a pass. Copy the file into your project only if you cannot keep a checkout, and replace the copy every time you update Inlay.

In a browser test (any runner that drives a real browser page):

```js
// INLAY_SOURCE is your path setting for the Inlay source checkout.
const { mountInlayApp } = await import(`${INLAY_SOURCE}/sdk/inlay-test-host.mjs`);

const app = mountInlayApp({
  html: '<button id="tools">Tools</button>',  // your page's body
  styles: [appCss],                           // your CSS files, as text
  scripts: [appJs],                           // your built scripts, as text, in order
  globals: { inlay: fakeInlay }               // stand-ins your scripts expect
});

app.document.getElementById('tools').click();
// ...assertions on app.document, app.shadowRoot and app.host...
app.close();
```

Styles are scoped the way the native host scopes them: `:root` in your CSS means your app's own document element, so custom properties and theme overrides declared on `:root` (for example `:root[data-theme="dark"]`) apply inside the mount, and `getComputedStyle` reads painted colors, outlines and sizes as they will be in the ERP. Set a theme attribute with `app.document.documentElement.setAttribute(...)`.

`mountInlayApp` returns `document` (your app's document stand-in), `window` (its global scope), `shadowRoot`, `host` (the `section`), `body`, `head`, `execute(source)` for running more script, `stats()` (timers, listeners and observers the app still holds; all zero after `close()`) and `close()`.

What it does not provide: the Kinetic page around the host, the native editor, and Inlay's server API. Pass your own stand-ins for `inlay` and anything else your scripts read through `globals`. A stand-in script that sets `globalThis.inlay` itself also works when you pass it first in `scripts`, because `globalThis` in the mount is your app's own scope. Server behavior (Functions, queries, reports, the Task Agent) still needs the test system.

To run these tests unattended, for example in your full test gate, start a private headless browser with `sdk/headless-browser.mjs`, also from the Inlay source:

```js
const { launchHeadlessBrowser } = await import(`${INLAY_SOURCE}/sdk/headless-browser.mjs`);
const browser = await launchHeadlessBrowser();  // { cdp, executable, profile, close }
try {
  // Open a tab on your test page through browser.cdp (the DevTools HTTP endpoint),
  // or connect your browser-test runner to it.
} finally {
  await browser.close();  // stops the browser and deletes its throwaway profile
}
```

It runs in Node with no dependencies. It uses the browser you pass as `executable`, else the one in the `INLAY_BROWSER` environment variable, else the first installed Edge or Chrome. If it finds none it throws, so the gate fails instead of passing without a browser. Each launch gets a new profile in `profileRoot` (the system temp folder unless you pass one), which `close()` deletes.

Inlay's own tests check the test host the same way on every change, including the event target, focus and clean-up behaviors above.

### Startup diagnostics

```js
const startup = await inlayHost.services.call('app.diagnostics.startup');
console.log(startup.acquisition, startup.packageBytes, startup.launchElapsedMs);
```

### Errors when building or uploading

| Message or code | Cause and fix |
|---|---|
| `inlay.menu is a packaging shorthand…` | Call `expandAppMenu(manifest)` before writing `manifest.json`. |
| `Invalid application ID or version (ASCII identifiers)` | Fix `appId` or `revision` (see [Top level](#top-level)). |
| `The inlay. namespace is reserved…` | Choose an app ID that does not start with `inlay.`. |
| An error saying the app needs an update for the current framework | Set `inlay.framework` to `2`. |
| `PACKAGE_INCOMPATIBLE` | `format`, `loader`, `protocol` or `backend` is wrong. Build with `packageAssetTree`. |
| `PACKAGE_ASSET_SET` | A file is missing from or extra to `files`, a slot file has the wrong extension or is used twice, or the page still has an undeclared `<!--HOST_…-->` marker. |
| `PACKAGE_ASSET_HASH: <file>` | A file changed after its hash was recorded. Rebuild. |
| `PACKAGE_ASSEMBLY_SLOT` | A slot marker or `<!--PACKAGE_DATA-->` is missing or appears more than once, or a slot name is invalid. |
| `Invalid or duplicate Function dependency` | Check `library`, `function` and `contract` patterns, and that each contract is unique. |
| `A backend must provide a declared dependency` | Add a dependency for at least one Function in the library. |
| `Backend must be a complete EFXJ backup matching its declared library` | `Mode`, `LibraryId`, `OriginalID`, `Functions` or `LibraryReferences` is wrong. |
| `Packaged backend does not provide the declared public contract` | The Function is missing, not `Kind` 2, private, disabled or invalid, or its Notes differ from the contract. |
| `Incomplete native BAQ package` / `Unsupported BAQ component…` | Use a complete BAQ export; declare an updatable BAQ as `ubaq`. |
| `Invalid report declaration or missing packaged BAQ` | `query` must name a declared ordinary `baq`; `title` must not be blank. |
| `Menu requires a title and an existing parent menu` / `Menu enabled state and sequence must be explicit` | Complete the menu declaration. |
| `Menu target must be a declared native application or customization layer` | Declare the target in the same package. |
| `Invalid native host entry declaration…` | Use `{ "contract": "inlay/native-editor-entry/1", "selector": "active" }` and no `path`. |
| `Configuration must be an object of nonsecret finite scalar values` | Settings must be strings, finite numbers or booleans. |
| Package refused because it was built for another Kinetic release | Build with the `--target` that matches the system. |
| `Offline ZIP tooling (Python 3): …` | Python 3 was not found. Set `INLAY_PYTHON`. |

### Errors when running

| Symptom | Cause and fix |
|---|---|
| No **Install an application** panel | Your account is not a Security Manager. |
| Version stored but no **Open** button | Activate the version. Uploading and activating are separate. |
| Operation queued for a long time | The Task Agent is not running. Do not submit the operation again; check the agent, then follow the job in **Operations**. |
| "Registry changed" or "plan changed" | The system changed after your review. Refresh and review a new plan. |
| Menu item does not appear | Reload the Kinetic home page. Check the item is placed outside the **Inlay** folder and the user passes its code and its folders' codes. |
| Binding not found for a packaged Function | The version is not active, or the `library`/`function` names in your `find` differ from the manifest. |
| `BACKEND_RELOAD_REQUIRED` | A newer version replaced the server code. Reopen the app. |
| A native service or DataView is missing | It belongs to another screen or release. Use what the hosting screen offers. |
| Clone or serialization error | A result held a live object. Return plain data, and use `pick` on events. |
| Arrow keys or focus move to the wrong place | The code reads `document.activeElement`. Use `focusedElement()` above. |
| A quick key press does nothing in a React app (Delete in a diagram, say) | The library acts on the key at its next render, and `window.event` is unset inside the shadow root, so that render comes late. Handle the key in your own key handler (see "How the app is mounted"). |
| A menu or popup closes before its item can be clicked | A `window` listener tests `contains(event.target)`, which is the shadow host there. Use `eventTarget(event)` above, or listen on `document`. |
| `PROVIDER_UNDECLARED` | Add the provider to `packages` and `providers`. |
| `HOST_REQUIREMENT_UNMET` | A token in `inlay.requires` is not offered by this host. |
| A call timed out or the reply was lost | The server may still have done the work. Read the result before retrying. `inlay.diagnostics.recoverResponse(responseId)` recovers a reply without repeating the call. |

More is in [Troubleshooting](TROUBLESHOOTING.md).

## SDK quick reference

Wait for `await inlay.ready()` before any server call.

### `inlay`

| Member | Purpose |
|---|---|
| `ready()` | Resolves with the bridge (`epicor`) once connected. |
| `epicor` | The same bridge. |
| `application.bindings()` | Installed components of the running version (`kind`, `library`, `function`, `installedLibrary`, `id`, `installedQuery`, `installedReport`, …). |
| `application.configuration()` | Saved settings merged with region configuration. |
| `application.region()` | `{ id, widgetId, appId }`. |
| `application.data.read()` / `.update(change)` | Saved settings and records. |
| `application.queries.read(request)` / `.pages(options)` | Declared queries. |
| `application.state.read()` / `.write(state)` | Native document state; needs `inlayHost.capabilities.nativeEditor.stateVersion === 1`. |
| `client` | Shared providers (`editor`, `accessibility`, `html`), `markdown`, `formatting`, `masks`, `jsonPath`, `utilities`, `files`, `gantt`. |
| `ferry` | Ferry file storage and transfer. Methods return `{ ok, value }` or `{ ok, error }`. |
| `licence.get(options)` / `licence.keys()` | License status for display, and stored keys for your own check. |
| `about.show(options)` | Open the shared About card. |
| `about.app(details)` / `about.versions()` | Your app's own About card, with the Inlay and Kinetic versions; the versions alone. |
| `toast.info/success/warning/error(message, options)`, `toast.show(options)`, `toast.clear()` | Notices inside your app. |
| `open(appId, parameters)` | Open another app, or this one, on a record. |
| `application.launch()` | `{ parameters, from }`: what this launch brought and what opened the app. |
| `local` | Local powers from a desktop shell or browser extension. See [Local bridge](LOCAL-BRIDGE.md). |
| `transport.get()` / `.configure(value)` | Transfer chunk preferences. |
| `diagnostics` | `captureConsole`, `exportConsoleRecords`, `responses`, `forgetResponse`, `recoverResponse`, and with some hosts `snapshot`, `register`, `prepareExport`, `exportSnapshot`. |
| `lifecycle`, `navigation`, `commands`, `focus`, `preferences`, `drafts`, `theme` | Optional host services. Check before use. |

### `epicor` (from `inlay.ready()`)

| Member | Purpose |
|---|---|
| `functions.call(library, functionId, parameters, options)` | Call a Function. |
| `bo.call(service, method, parameters, options)` | Call a business object. |
| `services.get(name)` | Native service wrapper: `call`, `callWithOptions`, `read`, `observe`. |
| `dataViews.get(name)` | DataView wrapper with the same four methods. |
| `transaction` | The screen's transaction, same four methods. |
| `events.on(event, onValue, onError)` | Subscribe; resolves with `stop()`. |
| `events.broadcast(event, payload)` | Broadcast an event. |
| `workflows.withNativeResultSlots(run)` | Run a search or action that uses the shared result slots. |
| `http.request(payload, options)` | Complete HTTP response through a named route (advanced). |

Options for `functions.call` and `bo.call`: `signal` (an AbortSignal; canceling stops your wait, not the server's work), `timeoutMs`, and `native` for native transport options.

### `inlayHost`

| Member | Purpose |
|---|---|
| `files` | Read packaged files (see [Package files](#package-files)). |
| `capabilities` | What this host supports. Check before optional features. |
| `services.call('app.report.render', { reportId })` | Render a declared report to PDF. |
| `services.call('app.diagnostics.startup')` | Startup timings and delivery route. |
| `services.call('app.launch', { appId, configuration })` | Open another app. |
| `packages.open(alias, { signal })` | Open a declared resource package's files. |

For the complete lists, see [SDK reference](SDK.md) and [Native host API](HOST-API.md).

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
