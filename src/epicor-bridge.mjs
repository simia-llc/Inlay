import { buildFunctionRoute, functionRoute } from './function-route.mjs';
import { nativeErrorBody } from './native-diagnostics.mjs';
import { nativeColumnChangeFactory } from './native-dataview-events.mjs';
// The iframe boundary owns transport/lifetime. Epicor owns the actual operations.
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
function name(value) {
  if (typeof value !== 'string' || !value || forbidden.has(value)) throw Error('A native member name is required');
  return value;
}
const cancelled = () => Object.assign(Error('Application closed; server work may still finish.'), { code: 'HOST_CLOSED' });
const unavailable = (code, message, details = {}) => Object.assign(Error(message), { code, details: { phase: 'native-contract', nativeInvoked: false, ...details } });

export function createEpicorBridge({ trans, emit, timeoutMs = null, functionRouting, functionBindings = [], onInvocation = () => {}, onFailure = () => {} }) {
  const manager = trans?.epSharedService?.epObjectManagerSvc;
  const subscriptions = new Map(), pending = new Set(), cleanupFailures = [];
  let closed = false;
  function service(id) {
    name(id);
    // Use the dashboard's supplied transaction and event bus, never another window's first match.
    if (id.toLowerCase() === 'metafxtransactionservice') return trans;
    if (id.toLowerCase() === 'epeventservice') { if (!trans.epEventService) throw unavailable('NATIVE_OBJECT_UNAVAILABLE', 'Epicor event service is unavailable', { target: 'service', name: id }); return trans.epEventService; }
    let value;
    try { value = manager?.getServiceByName?.(id); }
    catch (error) { throw unavailable('NATIVE_OBJECT_UNAVAILABLE', `Epicor service is unavailable: ${id}`, { target: 'service', name: id, cause: error?.message }); }
    if (!value) throw unavailable('NATIVE_OBJECT_UNAVAILABLE', `Epicor service is unavailable: ${id}`, { target: 'service', name: id });
    return value;
  }
  function target(request) {
    if (closed) throw cancelled();
    if (request.target === 'transaction') return trans;
    if (request.target === 'dataView') {
      const id = name(request.name); let value;
      try { value = trans.getDataView(id); }
      catch (error) { throw unavailable('NATIVE_OBJECT_UNAVAILABLE', `Epicor DataView is unavailable: ${id}`, { target: 'dataView', name: id, cause: error?.message }); }
      if (!value) throw unavailable('NATIVE_OBJECT_UNAVAILABLE', `Epicor DataView is unavailable: ${id}`, { target: 'dataView', name: id });
      return value;
    }
    if (request.target === 'service') return service(request.name);
    throw Error('Unknown native object target');
  }
  function invoke(request, onInvoke, functionUrl, observing = false) {
    const object = target(request), method = name(request.method);
    if (!Array.isArray(request.args ?? [])) throw Error('Native arguments must be an array');
    if (observing && request.target === 'dataView' && method === 'onColumnChangeCompleted') {
      const factory = nativeColumnChangeFactory(object);
      if (factory) { onInvoke?.(); return factory(...(request.args ?? [])); }
    }
    if (typeof object[method] !== 'function') throw unavailable('NATIVE_MEMBER_UNAVAILABLE', `Native method is unavailable: ${method}`, { target: request.target, name: request.name, member: method });
    // Native post rebuilds options and can replace fnGetUrl. Retain all native
    // wrapper behavior, then apply explicit routing to its final options through
    // a per-request receiver. The shared service/prototype is never patched.
    let receiver = object;
    if (functionUrl !== undefined) {
      if (typeof object.buildCallOptions !== 'function') throw Object.assign(Error('Explicit Function routing requires native call-options construction'), { code: 'FUNCTION_ROUTE_UNSUPPORTED', details: { phase: 'native-contract' } });
      receiver = new Proxy(object, {
        get(target, key) {
          if (key === 'buildCallOptions') return (...args) => {
            const options = target.buildCallOptions(...args);
            return { ...options, fnGetUrl: () => functionUrl };
          };
          return Reflect.get(target, key, target);
        }, set: (target, key, value) => Reflect.set(target, key, value, target)
      });
    }
    onInvoke?.();
    return object[method].apply(receiver, request.args ?? []);
  }
  function settle(value, signal, onStarted) {
    return new Promise((resolve, reject) => {
      let subscription, done = false;
      const unsubscribe = () => {
        try { subscription?.unsubscribe?.(); }
        catch (error) { cleanupFailures.push({ message: error?.message ?? String(error) }); }
      };
      const stop = error => finish(undefined, error);
      const finish = (result, error) => {
        if (done) return; done = true; clearTimeout(timer); pending.delete(stop); signal?.removeEventListener('abort', abort);
        unsubscribe();
        if (error) reject(error); else resolve(result);
      };
      const timer = timeoutMs === null ? null : setTimeout(() => finish(undefined, Object.assign(Error('Native call timed out; its server outcome may be unknown. No retry was sent.'), { code: 'OUTCOME_UNKNOWN' })), timeoutMs);
      const abort = () => finish(undefined, Object.assign(Error('Local native call canceled; server work may still finish.'), { code: 'CANCELLED' }));
      pending.add(stop);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      try {
        if (value && typeof value.subscribe === 'function') {
          subscription = value.subscribe({ next: result => finish(result), error: error => finish(undefined, error), complete: () => finish(undefined) });
          if (done) unsubscribe();
          onStarted?.('subscribed');
        } else { onStarted?.('invoked'); Promise.resolve(value).then(result => finish(result), error => finish(undefined, error)); }
      } catch (error) { finish(undefined, error); }
    });
  }
  function nativeError(error, functionInfo, nativeInvoked) {
    let source = error;
    // ErpRestService can reject with JSON text rather than HttpErrorResponse.
    // Only rejected REST calls undergo envelope interpretation. Successful
    // business values and arbitrary native method errors remain untouched.
    if (functionInfo) {
      const text = typeof error === 'string' ? error : error?.message;
      if (typeof text === 'string') {
        try {
          const parsed = JSON.parse(text);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Number.isInteger(parsed.status)) source = parsed;
        } catch { /* Native errors can also be ordinary text. */ }
      }
    }
    const detail = functionInfo ? nativeErrorBody(source?.error) : source?.error;
    const message = functionInfo ? detail?.ErrorMessage || detail?.Message || detail?.message || source?.message || (typeof detail === 'string' && detail) || String(source) : error?.message || detail?.message || String(error);
    if (functionInfo) {
      const local = ['CANCELLED', 'HOST_CLOSED', 'OUTCOME_UNKNOWN', 'FUNCTION_ROUTE_UNSUPPORTED', 'NATIVE_OBJECT_UNAVAILABLE', 'NATIVE_MEMBER_UNAVAILABLE'].includes(error?.code);
      const status = source?.status ?? error?.details?.status ?? null;
      const reload = functionInfo.managedEndpoint && status === 404;
      // The Epicor Function route answers 404 before running anything: the library or Function is missing, private
      // (not on the REST surface) or not published to that route. Nothing was committed. Every other HTTP status,
      // and every business-object call, may follow server work, so those stay unknown.
      const notRun = !local && !functionInfo.service && status === 404;
      const code = reload ? 'BACKEND_RELOAD_REQUIRED' : local || ['FUNCTION_NO_RESPONSE', 'BO_NO_RESPONSE'].includes(error?.code) ? error.code :
        Number.isInteger(status) && status >= 400 ? (functionInfo.service ? 'BO_HTTP_ERROR' : 'FUNCTION_HTTP_ERROR') : (functionInfo.service ? 'BO_CALL_FAILED' : 'FUNCTION_CALL_FAILED');
      return Object.assign(Error(reload ? 'This app was updated while you had it open, so this action did not run. Keep your unsaved work, then open the updated app.' : message), { code, details: {
        ...error?.details, ...functionInfo, phase: error?.details?.phase ?? (local ? 'observation' : 'invocation'),
        nativeInvoked, nativeSettled: nativeInvoked && !local, commitState: notRun ? 'none' : 'unknown',
        nativeCode: source?.code ?? null, status, statusText: source?.statusText ?? null,
        message, response: detail, ...(source?.errMsg === undefined ? {} : { diagnostic: source.errMsg })
      } });
    }
    return Object.assign(Error(message), { code: error?.code, details: {
      ...error?.details,
      nativeCode: error?.code ?? null, status: error?.status ?? null,
      message, response: detail && typeof detail === 'object' ? detail : undefined
    } });
  }
  async function call(request, { signal, id } = {}, functionInfo, functionUrl) {
    // Validate transfer instructions before any native effect. Existing calls
    // still transfer the full result; SDK options never consume native args.
    const result = request.result;
    let mode = 'full', fields;
    if (result !== undefined) {
      const invalid = () => Object.assign(Error('Invalid native result transfer contract'), { code: 'INVALID_RESULT_TRANSFER', details: { phase: 'validation', nativeInvoked: false } });
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw invalid();
      mode = result.mode;
      if (!['full', 'pick', 'none'].includes(mode) || Object.keys(result).some(key => !['mode', ...(mode === 'pick' ? ['fields'] : [])].includes(key))) throw invalid();
      if (mode === 'pick') {
        if (!Array.isArray(result.fields) || !result.fields.length || result.fields.some(field => typeof field !== 'string' || !field || forbidden.has(field)) || new Set(result.fields).size !== result.fields.length) throw invalid();
        fields = [...result.fields];
      }
    }
    let value, nativeInvoked = false;
    try {
      signal?.throwIfAborted();
      value = await settle(invoke(request, () => { nativeInvoked = true; }, functionUrl), signal, phase => {
        try { onInvocation({ id, target: request.target, method: request.method, phase, ...(functionInfo ?? {}) }); } catch { /* Observation never controls native dispatch. */ }
      });
      if (functionInfo && !functionInfo.service && value === undefined) throw Object.assign(Error('Native Function settled without a response; reconcile state before retrying.'), {
        code: 'FUNCTION_NO_RESPONSE', details: { phase: 'response' }
      });
    }
    catch (error) { const normalized = nativeError(error, functionInfo, nativeInvoked); try { onFailure({ id, code: normalized.code, nativeInvoked }); } catch { /* Diagnostics never alter the native outcome. */ } throw normalized; }
    // Settlement is the existing first Observable value (or empty completion),
    // not evidence of a durable server commit or completion of all event chains.
    if (mode === 'none') return undefined;
    try {
      return structuredClone(mode === 'pick' ? Object.fromEntries(fields.map(field => [field, value?.[field]])) : value);
    } catch (error) {
      throw Object.assign(Error(`Native result could not be transferred: ${error.message}. Native effects may already have occurred; reconcile state before retrying.`), {
        code: 'RESULT_TRANSFER_FAILED',
        details: { ...functionInfo, phase: 'result-transfer', nativeInvoked: true, nativeSettled: true, commitState: 'unknown', transferMode: mode }
      });
    }
  }
  async function post({ library, function: functionId, service: serviceId, method, parameters = {}, options = {}, route }, context) {
    if (closed) throw cancelled();
    if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) throw Error('Native parameters must be an object');
    // A generation endpoint disappears when its owned library is upgraded.
    // Keep the public SDK's logical Function names while making an old window
    // fail before dispatching replacement code. Shared/native BO calls retain
    // their normal routes. Only freshly resolved owned bindings can remap.
    const logicalFunction = functionId;
    const endpoints = new Set(functionBindings.filter(binding => binding.kind === 'function' && binding.owned === true && binding.installedLibrary === library)
      .map(binding => Object.hasOwn(binding.functionEndpoints ?? {}, functionId) ? binding.functionEndpoints[functionId] : binding.function === functionId ? binding.installedFunction : undefined).filter(Boolean));
    if (endpoints.size > 1) throw Error('Managed Function binding is ambiguous');
    if (endpoints.size) functionId = name([...endpoints][0]);
    let url;
    if (route !== undefined) {
      functionRoute(route);
      if (library === undefined) throw Error('Function route is not valid for BO calls');
      if (!functionRouting) throw Object.assign(Error('Explicit Function routing is unavailable in this host'), { code: 'FUNCTION_ROUTE_UNSUPPORTED' });
      url = buildFunctionRoute({ ...functionRouting(), library, function: functionId, route });
    }
    if (library !== undefined) {
      name(library); name(functionId);
      // The native call takes post(service, method, parameters, options).
      // Native Function routing is selected by options.efxLibrary.
      // Error presentation belongs to the caller. These options leave successful
      // BPM context/messages/prompts native; ignoreContextHeader is not enabled.
      return call({ target: 'service', name: 'ErpRestService', method: 'post',
        args: ['', functionId, parameters, { ...options, efxLibrary: library,
          suppressException: true, returnErrorObject: true, ...(url === undefined ? {} : { fnGetUrl: () => url }) }] }, context,
        { library, function: functionId, route: route ?? null, ...(endpoints.size ? { managedEndpoint: true, logicalFunction } : {}) }, url);
    }
    return call({ target: 'service', name: 'ErpRestService', method: 'post',
      args: [name(serviceId), name(method), parameters, { ...options, suppressException: true, returnErrorObject: true }] }, context,
      { service: serviceId, method });
  }
  function subscribe(request) {
    const id = name(request.subscriptionId);
    if (subscriptions.has(id)) throw Error('Duplicate native subscription');
    if (request.pick !== undefined && (!Array.isArray(request.pick) || request.pick.length === 0)) throw Error('pick must be a nonempty array of native field names');
    const fields = request.pick?.map(name);
    const source = invoke(request, undefined, undefined, true);
    if (typeof source?.subscribe !== 'function') throw Error('Native member did not return an Observable');
    let subscription, ended = false;
    const finish = (kind, value) => {
      if (ended || closed) return;
      try {
        const selected = kind === 'next' && fields ? Object.fromEntries(fields.map(field => [field, value?.[field]])) : value;
        if (emit({ id, kind, value: structuredClone(selected) }) === false) throw Error('Event transport is unavailable or the value exceeds its message limit');
      }
      catch (error) { kind = 'error'; emit({ id, kind, value: { message: `Native event cannot cross the iframe: ${error.message}` } }); }
      if (kind !== 'next') { ended = true; subscriptions.delete(id); subscription?.unsubscribe?.(); }
    };
    subscription = source.subscribe({ next: value => finish('next', value),
      error: error => finish('error', { message: error?.message ?? String(error) }), complete: () => finish('complete') });
    if (ended) subscription?.unsubscribe?.(); else subscriptions.set(id, subscription);
    return { id };
  }
  function unsubscribe({ subscriptionId }) {
    subscriptions.get(subscriptionId)?.unsubscribe?.(); subscriptions.delete(subscriptionId);
    return { unsubscribed: true };
  }
  function read(request) {
    const object = target(request), property = name(request.property);
    if (!(property in object)) throw unavailable('NATIVE_MEMBER_UNAVAILABLE', `Native property is unavailable: ${property}`, { target: request.target, name: request.name, member: property });
    const value = object[property];
    if (typeof value === 'function') throw Error('Use call for native methods');
    // Reading a row is a snapshot; mutations must call the real DataView methods.
    return structuredClone(value);
  }
  return {
    call, post, subscribe, unsubscribe, read,
    close() {
      if (closed) return [...cleanupFailures]; closed = true;
      for (const [id, subscription] of subscriptions) { try { subscription?.unsubscribe?.(); subscriptions.delete(id); } catch (error) { cleanupFailures.push({ message: error.message, subscriptionId: id }); } }
      for (const stop of [...pending]) { try { stop(cancelled()); } catch (error) { cleanupFailures.push({ message: error.message }); } }
      return [...cleanupFailures];
    }
  };
}
