import { archivePlugin, sameRequestIdentity } from './archive-package-source.mjs';
import { packagePlugin, unwrapFerry } from './ferry-packages.mjs';
import { deleteTemporarySource } from './hosted-package-input.mjs';

function verifiedPublication(receipt, expected) {
  if (!receipt?.destinationVerified || !/^[a-f0-9]{64}$/.test(receipt.stagedSha256 ?? '') ||
      receipt.byteLength !== expected.byteLength || expected.sha256 && receipt.stagedSha256 !== expected.sha256 ||
      receipt.destination?.plugin !== packagePlugin || typeof receipt.destination.location?.id !== 'string')
    throw Error('Recovery publication receipt differs from the retained immutable facts');
  return {
    source: receipt.destination,
    sha256: receipt.stagedSha256,
    byteLength: receipt.byteLength,
    cleanupPending: receipt.cleanupPending === true,
    requestId: receipt.transferId ?? expected.requestId,
    publicationReceipt: structuredClone(receipt)
  };
}

// Read/reconcile only the already admitted transfer. Never begin, publish or
// resume bytes here; an incomplete upload needs its original File and same ID.
export async function recoverPackageUpload(ferry, recovery, { remember, signal, cancelIncomplete = false } = {}) {
  const answer = await ferry.transfers.status({ requestId: recovery.requestId }, signal);
  if (!answer.ok && answer.error?.code === 'NOT_FOUND' && !recovery.source) {
    const result={...recovery,phase:'notAdmitted',needsOriginalFile:true,operationUnresolved:false};
    await remember?.(structuredClone(result));return result;
  }
  const state = unwrapFerry(answer);
  if (!sameRequestIdentity(state.requestId, recovery.requestId)
    || state.source?.fileName !== recovery.fileName
    || state.source?.byteLength !== recovery.byteLength ||
      !/^[a-f0-9]{64}$/.test(state.source?.sha256 ?? '')) throw Error('Transfer recovery identity or source facts differ');
  let receipt = state.receipt;
  if (['publishing', 'uncertain'].includes(state.phase)) {
    const outcome = unwrapFerry(await ferry.transfers.reconcile({ requestId: recovery.requestId }, signal));
    if (outcome.status === 'notCommitted' && outcome.cancellable === true && cancelIncomplete) {
      // The provider has now authoritatively ruled out publication. Cancel and
      // close only this same transfer; an unknown outcome never reaches here.
      unwrapFerry(await ferry.transfers.cancel({ requestId: recovery.requestId }, signal));
      const closed = await ferry.transfers.close({ requestId: recovery.requestId }, signal);
      const result = {
        ...recovery,
        phase: closed.ok ? 'cancelled' : 'cleanupPending',
        cancelled: true,
        cleanupPending: !closed.ok,
        operationUnresolved: !closed.ok
      };
      await remember?.(structuredClone(result)); return result;
    }
    // Only a complete answer with a receipt proves publication; without one the outcome stays open for inspection.
    if (outcome.status !== 'complete' || !outcome.receipt)
      return { ...recovery, phase: state.phase, reconciliation: outcome.status, operationUnresolved: true };
    receipt = outcome.receipt;
  } else if (state.phase === 'cancelled' || cancelIncomplete && ['transfer', 'verifying', 'ready'].includes(state.phase)) {
    if (state.phase !== 'cancelled') unwrapFerry(await ferry.transfers.cancel({ requestId: recovery.requestId }, signal));
    const closed = await ferry.transfers.close({ requestId: recovery.requestId }, signal);
    const result = {
      ...recovery,
      phase: closed.ok ? 'cancelled' : 'cleanupPending',
      cancelled: true,
      cleanupPending: !closed.ok,
      operationUnresolved: !closed.ok
    };
    await remember?.(structuredClone(result)); return result;
  } else if (!['complete', 'closed'].includes(state.phase)) {
    return {
      ...recovery,
      phase: state.phase,
      acceptedBytes: state.acceptedBytes,
      needsOriginalFile: !['cancelled'].includes(state.phase),
      operationUnresolved: true
    };
  }
  if (!sameRequestIdentity(receipt?.transferId, recovery.requestId)) throw Error('Recovery publication belongs to another transfer');
  const result = {
    ...recovery,
    ...verifiedPublication(receipt, { ...recovery, sha256: recovery.sha256 ?? state.source.sha256 }),
    phase: 'published',
    operationUnresolved: false
  };
  await remember?.(structuredClone(result)); // retain published location before closing staging
  if (state.phase !== 'closed') {
    const closed = await ferry.transfers.close({ requestId: recovery.requestId }, signal);
    result.cleanupPending = !closed.ok;
    if (!closed.ok) result.cleanupError = closed.error;
  }
  await remember?.(structuredClone(result)); return result;
}

// Resolve missing open/edit/save replies by their original operation identities.
// Durable original/normalized packages are retained; only proven temporary
// component/HTML/manifest uploads are eligible for receipt-bound cleanup.
export async function recoverPackageInspection({ ferry, call }, retained, { remember, signal } = {}) {
  const recovery = structuredClone(retained), receipts = recovery.receipts ?? [];
  const persist = async () => remember?.(structuredClone(recovery));
  recovery.cleanupPending = false; recovery.operationUnresolved = false;
  for (const receipt of receipts.filter(item => item.kind === 'archiveSave')) {
    const answer = await ferry.archives.reconcile({ plugin: archivePlugin, requestId: receipt.requestId,
      archiveId: receipt.archiveId, saveMode: receipt.saveMode, destination: receipt.destination, signal });
    if (!answer.ok && answer.error?.code === 'NOT_FOUND' && !receipt.receipt) { receipt.phase = 'notAdmitted'; await persist(); continue; }
    const result = unwrapFerry(answer);
    receipt.reconciliation = result.status;
    if (result.status === 'complete') { receipt.receipt = verifiedPublication(result.receipt, receipt); receipt.phase = 'saved'; }
    else if (result.status !== 'notCommitted') { recovery.operationUnresolved = true; recovery.cleanupPending = true; }
    await persist();
  }
  if (recovery.operationUnresolved) return recovery;
  // Status is required even when the missing response never supplied an archive.
  for (const receipt of receipts.filter(item => ['packageArchive', 'archiveEdit'].includes(item.kind))) {
    const result = await ferry.archives.status({ plugin: archivePlugin, requestId: receipt.requestId, signal });
    if (!result.ok) {
      if (result.error?.code === 'NOT_FOUND' && !receipt.archive) { receipt.phase = 'notAdmitted'; continue; }
      receipt.cleanupError = result.error; recovery.operationUnresolved = true; recovery.cleanupPending = true; continue;
    }
    if (!sameRequestIdentity(result.value.requestId, receipt.requestId)) throw Error('Archive recovery identity differs');
    receipt.archive = result.value;
    if (!['ready', 'closed', 'failed', 'cancelled'].includes(result.value.phase)) { recovery.operationUnresolved = true; recovery.cleanupPending = true; }
  }
  await persist(); if (recovery.operationUnresolved) return recovery;
  // Entries precede their archives. A failed entry close retains all parents.
  for (const receipt of receipts.filter(item => item.kind === 'packageArchive')) for (const entry of receipt.entries ?? []) {
    if (!entry.cleanupPending) continue;
    try {
      if (!call) throw Error('Entry recovery requires the canonical Ferry call adapter');
      unwrapFerry((await call(
        'plugin.call',
        { plugin: archivePlugin, pluginOperation: 'read.close', arguments: { location: entry.source.location, snapshotId: entry.requestId } },
        undefined,
        signal
      )).result);
      entry.cleanupPending = false;
    } catch (error) { entry.cleanupError = { code: error.code, message: error.message }; recovery.cleanupPending = true; }
  }
  await persist(); if (recovery.cleanupPending) return recovery;
  // Save children, edit derivatives, then acquisition parents in reverse order.
  const ordered = [
    ...receipts.filter(r => r.kind === 'archiveSave'),
    ...receipts.filter(r => r.kind === 'archiveEdit').reverse(),
    ...receipts.filter(r => r.kind === 'packageArchive').reverse()
  ];
  for (const receipt of ordered) {
    if (receipt.phase === 'notAdmitted' || receipt.archive?.phase === 'closed') continue;
    const closed = await ferry.archives.close({ plugin: archivePlugin, requestId: receipt.requestId, signal });
    receipt.cleanupPending = !closed.ok; receipt.closed = closed.ok;
    if (!closed.ok) { receipt.cleanupError = closed.error; recovery.cleanupPending = true; }
    await persist();
    if (!closed.ok) return recovery; // never discard a parent's unresolved child
  }
  for (const receipt of receipts.filter(r => r.kind === 'packageUpload' && r.temporary)) {
    if (!receipt.source) {
      try { Object.assign(receipt, await recoverPackageUpload(ferry, receipt, { signal, cancelIncomplete: true })); }
      catch (error) { receipt.cleanupError = { code: error.code, message: error.message }; recovery.cleanupPending = true; continue; }
    }
    if (receipt.cancelled && !receipt.cleanupPending) receipt.deleted = true;
    if (receipt.source && !receipt.deleted) {
      const exists = unwrapFerry(await ferry.files.stat(receipt.source, signal));
      if (!exists.exists) { receipt.deleted = true; continue; } // uncertain prior delete is read back, never replayed blindly
      try { await deleteTemporarySource(ferry, receipt, undefined, signal); receipt.deleted = true; }
      catch (error) { receipt.cleanupError = { code: error.code, message: error.message }; recovery.cleanupPending = true; }
    } else if (!receipt.deleted) recovery.cleanupPending = true;
    await persist();
  }
  delete recovery.pendingOperation; recovery.publicationUncertain = false;
  recovery.phase = recovery.cleanupPending ? 'cleanupPending' : 'reconciled';
  await persist(); return recovery;
}

// IndexedDB avoids turning sessionStorage's small synchronous quota into an
// undocumented package/entry limit. Completion means transaction commit.
export function createPackageRecoveryStore({ scope, indexedDB = globalThis.indexedDB }) {
  let database;
  const open = () => database ??= new Promise((resolve, reject) => {
    if (!indexedDB) { reject(Error('Package recovery storage is unavailable; no transfer was started')); return; }
    const request = indexedDB.open('inlay-package-recovery', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('receipts', { keyPath: 'id' }); };
    request.onerror = () => reject(request.error); request.onblocked = () => reject(Error('Close older Inlay pages to upgrade package recovery storage'));
    request.onsuccess = () => resolve(request.result);
  });
  async function run(mode, operation) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('receipts', mode); let result;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = transaction.onerror = () => reject(transaction.error
        ?? Error('Package recovery storage did not commit'));
      const request = operation(transaction.objectStore('receipts')); request.onsuccess = () => { result = request.result; };
    });
  }
  return {
    remember(id, receipt) {
      return run(
        'readwrite',
        store => store.put({
          id: JSON.stringify([scope, id]), scope, receipt: structuredClone(receipt), updatedAt: new Date().toISOString()
        })
      );
    },
    async list({ legacyScopes = [] } = {}) {
      return (await run('readonly', store => store.getAll())).filter(record => record.scope === scope
        || legacyScopes.includes(record.scope)).map(record => ({ ...record, legacyScope: record.scope !== scope }));
    },
    remove(id) { return run('readwrite', store => store.delete(JSON.stringify([scope, id]))); }
  };
}

// An unchanged install can leave a receipt-owned upload after interrupted
// cleanup. Recheck native adoption and outcome before touching that exact file.
export async function recoverUnusedPackageSources(ferry, retained, { inspect, remember, signal } = {}) {
  const recovery = structuredClone(retained);
  for (const source of recovery.unusedSources ?? []) {
    if (source.phase === 'deleted') continue;
    const checked = await inspect({
      source: source.source, sha256: source.sha256, byteLength: source.byteLength, completedJobId: recovery.nativeOperation?.jobId
    });
    if (!checked.canDelete) {
      source.cleanupPending = true;
      source.cleanupError = { message: 'Source is adopted or its native outcome remains unresolved' };
      recovery.cleanupPending = true;
      await remember?.(structuredClone(recovery));
      continue;
    }
    const exists = unwrapFerry(await ferry.files.stat(source.source, signal));
    if (!exists.exists) { source.phase = 'deleted'; source.cleanupPending = false; await remember?.(structuredClone(recovery)); continue; }
    const persist = async value => { Object.assign(source, value); await remember?.(structuredClone(recovery)); };
    try { await deleteTemporarySource(ferry, source, persist, signal); source.cleanupPending = false; }
    catch (error) { source.cleanupPending = true; source.cleanupError = { code: error.code, message: error.message }; recovery.cleanupPending = true; }
    await remember?.(structuredClone(recovery));
  }
  return recovery;
}
