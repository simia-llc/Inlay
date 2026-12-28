import { copyJSON } from './native-document-state.mjs';
import { openOwnerStore, persistenceIdentity } from './owner-store.mjs';
const fault = (code, details = {}) => Object.assign(Error(code), { code, ...details });
const canonical = value => Array.isArray(value)
  ? value.map(canonical)
  : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))
  : value;
export async function intentFingerprint(intent) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(canonical(intent))));
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

// One IndexedDB row atomically owns each key's observed state and original
// operation queue. Native acceptance is established by a separate read, never
// by the write response. No timers or retry counts define durability.
export function createServerUserState({ owner, lifecycle, call, openStore = openOwnerStore, windowRef = globalThis.window }) {
  const sessions = new Set();
  async function open({ namespace, kind }) {
    const partition = persistenceIdentity(owner, 'server-company-user', kind + ':' + namespace);
    const db = await openStore({ partition }), active = new Map(); let closed = false;
    const assertOpen = () => { lifecycle.api.signal.throwIfAborted(); if (closed) throw fault('HOST_CLOSED'); };
    const rpc = async request => {
      assertOpen();
      const result = await call({ ...request, namespace, kind }, { signal: lifecycle.api.signal });
      assertOpen();
      return result;
    };
    const project = row => {
      if (!row) return null;
      const tail = row.queue?.at(-1), record = copyJSON(tail?.intent.record ?? row.record);
      if (record) {
        record.persistence = tail ? 'pending' : row.observed ? 'committed' : 'unavailable';
        if (row.conflict) record.conflict = copyJSON(row.conflict);
        if (row.failure) record.persistenceFailure = copyJSON(row.failure);
      }
      return record;
    };
    const observe = async (key, remote, operation) => {
      if (!remote || typeof remote.nativeRevision !== 'string') throw fault('USER_STATE_RESPONSE');
      return db.update(key, current => {
        const row = current ?? { key, queue: [] };
        return { ...row, record: remote.record, observed: true, nativeRevision: remote.nativeRevision,
          queue: operation ? row.queue.filter(item => item.id !== operation.id) : row.queue, conflict: null, failure: null };
      });
    };
    const flush = key => {
      assertOpen(); if (active.has(key)) return active.get(key);
      const work = (async () => {
        while (true) {
          assertOpen(); const local = await db.read(key), operation = local?.queue?.[0];
          const remote = await rpc({ mode: 'read', key, ...(operation ? { operationId: operation.id } : {}) });
          if (!operation) {
            await observe(key, remote);
            const latest = await db.read(key);
            // An update can join while the read is in flight. Drain that durable
            // intent before resolving its caller, without waiting for a UI event.
            if (latest?.queue?.length) continue;
            return project(latest);
          }
          const fingerprint = await intentFingerprint(operation.intent);
          if (remote.operation) {
            if (remote.operation.fingerprint !== fingerprint) throw fault('USER_STATE_OPERATION_REUSE');
            await observe(key, remote, operation); continue;
          }
          if (operation.intent.policy === 'strict' && JSON.stringify(operation.intent.expectedRevision ?? 0) !== JSON.stringify(remote.record?.revision ?? 0)) {
            const conflict = { operationId: operation.id, proposed: operation.intent.record, committed: remote.record };
            await db.update(key, row => ({ ...row, conflict })); throw fault('PREFERENCE_CONFLICT', conflict);
          }
          let writeError, response;
          try {
            response = await rpc({
              mode: 'write',
                key,
                operationId: operation.id,
                intent: operation.intent,
                intentJson: JSON.stringify(canonical(operation.intent)),
                expectedNativeRevision: remote.nativeRevision
            });
          }
          catch (error) { writeError = error; }
          // Reconcile even after a transport error using the SAME original ID.
          // If the read fails, the durable queue remains untouched.
          const after = await rpc({ mode: 'read', key, operationId: operation.id });
          if (after.operation) {
            if (after.operation.fingerprint !== fingerprint) throw fault('USER_STATE_OPERATION_REUSE');
            await observe(key, after, operation); continue;
          }
          if (kind === 'drafts' && ['retired', 'newer-preserved'].includes(response?.status)) {
            await observe(key, after, operation); continue;
          }
          // A changed native revision proves the rejected intent may rebase.
          // An unchanged revision does not resolve an uncertain write outcome.
          if (after.nativeRevision !== remote.nativeRevision) continue;
          throw writeError ?? fault('USER_STATE_UNCONFIRMED');
        }
      })().finally(() => active.delete(key));
      active.set(key, work); return work;
    };
    const enqueue = async (key, transform, options = {}) => {
      assertOpen(); const id = options.operationId ?? crypto.randomUUID();
      await db.update(key, current => {
        const row = current ?? { key, record: null, queue: [], observed: false };
        const record = copyJSON(transform(project(row))); delete record.persistence; delete record.conflict; delete record.persistenceFailure;
        if (kind === 'preferences') record.revision = id;
        const intent = {
          action: options.action ?? 'set',
          record,
          ...(options.policy ? { policy: options.policy } : {}),
          ...(options.expectedRevision !== undefined ? { expectedRevision: options.expectedRevision } : {})
        };
        const known = row.queue.find(item => item.id === id);
        if (known && JSON.stringify(canonical(known.intent)) !== JSON.stringify(canonical(intent))) throw fault('USER_STATE_OPERATION_REUSE');
        return known ? row : { ...row, queue: [...row.queue, { id, intent }] };
      });
      try {
        const result = await flush(key);
        // The enqueue may commit after a joining flush's last local read but
        // before its promise settles. That caller owns a successor drain.
        if ((await db.read(key))?.queue?.some(item => item.id === id)) return await flush(key);
        return result;
      }
      catch (error) {
        if (['PREFERENCE_CONFLICT', 'USER_STATE_OPERATION_REUSE', 'HOST_CLOSED'].includes(error.code)) throw error;
        await db.update(key, row => ({ ...row, failure: { code: error.code ?? 'USER_STATE_UNAVAILABLE' } })); return project(await db.read(key));
      }
    };
    const api = {
      async read(key) {
        try {
          return await flush(key);
        } catch (error) {
          if (error.code === 'HOST_CLOSED') throw error;
          const local = project(await db.read(key));
          if (!local) throw error;
          return local;
        }
      },
      async list() {
        // The native service's zero page-size means all records. Explicit
        // pagination remains available in the protocol without a product cap.
        let page = 1;
        try {
          do {
            const remote = await rpc({ mode: 'list', page });
            for (const item of remote.records) await observe(item.key, item);
            if (!remote.morePages) break;
            page++;
          } while (true);
        }
        catch (error) { if (error.code === 'HOST_CLOSED' || !(await db.list()).length) throw error; }
        for (const row of await db.list()) if (row.queue?.length) { try { await flush(row.key); } catch { /* Pending branches remain recoverable. */ } }
        return (await db.list()).map(project).filter(Boolean);
      },
      update: (key, transform, options) => enqueue(key, transform, options),
      checkpoint: record => enqueue(record.branchId, () => record, { operationId: record.checkpointId, action: 'checkpoint' }),
      retire: record => enqueue(record.branchId, () => record, { operationId: record.terminal.operationId, action: 'retire' }),
      flush,
      async retry() { return Promise.allSettled((await db.list()).filter(row => row.queue?.length).map(row => flush(row.key))); },
      async discardConflict(key, operationId) {
        // Explicitly discard only the selected proposal; retain other edits.
        await db.update(key, row => {
          if (row?.conflict?.operationId !== operationId) throw fault('PREFERENCE_CONFLICT_CHANGED');
          return { ...row, queue: row.queue.filter(item => item.id !== operationId), conflict: null };
        });
        return flush(key);
      },
      close() { if (closed) return; closed = true; sessions.delete(api); db.close(); }
    };
    sessions.add(api); lifecycle.api.defer(() => api.close(), { label: 'server-user-state' }); return Object.freeze(api);
  }
  const retry = () => { for (const session of sessions) session.retry().catch(() => {}); };
  windowRef?.addEventListener?.('online', retry); windowRef?.addEventListener?.('focus', retry);
  lifecycle.api.defer(
    () => {
      windowRef?.removeEventListener?.('online', retry);
      windowRef?.removeEventListener?.('focus', retry);
    },
    { label: 'server-user-state-rejoin' }
  );
  return Object.freeze({ open });
}
