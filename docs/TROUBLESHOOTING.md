# Troubleshooting

## Applications does not open

If Applications or an app shows "Inlay is not set up for this company yet. Ask an administrator to run Simia Setup.", Inlay is installed but its setup has not run for this company. Run Simia Setup for the company.

Otherwise:

1. Check the receiving company and native menu route.
2. Check the installed framework version and asset hash.
3. Check publication and access for the Inlay libraries.
4. Check FerryClient.Get through the authenticated session.
5. Return the browser tab to the foreground.
6. Inspect the actual native route and owned editor.

A background browser can delay execution.
Startup continues when the tab becomes visible again.
Inlay cannot force a frozen browser to execute code.

## A reload fails

Check the saved view against the intended build.
A displayed version string does not prove equal source bytes.
Compare the native view sections and framework digest.
Check whether the route changed to another channel, company, or app.
A real route departure must cancel the previous startup.

## An operation remains pending

Inspect the original job and native Task Agent state.
Do not submit another operation merely because the browser timed out.
A completed operation can still require cleanup.
Record completion and cleanup as separate results.

## A dependency is missing

Read [Dependencies](DEPENDENCIES.md).
Check native library access and provider discovery.
Do not replace an absent provider with an app-local implementation.
Do not update shared Call or Ferry libraries without an explicit deployment plan.

## An app was built for a different version of Inlay

Inlay refuses to upload, install or activate an app version that pins its own build of one of Inlay's shared components (the Monaco editor, axe, HTML sanitizing, charts or the About card's media). The message names the app:

> &lt;App name&gt; does not work with this version of Inlay because it was built for a different one. Get an updated &lt;App name&gt; from its publisher and install that.

The error code is `SHARED_COMPONENT_PINNED`. Nothing was installed. A version of the app that is already active keeps running. Get an updated version from the app's publisher. Publishers fix it by declaring each shared component with `selection: "active"`; see the [developer guide](DEVELOPER-GUIDE.md#shared-providers-code-editor-accessibility-html-sanitizing-charts).

## A report layout or style is refused

Inlay replaces a report layout in SSRS only when it is the app package's own layout, or a BAQ report layout for the report's query (a `BAQReportResult` data set with the fields the package layout uses, the kind the Epicor template step produces).
It saves a layout of the second kind to a recovery snapshot in FileStore before it replaces it, except the one its own template step has just produced.
Inlay never claims any other layout. No Epicor call deletes an SSRS item, so every message names only steps you can take in Kinetic: Activate, Repair, or Epicor Support.

- **A layout Inlay did not create is stored at the report's path.** Inlay never replaces it. Ask Epicor Support to remove the item at the path the message gives, then activate the version again.
- **A BAQ report layout is left at a new report's path** (an interrupted activation, or a deleted app version whose layout had been changed). The activation review shows it as "an earlier layout is stored at its path". Activation saves it, then creates the report with the package's layout. Nothing to do.
- **The report style is not limited to this company.** Set its company list to this company in Report Style Maintenance, then retry.
- **The stored layout differs on a report Inlay installed.** Repair the app version. Repair saves the current layout before it replaces it.
- **A report Inlay installed has no layout in SSRS** (a check says "The report has no stored layout in SSRS"). Activate or Repair the app version. Inlay checks the report's path, has the Epicor template step create the layout, then replaces it with the package's own layout.
- **The layout at the report's path is not a BAQ report layout for this report's query.** The Epicor template step produced something Inlay does not recognize, or another writer replaced it. Repair the app version: it saves that layout, then puts the package's layout in its place. If it happens again, the app's layout and query do not match; contact the app's vendor.

Owned deletion removes the report rows Inlay created. It leaves a layout that is not the package's own in SSRS and names it; a BAQ report layout left this way is replaced the next time that version is activated.

## Known limits

**Concurrent changes to the same native object.** Inlay re-reads and re-checks each native object (report, style, layout, library) immediately before it writes or removes it. Someone else could still change that object in the short interval between Inlay's final check and its write.

Inlay does not close that interval because:
- Epicor offers no conditional write for these objects that Inlay could bind to the checked version.
- Installing, repairing and deleting apps is administrator-run.
- Inlay runs its own operations one at a time.

Avoid editing an app's reports, styles or libraries in Epicor while that app is being installed, repaired or deleted.

## Report a defect

Record the Inlay version, Epicor family, operation, error code, and reproduction steps.
Remove credentials, personal paths, and business data from attachments.
Say whether what you report came from a local build, an export from Epicor, or a signed-in browser.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
