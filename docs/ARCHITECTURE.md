# Architecture

## Source map

| Directory | Responsibility |
| --- | --- |
| src | Native host, SDK, client adapters, package handling, and lifecycle. |
| server | Native Function code and component operations. |
| web | Applications and administrative UI. |
| runtime | Package, transport, shell, and SDK runtime modules, the ZIP and bundle build tools, and the native view sections that the builders read. |
| native | Native templates and compatibility targets. |
| scripts | Builders for the native packages and the example apps. |
| apps | The Reference and Hybrid example apps, with the Reference app's sample queries and report. |
| examples | The Hello Inlay example. |
| providers | The shared provider package builder. |
| vendor | Third-party files used by the Hybrid example. |

## Startup

The native view supplies an owned transaction and editor identity.
The bootstrap waits for that editor's API.
It observes document changes, animation frames, a fallback timer, and visibility changes.
The timer has no readiness deadline.

Epicor Kinetic software can shorten the same menu route during startup.
The route comparison preserves channel, company, site, and other significant parameters.
Real navigation, page closure, cancellation, and detached ownership stop the wait.
The wait releases its callbacks when it completes.

The host obtains its immutable framework asset through the native bootstrap library.
It then starts the application in an owned editor region.
Application readiness also acquires the independently installed Ferry client.

## Ownership

Each region has an application lifetime and a generation identity.
Late callbacks must not update a newer generation.
Use the owning transaction to resolve native components.
Do not select the first matching control in the global document.

The host owns its timers, subscriptions, ports, and mounted content.
The app owns resources that it creates outside those scoped facilities.
Both must release their resources when the app closes.

## Native operations

The server checks access, ownership, hashes, and native component contracts.
An activation preview describes the proposed changes.
The confirmation binds the reviewed plan to the current state.
Stale plans require a new review.

Queued operations run through the Epicor Task Agent, and Inlay reports them finished only when the Task Agent says so.
An old timestamp does not prove completion.
After an uncertain write, reconcile the original operation identity.
Do not replay the business action to recover its response.

## Epicor 2024.2 user state

On the `epicor-11.3.200-ef6` target only (Kinetic 2024.2), per-user state is stored through the Epicor GenXData service.
That release's Function compiler does not expose GenXData's types, so `server/legacy-genx-service.cs` loads the contract assembly by name and finds the service methods by reflection.
It reaches the Function's standard `CallService` helper the same way, because that helper is not public.
The calls run under the normal service scope, security and transaction, exactly as a direct call would.
This relies on undocumented details of that release.
The newer targets call the service directly; `scripts/native-genx-binding.mjs` rewrites the shared source for the 2024.2 target only.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
