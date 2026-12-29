# Dependencies

## Required products

| Product | Purpose |
| --- | --- |
| [Call](https://github.com/simia-llc/Call) | Native dispatch through CallLib and its associated UBAQ. |
| [Silica](https://github.com/simia-llc/Silica) | Native file capabilities required by Ferry's storage and archive providers. |
| [Ferry](https://github.com/simia-llc/Ferry) | Package transfer, archive access, storage, and the installed browser client. |

These products are separate repositories.
Their own distributions define their access and license terms.

Simia Setup installs Inlay together with Call, Silica, Ferry, Transpose and LogLib, in the right order, as one tested release.
Do not import their packages by hand. See [Installing Inlay](INSTALLING.md).
Inlay does not pin Call, Silica, or Ferry product versions, release numbers, commits, or package hashes.
Do not treat an Inlay build as a Call or Ferry update.

## Required contracts

Inlay uses CallLib and the associated CallUBAQ through their native contracts.
Inlay does not require a specific Call product version or Git commit.

Inlay calls FerryClient.Get through the authenticated native bridge.
The Function accepts no inputs and returns oDescriptor and oSource.
The descriptor must identify ferry/browser-client/1.
It must expose createFerry, createEpicorCall, and createBlobSource.
Inlay checks the UTF-8 byte count and SHA-256 digest before it loads the source.
This checks response integrity. It does not replace Epicor authentication.

The package workflow requires Ferry dispatch and the FileStore and ZIP providers.
Their native routes are FerryStorage/FerryPlugin_FileStore and FerryZip/FerryPlugin_Zip.
Those providers require Silica.
The Ferry release defines those transitive dependencies, and Simia Setup installs them.

Each new app lifetime acquires the installed browser client again.
An open app retains its client until the app closes.
Missing access or an incompatible contract causes an explicit failure.
Inlay has no embedded client fallback.

## Optional capabilities

Optional Ferry providers can expose logs, reports, server references, exports, and other services.
Use provider discovery before an app requests an optional operation.
A method in the JavaScript client does not prove that the server provider exists.

## Shared providers

Inlay ships six shared provider packages. Three are built from `providers/`; the charts, three.js and Nexus packages are built by their own projects and pinned by size and SHA-256 under `external` in `providers/revisions.json`:

| Package | Upstream | License |
| --- | --- | --- |
| inlay-provider-monaco | monaco-editor 0.57.0 | MIT |
| inlay-provider-axe | axe-core 4.11.0 | MPL-2.0 |
| inlay-provider-html | DOMPurify 3.5.1 | MPL-2.0 or Apache-2.0 |
| inlay-provider-charts | Apache ECharts 6.1.0; 3D profile adds ECharts GL 2.1.0 and ClayGL 1.3.0 | Apache-2.0; BSD-3-Clause and BSD-2-Clause |
| inlay-provider-three | three.js 0.187.0 | MIT |
| inlay-provider-nexus | Nexus, by Simia LLC; no third-party code | Apache-2.0 |

The charts package is at revision 1.3.5, 16,109,099 bytes. The third-party notices list its bundled parts and map data. The three.js package is at revision 1.0.4, 233,117 bytes. The Nexus package is at revision 1.2.2, 37,205 bytes.

The others are published at revision 1.0.0, as is `inlay-about` (the About card's media).
A package rebuilt with new content takes a build revision such as `1.0.0-build.2`; Applications shows it as 1.0.0.
The html and Monaco packages are at `1.0.0-build.2` (DOMPurify 3.5.1, and Monaco's descriptor recording its own DOMPurify copy).

Monaco bundles its own copy of DOMPurify (3.4.15 in monaco-editor 0.57.0) and uses only that copy, to clean the Markdown in hovers and suggestion details.
The descriptor of the Monaco package records that version under `build.dompurify`.
The advisories fixed after 3.4.15 concern the `SAFE_FOR_TEMPLATES` option.
Monaco never passes that option, and it does not expose its sanitizer, so an app cannot call that copy with other settings.
Apps that clean HTML use the html provider.
Install them in every environment that runs Inlay.
Installed apps can depend on them, so do not remove them.
An app selects the active revision of each shared component with `selection: "active"`.
Inlay refuses to install an app version that pins its own build of a shared component instead.
The provider build uses esbuild 0.28.2. esbuild is a build tool and is not shipped in the packages.

## Local tools

| Tool | Use |
| --- | --- |
| Node.js 22 or later | Builders and package checks. |
| npm | Install the provider build dependencies from `providers/package-lock.json`. |
| Python 3 | Write and read ZIP archives during the builds. |
| Git | Optional. Records the source commit in built packages. |

The root package has no npm dependencies.
The provider build has its own lock file in `providers/`.

## Third-party assets

The Hybrid example includes Tabulator 6.5.3 under the MIT license.
The vendor directory retains the license, upstream source URL, and file hashes.
See [Third-party notices](../THIRD-PARTY-NOTICES.md).

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
