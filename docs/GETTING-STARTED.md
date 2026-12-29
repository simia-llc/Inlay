# Getting started: your first Inlay app in minutes

This guide takes you from nothing to your own app running inside Epicor Kinetic software, with changes showing as you save. It uses the starter kit in this repository (`sdk/inlay-app.mjs`). The [developer guide](DEVELOPER-GUIDE.md) explains everything in more depth.

## What you need

- **Node.js 22 or later** and **Python 3** on your computer. If `python` is not Python 3, set `INLAY_PYTHON` to the full path of a Python 3 executable.
- **Git.** You clone this repository with it, and the kit uses it to record in each package which Inlay built it. If `git` is not on your path, set `INLAY_GIT` to the full path of the Git executable. Work from a clone, not a downloaded ZIP of the source: without the Git history the kit cannot build a package.
- **Google Chrome or Microsoft Edge.**
- **This repository**, cloned as `Inlay` into the folder where you keep your apps: `git clone https://github.com/simia-llc/Inlay.git`. It needs no `npm install`.
- **A test system running Inlay 1.0 or later** that you are allowed to change, and a Kinetic account with the **Security Manager** flag (only security managers install apps).

## 1. Create the app

From the folder where you keep your apps:

```text
node Inlay/sdk/inlay-app.mjs create order-desk --name "Order Desk"
```

This makes the folder `order-desk` with a working app:

| File | What it is |
|---|---|
| `inlay-app.json` | The app's ID, version, Kinetic release, files, server Function and Inlay settings. |
| `index.html`, `app.css`, `app.js` | The page. It calls a server Function, draws a chart with Inlay Charts, opens the app's About card and shows problems as Inlay notices (on an Inlay that does not offer an app About card or notices yet, the About button stays hidden and problems show in the status line). Its colors follow the user's light or dark theme. |
| `server/Hello.cs` | The C# body of the server Function `Hello`. |
| `package.json` | `npm run dev` and `npm run package`. |
| `README.md`, `.gitignore` | A short note on the commands, and the build output (`dist/`) kept out of version control. |

Options: `--id` sets the app ID (default: from the folder name; lowercase letters, digits, `.` and `-`, starting with a letter), `--name` the name users see (default: from `--id` when you give one, otherwise from the folder name; the menu item shows its first 40 characters, the most a Kinetic menu title holds), `--target` the Kinetic release (default `epicor-12.2-efcore`, Kinetic 2026.100; `epicor-12.1-ef6` is 2025.2 and `epicor-11.3.200-ef6` is 2024.2), and `--library` the server library's name (default: from the app ID; it cannot be `Inlay`).

The `npm run` commands below work in the app folder. Without npm, run `node Inlay/sdk/inlay-app.mjs dev` or `package` with `--app <app folder>`.

`package.json` runs the kit from the `Inlay` folder by a relative path. If you move the app folder, move it together with `Inlay`, or create it again.

## 2. Run it live inside Kinetic

In the app folder, give the address of your test system's Kinetic home page:

```text
npm run dev -- --url https://your-server/your-instance/apps/erp/home/
```

Options go after `--`, so that npm passes them to the kit. Once a Kinetic page at the address has opened, the address is remembered (in `dist/dev-settings.json`), so next time `npm run dev` is enough.

1. **The command builds the development build** (`dist/order-desk-0.1.0-dev.<code>-kinetic-2026.100.zip`) and opens Chrome or Edge with a browser profile of its own. **Sign in to Kinetic in that window.** The profile keeps you signed in for next time. The kit never sees or stores your password.
2. **Install the development build once.** In that window, open **Inlay**, then **Applications**. Under **Install an application**, choose the ZIP, select **Validate and upload**, then **Activate this version**, review the plan, type the app ID and confirm.
3. **Open the app** from its menu item (in the **Inlay** folder; reload the home page first) or with **Open** in Applications.

The app now runs from the files on your computer:

- **Save `app.css`** and the styles change at once.
- **Save `app.js` or `index.html`** and the app starts again with your change. Kinetic itself does not reload: the previous version gets its `inlay:close` event, as when a user closes the app, and the new one starts in its place.
- Errors your scripts throw at startup appear in the terminal as well as the browser console. A script that cannot start (it does not parse, or two script files declare the same name, since they run together) is named with its file and line. Fix the file and save; the app starts again.
- File and folder names may use only letters, digits, `.`, `_` and `-`, because that is what an Inlay package allows. The kit says so before you install anything.

Install the development build again only when the terminal says it changed. That happens when you change `inlay-app.json`, server code or assets, because those are installed in Kinetic rather than read from your disk. Until you do, the open app says which build to install instead of running your new files against the old server code. Files your app reads with `inlayHost.files` also come from the installed build.

To use a browser you already run with a DevTools port, pass `--cdp http://127.0.0.1:<port>` instead. `--browser <path>` picks the browser, and `--profile <folder>` the profile folder (default: `.inlay-dev/browser` in your home folder).

Press **Ctrl+C** to stop. The open app closes and the development build shows how to start it again. If the terminal was closed instead, the open app stops updating, and when you open it again it says it is waiting for `npm run dev`: run it again, then open the app again. Run one `npm run dev` per app at a time; a second one takes over the tabs, and both terminals say so.

## 3. Package it

```text
npm run package
```

This writes `dist/order-desk-0.1.0-kinetic-2026.100.zip`, checked with the same package checks Applications runs. The command also prints the access the package asks for, and the shared providers and Function libraries it uses. Install it through Applications the same way. It replaces the development build: users get the files inside the package, not the ones on your computer.

Raise `revision` in `inlay-app.json` for each new release, or set it for one build with `npm run package -- --revision 0.2.0`. `npm run package -- --target epicor-12.1-ef6` builds for another Kinetic release; each release gets its own file, because a package's server code is built for one release. `--json` prints the result (or the error) as JSON for scripts. A script that cannot start stops the package, with its file and line; this covers the script files and the scripts written in `index.html`.

To go back to live development after installing a release, raise `revision` first (for example to `0.2.0`). Development builds are numbered from `revision`, so `0.1.0-dev.<code>` sorts before the installed `0.1.0`, and Applications would plan it as a rollback.

## 4. Make it yours

- **Who can open it.** The new app uses access menu `INLAY`, and its menu item starts in the **Inlay** folder, so only administrators see it. For an app that ordinary users open, leave `"accessMenu"` out of `inlay`: the app then has no administrator restriction. When activating, choose a folder those users can open under **Where should this appear?** (see [Choosing the access menu](DEVELOPER-GUIDE.md#choosing-the-access-menu)). `npm run dev` and `npm run package` print the access the package asks for, on a line that starts with `Access:`. It applies to new menu items. One that is already installed keeps its security code and folder; an administrator [changes those](ADMIN-GUIDE.md#changing-security-folders-and-menu-items).
- **Server Functions.** Add entries to `server.functions` in `inlay-app.json`. The new app's entry shows the shape:

  ```json
  { "id": "Hello", "description": "Builds a greeting on the server",
    "inputs": { "Greeting": "System.String", "Name": "System.String" },
    "outputs": { "Message": "System.String" } }
  ```

  `id` is letters and digits, starting with a letter. `inputs` and `outputs` map each parameter name to its full .NET type (`System.String`, `System.Int32`, `System.Data.DataSet`); names are unique across both, ignoring case. The C# body is `server/<id>.cs` unless `code` names another file, and `usings` replaces the default `using System;`. The body is statements only: Kinetic refuses local functions and other member declarations (BPM009), so write a helper as a `Func<...>` variable. The app finds each Function through `inlay.application.bindings()`.

  When the code uses an assembly or a business object, list it once for the library under `server.references`, in the form a Kinetic library export uses: `"references": { "assemblies": ["Newtonsoft.Json.dll"], "services": ["ERP:BO:CustShip"] }`. Without it, Kinetic stops the activation with a compile error.

  To call another Function library from your code, such as Ferry or Call, add its ID under `libraries`: `"references": { "libraries": ["Ferry", "CallLib"] }`. The code then reaches it as `this.EfxLib.Ferry` or `this.EfxLib.CallLib`. The kit adds Inlay's own library to the list, so your Functions can also [check access](DEVELOPER-GUIDE.md#checking-access-in-your-own-functions) with `this.EfxLib.Inlay.AppAccess("order-desk")`; for that alone, list `["Inlay"]`. The libraries must already be installed, enabled and available to the company. If one is not, the activation review names it and nothing is changed.

  Each Function has a contract, `<app ID>.<function>.v1` unless you set `"contract"`. When you change a Function's inputs or outputs in a way existing callers would not expect, raise it (for example `"contract": "order-desk.hello.v2"`).
- **More files.** List more styles and scripts in `styles` and `scripts`; they run in order, as classic scripts, from the package rather than from `<script src>` tags in the page. Put images and data files in `assets`, and read them with `inlayHost.files`.
- **Everything else** in the `inlay` block (`configuration`, `seedData`, `queries`, `reports`, `brand` and more) goes into the package's manifest as written. See the [manifest reference](DEVELOPER-GUIDE.md#manifest-reference).
- **Home tiles.** A `tiles` list in the `inlay` block offers tiles for the Kinetic Home page; list a custom tile view's script in `assets`. See [Home tiles](HOME-TILES.md).
- **Charts.** `"charts": true` declares Inlay's shared charts provider, optional, so the app still opens without it. For maps or 3D charts, give an object with a profile: `"charts": { "profile": "maps" }` or `"3d"`. The [charts guide](CHARTS.md) has every kind and working examples.
- **3D views.** `"three": true` declares Inlay's shared three.js provider (`inlay-provider-three`, contract `inlay/three/1`), also optional. Development builds from `npm run dev` declare it too. Give an object for options: `"alias"` (default `three`) and `"optional": false` if the app cannot open without it. To use it, copy the helper `sdk/helpers/three/inlay-three.js` from this repository into the app, list it in `scripts` before your own script, and call `globalThis.InlayThree.acquireThree(inlay)`. Write `globalThis.`, so the name is found wherever your script runs, Home tiles included. When the provider is not installed, the call fails with the code `RESOURCE_MISSING`; show the app without its 3D view then. See [3D views](3D-VIEWS.md).
- **Code editor, safe HTML, diagrams and accessibility checks.** Four more switches declare shared providers the same way, optional unless you say otherwise:

  | Switch | What it is | In your script |
  |---|---|---|
  | `"monaco": true` | Monaco, a code and text editor | `await inlay.client.editor.acquire()` |
  | `"html": true` | Cleans HTML and Markdown you did not write | `await inlay.client.html.acquire()` |
  | `"nexus": true` | Nexus, diagrams of linked things | `await globalThis.InlayNexus.acquireNexus(inlay)`, with `sdk/helpers/nexus/inlay-nexus.js` copied into the app and listed in `scripts` first. See [Diagrams](DIAGRAMS.md) |
  | `"axe": true` | axe, accessibility checks | `await inlay.client.accessibility.acquire()` |

  `"monaco": { "optional": false }` makes the provider required: the app cannot be activated without it. `"alias"` changes the name your script passes as `provider`. There is no version to give: an app always uses the version installed on the system. When an optional provider is not installed, acquiring it fails with the code `RESOURCE_MISSING`; show the app without that part then. Nexus comes with Inlay 1.1.2 and later; on an older system an administrator installs it as a package of its own.
- **Release what you acquire.** Dispose editors and diagrams and release providers in your `inlay:close` handler. Closing the app releases them anyway, but a save during `npm run dev` restarts only your app inside the open development build, and what it did not release stays until that window closes.

## How live development works

The kit hands your files to the open app through the browser. It serves only the files `inlay-app.json` lists, and only to tabs of the system you named. Nothing else changes in Kinetic, and your app calls Kinetic with your own session and permissions. The [developer guide](DEVELOPER-GUIDE.md#how-the-starter-kits-live-development-works) has the details.

**Keep the development browser for test systems.** While it runs, any program on your computer can control it through its DevTools port. Do not sign in to production systems or other accounts in that profile.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
