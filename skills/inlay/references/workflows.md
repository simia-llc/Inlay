# Inlay workflows for agents

These steps assume the user has already authorized the work and named the system and company. Nothing here authorizes an install, a security change, a deletion or a publication on its own.

## Write or change an app

1. Decide the kind: a plain web app opened from Applications, an app with its own Kinetic menu item (host entry), or a region inside a Kinetic screen. Do not build a native dashboard when a web app will do, and do not add a custom server route for a call an existing Function or business object already makes.
2. For a new app, run the starter kit's `create` ([Getting started](../../../docs/GETTING-STARTED.md)): it handles the manifest, providers, library references and package checks, and `dev` runs the app live. Otherwise start from `examples/hello-inlay` or the complete example in the [developer guide](../../../docs/DEVELOPER-GUIDE.md). Read the package validator and the SDK before inventing anything.
3. Keep the app ID; give every changed package a new version. Find installed Functions and queries through `inlay.application.bindings()`.
4. Bundle startup scripts and styles into declared slots; read other files with `inlayHost.files`. A package is not a web server: relative `fetch` of package files does not work.
5. Show loading, error and empty states. Follow the shared light and dark theme and check both. Release subscriptions, timers and console captures when the app closes (`inlay:close`).
6. Inside the mount, `event.target` on a `window` listener is the shadow host and `document.activeElement` is not the focused control: use the helpers the developer guide names ("The page your app runs in").
7. Build with `packageAssetTree`, then run `inspectPackage` on the final ZIP. Test the UI in the local test host (`sdk/inlay-test-host.mjs`) before a test system.

## Package Kinetic components

- Use complete Kinetic exports of each Function library, query, report and BPM directive. Never hand-write or truncate an export.
- Declare every component the app owns and every shared Function it only calls (`dependencies`). Shared libraries stay external; Inlay never adopts or deletes them.
- For BPM directives, keep the exact directive identity, method, phase, scope, order and enabled state of the export. Form customizations and unknown streams are refused.
- Set `inlay.target` to the build target of the system the exports came from. Build a package per Kinetic release when the exports differ.
- Local validation is not proof that Kinetic accepts the component. Only an install and a read-back show that.

## Install and activate

1. Read the current state first: in Applications, or the registry, note the active version of every app.
2. Upload the package in Applications (Install an application). Inlay validates it and stores it as a version; upload does not activate.
3. Preview the activation and read the whole review: components, shared dependencies, menu items, schedules, BPM directives, reports and saved data.
4. Activate with the reviewed plan and the typed app ID. The work runs on the Task Agent; follow the job in Operations instead of submitting again.
5. Inspect the active version, open the app from its menu item and from Open in Applications, and test as an ordinary user who passes the security codes of the app's menu item and every folder above it. People with the app open keep the old version until they reopen it.

One administrator installing at a time per company is the supported case. Hash checks catch stale reviews; they are not a lock.

## Roll back, repair, disable and delete

- **Roll back:** activate an older stored version. It is always reviewed and confirmed with the app ID, and restores that version's components.
- **Inspect and Repair:** Inspect compares a version's components with the system and changes nothing. Repair recreates missing owned components after a review. A conflict with something Inlay does not own stays a conflict; never overwrite it to make the plan pass. After an Inlay update that changes the host-entry template, each app with a host entry needs one Repair.
- **Disable and Enable:** Disable switches off the app's menu items, schedules and BPM directives for everyone and keeps versions and data. Enable activates the active version again.
- **Delete a version:** removes an inactive version and the components only it uses. Activate another version before deleting the active one.
- **Delete the app:** removes every version and everything the app installed. Saved settings, records and users' saved state are kept for a reinstall unless the administrator ticks "Also remove this app's saved data"; the review then lists exactly what goes and names other apps whose records refer to this one, and the confirmation is the app ID followed by " and its data". Menu IDs are recorded, so a reinstall gets the same menu item IDs.

## Licenses for paid apps

1. Make an offline signing root and keep its private key outside the app and outside source control.
2. Put the public root in `inlay.licence.roots` and in the app's own check (`checkLicence` from `src/licence-check.mjs`, bundled into the app). Show free features at once; switch on paid ones when the check answers.
3. In server Functions that do paid work, call `LicenceKeys` with the app ID and verify with `server/licence-verify.cs` against the same roots.
4. Optional `trialUrl` gives administrators a Start a trial button in Applications > Licenses, which copies the site identity and opens the page. Optional `renewUrl` gives paid keys a Get renewed key button, which has the Epicor server post the key to that endpoint when pressed, or daily when an administrator turns on automatic renewal (developer guide, `renewUrl` under "Licenses for paid apps").
5. Test with test roots and test keys first: a valid key, an expired one, one for another app, and none. The app must work in free mode in every failure case.

## Uncertain results and stuck jobs

- Never retry a write because a wait or a tool call failed. Read the same job, version or object first. Keep the error code and the original request or job ID.
- `inlay.diagnostics.recoverResponse(responseId)` recovers a reply without repeating the call.
- A queued job is finished only when the Kinetic task record shows it finished. A job with no matching, finished task record is not safe to replay.
- Job recovery closes the interrupted journal (confirmed with the job ID). It does not redo the work or repair the app; Inspect and Repair are separate steps.

## Diagnose startup and bridge problems

- Confirm which build is loaded (the About panel in Applications shows Inlay's version and source commit) and which app version is active.
- Startup timings and the delivery route: `inlayHost.services.call('app.diagnostics.startup')`.
- Look up widgets inside the app's own screen, never the first match in the document. Use `workflows.withNativeResultSlots` for searches and actions that share the Kinetic result slots.
- A clone or serialization error means a result held a live object: return plain data and use `pick` on events.
- `BACKEND_RELOAD_REQUIRED` means a newer version replaced the server code: reopen the app.
- Compare like with like when timing; a missing timing is unknown, not zero. Capture console output only for the narrow problem (`inlay.diagnostics.captureConsole`) and stop the capture afterwards.
- More symptoms and fixes: the developer guide's "Errors when running" and [Troubleshooting](../../../docs/TROUBLESHOOTING.md).

## Change Inlay itself

- Build per target and company with `scripts/build-native-lane.mjs`; the [build page](../../../docs/BUILD.md) has the steps.- Before replacing Inlay on a system, export its current libraries and views: they are the rollback. Keep the system's own owner, company mappings and identifiers; take only Function bodies from the build. Import one library at a time and read each back.
- An Inlay update must keep every installed app working: compare the installed apps and their active versions before and after.
- Keep these claims separate: source pushed, built, installed on a test system, checked in a browser, released.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
