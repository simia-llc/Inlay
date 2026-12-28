# Local bridge contract

[Host hand-off](HOST-HANDOFF.md) · [SDK reference](SDK.md)

**Contract `inlay/local-bridge/1`.** Apps reach powers of the machine they run on (for example label printing or a scanner) through `inlay.local`. The host decides which operations exist and who may use them. Inside plain Epicor Kinetic software there is no local host, so `inlay.local` reports no operations and every call answers `UNSUPPORTED_OPERATION`. Apps that feature-detect work the same everywhere.

Source of truth: `src/local-bridge.mjs`. Provider conformance checks: `src/local-bridge-conformance.mjs`. Requirements: `src/launch-requirements.mjs`.

## Operations

- Every operation has a **name** and a **major version**, for example `print.label` version 1.
- A name is two or more dot-separated segments, each matching `[a-z][a-z0-9-]*`: `print.label`, `device.scanner.read`.
- Names whose first segment starts with `x-` belong to whoever publishes them (`x-acme.scale.read`). All other names are reserved for operations this document defines. Version 1 defines the mechanism only; no reserved operation is defined yet.
- A compatible change (a new optional argument or result field) keeps the major version. An incompatible change is a new major. A host may serve several majors of one operation at once.

## App API

**Older Inlay builds have no `inlay.local`**, so detect it first:

```js
const local = inlay.local;
if (local && await local.supports('print.label', 1)) {
  const result = await local.call('print.label', { zpl }, { major: 1, timeoutMs: 30000 });
}

const subscription = await inlay.local.subscribe('device.scanner.read', {}, data => show(data),
  { major: 1, onEnd: error => error && report(error) });
subscription.close();
```

| Member | Behavior |
|---|---|
| `contract` | `'inlay/local-bridge/1'` |
| `hello({ refresh })` | `{ contract, host: { id, version }, operations }`. `operations` maps each name to its served majors in ascending order. The answer is cached for the app's connection; `refresh: true` asks the host again (for example after a device was plugged in). |
| `supports(name, major = 1)` | `true` when the host serves that name and major (uses the cached `hello`). |
| `call(name, args = {}, { major = 1, signal, timeoutMs })` | Runs one operation and resolves with its result. |
| `subscribe(name, args, onEvent, { major = 1, signal, onEnd })` | Starts an operation that produces events. Resolves with `{ close() }` once the host accepted it. `onEvent(data)` runs for each event, in order. `onEnd(error)` runs once when the stream ends: without an argument when it ended normally or was closed, with an error otherwise. |

Without a local provider (plain Kinetic): `hello()` answers with the host's identity (`{ id: 'kinetic', version: '1' }`) and `operations: {}`, `supports` answers `false`, and `call` and `subscribe` reject with `UNSUPPORTED_OPERATION`.

### Values

Arguments, results and event data are **JSON values**: plain objects, arrays, strings, finite numbers, booleans and `null`. Send bytes as base64 strings. Anything else is refused with `INVALID_ARGUMENT` before it leaves the app, or turned into `HOST_ERROR` when a provider returns it. The app connection's own message size rule applies; the bridge adds no limit of its own.

### Errors

Every failure is an `Error` with:

| Property | Meaning |
|---|---|
| `code` | One of the codes below |
| `retryable` | `true` only when the host says repeating the call is safe |
| `commitState` | `'none'` (nothing happened), `'committed'` (it happened), or `'unknown'` |

| Code | When | Default `commitState` |
|---|---|---|
| `UNSUPPORTED_OPERATION` | The host does not serve that name and major, or there is no local host. | `none` |
| `INVALID_ARGUMENT` | The name, major or arguments are not valid. | `none` |
| `PERMISSION_DENIED` | The host refused this app. | `none` |
| `USER_CANCELLED` | The person canceled a prompt the operation showed. | `none` |
| `CANCELLED` | The app's `signal` aborted the call. | `unknown` |
| `TIMEOUT` | `timeoutMs` passed before an answer. | `unknown` |
| `HOST_UNAVAILABLE` | The host, its device, or the app's connection is gone. | `unknown` |
| `HOST_ERROR` | Anything else, including an invalid provider answer. | `unknown` |

A provider may state `commitState` and `retryable` itself; the defaults apply when it does not. **Inlay never repeats a call.** An app that repeats an operation with side effects (printing, writing a file) decides that itself.

## Provider

A host passes a provider when it [claims a screen](HOST-HANDOFF.md#claiming-a-screen). The same provider serves every region and every app on that screen.

```js
const provider = {
  contract: 'inlay/local-bridge/1',
  hello: async ({ app, signal }) => ({ operations: { 'print.label': [1] } }),
  call: async ({ name, major, args, signal, app }) => ({ printed: true }),
  subscribe: async ({ name, major, args, signal, app, emit, end }) => { /* emit(data) per event; end(error?) once */ }
};
```

| Member | Required | Contract |
|---|---|---|
| `contract` | Yes | `'inlay/local-bridge/1'`. A provider for another contract is refused with `INVALID_ADAPTER`. |
| `hello({ app, signal })` | Yes | Returns (or resolves to) `{ operations }`: each name maps to an ascending array of positive integer majors. May depend on `app`. **Must not prompt the person**: Inlay may call it before an app starts. Stop when `signal` aborts. |
| `call({ name, major, args, signal, app })` | Yes | Runs the operation. Resolves with a JSON value; rejects with an `Error` carrying a code above. Stop when `signal` aborts. |
| `subscribe({ …, emit, end })` | No | Starts an event stream. Call `emit(data)` for each event and `end(error?)` once. `emit` returns `false` once the stream has ended. Stop when `signal` aborts. Without `subscribe`, every subscription answers `UNSUPPORTED_OPERATION`. |

`app` describes the calling app: `{ appId, revision, sha256, instanceId, regionId, origin, company }`. `sha256` is the verified package hash; `origin` is the Kinetic page's origin; `company` is the Epicor company the app runs in.

What Inlay enforces around the provider:

- A name or major that `hello` did not list is refused with `UNSUPPORTED_OPERATION` without calling the provider.
- Arguments are checked as values before the provider sees them.
- A result or event that is not a valid value becomes `HOST_ERROR`. An event the app connection cannot deliver ends the stream with `HOST_ERROR`.
- An unknown error code becomes `HOST_ERROR`; an invalid `retryable` becomes `false` and an invalid `commitState` the code's default.
- Calls are never retried. When the region closes, every pending `signal` aborts and every stream ends.

### Conformance

`checkLocalBridgeProvider(provider, { sample })` in `src/local-bridge-conformance.mjs` runs a provider through these rules and returns a list of failures; an empty list passes. `sample` names one operation that is safe to run in a test (`{ name, major, args }`). A shell or extension runs it in its own tests. 

## Manifest requirements

An app that cannot work without something declares it in `inlay.requires` (see [Package reference](APPLICATIONS.md)):

```json
{ "inlay": { "requires": ["local:print.label@1"] } }
```

| Token | Meaning |
|---|---|
| `kinetic-client` | The Kinetic client layer: `trans`, DataViews and events. Every host inside Kinetic has it; a future host outside Kinetic will not. |
| `local:<operation>@<major>` | The local bridge serves that operation and major. The major has at most 15 digits. |
| Any other `<kind>` or `<kind>:<value>` | Reserved for later versions. A package that uses one still installs, but this version of Inlay treats it as unmet. |

- Tokens are unique. A malformed `kinetic-client` or `local:` token is refused when the package is validated (in Applications and on the server).
- When a requirement is unmet, the app does not start. The region shows the startup error, which has code `HOST_REQUIREMENT_UNMET` and lists the unmet tokens. A claiming host's `started` rejects with it.
- Inlay builds before this contract ignore `requires`. Apps that can work without an operation leave it out and use `supports` instead.

## Security

- **Grants are effectively per Kinetic page.** Apps run in the page's own JavaScript world and are not sandboxed from each other. `app` lets a host make sensible per-app decisions and keep an audit, but a host must not treat it as proof against a hostile app already installed in the same company. Inlay's own position is the same: apps are trusted code (see [Architecture](ARCHITECTURE.md)).
- **Offer narrow operations only.** No running commands, reading arbitrary paths or making arbitrary network requests. Files should come from a system dialog.
- The provider stays in the host's own code. Inlay keeps it out of every object it exposes to apps or attaches to `trans`.
- A host should log each call with app, operation, result and duration.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
