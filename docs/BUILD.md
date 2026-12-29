# Build

## Prepare the tools

1. Install the tools listed in [Dependencies](DEPENDENCIES.md).
2. Place Node.js and Python 3 on PATH.
3. Open a terminal in the repository root.

Use INLAY_PYTHON to select a Python executable.
The builders use Python only to write and read ZIP archives.
The root package has no npm dependencies.

Each package records a build ID, which its About section shows.
Set INLAY_BUILD_ID to choose it, or pass `--build-id` to the native lane builder, which passes it on to every builder it runs.
Without a build ID, the builders record the Git commit of the source, or "unknown" without Git or outside a Git checkout.
Set INLAY_GIT to select a Git executable.
Released packages use a build ID, not a commit, so you can rebuild them from this source (see "Rebuild a released package" below).

## Build a native lane

1. Export the InlayHost Function library from the receiving environment (in Kinetic, Epicor Functions Maintenance: select InlayHost, then Export Library). On a system where Inlay is not installed yet, install it with Simia Setup first ([First install](FIRST-INSTALL.md)).
2. Select the matching target from native/build-targets.json.
3. Select a new immutable version.
4. Supply the receiving company, owner, and tenant.
5. Run the builder with a new output directory.

~~~text
node scripts/build-native-lane.mjs --target epicor-12.2-efcore --version 1.0.0-candidate.1 --company DEMO --owner DEMOUSER --tenant "" --native-schema path/to/fresh-export.efxj --output-dir dist/native/candidate.1
~~~

DEMO and DEMOUSER are examples. Replace them with the intended target values.
Use an empty tenant only when the receiving environment uses an empty tenant.
Always supply a fresh InlayHost export from the receiving environment as the native schema.
The builder checks that its Epicor versions match the target.

The builder creates Inlay, InlayHost, InlayCarrier, and Applications candidates.
It also creates manifests with hashes and dependency information.
The builder writes the App Studio view as a folder under views/.
views/Inlay is the Applications view (Ice.UIDbd.Inlay). Inlay has no other view.
The view folder holds one file for each view section, such as layout.jsonc and events.jsonc.
Its view.json file gives the view ID, the company, and the section order.
views/InlayV2 is the intermediate view that the builder renames; its company comes from native/dev-target.json, and only the renamed view carries the company you supply.
The builder refuses an existing output directory.
Keep a failed candidate for diagnosis. Select a new version for changed bytes.

## Build the host entry template

~~~text
node scripts/build-host-entry-template.mjs
~~~

The builder writes the template for app host entries to native/ and updates native/host-entry-template-registry.json.
Unchanged source gives the same template digest.
Run it after you change the native editor workspace or the bootstrap client.
The native lane build then carries the new active template.

## Build the example apps

~~~text
node examples/hello-inlay/build.mjs
node examples/home-tiles/build.mjs
node scripts/build-reference.mjs
node scripts/build-hybrid-view.mjs
node scripts/build-hybrid.mjs
~~~

The builders write dist/hello-inlay-1.0.0.zip, dist/inlay-reference-<revision>.zip, and dist/inlay-hybrid-demo-<revision>.zip. A lane build (`scripts/build-native-lane.mjs`) also writes `apps/inlay-home-tiles-<label>-epicor<version>.zip`. When a bundled app (`inlay-reference`, `inlay-hybrid-demo`, `inlay-home-tiles`) changed since a release that shipped it at the same label, pass `--app-build <appId>=<n>` to the lane build (comma-separated for several): its revision gets the suffix `-build.<n>`, which Applications shows as the same version. A stored revision cannot take new bytes, so a changed app needs the new revision to install.
examples/home-tiles/build.mjs builds a sample app that only adds tiles to the Kinetic Home page, as dist/sample-home-tiles-<revision>.zip (`--revision`, default 1.0.0; `--output-dir` to write elsewhere).
The Hello Inlay builder always writes to dist/ in the repository root; it has no output option.
The two examples must be built from a clean Git checkout of Inlay (see "Which Inlay built a package" below).
The Reference builder also writes its Function library on its own, as dist/InlayReference.efxj.
Run build-hybrid-view.mjs before build-hybrid.mjs. build-hybrid-view.mjs writes the native view to dist/views/InlayHybridDemo for the company given with `--company` (default: the company in native/dev-target.json). The Hybrid package includes that view.
Use `--revision` to select a new package revision for the Reference and Hybrid apps. Both default to 1.0.0; choose a revision newer than any already installed.
Use `--target`, `--company`, and `--owner` to build the Reference app's Function library for a receiving environment.
Each builder checks the final ZIP before it writes the file.
These commands do not install an app.

## Rebuild a released package

native/shipped-apps.json lists every app package handed to an installer: its app ID, revision, SHA-256, the company it was built for and its build ID.
The same source, company and build ID give the same bytes. To rebuild the Inlay Reference and Hybrid Demo packages of a release (SIMIADEMO is the sample company the release packages are built for, and SIMIAOWNER the sample owner):

~~~text
INLAY_BUILD_ID=<build ID> node scripts/build-reference.mjs --target epicor-12.2-efcore --company SIMIADEMO --owner SIMIAOWNER --tenant "" --revision 1.0.0-epicor12.2 --output-dir dist/rebuild
INLAY_BUILD_ID=<build ID> node scripts/build-hybrid-view.mjs --company SIMIADEMO --output-dir dist/rebuild
INLAY_BUILD_ID=<build ID> node scripts/build-hybrid.mjs --revision 1.0.0 --output-dir dist/rebuild
~~~

Use the release's source and the target that matches the revision (`epicor-11.3.200-ef6` for `-epicor11.3`, `epicor-12.1-ef6` for `-epicor12.1`). Then compare the SHA-256 of each ZIP with native/shipped-apps.json.
A native lane build with `--company SIMIADEMO --owner SIMIAOWNER --tenant ""` and the release's `--build-id` builds the same app packages, and checks them against that file itself.
The Function libraries also depend on the InlayHost export you give as the native schema, so they match a release only when built from the same export.

## Which Inlay built a package

Every app package records the Inlay it was built with in its manifest, as `inlay.builtWith`: the full Git commit of the Inlay checkout and the Inlay version from its package.json.
`sdk/built-with.mjs` writes it. From a build script, call it just before the manifest goes into the ZIP:

~~~js
import { stampBuiltWith } from '<Inlay>/sdk/built-with.mjs';
stampBuiltWith(manifest, '<Inlay>');
~~~

From a command line, `node <Inlay>/sdk/built-with.mjs <manifest.json> --inlay <Inlay>` rewrites the manifest file in place.

- The examples and the starter kit record it for you.
- The Inlay checkout must be the top of its own Git repository, with no uncommitted changes to tracked files; otherwise the build stops, because no commit describes the source. A copy of Inlay without Git, or inside another repository, is refused. INLAY_GIT selects the Git executable.
- Inlay's own apps (Inlay Reference, Hybrid Demo, Home Tiles) record nothing when built with a build ID, so a release rebuilds to the same bytes from any checkout of the same source.
- At install, Applications checks the field's shape: exactly `commit` (40 lower-case hexadecimal characters) and `sdk` (a version such as 1.1.0). Inspect shows a notice when `sdk` differs from the running Inlay's version. Releases that differ only in the last number, such as 1.1.0 and 1.1.1, count as the same. The notice does not block activation.

## Build the shared providers

~~~text
npm ci --ignore-scripts --prefix providers
node providers/build.mjs --output dist/providers --charts-zip <inlay-provider-charts ZIP> --charts-receipt <its build-receipt.json> --three-zip <inlay-provider-three ZIP> --three-receipt <its build-receipt.json> --nexus-zip <inlay-provider-nexus ZIP> --nexus-receipt <its build receipt>
~~~

The first command installs the locked provider dependencies from npm.
The builder writes one ZIP and one unpacked folder for each provider, and a build-receipt.json file.
It builds monaco, axe, html and about (the About card's media) from `providers/`. Use `--provider <name>` to build one.
Each revision includes a digest of the provider contents.

The charts, three.js and Nexus providers are built by their own projects. The builder copies each ZIP in (as `charts.zip`, `three.zip` and `nexus.zip`) after checking it against the size and SHA-256 pinned under `external` in `providers/revisions.json`, and adds its receipt entry. A full build without the ZIP and receipt of each one stops, so a release folder cannot leave any out. With npm, pass them after `--`: `npm run build:providers -- --charts-zip <ZIP> --charts-receipt <receipt> --three-zip <ZIP> --three-receipt <receipt> --nexus-zip <ZIP> --nexus-receipt <receipt>`.

## Package scripts

`package.json` names the same builds: `build:lane`, `build:example`, `build:reference`, `build:hybrid`, and `build:providers`.
`npm run build` builds a host candidate in dist/v2-host without a native schema.
It writes no view.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
