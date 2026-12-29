# Inlay

Inlay hosts trusted HTML, CSS, and JavaScript applications inside Epicor Kinetic software.
Applications use the current Epicor session for native services and access checks.

This repository contains the native editor host, application SDK, server code, the builders for the native packages, and example apps.
Simia Setup, the platform installer, installs Inlay with Call, Silica, Ferry, Transpose and LogLib.

## Start here

- **Installing and running Inlay:** [Installing Inlay](docs/INSTALLING.md) and the [administrator guide](docs/ADMIN-GUIDE.md).
- **Building apps:** [Getting started](docs/GETTING-STARTED.md) creates an app, runs it live inside Kinetic and packages it in minutes. The [developer guide](docs/DEVELOPER-GUIDE.md) covers the rest.

The pages below are the technical reference.

- Read [Dependencies](docs/DEPENDENCIES.md) before you build or install Inlay.
- Read [Build](docs/BUILD.md) to build the packages from this source.
- Read [Update Inlay](docs/INSTALL.md) to upgrade or roll back with Simia Setup.
- Read [Application development](docs/APPLICATIONS.md) to create an app.
- Read [SDK reference](docs/SDK.md) for native calls and host services.
- Read [Charts](docs/CHARTS.md), [3D views](docs/3D-VIEWS.md) and [Diagrams](docs/DIAGRAMS.md) to use the chart library, three.js and Nexus. Their helpers and types are in `sdk/helpers/`.
- Read [Home tiles](docs/HOME-TILES.md) to offer tiles for the Kinetic Home page.
- Read [Native host API](docs/HOST-API.md) for lifecycle, navigation, commands, preferences, theme, drafts, diagnostics and shared providers.
- Read [Host hand-off](docs/HOST-HANDOFF.md) and [Local bridge](docs/LOCAL-BRIDGE.md) to run Inlay apps in a desktop shell or browser extension that adds local powers.
- Read [Architecture](docs/ARCHITECTURE.md) before you change lifecycle code.
- Read [Troubleshooting](docs/TROUBLESHOOTING.md) when startup or native operations fail.

Read [First installation](docs/FIRST-INSTALL.md) to install Inlay on a new system with Simia Setup.

## Dependencies

Inlay requires [Call](https://github.com/simia-llc/Call) and [Ferry](https://github.com/simia-llc/Ferry). Ferry's storage and archive providers also need [Silica](https://github.com/simia-llc/Silica).
Inlay does not build, embed, or update these products.
The [dependency guide](docs/DEPENDENCIES.md) identifies required contracts and optional providers.

## Compatibility

| Build target | Kinetic release | Data framework |
| --- | --- | --- |
| epicor-11.3.200-ef6 | 2024.2 | Entity Framework 6 |
| epicor-12.1-ef6 | 2025.2 | Entity Framework 6 |
| epicor-12.2-efcore | 2026.100 | Entity Framework Core |

Select the target explicitly for each native build.
Use a fresh native export from the receiving environment.
A compatibility target does not grant permission to deploy.

Inlay uses the Kinetic client objects, which Epicor does not document as a public interface.
A Kinetic update may require an Inlay update.

## Trust and ownership

App packages contain trusted code. Inlay is not a sandbox for hostile applications.
Epicor menu, Function, and business-object permissions still apply.
An app can delete only the resources that its reviewed ownership plan permits.
Shared dependencies and retained application data remain separate.

## Shared providers

Inlay ships six shared provider packages: Monaco (code editor), axe-core (accessibility checks), DOMPurify (HTML sanitizing), Apache ECharts (charts), three.js (3D scenes) and Nexus (diagrams), plus `inlay-about`, the About card's media.
Build them from `providers/`.
Install them in every environment that runs Inlay, because installed apps can depend on them.

## Before you deploy

Read [Installing Inlay](docs/INSTALLING.md#check-the-installation) for the checks to run in the receiving environment.
A successful local build does not prove ordinary-user acceptance in that environment.

Read [Contributing](CONTRIBUTING.md) before you change this source.
Read [Security](SECURITY.md) before you report an issue.
Third-party notices remain in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## License

Copyright 2026 Simia LLC. Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE.md](NOTICE.md) for credits and trademark notices.

## Trademarks

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
