# Host hand-off contract

[Local bridge](LOCAL-BRIDGE.md)

**Contract `inlay/host-handoff/1`.** When an Inlay screen opens in Epicor Kinetic software, it announces itself with one page event. A host that wraps Kinetic (a desktop shell or a browser extension) can listen, claim the screen, and give its apps local powers through the [local bridge](LOCAL-BRIDGE.md). With no host listening, nothing changes: Inlay starts the screen exactly as it always has.

Source of truth: `src/host-handoff.mjs` (the event and the claim), `scripts/view-handoff.mjs` (the view-body text), `src/native-bootstrap-client.mjs` (route watch).

## Who announces

Inlay screens announce from their App Studio `onLoad` and `onClosed` events:

| `kind` | Screen | Regions |
|---|---|---|
| `applications` | Inlay Applications (`Ice.UIDbd.Inlay`) | 1 |
| `app-entry` | An installed app's menu view built from Inlay's host-entry template | 1 |
| `hybrid` | A Kinetic view with one or more Inlay regions, such as the reference `apps/hybrid/` | 1 or more |

- **Older views never announce.** An app entry keeps the host-entry template it was activated with, and an app's own hybrid view keeps the code its builder wrote. Such screens still start normally; a host never sees them. Re-activating an app entry picks up the current template; a hybrid view announces once its builder uses `handoffSource` from `scripts/view-handoff.mjs`.
- Future versions may add kinds (for example native screens with an Inlay layer). **A host must not claim a `kind` it does not know.**

## The event

```js
window.addEventListener('inlay:handoff', event => {
  const handoff = event.detail;
  if (handoff.contract !== 'inlay/host-handoff/1') return;
  // …
});
```

- Dispatched on the Kinetic page's `window`, synchronously, as a `CustomEvent` that does not bubble and is not cancelable.
- **Listen in the page's own JavaScript world.** A browser extension's isolated content script cannot read `event.detail` objects; inject the listener into the page (`world: "MAIN"`).
- An exception in a listener does not stop Inlay.
- **One announcement per screen.** A screen with several Inlay regions announces once and lists every region. If Kinetic runs `onLoad` again while the screen is still open, Inlay does not announce again; the regions restart with the same claim.

`event.detail` is frozen:

| Field | Value |
|---|---|
| `contract` | `'inlay/host-handoff/1'` |
| `phase` | `'open'` or `'close'` |
| `kind` | See above |
| `appId` | The installed app's ID; `''` for Applications |
| `screenId` | Unique per announced screen. The `close` announcement carries the same value as its `open`. |
| `regions` | Frozen array of frozen `{ regionId, guid }`, one per Inlay region. A region may also carry `appId` when it differs from the screen's. |
| `trans` | The screen's live Kinetic transaction |
| `claim(host)` | `open` only. See below. |
| `claimedBy` | `open` only. `null`, or `{ id, version }` of the host that claimed the screen. |

Hosts must ignore fields they do not know, and must not act on a `phase` they do not know.

## Claiming a screen

```js
window.addEventListener('inlay:handoff', event => {
  const handoff = event.detail;
  if (handoff.contract !== 'inlay/host-handoff/1' || handoff.phase !== 'open') return;
  if (!['applications', 'app-entry', 'hybrid'].includes(handoff.kind) || handoff.claimedBy) return;
  const claim = handoff.claim({ id: 'example-shell', version: '1.0.0', local: myLocalBridgeProvider });
  claim.signal.addEventListener('abort', () => forget(claim.screenId));
  claim.started.catch(reportStartupProblem);
});
```

`claim(host)` takes the host's identity and its adapter in one step:

| Field | Meaning |
|---|---|
| `id` | Matches `^[a-z0-9][a-z0-9.-]*$`. Apps see it in `inlay.local.hello()`. |
| `version` | Non-empty string. |
| `local` | Optional [local bridge provider](LOCAL-BRIDGE.md#provider). Omitted: the apps see the host but no local operations. |

- Call it **during the dispatch**, inside the listener. Afterwards it throws `HANDOFF_CLOSED`.
- Only one host can claim a screen. A second claim throws `HANDOFF_CLAIMED`; check `claimedBy` first.
- An invalid identity throws `INVALID_HOST` and an invalid provider throws `INVALID_ADAPTER`. Either way nothing is claimed, and another listener may still claim.
- Inlay starts the screen immediately in the same `onLoad`, the same way it starts an unclaimed screen, with the host's adapter in every region. There is no separate launch step.

`claim` returns a frozen object:

| Field | Meaning |
|---|---|
| `screenId` | As in the event. |
| `signal` | An `AbortSignal` that aborts when the screen ends: its `close` announcement, a route change away from it, or the page unloading. Kinetic does not always run `onClosed` (a route change can skip it), so Inlay watches the route itself; hosts do not need to. |
| `started` | A Promise. Resolves with `{ screenId }` when every region started with the adapter. Rejects with the startup error, with `HOST_CLOSED` when the screen ended first, or with `HOST_ADAPTER_UNSUPPORTED` when the installed Inlay framework started the regions without the adapter (an older framework than the view). |
| `accepted` | The adapter fields this Inlay honoured, for example `['local']`. A field the host passed that is missing here was ignored. |

All errors are `Error` objects with a `code` property.

## Closing

On `onClosed` the screen announces `close` with its `screenId` (no `claim`), aborts the claim's `signal`, and Inlay disposes its regions. A screen that ended through a route change does not announce `close`; its `signal` already aborted. **A host must forget `trans` when the `signal` aborts.**

## Apps that change inside a screen

Applications opens apps inside its own region (`app.launch`). Each app gets a fresh connection to the same provider, so a provider must decide per call from the `app` identity it receives (see [Local bridge](LOCAL-BRIDGE.md#provider)), not from the screen's `appId`. Each app's [`requires`](LOCAL-BRIDGE.md#manifest-requirements) is checked when that app starts.

## What a host may do with `trans`

`trans` is the screen's live Kinetic transaction, the same object Inlay's bridge uses. A host may call Kinetic through it. It must not store it where other page scripts can reach it, and must drop it when the `signal` aborts. Inlay's apps reach Kinetic through Inlay's own bridge, not through the host.

## Security

- The hand-off gives `trans` to any script on the Kinetic page that listens. Scripts on that page already run with the same session, so this grants no new Epicor authority, but every script on the page must be trusted, as it already must be.
- **Apps share the page's JavaScript world.** Inlay keeps the provider out of every object it exposes, but an app is not sandboxed from another app or from the page. A determined app can reach what the page can reach. Treat local grants as grants to the Kinetic page and its installed apps; see [Local bridge security](LOCAL-BRIDGE.md#security).
- A claim decides only which local provider the apps see. It grants no Epicor permission; Epicor still authorizes every call.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
