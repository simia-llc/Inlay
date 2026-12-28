import { applicationBase, identitySegment } from './function-route.mjs';

export const nativeHttpMethods = Object.freeze(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
// Native call-options source adds these session/context/license/serialization
// headers. Apps may request diagnostics but cannot replace native authority.
export const protectedHeaders = new Set([
  'authorization', 'proxy-authorization', 'x-api-key', 'apikey', 'api-key', 'cookie', 'set-cookie', 'contextheader',
  'sessioninfo', 'callsettings', 'license', 'x-epi-request-etag', 'x-epi-extension-serialization',
  'x-epi-embed-peer-extension-columns', 'x-epi-embed-extension-tables', 'x-epi-send-extension-metadata'
]);
const failure = (code, message, details) => Object.assign(Error(message), { code, details });

export function normalizeApiUrl(path, { base, company }) {
  if (typeof path !== 'string' || !path || /[\\\u0000-\u0020\u007f#]/.test(path)) throw Error('Invalid current-server API path');
  const rawPath = path.split('?')[0];
  for (const segment of rawPath.split('/')) {
    let decoded = segment;
    // Reject nested escape syntax as well as direct escapes before URL normalizes
    // dot segments. No arbitrary decoding-loop or path-length limit.
    while (/%[a-f0-9]{2}/i.test(decoded)) {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
      if (decoded === '.' || decoded === '..' || /[\\/\u0000-\u001f\u007f?#]/.test(decoded)) throw Error('API path escapes native routing');
    }
    if (decoded === '.' || decoded === '..') throw Error('API path escapes native routing');
  }
  const root = applicationBase(base), url = new URL(path, root);
  if (url.origin !== root.origin
    || url.username
    || url.password
    || !url.pathname.startsWith(root.pathname)
    || !url.pathname.slice(root.pathname.length).startsWith('api/'))
    throw Error('API path must belong to the configured native server application');
  const parts = url.pathname.slice(root.pathname.length).split('/');
  if (parts[0] === 'api' && parts[1] === 'v2' && parts[2] === 'efx') {
    const selected = parts[3] === 'staging' ? parts[4] : parts[3];
    if (selected !== identitySegment(company)) throw Error('Function company must match the owning native session');
  }
  return url.href;
}

export function validateHttpRequest(request, routing, modes = ['text', 'json']) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw Error('An HTTP request object is required');
  const method = request.method ?? 'GET', responseType = request.responseType ?? 'text';
  if (!nativeHttpMethods.includes(method) || !modes.includes(responseType)) throw Error('Unsupported native HTTP method or response type');
  // Native GET/DELETE take three arguments and no body.
  // Reject explicitly supplied data rather than silently discarding it.
  if (['GET', 'DELETE'].includes(method) && request.body !== undefined) throw Error('This native GET/DELETE boundary does not support a request body');
  if (request.responseHandling !== undefined && request.responseHandling !== 'application')
    throw Error('Complete HTTP responses require application response handling');
  if (request.headers !== undefined
    && (!request.headers || typeof request.headers !== 'object' || Array.isArray(request.headers)))
    throw Error('HTTP headers must be an object');
  const headers = [];
  for (const [key, input] of Object.entries(request.headers ?? {})) {
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(key) || protectedHeaders.has(key.toLowerCase())) throw Error('Invalid or host-owned HTTP header: ' + key);
    const values = Array.isArray(input) ? input : [input];
    if (!values.length || values.some(value => typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value))) throw Error('Invalid HTTP header value');
    headers.push([key, [...values]]);
  }
  return { method, url: normalizeApiUrl(request.path, routing), body: request.body, responseType, headers };
}

export function responseHeaders(headers) {
  const result = Object.create(null);
  for (const name of headers?.keys?.() ?? [])
    if (!protectedHeaders.has(name.toLowerCase()) || name.toLowerCase() === 'contextheader')
      result[name.toLowerCase()] = [...(headers.getAll(name) ?? [])];
  return result;
}

export function projectHttpResponse(response, request, contextParser) {
  const headers = responseHeaders(response.headers);
  let requiresInteraction = false, diagnostic;
  if (headers.contextheader) {
    try {
      const context = contextParser?.(response);
      // Exact native context collections are inspected; informational messages
      // alone do not imply an unanswered prompt.
      if (!context) throw Error('No parsed response context');
      requiresInteraction = Boolean(context.ClientHandler?.some(handler => handler.HandlerId === 'BpmFormHandler'));
    } catch {
      requiresInteraction = true;
      diagnostic =
        'Response context could not be interpreted; inspect contextheader before treating the interaction as complete.';
    }
  }
  return {
    status: response.status,
    statusText: response.statusText ?? '',
    ok: response.status >= 200 && response.status < 300,
    headers,
    body: structuredClone(response.body ?? response.error ?? null),
    request: { method: request.method, url: request.url, responseType: request.responseType },
    requiresInteraction,
    ...(requiresInteraction
      ? { diagnostic: diagnostic ?? 'Native prompt requires interaction. This request was not answered or replayed.' }
      : {})
  };
}

// dispatch, native options and headers are injected by the owning transaction.
// Neither an options output/log object nor native authentication crosses the SDK.
export function createNativeHttp({
  routing, dispatch, buildOptions, headerFactory, contextHeader, contextParser, replayFree = false, modes = ['text', 'json']
}) {
  const pending = new Set(), cleanupFailures = []; let closed = false;
  return Object.freeze({ capabilities: { version: 1, methods: [...nativeHttpMethods], responseTypes: [...modes], replayFree },
    async request(payload, { signal } = {}) {
      let request;
      try { if (closed) throw Error('Native HTTP owner is closed'); signal?.throwIfAborted(); request = validateHttpRequest(payload, routing(), modes); }
      catch (error) { throw failure('INVALID_HTTP_REQUEST', error.message, { phase: 'validation', dispatched: false, uncertainOutcome: false }); }
      if (!replayFree)
        throw failure(
          'NATIVE_HTTP_UNSUPPORTED',
          'Native replay prevention has not been verified for this host',
          { phase: 'native-contract', dispatched: false, uncertainOutcome: false }
        );
      let headers = headerFactory();
      for (const [key, values] of request.headers) headers = headers.append(key, values);
      headers = headers.set('contextheader', contextHeader());
      const options = buildOptions({
        headers,
          ignoreContextHeader: true,
          raw: true,
          returnErrorObject: true,
          suppressException: true,
          responseType: request.responseType,
          retryOptions: { ignoreAllErrorCodes: true }
      });
      // Options are finalized locally; native credentials/context remain native.
      options.fnGetUrl = () => request.url;
      options.retryOptions = { ignoreAllErrorCodes: true };
      return new Promise((resolve, reject) => {
        let subscription, done = false, dispatched = false;
        const finish = (value, error) => {
          if (done) return; done = true; pending.delete(cancel); signal?.removeEventListener('abort', cancel);
          try { subscription?.unsubscribe?.(); } catch (cleanup) { cleanupFailures.push({ message: cleanup.message }); }
          if (error) reject(error); else resolve(value);
        };
        const cancel = () => finish(
          undefined,
          failure(
            'CANCELLED',
            'Local HTTP observation canceled; server work may still finish. No replay was sent.',
            { phase: 'observation', dispatched, uncertainOutcome: dispatched }
          )
        );
        pending.add(cancel); signal?.addEventListener('abort', cancel, { once: true });
        if (signal?.aborted || closed) { cancel(); return; }
        const success = () => {
          const response = options.output?.response;
          if (!response || !Number.isInteger(response.status) || response.status <= 0) {
            finish(
              undefined,
              failure(
                'NATIVE_HTTP_RESPONSE_MISSING',
                'Native call settled without a usable HTTP response',
                { phase: 'response', dispatched, uncertainOutcome: dispatched }
              )
            );
            return;
          }
          try {
            finish(projectHttpResponse(response, request, contextParser));
          } catch (error) {
            finish(undefined, failure('HTTP_RESPONSE_TRANSFER_FAILED', error.message, { phase: 'response', dispatched, uncertainOutcome: dispatched }));
          }
        };
        const failed = error => {
          const response = options.inlayHttpError ?? error;
          if (Number.isInteger(response?.status) && response.status > 0) {
            try {
              finish(projectHttpResponse(response, request, contextParser));
            } catch (error) {
              finish(undefined, failure('HTTP_RESPONSE_TRANSFER_FAILED', error.message, { phase: 'response', dispatched, uncertainOutcome: dispatched }));
            }
          }
          else
            finish(
              undefined,
              failure(
                'HTTP_TRANSPORT_FAILED',
                error?.message ?? 'Native HTTP transport failed without a response',
                { phase: 'transport', dispatched, uncertainOutcome: dispatched }
              )
            );
        };
        try {
          dispatched = true;
          const source = dispatch(request, options);
          subscription = source.subscribe({ next: success, error: failed, complete: () => { if (!done) success(); } });
          if (done) {
            try {
              subscription?.unsubscribe?.();
            } catch (cleanup) {
              cleanupFailures.push({ message: cleanup.message });
            }
          }
        }
        catch (error) { failed(error); }
      });
    }, close() {
      if (!closed) {
        closed = true;
        for (const cancel of [...pending]) cancel();
      }
      return [...cleanupFailures];
    }, get pendingCount() {
      return pending.size;
    }
    });
}

export function nativeRestCapabilities(trans) {
  const rest = trans?.epSharedService?.epObjectManagerSvc?.getServiceByName?.('ErpRestService');
  const factory = rest?.callOptionsService;
  const base = rest && Object.getPrototypeOf(Object.getPrototypeOf(rest));
  if (!rest
    || typeof rest.buildCallOptions !== 'function'
    || typeof factory?.getHttpHeader !== 'function'
    || typeof base?.post !== 'function'
    || typeof factory.contextHeaderService?.getBpmContextHeader !== 'function')
    return null;
  const routing = () => {
    const resolver = rest.baseResolver;
    const base = typeof resolver === 'string' ? resolver : resolver?.serverUrl;
    if (!base) throw Error('Configured native server application base is unavailable');
    return { base, company: factory.currentSettings?.company };
  };
  const connectivity = rest.epConnectivityService;
  const replayFree = /ignoreAllErrorCodes/.test(String(connectivity?.shouldHandleConnectivityError)) && /retryOptions/.test(String(rest.call));
  return {
    rest,
    routing,
    replayFree,
    headerFactory: () => factory.getHttpHeader({ ignoreContextHeader: true }),
    contextHeader: () => factory.contextHeaderService.getBpmContextHeader(),
    contextParser: response => {
      const context = factory.contextHeaderService;
      const parsed = context.parseErpRestResponseHeader(response);
      if (parsed) return parsed;
      const header = response.headers?.get?.('contextheader');
      return header ? context.parse(context.processNonISOCharacters(header)).Context : null;
    }, buildOptions: input => rest.buildCallOptions(input, { convertTypesToJson: false, convertTypesFromJson: false }),
    dispatch: (request, options) => {
      // A per-request receiver captures the Angular error before Epicor parses
      // and annotates its body. No shared service method/prototype is patched.
      // Native state writes (including progress counters) still use the owner.
      const receiver = new Proxy(rest, {
        get(target, key) {
          if (key === 'handleError') return (error, ...args) => {
            if (Number.isInteger(error?.status) && error.status > 0)
              options.inlayHttpError = {
                status: error.status,
                statusText: error.statusText,
                headers: error.headers,
                body: structuredClone(error.error ?? null)
              };
            return target.handleError.call(receiver, error, ...args);
          };
          return Reflect.get(target, key, target);
        }, set: (target, key, value) => Reflect.set(target, key, value, target)
      });
      return ['GET', 'DELETE'].includes(request.method)
        ? base[request.method.toLowerCase()].call(receiver, '', '', options)
        : base[request.method.toLowerCase()].call(receiver, '', '', request.body, options);
    } };
}
