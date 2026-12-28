import { copyJSON } from './native-document-state.mjs';
import { openOwnerStore, persistenceIdentity } from './owner-store.mjs';
const fault = code => Object.assign(Error(code), { code });
export function createHostPreferences({ owner, lifecycle, openStore = openOwnerStore, server, windowRef = globalThis.window }) {
  const sessions = new Set(), instanceStores = new Map();
  lifecycle.api.defer(() => instanceStores.clear(), { label: 'instance-preferences' });
  const open = async ({ namespace, schemaVersion, declarations, defaults = {}, migrate } = {}) => {
    lifecycle.api.signal.throwIfAborted();
    if (typeof namespace !== 'string'
      || !namespace
      || !Number.isSafeInteger(schemaVersion)
      || schemaVersion < 1
      || !declarations
      || typeof declarations !== 'object')
      throw fault('INVALID_PREFERENCES');
    const specs = copyJSON(declarations), initial = copyJSON(defaults), stores = new Map(), listeners = new Set();
    if (!instanceStores.has(namespace)) instanceStores.set(namespace, new Map()); const memory = instanceStores.get(namespace);
    let closed = false;
    const assertOpen = () => { lifecycle.api.signal.throwIfAborted(); if (closed) throw fault('HOST_CLOSED'); };
    const spec = key => {
      assertOpen();
      const declaration = specs[key] ?? specs['*'];
      if (!declaration
        || !['instance','browser-user','browser-company-user','server-company-user'].includes(declaration.scope)
        || declaration.policy && !['ordinary','strict'].includes(declaration.policy))
        throw fault('UNDECLARED_PREFERENCE');
      return declaration;
    };
    const storeFor = async scope => {
      if (scope === 'instance')
        return {
          read: async key => memory.get(key) ?? null,
          list: async () => [...memory.values()],
          update: async (key, transform) => {
            const next = transform(memory.get(key) ?? null);
            memory.set(key, next);
            return next;
          },
          close() {}
        };
      if (scope === 'server-company-user') {
        if (!server) throw fault('SERVER_PREFERENCES_UNAVAILABLE');
        if (!stores.has(scope))
          stores.set(scope, server.open ? server.open({ namespace, kind: 'preferences' }) : Promise.resolve(server));
        return stores.get(scope);
      }
      if (!stores.has(scope)) {
        const partition = persistenceIdentity(owner, scope, namespace);
        stores.set(
          scope,
          openStore({ partition }).then(store => {
            if (closed || lifecycle.api.signal.aborted) {
              store.close();
              throw fault('HOST_CLOSED');
            }
            return store;
          }).catch(error => {
            stores.delete(scope);
            throw error;
          })
        );
      }
      return stores.get(scope);
    };
    const decode = (key, record, scope) => ({
      value: copyJSON(record && !record.reset ? record.value : initial[key] ?? null),
        revision: record?.revision ?? 0,
        persistence: scope === 'instance' ? 'memory' : record?.persistence ?? 'committed',
        ...(record?.conflict ? { conflict: copyJSON(record.conflict) } : {}),
        ...(record?.persistenceFailure ? { persistenceFailure: copyJSON(record.persistenceFailure) } : {}),
        schemaVersion: record?.schemaVersion ?? schemaVersion
    });
    const get = async key => {
      const { scope } = spec(key), store = await storeFor(scope); assertOpen(); let record = await store.read(key); assertOpen();
      if (record && record.schemaVersion !== schemaVersion) {
        if (!migrate) throw fault('PREFERENCE_SCHEMA_MISMATCH');
        const value = copyJSON(await migrate({ key, value: copyJSON(record.value), from: record.schemaVersion, to: schemaVersion }));
        assertOpen(); const old = record;
        record = await store.update(
          key,
          current => {
            if (current.revision !== old.revision || current.schemaVersion !== old.schemaVersion)
              throw fault('PREFERENCE_CONFLICT');
            return {
              ...current,
              value,
              schemaVersion,
              revision: scope === 'server-company-user' ? current.revision : current.revision + 1,
              reset: false,
              key,
              migration: { from: old.schemaVersion, previous: old }
            };
          },
          { policy: 'strict', expectedRevision: old.revision }
        );
        const readback = await store.read(key); if (readback.revision !== record.revision) throw fault('MIGRATION_READBACK_CHANGED');
      }
      return decode(key, record, scope);
    };
    const set = async (key, value, { expectedRevision, reset = false } = {}) => {
      const { scope, policy } = spec(key), clean = copyJSON(value), store = await storeFor(scope); assertOpen();
      const record = await store.update(key, current => {
        assertOpen(); if (current && current.schemaVersion !== schemaVersion) throw fault('PREFERENCE_SCHEMA_MISMATCH');
        if (policy === 'strict' && expectedRevision !== (current?.revision ?? 0))
          throw Object.assign(fault('PREFERENCE_CONFLICT'), { proposed: clean, committed: current });
        return {
          key,
          value: clean,
          revision: scope === 'server-company-user' ? current?.revision ?? 0 : (current?.revision ?? 0) + 1,
          schemaVersion,
          reset,
          operationId: crypto.randomUUID()
        };
      // Only a revision the caller gave travels: an absent one must not become
      // an undefined field, which the owner store's JSON check refuses.
      }, { policy: policy ?? 'ordinary', ...(expectedRevision !== undefined ? { expectedRevision } : {}) }); assertOpen();
      for (const session of sessions) session.invalidate(namespace, key, scope);
      channel?.postMessage({ namespace, key, scope }); return decode(key, record, scope);
    };
    const invalidate = (ns, key, scope) => {
      if (!closed && ns === namespace) for (const listener of listeners) {
        try {
          listener({ key, scope, invalidated: true });
        } catch {
          /* Caller observer does not affect persistence. */
        }
      }
    };
    const channel = owner.environmentKey && owner.user && typeof windowRef?.BroadcastChannel === 'function'
      ? new windowRef.BroadcastChannel('inlay-preferences:' + persistenceIdentity(owner, 'browser-user', namespace))
      : null;
    if (channel) channel.onmessage = event => invalidate(event.data?.namespace, event.data?.key, event.data?.scope);
    const refresh = () => invalidate(namespace, null, null);
    windowRef?.addEventListener?.('focus', refresh); windowRef?.document?.addEventListener?.('visibilitychange', refresh);
    const session = { invalidate }; sessions.add(session);
    const close = () => {
      if (closed) return;
      closed = true;
      sessions.delete(session);
      channel?.close();
      windowRef?.removeEventListener?.('focus', refresh);
      windowRef?.document?.removeEventListener?.('visibilitychange', refresh);
      for (const pending of stores.values()) pending.then(store => store.close()).catch(() => {});
      listeners.clear();
    };
    lifecycle.api.defer(close, { label: 'preferences' });
    return Object.freeze({ get, set,
      discardConflict: async (key, operationId) => {
        const store = await storeFor(spec(key).scope);
        if (!store.discardConflict) throw fault('NO_SERVER_CONFLICT');
        return store.discardConflict(key, operationId);
      },
      reset: async (keys, options = {}) => {
        const results = {};
        for (const key of keys) results[key] = await set(key, null, { ...options[key], reset: true });
        return results;
      },
      subscribe(listener) { assertOpen(); listeners.add(listener); return () => listeners.delete(listener); },
      export: async () => { const values = {}, keys = new Set(Object.keys(specs).filter(key => key !== '*'));
        if (specs['*']) for (const record of await (await storeFor(specs['*'].scope)).list()) keys.add(record.key);
        for (const key of keys) values[key] = await get(key); return { namespace, schemaVersion, values }; }, close
    });
  };
  return Object.freeze({ open });
}
