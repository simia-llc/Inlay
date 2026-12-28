# SDK reference

## Native connection

~~~js
const epicor = await inlay.ready();
~~~

Wait for readiness before you call native services.
The returned object is the same bridge as inlay.epicor.
Native named inputs and outputs retain their native shapes.
Inlay does not decode an application-specific JSON field automatically.

| Method | Purpose |
| --- | --- |
| epicor.functions.call(library, functionId, parameters, options) | Call a native Function. |
| epicor.bo.call(service, method, parameters, options) | Call a business object. |
| epicor.services.get(name) | Get an owned native-service wrapper. |
| epicor.dataViews.get(name) | Get an owned DataView wrapper. |
| epicor.events.on(event, onValue, onError) | Subscribe to a native event. |
| epicor.events.broadcast(event, payload) | Broadcast a native event. |
| epicor.workflows.withNativeResultSlots(asyncRun) | Serialize a workflow that uses shared native result slots. |

A wrapper exposes call, callWithOptions, read, and observe.
Use call for positional native arguments.
Use read for a copy of the properties that can be passed between windows.
Use observe for a native Observable and retain its unsubscribe function.
Use the signatures provided by the receiving Epicor build.

## Installed bindings

~~~js
const epicor = await inlay.ready();
const bindings = await inlay.application.bindings();
const binding = bindings.find(item => item.library === 'MyBackend' && item.function === 'Echo');
if (!binding) throw Error('The Echo binding is missing.');
const result = await epicor.functions.call(binding.installedLibrary, 'Echo', { Message: 'Hello' });
~~~

MyBackend, Echo, and Message are examples.
Replace them with the declared native contract.

## Application services

| Method | Purpose |
| --- | --- |
| inlay.application.configuration() | Read merged settings and region configuration. |
| inlay.application.region() | Read the current region and application identities. |
| inlay.application.data.read() | Read retained data and its concurrency hash. |
| inlay.application.data.update(change) | Apply a declared change with the expected hash. |
| inlay.application.queries.read(request, options) | Read a declared query. |
| inlay.application.queries.pages(options) | Iterate through checked native query pages. |
| inlay.application.state.read() | Read native document state. |
| inlay.application.state.write(state) | Write native document state. |

State operations require nativeEditor.stateVersion equal to 1 in the host capabilities.
Check capabilities before you use an optional host API.
A stale hash requires another read and review.
Do not replace the current state through an automatic retry.

## Local powers

inlay.local reaches powers that a desktop shell or browser extension offers, such as label printing.
Inside plain Epicor Kinetic software it reports no operations, and every call fails with UNSUPPORTED_OPERATION.
Older Inlay builds have no inlay.local, so check that it exists first.
Declare an operation the app cannot work without in inlay.requires.
The [local bridge](LOCAL-BRIDGE.md) describes the calls, errors and requirements.

## Package files

inlayHost.files reads verified package assets synchronously.
It exposes resolve, exists, stat, list, readBytes, readText, readJSON, and dataURL.
Paths cannot escape the package root.
Reading a file does not execute it.
The API does not change the stored ZIP.

## Ferry

~~~js
await inlay.ready();
const result = await inlay.ferry.plugins.list();
if (!result.ok) throw Error(result.error.message);
const providers = result.value.plugins;
~~~

Ferry methods return a result with ok and either value or error.
Native bridge methods generally throw on failure.
Handle these two forms explicitly.
Ferry's own documentation defines detailed provider and transfer contracts.

## Notices

inlay.toast shows short, non-blocking notices inside the app, for feedback such as "Saved".
Use a real confirmation for a choice.
The Kinetic Toast message described in the [developer guide](DEVELOPER-GUIDE.md) shows outside your app, in the Kinetic message area.

~~~js
inlay.toast.success('Order 1042 saved.');
inlay.toast.error('The order could not be saved.', { title: 'Save failed' });
const notice = inlay.toast.success('Row removed.', { action: { label: 'Undo', run: () => restoreRow() } });
const how = await notice.closed; // 'timeout', 'dismissed' or 'action'
~~~

| Call | Purpose |
| --- | --- |
| info(message, options), success(...), warning(...), error(...) | Show a notice of that kind. |
| show({ kind, title, message, action, duration }) | The same, with every option in one object. kind defaults to info. |
| clear() | Close every open notice. |

- title is an optional bold first line.
- action is { label, run }: one button. run is called when it is pressed, then the notice closes. An error thrown by run goes to the browser console.
- duration is the time in milliseconds before the notice closes itself. 0 or null keeps it open until the user closes it. The upper bound, 2147483647, is the largest delay a browser timer accepts. A notice with an action takes no duration.

Each call returns { id, closed, dismiss }. closed settles with how the notice ended, and with dismissed when the app closes.
Only success closes on its own, after 3 seconds plus 80 ms for each character. Info, warning, error and any notice with an action stay open until closed, so a notice never disappears before the user has read it.
Do not use info, warning or error for passing progress such as "Loading…": use your own status line.
Notices stack in the top-right corner of the app, newest last. With two or more open, a Close all button closes them all.
The timer pauses while the pointer or keyboard focus is on the notice and while the page is hidden.
Screen readers announce the kind and text: info and success politely, warning and error at once. A new notice never takes focus. Escape inside a notice closes it.
An unknown option, an empty message, an action without label and run, or an action with a duration throws a TypeError with code INVALID_TOAST. A call after the app has closed throws HOST_CLOSED.

## About your app

inlay.about.app(details) opens an About card for your app, with your details, not Inlay's.

~~~js
inlay.about.app({
  publisher: 'Example Tools',
  description: 'Tracks open orders.',
  support: { url: 'mailto:help@example.com', label: 'help@example.com' },
  website: 'https://example.com/orders',
  license: 'Commercial'
});
~~~

| Field | Notes |
| --- | --- |
| publisher | Required. Who made the app. |
| name | Defaults to the app's installed name. |
| version | Defaults to the installed revision. |
| description | One short paragraph. |
| website, licenseUrl | https:// links. |
| support | An https:// or mailto: link, or { url, label }. |
| license | License name or short text. |
| notices | Third-party notices, shown folded under the card. |
| runsOnInlay | true adds a "Runs on Inlay" line. Off unless you ask for it. |

The British spellings of license and licenseUrl are accepted too; giving both spellings of one field is refused.
The card always shows the Inlay version and the Kinetic release it runs on, and the Epicor trademark attribution.
Invalid details throw a TypeError with code INVALID_ABOUT.
inlay.about.versions() returns the same version facts without the card, for an app's own About page.

## Lifecycle and diagnostics

Use inlayHost.capabilities before you use optional host services.
Native hosts can provide lifecycle, navigation, focus, commands, preferences, drafts, and theme services.
Older hosts might not provide those services.
The [native host API](HOST-API.md) describes them.
The implementation in src/native-editor-host.mjs defines the available native host services.

Use inlay:close for synchronous app cleanup.
Do not rely on it to complete an asynchronous save.
Stop subscriptions and console captures when you no longer need them.

A timeout or cancellation does not prove that a native write failed.
Use `inlay.diagnostics.recoverResponse(responseId)` to inspect an uncertain result without replaying the business operation.
Keep diagnostic exports free of credentials and unnecessary business data.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
