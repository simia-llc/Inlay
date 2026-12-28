import { copyJSON } from './native-document-state.mjs';
import { openOwnerStore, persistenceIdentity } from './owner-store.mjs';
const fault = code => Object.assign(Error(code), { code });
export function createHostDrafts({ owner, lifecycle, openStore = openOwnerStore, server, onProtection = () => {}, chooseRecovery }) {
  return Object.freeze({ async open({ namespace, schemaVersion, replication = 'off' } = {}) {
    lifecycle.api.signal.throwIfAborted();
    if (typeof namespace !== 'string'
      || !namespace
      || !Number.isSafeInteger(schemaVersion)
      || schemaVersion < 1
      || !['off','server'].includes(replication))
      throw fault('INVALID_DRAFT_DECLARATION');
    if (replication === 'server' && !server) throw fault('SERVER_DRAFTS_UNAVAILABLE');
    const replica = replication === 'server' && server.open ? await server.open({ namespace, kind: 'drafts' }) : server;
    const partition = persistenceIdentity(owner, 'browser-company-user', 'drafts:' + namespace);
    let store, opening, closed = false;
    const branches = new Map();
    const assertOpen = () => { lifecycle.api.signal.throwIfAborted(); if (closed) throw fault('HOST_CLOSED'); };
    const storage = async () => {
      assertOpen();
      if (!opening)
        opening = openStore({ partition }).then(value => {
          if (closed || lifecycle.api.signal.aborted) {
            value.close();
            throw fault('HOST_CLOSED');
          }
          store = value;
          return value;
        }).catch(error => {
          opening = undefined;
          throw error;
        });
      return opening;
    };
    const retire = async ({ branchId, checkpointId, changeGeneration, saveOperationId, action }) => {
      assertOpen(); if (!branchId || !checkpointId || action === 'saved' && !saveOperationId) throw fault('INVALID_DRAFT_RETIREMENT');
      const db = await storage(); assertOpen();
      const record = await db.update(branchId, current => {
        assertOpen(); if (!current) throw fault('DRAFT_NOT_FOUND');
        if (current.checkpointId !== checkpointId || action === 'saved' && current.changeGeneration !== changeGeneration) throw fault('DRAFT_CHANGED');
        // A durable terminal marker rejects delayed replay of this branch
        // sequence. No age-based garbage collection can resurrect its payload.
        const { payload, ...metadata } = current;
        return {
          ...metadata,
          terminal: {
            operationId: current.terminal?.checkpointId === checkpointId ? current.terminal.operationId : crypto.randomUUID(),
            action,
            checkpointId,
            sequence: current.sequence,
            changeGeneration: current.changeGeneration,
            ...(saveOperationId ? { saveOperationId } : {})
          },
          replicationPending: replication === 'server'
        };
      });
      const branch = branches.get(branchId); if (branch) branch.confirmRetired(record);
      let remote; if (replication === 'server') remote = await replica.retire(copyJSON(record));
      return {
        branchId,
        checkpointId,
        status: 'retired',
        replication: replication === 'server' ? remote?.persistence === 'pending' ? 'pending' : 'confirmed' : 'off'
      };
    };
    const session = Object.freeze({
      async begin({ documentKey, baseRevision = null, serialize } = {}) {
        assertOpen(); if (typeof documentKey !== 'string' || !documentKey || typeof serialize !== 'function') throw fault('INVALID_DRAFT_BRANCH');
        const branchId = crypto.randomUUID(), sessionId = crypto.randomUUID();
        let edit, editSequence = 0, sequence = 0, confirmed, serverConfirmed, failure, replicationFailure, work, wanted = false, retiredSequence = 0;
        const replicating = new Set();
        const listeners = new Set(), measurements = { checkpoints: 0, serializationMs: 0, commitMs: 0 };
        const status = () => ({
          branchId, sessionId, changeGeneration: edit ?? null, localCheckpoint: confirmed ? {
            checkpointId: confirmed.checkpointId,
            changeGeneration: confirmed.changeGeneration,
            sequence: confirmed.sequence
          } : null,
          serverCheckpoint: serverConfirmed ?? null,
            replication,
            pending: wanted || !!work || replicating.size > 0,
            protected: !!confirmed && confirmed.changeGeneration === edit && confirmed.sequence > retiredSequence,
          failure: failure ?? replicationFailure, measurements: { ...measurements } });
        const notify = () => {
          const value = status();
          try {
            onProtection(value, { retry: () => checkpoint(), export: () => branch.export() });
          } catch {
            /* Presentation failure is not a failed storage commit. */
          }
          for (const listener of listeners) {
            try { listener(value); } catch { /* App observer cannot turn a committed write into failure. */ }
          }
        };
        const checkpoint = () => {
          assertOpen(); if (edit === undefined) return Promise.reject(fault('DRAFT_GENERATION_REQUIRED'));
          wanted = true; if (work) return work;
          work = Promise.resolve().then(async () => {
            let result;
            while (wanted) {
              assertOpen(); wanted = false; const startSequence = editSequence, generation = edit, started = performance.now();
              // App serializer returns the exact generation represented by the
              // payload. Edits during serialization queue a successor, not a
              // false claim that the previous snapshot includes those edits.
              const snapshot = await serialize({ changeGeneration: generation, signal: lifecycle.api.signal }); assertOpen();
              if (!snapshot || snapshot.changeGeneration !== generation || !Object.hasOwn(snapshot, 'payload')) throw fault('DRAFT_SERIALIZATION_GENERATION');
              const payload = copyJSON(snapshot.payload), serializedAt = performance.now(), checkpointId = crypto.randomUUID(), nextSequence = ++sequence;
              const db = await storage(); assertOpen();
              const candidate = {
                branchId, sessionId, documentKey, baseRevision: copyJSON(baseRevision), schemaVersion,
                sourceRevision: owner.revision, checkpointId, changeGeneration: generation,
                sequence: nextSequence, payload, replicationPending: replication === 'server' };
              const record = await db.update(branchId, previous => {
                assertOpen(); if (previous?.terminal?.changeGeneration === generation) return previous;
                if ((previous?.sequence ?? 0) >= nextSequence) throw fault('DRAFT_SEQUENCE_CONFLICT');
                return { ...candidate, ...(previous?.terminal ? { terminal: previous.terminal } : {}) };
              });
              assertOpen(); confirmed = record; failure = undefined;
              if (!Object.hasOwn(record, 'payload')) {
                retiredSequence = record.sequence;
                result = {
                  branchId, checkpointId: record.checkpointId, changeGeneration: generation, sequence: record.sequence,
                  status: 'retired'
                };
                if (startSequence !== editSequence) wanted = true;
                notify();
                continue;
              }
              measurements.checkpoints++; measurements.serializationMs += serializedAt - started; measurements.commitMs += performance.now() - serializedAt;
              result = { branchId, checkpointId, changeGeneration: generation, sequence: nextSequence, status: 'committed' }; notify();
              if (replication === 'server') {
                // The replica durably queues each identity in invocation order.
                // Its network acknowledgement must never hold the local writer.
                replicating.add(checkpointId);
                Promise.resolve().then(() => replica.checkpoint(copyJSON(record))).then(remote => {
                  if (closed || lifecycle.api.signal.aborted || nextSequence <= retiredSequence) return;
                  if (remote?.persistence === 'pending') {
                    if (confirmed?.checkpointId === checkpointId) replicationFailure = { code: 'DRAFT_REPLICATION_PENDING', layer: 'server' };
                  } else if ((!remote || remote.checkpointId === checkpointId && Object.hasOwn(remote, 'payload'))
                    && nextSequence > (serverConfirmed?.sequence ?? 0)) {
                    serverConfirmed = { checkpointId, changeGeneration: generation, sequence: nextSequence };
                    if (confirmed?.checkpointId === checkpointId) replicationFailure = undefined;
                  }
                }).catch(error => {
                  if (!closed && confirmed?.checkpointId === checkpointId && nextSequence > retiredSequence)
                    replicationFailure = { code: error.code ?? 'DRAFT_REPLICATION_FAILED', layer: 'server' };
                }).finally(() => { replicating.delete(checkpointId); if (!closed) notify(); });
              }
              if (startSequence !== editSequence) wanted = true;
            }
            return result;
          }).catch(error => {
            failure = { code: error.code ?? 'DRAFT_PERSISTENCE_FAILED', layer: 'local' };
            wanted = false;
            throw error;
          }).finally(() => {
            work = undefined;
            notify();
          });
          return work;
        };
        const branch = Object.freeze({ branchId, sessionId,
          changed(generation) {
            assertOpen();
            if (!['string','number'].includes(typeof generation)
              || typeof generation === 'number' && !Number.isSafeInteger(generation))
              throw fault('INVALID_DRAFT_GENERATION');
            if (generation === edit) return; edit = generation; editSequence++; wanted = true;
            // No arbitrary debounce interval: serialize once per available
            // microtask turn, coalescing edits while a transaction is in flight.
            checkpoint().catch(() => {}); notify();
          }, checkpoint, status,
          saved: input => retire({ ...input, branchId, action: 'saved' }),
          subscribe(listener) { assertOpen(); listeners.add(listener); return () => listeners.delete(listener); },
          export: async () => { const value = await (await storage()).read(branchId); assertOpen(); return value; }
        });
        branches.set(branchId, { confirmRetired(record) { retiredSequence = record.sequence; notify(); }, close() { listeners.clear(); wanted = false; } });
        return branch;
      },
      async list({ documentKey } = {}) { const db = await storage();
        if (replication === 'server' && replica.list) for (const remote of await replica.list()) await db.update(remote.branchId, local => {
          if (!local
            || remote.sequence > local.sequence
            || remote.sequence === local.sequence
              && remote.checkpointId === local.checkpointId
              && remote.terminal
              && !Object.hasOwn(remote, 'payload'))
            return remote;
          return local;
        });
        const records = await db.list();
        assertOpen();
        return records.filter(value => Object.hasOwn(value, 'payload') && (!documentKey || value.documentKey === documentKey));
        },
      async choose(options = {}) {
        if (!chooseRecovery) throw fault('RECOVERY_UI_UNAVAILABLE');
        const records = await session.list(options);
        assertOpen();
        return chooseRecovery({ records, schemaVersion, signal: lifecycle.api.signal });
      },
      async export({ branchId, checkpointId }) {
        const record = await (await storage()).read(branchId);
        assertOpen();
        if (!record || record.checkpointId !== checkpointId) throw fault('DRAFT_CHANGED');
        return record;
      },
      discard: input => retire({ ...input, action: 'discarded' }),
      close() {
        if (closed) return;
        closed = true;
        store?.close();
        replica?.close?.();
        for (const branch of branches.values()) branch.close();
        branches.clear();
      }
    });
    lifecycle.api.defer(() => session.close(), { label: 'draft-store' }); return session;
  } });
}
