import { functionRoute } from './function-route.mjs';
// Native parameters/results remain native. This module only crosses the iframe.
export function createEpicorClient(host) {
  const request = async (operation, payload, options = {}) => {
    try { return await host.services.call(`app.epicor.${operation}`, payload, { timeoutMs: null, ...options }); }
    catch (error) {
      if (error.details) Object.assign(error, { status: error.details.status, nativeCode: error.details.nativeCode, error: error.details.response });
      throw error;
    }
  };
  const observer = async (target, method, args, onValue, onError = () => {}, options = {}) => {
    const subscriptionId = crypto.randomUUID();
    let ended = false, offStatus;
    const cleanup = () => { ended = true; stop(); offStatus?.(); };
    const stop = host.on('epicor.subscription', event => {
      if (event.id !== subscriptionId) return;
      if (event.kind === 'next') onValue(event.value);
      else { cleanup(); if (event.kind === 'error') onError(Object.assign(Error(event.value?.message ?? 'Native subscription failed'), event.value)); }
    });
    offStatus = host.onStatus?.(status => { if (status.type === 'disconnected') cleanup(); });
    try { await request('subscribe', { ...target, method, args, subscriptionId, ...(options.pick === undefined ? {} : { pick: options.pick }) }); }
    catch (error) {
      cleanup();
      // A lost acknowledgement may have left the subscription running.
      if (host.connected !== false) request('unsubscribe', { subscriptionId }).catch(() => {});
      throw error;
    }
    return async () => {
      if (ended) return;
      cleanup();
      if (host.connected !== false) return request('unsubscribe', { subscriptionId });
    };
  };
  const object = target => Object.freeze({
    call: (method, ...args) => request('call', { ...target, method, args }),
    callWithOptions: (method, args = [], options = {}) => {
      const { result, ...requestOptions } = options;
      return request('call', { ...target, method, args, ...(result === undefined ? {} : { result }) }, requestOptions);
    },
    read: property => request('read', { ...target, property }),
    observe: (method, args, onValue, onError, options) => observer(target, method, args, onValue, onError, options)
  });
  return Object.freeze({
    workflows: Object.freeze({ withNativeResultSlots: async run => {
      if (typeof run !== 'function') throw Error('A native workflow callback is required');
      const token = crypto.randomUUID();
      let failure;
      try {
        const lease = await host.services.call('app.nativeSlots.acquire', { token });
        if (lease.token !== token) throw Error('Native result-slot grant identity mismatch');
        return await run();
      } catch (error) { failure = error; throw error; }
      finally {
        if (host.connected !== false) {
          try { await host.services.call('app.nativeSlots.release', { token }); }
          catch (error) { if (!failure) throw error; failure.releaseError = error; }
        }
      }
    } }),
    functions: Object.freeze({ call: (library, functionId, parameters = {}, options = {}) => {
      const { route, native = {}, ...transport } = options;
      if (route !== undefined) functionRoute(route);
      if (route !== undefined && !host.capabilities?.functions?.routes?.includes(route))
        throw Object.assign(
          Error('Named Function route is unsupported by this host; select a supported fallback before dispatch'),
          { code: 'FUNCTION_ROUTE_UNSUPPORTED' }
        );
      return request('post', { library, function: functionId, parameters, options: native, ...(route === undefined ? {} : { route }) }, transport);
    } }),
    bo: Object.freeze({ call: (service, method, parameters = {}, options = {}) => {
      if (options.route !== undefined) throw Error('Function route is not valid for BO calls');
      const { native = {}, ...transport } = options;
      return request('post', { service, method, parameters, options: native }, transport);
    } }),
    http: Object.freeze({ request: (payload, options) => request('http', payload, options) }),
    services: Object.freeze({ get: name => object({ target: 'service', name }) }),
    dataViews: Object.freeze({ get: name => object({ target: 'dataView', name }) }),
    transaction: object({ target: 'transaction' }),
    events: Object.freeze({
      on: (event, onValue, onError) => observer({ target: 'service', name: 'EpEventService' }, 'on', [event], onValue, onError),
      broadcast: (event, payload) => request('call', { target: 'service', name: 'EpEventService', method: 'broadcast', args: [event, payload] })
    })
  });
}

export function whenConnected(host) {
  if (host.connected) return Promise.resolve();
  if (host.peer?.closed) return Promise.reject(Object.assign(Error('Inlay connection is closed'), { code: 'HOST_CLOSED' }));
  return new Promise((resolve, reject) => {
    const off = host.onStatus(status => {
      if (status.type === 'connected') { off(); resolve(); }
      if (status.type === 'disconnected') { off(); reject(Error('Inlay disconnected before becoming ready')); }
    });
  });
}
