---
name: inlay
description: Build, package, install, maintain and troubleshoot Inlay apps, the web apps that run inside Epicor Kinetic on the signed-in session. Use for the Inlay SDK, app packages (manifest, ZIP, Functions, queries, reports, menus, BPM directives, schedules), licenses for paid apps, loading-screen brands, install, activation, repair, rollback and deletion in Applications, and startup or bridge problems. Standalone Ferry or Call work, and Epicor work unrelated to an Inlay app, use their own guidance.
license: Apache-2.0
metadata:
  version: "1.1.2"
---

# Inlay

Inlay runs web apps inside Kinetic on the signed-in user's session and manages the Kinetic components each app package declares. This skill tells an AI assistant how to work with it correctly. Explain results to the user in plain English.

The skill's `metadata.version` is the Inlay release it describes. If it differs from the Inlay source or the Inlay installed on the target system, check the current docs before relying on a detail here.

## Orient once

1. Find the Inlay source checkout and the app's own project. Read the app's instructions and records. Leave unrelated work alone.
2. Keep four things apart: the source on disk, the app version installed and active on the system, the Inlay release installed there, and what a browser has loaded. A version label alone does not prove the bytes are equal.
3. Read only the references the task needs (table below). This skill does not authorize any change to a system; the user's own authorization and target still decide.

## Choose the workflow

| Task | Read |
|---|---|
| Write or change an app, or call Kinetic from it | [Developer guide](../../docs/DEVELOPER-GUIDE.md), [SDK reference](../../docs/SDK.md), [contracts](references/contracts.md) |
| Package Functions, queries, reports, searches, menus, BPM directives or schedules | Developer guide (Manifest reference onwards), [contracts](references/contracts.md), [workflows](references/workflows.md) |
| Licenses for a paid app | Developer guide, "Licenses for paid apps"; [workflows](references/workflows.md#licenses-for-paid-apps) |
| Install, activate, roll back, repair, disable or delete | [Administrator guide](../../docs/ADMIN-GUIDE.md), [workflows](references/workflows.md) |
| Install Inlay itself | [Installing Inlay](../../docs/INSTALLING.md), [First install](../../docs/FIRST-INSTALL.md) |
| Startup, bridge, focus or loading problems | [Troubleshooting](../../docs/TROUBLESHOOTING.md), [source map](references/source-map.md), diagnostics in [workflows](references/workflows.md) |
| Hosts other than the Kinetic page | [Local bridge](../../docs/LOCAL-BRIDGE.md), [Host hand-off](../../docs/HOST-HANDOFF.md) |
| Explain how Inlay works | [Architecture](../../docs/ARCHITECTURE.md), [README](../../README.md) |

## Essential decisions

- **Wait for the connection.** `await inlay.ready()` before any server call. Find packaged Functions and queries through `inlay.application.bindings()`; installed names can differ from the manifest.
- **Build packages with the tools.** Use `packageAssetTree` and `inspectPackage` from the Inlay source; never write `files` by hand. Packages are format 2, framework 2. Every change to the bytes needs a new `revision`; a stored version never changes.
- **Declare the target.** A package that carries a Function library, query or other Kinetic export sets `inlay.target` to the build target it was built for (`native/build-targets.json`). Inlay refuses a package built for another Kinetic release.
- **Own menu item.** To open the app full-page from its own Kinetic menu, use `inlay.menu` (expanded with `expandAppMenu`) or a native app with `hostEntry: { contract: "inlay/native-editor-entry/1", selector: "active" }` and no path, plus a menu with `entryContract: "inlay/entry/2"`. Inlay supplies the view; never copy its template into an app. Menu IDs come from the installation; read them from the registry or Inspect. The same app and entry get the same menu ID again after a delete and reinstall.
- **Declare shared pieces in `inlay-app.json`.** In a starter kit app, `charts`, `three`, `nexus`, `monaco`, `html` and `axe` switch on shared providers (`true`, or `{ "optional": false }` when the app cannot run without one), and `server.references.libraries` lists other Function libraries the server code calls. Charts are acquired with `inlay.client.charts.acquire()`; for 3D views and Nexus diagrams copy the helper from `sdk/helpers/` into the app (see `/docs/CHARTS.md`, `/docs/3D-VIEWS.md` and `/docs/DIAGRAMS.md`). Never pin a provider version and never edit the built ZIP.
- **State the access.** `"accessMenu": "INLAY"` gives a kit app's new menu item the Applications menu's security code, which Simia Setup limits to administrators; leaving it out means no administrator restriction. A menu item that is already installed keeps its code. The `Access:` line that `dev` and `package` print says what the package asks for; check the installed item and its folders, and test as an ordinary user.
- **Ferry and Call are separate products.** Inlay finds the installed Ferry client through `FerryClient.Get` (`ferry/browser-client/1`). Do not bundle the Ferry SDK or pin a Ferry or Call version.
- **Paid apps carry their own trust.** An app declares its public signing roots in `inlay.licence` and checks keys in its own code with the bundled `src/licence-check.mjs`; its server code checks with `LicenceKeys` and `server/licence-verify.cs`. `inlay.licence.get()` is for display only, never a gate. With no valid key the app must still work in its free mode.
- **Fields from a newer Inlay.** In `licence`, `brand`, `transport` and `dataHistory`, an older Inlay ignores fields it does not know and names them after the upload. A field the app cannot run without goes in `inlay.requires`, so an older Inlay refuses to start the app instead.
- **About and loading screen.** `inlay.about.show()` opens the shared About card; apps need no declaration. `inlay.brand` gives the app's loading screen a mark, motion, palette and tagline; a broken brand falls back to Inlay's look and never stops the app.
- **App code is trusted code.** It runs in the user's Kinetic session. `capabilities` strings describe; they grant nothing. The shadow root mount is not a security sandbox.
- **Reviews are bound to what they showed.** Activation, rollback, repair and delete each preview a plan with a hash, then apply only that plan. When the system changed, refresh and review again; never work around the hash. Every rollback is reviewed and confirmed with the typed app ID.
- **Delete keeps data unless asked.** Delete app keeps the app's saved settings, records and users' saved state for a reinstall, unless the administrator ticks "Also remove this app's saved data" and confirms with the app ID followed by "and its data". Shared libraries and other apps' data are never removed.
- **An unknown outcome is not a failure.** A timeout, cancel, lost reply or HTTP 500 does not prove the server did nothing. Read the result (the job, the registry, `inlay.diagnostics.recoverResponse`) before any second write. That uncertainty blocks only the work that depends on it.
- **Queued work runs on the Task Agent.** A job is finished only when the Kinetic task record says so. Recovery closes a stuck job's journal without replaying it; Inspect and Repair are separate actions.

## Do the bounded work

For a new app, use the starter kit (`sdk/inlay-app.mjs`: `create`, `dev`, `package`; [Getting started](../../docs/GETTING-STARTED.md)). For an app with its own build, start from `examples/hello-inlay` or the developer guide's complete example. Check the final ZIP with `inspectPackage`, not an intermediate manifest. Test the UI in the local test host (`sdk/inlay-test-host.mjs`), then on a test system.

For changes to a system, work only on the system and company the user named. Take a fresh copy of what you will change first, review the plan, apply one write at a time, read the result back, and remove anything you created for testing.

For documentation, read the source and the current docs. Do not install, change security or create test objects just to write a guide.

## Close with evidence

Report what changed, the exact app and Inlay versions, the local checks, what was read back from the system, what was checked in a browser and as which user, what was cleaned up, and what was not verified. Keep these separate; a passing build is not a tested app, and an installed version is not a working one.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
