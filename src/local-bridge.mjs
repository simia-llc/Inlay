// Local bridge contract inlay/local-bridge/1 (docs/LOCAL-BRIDGE.md).
// Apps reach local powers through inlay.local; a host supplies a provider
// through the host hand-off (docs/HOST-HANDOFF.md). Without a provider the
// bridge reports no operations and refuses every call.

export const LOCAL_BRIDGE_CONTRACT = 'inlay/local-bridge/1';
export const LOCAL_ERROR_CODES = Object.freeze(['UNSUPPORTED_OPERATION', 'INVALID_ARGUMENT', 'PERMISSION_DENIED', 'USER_CANCELLED', 'CANCELLED', 'TIMEOUT', 'HOST_UNAVAILABLE', 'HOST_ERROR']);
const COMMIT_STATES = new Set(['none', 'committed', 'unknown']);
const SEGMENT = '[a-z][a-z0-9-]*';
const NAME = new RegExp(`^${SEGMENT}(?:\\.${SEGMENT})+$`);

export const validOperationName = name => typeof name === 'string' && NAME.test(name);
export const validMajor = major => Number.isSafeInteger(major) && major > 0;

export function localError(code, message, { retryable = false, commitState = 'none' } = {}) {
  return Object.assign(Error(message || code), { code, retryable, commitState });
}

// JSON values only: plain objects, arrays, strings, finite numbers, booleans, null.
// No depth or size limit here; the app connection's own message rule applies.
export function isLocalValue(value) {
  const seen = new Set();
  const check = item => {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return true;
    if (typeof item === 'number') return Number.isFinite(item);
    if (typeof item !== 'object') return false;
    if (seen.has(item)) return false;
    seen.add(item);
    let ok;
    if (Array.isArray(item)) { ok = true; for (let index = 0; ok && index < item.length; index++) ok = Object.hasOwn(item, index) && check(item[index]); }
    else {
      const proto = Object.getPrototypeOf(item);
      ok = (proto === Object.prototype || proto === null) && Object.getOwnPropertySymbols(item).length === 0 && Object.values(item).every(check);
    }
    seen.delete(item);
    return ok;
  };
  return check(value);
}

// Codes that mean the operation never ran; their commitState defaults to 'none'.
const NOT_RUN = new Set(['UNSUPPORTED_OPERATION', 'INVALID_ARGUMENT', 'PERMISSION_DENIED', 'USER_CANCELLED']);

// Normalize a provider failure to the contract: a known code, a boolean
// retryable and a known commitState. Anything else becomes HOST_ERROR.
export function normalizeLocalError(error) {
  const code = LOCAL_ERROR_CODES.includes(error?.code) ? error.code : 'HOST_ERROR';
  const message = typeof error?.message === 'string' && error.message ? error.message : code;
  return { code, message, retryable: typeof error?.retryable === 'boolean' ? error.retryable : false,
    commitState: COMMIT_STATES.has(error?.commitState) ? error.commitState : NOT_RUN.has(code) ? 'none' : 'unknown' };
}

// Validate a provider's hello answer: { operations: { name: [ascending majors] } }.
export function validateOperations(operations) {
  if (!operations || typeof operations !== 'object' || Array.isArray(operations)) throw Error('Local provider hello must return { operations }');
  const out = {};
  for (const [name, majors] of Object.entries(operations)) {
    if (!validOperationName(name)) throw Error(`Invalid local operation name: ${name}`);
    if (!Array.isArray(majors) || !majors.length || !majors.every(validMajor) || majors.some((major, index) => index && major <= majors[index - 1]))
      throw Error(`Local operation ${name} must list ascending positive integer majors`);
    out[name] = [...majors];
  }
  return out;
}

export function validateLocalProvider(provider) {
  if (provider === undefined || provider === null) return null;
  if (typeof provider !== 'object' || provider.contract !== LOCAL_BRIDGE_CONTRACT || typeof provider.hello !== 'function' || typeof provider.call !== 'function' || provider.subscribe !== undefined && typeof provider.subscribe !== 'function')
    throw Object.assign(Error(`A local provider declares contract '${LOCAL_BRIDGE_CONTRACT}' and has hello and call functions; subscribe, when present, is a function`), { code: 'INVALID_ADAPTER' });
  return provider;
}

// Host side: the app.local.* services one region exposes to its app. The
// error travels as protocol NATIVE_ERROR with the local error in details.local
// (the app connection maps unknown codes, details pass through unchanged).
export function createLocalBridgeService({ provider, host, app, emit }) {
  const subscriptions = new Map();
  let operations, closed = false;
  const fail = (code, message, options) => { throw toWire(localError(code, message, options)); };
  const toWire = error => { const local = normalizeLocalError(error); return Object.assign(Error(local.message), { details: { local } }); };
  const ensureOpen = () => { if (closed) fail('HOST_UNAVAILABLE', 'The region is closed'); };
  // hello is cached until an app asks to refresh it. It must not prompt the person.
  const listOperations = async ({ refresh = false, signal } = {}) => {
    if (!provider) return {};
    if (!operations || refresh) {
      const pending = (async () => {
        const controller = linked([signal, lifetime.signal]);
        let answer;
        try { answer = await provider.hello({ app: structuredClone(app), signal: controller.signal }); }
        catch (error) { throw toWire(error); }
        try { return validateOperations(answer?.operations); }
        catch (error) { fail('HOST_ERROR', error.message, { commitState: 'none' }); }
      })();
      operations = pending;
      pending.catch(() => { if (operations === pending) operations = undefined; });
    }
    return operations;
  };
  const checkRequest = async (payload, signal) => {
    ensureOpen();
    const { name, major = 1, args = {} } = payload ?? {};
    if (!validOperationName(name) || !validMajor(major)) fail('INVALID_ARGUMENT', 'Supply a valid local operation name and major version');
    if (!isLocalValue(args)) fail('INVALID_ARGUMENT', 'Local operation arguments must be JSON values');
    const served = await listOperations({ signal });
    if (!served[name]?.includes(major)) fail('UNSUPPORTED_OPERATION', `This host does not serve ${name}@${major}`);
    return { name, major, args };
  };
  const linked = (signals) => {
    const controller = new AbortController();
    for (const signal of signals) if (signal) { if (signal.aborted) controller.abort(signal.reason); else signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true }); }
    return controller;
  };
  const lifetime = new AbortController();
  return {
    services: {
      'app.local.hello': async (payload, request = {}) => { ensureOpen(); return { contract: LOCAL_BRIDGE_CONTRACT, host: { ...host }, operations: structuredClone(await listOperations({ refresh: payload?.refresh === true, signal: request.signal })) }; },
      'app.local.call': async (payload, request = {}) => {
        const { name, major, args } = await checkRequest(payload, request.signal);
        const controller = linked([request.signal, lifetime.signal]);
        let result;
        try { result = await provider.call({ name, major, args: structuredClone(args), signal: controller.signal, app: structuredClone(app) }); }
        catch (error) { throw toWire(controller.signal.aborted ? { ...normalizeLocalError(error), code: error?.code === 'HOST_UNAVAILABLE' ? 'HOST_UNAVAILABLE' : 'CANCELLED', commitState: 'unknown' } : error); }
        if (result === undefined) result = null;
        if (!isLocalValue(result)) fail('HOST_ERROR', `The host returned an invalid value for ${name}@${major}`, { commitState: 'unknown' });
        return { value: result };
      },
      'app.local.subscribe': async (payload, request = {}) => {
        const { name, major, args } = await checkRequest(payload, request.signal);
        const id = payload?.subscriptionId;
        if (typeof id !== 'string' || !id || subscriptions.has(id)) fail('INVALID_ARGUMENT', 'Supply a new subscription ID');
        if (typeof provider.subscribe !== 'function') fail('UNSUPPORTED_OPERATION', `This host does not stream ${name}@${major}`);
        const controller = linked([lifetime.signal]);
        let ended = false;
        const end = error => {
          if (ended) return; ended = true; subscriptions.delete(id); controller.abort();
          emit('local.end', { subscriptionId: id, ...(error ? { error: normalizeLocalError(error) } : {}) });
        };
        subscriptions.set(id, end);
        const send = data => {
          if (ended) return false;
          if (!isLocalValue(data)) { end(localError('HOST_ERROR', `The host emitted an invalid value for ${name}@${major}`, { commitState: 'unknown' })); return false; }
          // An event the app connection cannot deliver ends the stream rather than vanishing.
          if (emit('local.event', { subscriptionId: id, data }) === false) { end(localError('HOST_ERROR', 'An event could not be delivered to the app', { commitState: 'unknown' })); return false; }
          return true;
        };
        try { await provider.subscribe({ name, major, args: structuredClone(args), signal: controller.signal, app: structuredClone(app), emit: send, end }); }
        catch (error) { subscriptions.delete(id); ended = true; controller.abort(); throw toWire(error); }
        if (request.signal?.aborted) end();
        return { subscriptionId: id, active: !ended };
      },
      'app.local.unsubscribe': payload => { subscriptions.get(payload?.subscriptionId)?.(); return { closed: true }; }
    },
    capability: { contract: LOCAL_BRIDGE_CONTRACT, host: { ...host } },
    close() { closed = true; lifetime.abort(); for (const end of [...subscriptions.values()]) end(); subscriptions.clear(); }
  };
}

// App side: the inlay.local namespace over the app connection.
export function createLocalBridgeClient(host) {
  let hello;
  const subscriptions = new Map();
  const unwrap = error => {
    const local = error?.details?.local;
    if (local && LOCAL_ERROR_CODES.includes(local.code)) return localError(local.code, local.message, local);
    if (error?.code === 'CANCELLED' || error?.code === 'TIMEOUT') return localError(error.code, error.message, { commitState: 'unknown' });
    if (error?.code === 'UNSUPPORTED') return localError('UNSUPPORTED_OPERATION', 'This host has no local bridge', { commitState: 'none' });
    if (error?.code === 'HOST_CLOSED' || error?.code === 'NOT_CONNECTED' || error?.code === 'STALE_CONNECTION') return localError('HOST_UNAVAILABLE', error.message, { commitState: 'unknown' });
    return localError('HOST_ERROR', error?.message, { commitState: 'unknown' });
  };
  const call = async (operation, payload, options) => { try { return await host.services.call(operation, payload, options); } catch (error) { throw unwrap(error); } };
  const argumentsOf = (name, args, major) => {
    if (!validOperationName(name) || !validMajor(major)) throw localError('INVALID_ARGUMENT', 'Supply a valid local operation name and major version');
    if (!isLocalValue(args)) throw localError('INVALID_ARGUMENT', 'Local operation arguments must be JSON values');
    return { name, major, args };
  };
  host.on('local.event', event => subscriptions.get(event?.subscriptionId)?.event(event.data));
  host.on('local.end', event => subscriptions.get(event?.subscriptionId)?.end(event.error ? localError(event.error.code, event.error.message, event.error) : undefined));
  host.onStatus(status => {
    if (status.type !== 'disconnected') return;
    hello = undefined;
    for (const entry of [...subscriptions.values()]) entry.end(localError('HOST_UNAVAILABLE', 'The host connection closed', { commitState: 'unknown' }));
  });
  const api = {
    contract: LOCAL_BRIDGE_CONTRACT,
    hello: ({ refresh = false } = {}) => (!refresh && hello) ? hello : hello = call('app.local.hello', { refresh: refresh === true }).then(value => Object.freeze({ contract: value.contract, host: Object.freeze({ ...value.host }), operations: Object.freeze(structuredClone(value.operations)) }), error => { hello = undefined; throw error; }),
    supports: async (name, major = 1) => !!(await api.hello()).operations[name]?.includes(major),
    call: async (name, args = {}, { major = 1, signal, timeoutMs } = {}) => (await call('app.local.call', argumentsOf(name, args, major), { signal, ...(timeoutMs !== undefined ? { timeoutMs } : {}) })).value,
    subscribe: async (name, args, onEvent, { major = 1, signal, onEnd } = {}) => {
      if (typeof onEvent !== 'function') throw localError('INVALID_ARGUMENT', 'onEvent must be a function');
      const request = argumentsOf(name, args ?? {}, major);
      if (signal?.aborted) throw localError('CANCELLED', 'The subscription was canceled before it started');
      const subscriptionId = crypto.randomUUID();
      let finished = false;
      const entry = {
        event: data => { if (!finished) try { onEvent(data); } catch (error) { queueMicrotask(() => { throw error; }); } },
        end: error => { if (finished) return; finished = true; subscriptions.delete(subscriptionId); signal?.removeEventListener('abort', close); try { onEnd?.(error); } catch (thrown) { queueMicrotask(() => { throw thrown; }); } }
      };
      // While the subscribe request is pending the host has no stream to stop yet;
      // close then ends it locally and stops it on the host once it exists.
      let accepted = false;
      const close = () => { if (finished) return; if (accepted) call('app.local.unsubscribe', { subscriptionId }).catch(() => {}); entry.end(); };
      subscriptions.set(subscriptionId, entry);
      signal?.addEventListener('abort', close, { once: true });
      let answer;
      try { answer = await call('app.local.subscribe', { ...request, subscriptionId }); }
      catch (error) { signal?.removeEventListener('abort', close); subscriptions.delete(subscriptionId); finished = true; throw error; }
      accepted = true;
      if (finished) call('app.local.unsubscribe', { subscriptionId }).catch(() => {});
      else if (answer?.active === false) entry.end();
      return Object.freeze({ close });
    }
  };
  return Object.freeze(api);
}
