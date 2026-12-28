// The development host's part inside the Kinetic page. `inlay-app dev` adds it to the page through the browser's
// DevTools protocol. It listens for Inlay's host hand-off (contract inlay/host-handoff/1), claims the screens that
// can run the app, and gives the app a local bridge provider (contract inlay/local-bridge/1) whose operations are
// answered by the development host on the developer's computer. Requests go out through a DevTools binding that
// belongs to this run; answers come back through window.__inlayDevHosts, and are accepted only with this run's
// secret, which exists only in this script's closure and the host's process. Nothing here talks to Epicor.
//
// Trust: apps and page scripts share the Kinetic page's JavaScript world (docs/LOCAL-BRIDGE.md#security). A page
// script can still call the binding or the provider; it cannot forge an answer without the secret.
import { DEV_OPERATIONS } from './dev-loader.mjs';

export const DEV_REGISTRY = '__inlayDevHosts';
export const DEV_HOST_ID = 'inlay-dev';
export const bindingName = session => `__inlayDevHost_${session.replace(/[^A-Za-z0-9]/g, '')}`;
// The receiver's name comes from a value the host never shows the page before the script has defined it.
export const receiverName = receiver => `__inlayDevReceiver_${receiver.replace(/[^A-Za-z0-9]/g, '')}`;

export function devPageMain(config, win) {
  win = win || window;
  if (win.top !== win) return false;
  // One registry per page, shared by every development host: a new run for the same app replaces the old one,
  // runs for different apps live side by side.
  if (!win[config.registry]) Object.defineProperty(win, config.registry, { value: new Map(), enumerable: false, configurable: false, writable: false });
  const registry = win[config.registry];
  const existing = registry.get(config.appId);
  if (existing && existing.session === config.session) {
    const held = Object.getOwnPropertyDescriptor(win, config.receiver);
    return !!held && !held.configurable && held.value === existing;
  }
  const OPS = config.operations;
  const failure = (code, message) => Object.assign(new Error(message), { code });
  const pending = new Map(), streams = new Map();
  let next = 0, retired = false;
  const send = message => {
    const binding = win[config.binding];
    if (retired || typeof binding !== 'function') throw failure('HOST_UNAVAILABLE', 'The development host is not running. Start "npm run dev" again.');
    binding(JSON.stringify(message));
  };
  const identity = app => ({ appId: app.appId, revision: app.revision, instanceId: app.instanceId, regionId: app.regionId });
  const request = (op, args, app, signal) => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, { resolve, reject });
    if (signal) signal.addEventListener('abort', () => { if (pending.delete(id)) reject(failure('CANCELLED', 'Cancelled')); }, { once: true });
    try { send({ id, op, args, app: identity(app) }); } catch (error) { pending.delete(id); reject(error); }
  });
  const mine = app => !!app && app.appId === config.appId;
  const provider = {
    contract: 'inlay/local-bridge/1',
    hello: ({ app }) => ({ operations: mine(app) && !retired ? { [OPS.app]: [1], [OPS.changes]: [1], [OPS.log]: [1] } : {} }),
    call: ({ name, args, app, signal }) => {
      if (!mine(app)) return Promise.reject(failure('PERMISSION_DENIED', 'This operation is for ' + config.appId + ' only.'));
      return request(name, args, app, signal);
    },
    subscribe: ({ name, app, signal, emit, end }) => {
      if (!mine(app) || name !== OPS.changes) return Promise.reject(failure('UNSUPPORTED_OPERATION', 'Unsupported subscription'));
      const id = ++next;
      streams.set(id, { emit, end });
      try { send({ id, op: 'opened', app: identity(app) }); } catch (error) { streams.delete(id); return Promise.reject(error); }
      signal.addEventListener('abort', () => {
        if (!streams.delete(id)) return;
        try { send({ id, op: 'closed', app: identity(app) }); } catch { /* The host is gone; nothing to tell. */ }
      }, { once: true });
      return Promise.resolve();
    }
  };
  const note = text => { try { send({ op: 'log', args: { level: 'warn', message: text } }); } catch { /* host gone */ } };
  // Applications can open any app; an app's own menu screen and a hybrid screen are claimed only when they show
  // this app, so other apps keep whatever host they would otherwise get.
  const shows = handoff => handoff.kind === 'applications'
    || ((handoff.kind === 'app-entry' || handoff.kind === 'hybrid')
      && (handoff.appId === config.appId || (handoff.regions || []).some(region => region && region.appId === config.appId)));
  const onHandoff = event => {
    const handoff = event.detail;
    if (retired || !handoff || handoff.contract !== 'inlay/host-handoff/1' || handoff.phase !== 'open' || !shows(handoff)) return;
    if (handoff.claimedBy) {
      if (handoff.claimedBy.id === config.hostId) note('Another "npm run dev" already serves this screen; open ' + config.appId + ' from its own menu item instead.');
      return;
    }
    try {
      const claim = handoff.claim({ id: config.hostId, version: config.version, local: provider });
      claim.started.catch(error => note('Inlay could not start the screen: ' + (error && error.message)));
    } catch (error) { note('Could not claim the Inlay screen: ' + (error && error.message)); }
  };
  win.addEventListener('inlay:handoff', onHandoff);
  let entry;
  entry = Object.freeze({
    session: config.session,
    reply(secret, message) {
      if (secret !== config.secret || !message) return;
      const waiting = pending.get(message.id);
      if (!waiting) return;
      pending.delete(message.id);
      if (message.ok) waiting.resolve(message.value);
      else waiting.reject(failure(message.error && message.error.code || 'HOST_ERROR', message.error && message.error.message || 'The development host failed.'));
    },
    event(secret, payload) {
      if (secret !== config.secret) return;
      for (const stream of streams.values()) stream.emit(payload);
    },
    openCount: () => streams.size,
    // Stopping needs no secret, only the run's session: the worst another script can do is switch live
    // development off. A run never stops the run that replaced it.
    retire(session, reason) {
      if (retired || session !== config.session) return;
      // Replaced by another run: tell this run's terminal before going quiet.
      if (reason) note(reason);
      retired = true;
      win.removeEventListener('inlay:handoff', onHandoff);
      for (const waiting of pending.values()) waiting.reject(failure('HOST_UNAVAILABLE', 'The development host stopped.'));
      pending.clear();
      for (const stream of streams.values()) stream.end();
      streams.clear();
      if (registry.get(config.appId) === entry) registry.delete(config.appId);
    }
  });
  // The host answers through this run's own receiver: a fixed property set before the page's scripts run (or, in a
  // page already open, at once), which no script can replace. If something already holds the name, this run stays
  // out of the page rather than hand its answers to it.
  try { Object.defineProperty(win, config.receiver, { value: entry, enumerable: false, configurable: false, writable: false }); }
  catch { retired = true; win.removeEventListener('inlay:handoff', onHandoff); return false; }
  if (existing) {
    existing.retire(existing.session, 'Another "npm run dev" for ' + config.appId + ' took over this tab; this one no longer serves it. Stop one of them.');
    note('Took over this tab from an earlier "npm run dev" for ' + config.appId + '. If that one is still running, stop it.');
  }
  registry.set(config.appId, entry);
  return true;
}

export function devPageSource({ appId, version, session, secret, receiver }) {
  const config = { appId, version, session, secret, binding: bindingName(session), receiver: receiverName(receiver), registry: DEV_REGISTRY, hostId: DEV_HOST_ID, operations: DEV_OPERATIONS };
  return `(${devPageMain.toString()})(${JSON.stringify(config)});\n`;
}

// Expressions the host evaluates in the page. They reach this run's receiver only if it is the fixed property this
// script defined (non-configurable, holding a frozen entry of this session); the secret travels only inside the
// DevTools connection and is handed to nothing else.
export const pageCall = ({ session, receiver }, method, argument, payload) => {
  const name = JSON.stringify(receiverName(receiver));
  const args = [JSON.stringify(argument), ...(payload === undefined ? [] : [JSON.stringify(payload)])].join(', ');
  return `(() => { const d = Object.getOwnPropertyDescriptor(window, ${name}); const host = d && !d.configurable && !d.writable && d.value;`
    + ` return host && Object.isFrozen(host) && host.session === ${JSON.stringify(session)} ? host.${method}(${args}) : undefined; })()`;
};
