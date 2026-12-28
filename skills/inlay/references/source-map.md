# Source map and evidence

Paths are relative to the Inlay source. Use them to find the code behind a behavior; the human docs explain it.

| Area | Source | Human docs |
|---|---|---|
| SDK the app sees | `src/inlay-sdk.mjs`, `src/child-entry.mjs`, `src/epicor-client.mjs` | [SDK reference](../../../docs/SDK.md) |
| Native bridge and results | `src/epicor-bridge.mjs` | [SDK reference](../../../docs/SDK.md) |
| Mount, lifetime and host services | `src/native-installed-launch.mjs`, `src/native-editor-host.mjs`, `src/native-editor-controller.mjs` | [Native host API](../../../docs/HOST-API.md) |
| Style scoping of `:root` | `src/style-scope.mjs` | Developer guide, "Testing your app the way Inlay mounts it" |
| Local test host | `src/test-host.mjs`, generated `sdk/inlay-test-host.mjs`; `sdk/headless-browser.mjs` | Developer guide, same section |
| Manifest and component contracts | `src/contracts.mjs`, `src/*-contract.mjs`, `src/*-package.mjs` | Developer guide, "Manifest reference" |
| ZIP reading and package assembly | `src/package-input.mjs`, `runtime/src/providers/zip-reader.mjs`, `runtime/scripts/package-assets.mjs` | [Develop an application](../../../docs/APPLICATIONS.md) |
| Example app and builder | `examples/hello-inlay/` | Developer guide, "Your first app" |
| App lifecycle on the server | `server/execute.cs` and the Functions split from it | [Administrator guide](../../../docs/ADMIN-GUIDE.md) |
| Functions, queries, reports, searches | `server/backends.cs`, `server/queries.cs`, `server/reports.cs`, `server/searches.cs` | Developer guide, "Server Function libraries", "Queries and reports" |
| Native apps, host entries, menus, layers | `server/native-apps.cs`, `server/menus.cs`, `server/layers.cs`, `src/host-entry-template.mjs`, `native/host-entry-template-registry.json` | [Develop an application](../../../docs/APPLICATIONS.md) |
| BPM directives, forms, holds | `server/bpm.cs`, `server/bpm-forms.cs`, `server/bpm-holds.cs`, `src/bpm-contract.mjs` | Developer guide, "BPM directives and scheduled Functions" |
| Saved data and user state | `server/data.cs`, `server/user-state.cs`, `src/data-contract.mjs` | Developer guide, "Settings and saved records" |
| Schedules | `server/schedules.cs`, `src/schedule-contract.mjs` | Developer guide, "Scheduled Functions" |
| Licenses | `src/licence-check.mjs`, `src/licence-format.mjs`, `src/licence-verify.mjs`, `server/licence-verify.cs` | Developer guide, "Licenses for paid apps" |
| Loading screen and brand | `src/startup-progress.mjs`, `src/loading-brand.mjs`, `server/loading-brand.cs` | Developer guide, `brand` field |
| About card | `src/about-card.mjs`, `providers/about/` | Developer guide, SDK quick reference |
| Shared providers | `providers/` | Developer guide, "Shared providers" |
| Build and targets | `scripts/build-native-lane.mjs`, `scripts/build-v2-host.mjs`, `native/build-targets.json` | [Build](../../../docs/BUILD.md) |

The shared `Inlay` library holds 29 Functions. Public: `Execute` (every Applications and SDK request), `GetContent`, `FrameworkSetup`, `LicenceStatus`, `LicenceKeys`, `AppAccess` (the access check an app's own Functions call first) and `ScheduledBackend`. The rest are private helpers that `Execute` calls (`ExecuteActivation`, `ExecuteDeletion`, `ExecuteInstall`, `ExecuteLicence`, `ExecuteMaintenance`, and one per component kind). Do not count every `fn(...)` in the build scripts as a shared Function, and do not deploy every generated file by default.

## Evidence

| Evidence | It shows | It does not show |
|---|---|---|
| Reading the source | A rule or branch exists. | That it compiles or runs on the target. |
| Local tests and build | The local contract and the generated files. | Kinetic import, Kinetic permissions or user acceptance. |
| Kinetic import and compile | The target accepted the candidate. | The exact installed bytes without a read-back, or the behavior in the browser. |
| Read-back from the system | The installed identity, content and flags match the candidate. | Every runtime path or every role. |
| A real browser run | The workflow worked for that user, on that system. | Other users, versions or systems, or every failure path. |
| Release download comparison | The published files match what was qualified. | That a newer source change is in an older release. |

Not established in general: every security role, every BPM scope and phase combination, isolation from hostile packages, and crash recovery across several application servers. Refresh facts that change often before acting on them. The current human entry point is the [README](../../../README.md); release history is in the [changelog](../../../CHANGELOG.md).

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
