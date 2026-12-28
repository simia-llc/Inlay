import { encodeMessage, decodeMessage, toBase64, fromBase64 } from './contracts.mjs';
import { downloadPackage } from './ferry-packages.mjs';
import { downloadChunkBytes } from './transport-policy.mjs';

// AES-GCM keeps user-specific native results private even when the temporary
// FileStore row is discoverable. The key travels only in the original request;
// it is never stored in the file or returned by response.inspect.
export function createResultClient({ post, ferry, chunkBytes, onRecovery = () => {}, storage, scope, acquisitionStore }) {
  const pending = new Map();
  const storageKey = 'inlay.response-recovery.v1:' + scope;
  if (storage && scope) {
    try {
      const saved = JSON.parse(storage.getItem(storageKey) ?? '[]');
      for (const item of saved) pending.set(item.id, { ...item, key: fromBase64(item.key) });
    } catch (error) {
      onRecovery({ persistenceUnavailable: true, message: error.message });
    }
  }
  const packageOperations = new Set([
    'resolve','resource.resolve','inspect','activate.preview','repair.preview','delete.preview',
    'version.delete.preview','disable.preview','activate','repair','delete','version.delete','install','query.read',
    'query.update','report.render'
  ]);
  const readOnlyPackageOperations = new Set([
    'resolve','resource.resolve','inspect','activate.preview','repair.preview','delete.preview',
    'version.delete.preview','disable.preview'
  ]);
  const ready = acquisitionStore ? acquisitionStore.list().then(records => {
    for (const { receipt } of records) if (receipt.kind === 'nativePackageAcquisitionRecovery') {
      pending.set(receipt.responseId, { ...receipt, id: receipt.responseId, ...pending.get(receipt.responseId) });
    }
  }).catch(error => onRecovery({ persistenceUnavailable: true, message: error.message })) : Promise.resolve();
  const rememberAcquisition = receipt => acquisitionStore?.remember('native:' + receipt.id, {
    kind: 'nativePackageAcquisitionRecovery', responseId: receipt.id, generation: receipt.generation,
    operation: receipt.operation, phase: 'dispatched', outcomeUnknown: true
  });
  const removeAcquisition = async id => {
    try { await acquisitionStore?.remove('native:' + id); }
    catch (error) { onRecovery({ responseId: id, persistenceUnavailable: true, verified: true, message: error.message }); }
  };
  const persist = (receipt, removeId) => {
    // Browser storage availability must never turn a verified native success
    // into a failure that encourages replay. In-memory recovery stays usable.
    try {
      if (storage && scope) {
        // Each region changes only its own receipt. Replacing the whole map
        // would discard another region's concurrently retained recovery key.
        const saved = new Map(JSON.parse(storage.getItem(storageKey) ?? '[]').map(item => [item.id, item]));
        if (receipt) { const { result, ...item } = receipt; saved.set(item.id, { ...item, key: toBase64(item.key) }); }
        if (removeId) saved.delete(removeId);
        storage.setItem(storageKey, JSON.stringify([...saved.values()]));
      }
    } catch (error) {
      onRecovery({ persistenceUnavailable: true, message: error.message });
    }
  };
  async function direct(operation, payload, options = {}, identity = {}) {
    const id = identity.id ?? crypto.randomUUID(), generation = identity.generation ?? '';
    const outputs =
      await post({ iRequest: encodeMessage({ id, generation, operation, payload, transferKey: identity.key ? toBase64(identity.key) : undefined }) }, options);
    const response = decodeMessage(outputs.oResponse);
    if (response.id !== id || response.generation !== generation) throw Error('Native response identity differs from its request');
    // The server's code and uncertain flag also go into details: the host-to-app protocol forwards only its own error
    // codes (others become NATIVE_ERROR) and keeps details, so an app (Applications' registry repair, for one) can
    // still tell REGISTRY_TOO_DEEP or an uncertain outcome apart.
    if (response.error)
      throw Object.assign(Error(response.error.message), response.error, {
        details: { ...(response.error.details ?? {}), serverCode: response.error.code, uncertain: response.error.uncertain === true },
        nativeResponseVerified: true
      });
    return response;
  }
  async function finish(receipt, file, options = {}) {
    receipt.file = file; persist(receipt);
    if (file?.format !== 'inlay-result-aes-gcm-1' || file.responseId !== receipt.id) throw Error('Invalid result transfer receipt');
    const downloaded = await downloadPackage(ferry, {
      source: file.source,
      descriptor: file.descriptor,
      signal: options.signal,
      requestedChunkBytes: receipt.requestedChunkBytes ?? chunkBytes
    });
    if (downloaded.bytes.length < 28) throw Error('Incomplete encrypted result');
    const key = await crypto.subtle.importKey('raw', receipt.key, { name: 'AES-GCM' }, false, ['decrypt']);
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: downloaded.bytes.subarray(0, 12), tagLength: 128 }, key, downloaded.bytes.subarray(12)
    );
    const result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plaintext));
    receipt.result = result; receipt.verified = true; persist(receipt);
    try {
      await direct('response.close', { responseId: receipt.id, sourceId: file.source.location.id, sha256: file.descriptor.sha256 });
      pending.delete(receipt.id); persist(null, receipt.id);
    } catch (error) {
      // The native result is verified. Cleanup failure must not encourage a
      // second execution of the original operation.
      receipt.cleanupError = error.message;
      persist(receipt);
      onRecovery({ responseId: receipt.id, operation: receipt.operation, verified: true, cleanupPending: true });
    }
    return result;
  }
  return Object.freeze({
    async invoke(operation, payload = {}, options = {}) {
      await ready;
      const selectedChunkBytes = downloadChunkBytes(options.requestedChunkBytes ?? chunkBytes);
      const receipt = {
        id: crypto.randomUUID(),
        key: crypto.getRandomValues(new Uint8Array(32)),
        operation,
        generation: crypto.randomUUID(),
        requestedChunkBytes: selectedChunkBytes
      };
      // Commit correlation before dispatch. Unavailable IndexedDB blocks only
      // package operations, never unrelated native calls.
      if (packageOperations.has(operation)) await rememberAcquisition(receipt);
      pending.set(receipt.id, receipt); persist(receipt);
      try {
        const response = await direct(operation, payload, options, receipt);
        if (!response.file) {
          if (!response.result?.cleanupPending) { pending.delete(receipt.id); persist(null, receipt.id); await removeAcquisition(receipt.id); }
          return response.result;
        }
        const result = await finish(receipt, response.file, options);
        if (!result?.cleanupPending) await removeAcquisition(receipt.id);
        return result;
      } catch (error) {
        error.responseId = receipt.id;
        // Resolution and lifecycle previews are read-only apart from owned acquisitions.
        // A matching terminal native error with completed cleanup is a known
        // feature result, not an unknown business write or a replay invitation.
        if (readOnlyPackageOperations.has(operation) && error.nativeResponseVerified && !error.cleanupPending) {
          pending.delete(receipt.id); persist(null, receipt.id); await removeAcquisition(receipt.id); throw error;
        }
        onRecovery({ responseId: receipt.id, operation, verified: Boolean(receipt.verified), outcomeUnknown: !receipt.verified });
        throw error;
      }
    },
    pending: () => [...pending.values()].map(r => ({
      responseId: r.id, operation: r.operation, verified: Boolean(r.verified), cleanupPending: Boolean(r.cleanupError)
    })),
    ready: () => ready,
    async inspectAcquisitions(responseId, options = {}) {
      await ready;
      if (!pending.has(responseId)) throw Error('No acquisition correlation is retained for this request');
      return (await direct('package.acquisitions.inspect', { responseId }, options)).result;
    },
    async closeAcquisitions(responseId, expectedHash, options = {}) {
      await ready;
      if (!pending.has(responseId)) throw Error('No acquisition correlation is retained for this request');
      const applied = (await direct('package.acquisitions.close', { responseId, expectedHash }, options)).result;
      const verified = (await direct('package.acquisitions.inspect', { responseId }, options)).result;
      if (!verified?.exists || verified.journalHash !== applied?.journalHash || verified.journal?.cleanupPending ||
          !['completed','failed'].includes(verified.journal?.state)) throw Error(
            'Acquisition cleanup persistence was not independently confirmed; inspect this same request without replaying its operation'
          );
      return { ...verified, independentlyVerified: true };
    },
    async recover(responseId, options = {}) {
      await ready;
      const receipt = pending.get(responseId);
      if (!receipt) throw Error('No response recovery key is retained for this request');
      const response = await direct('response.inspect', { responseId }, options);
      if (!response.result?.exists) {
        if (acquisitionStore && packageOperations.has(receipt.operation)) {
          const inspected = await direct('package.acquisitions.inspect', { responseId }, options);
          if (inspected.result?.exists)
            return {
              status: 'acquisitions-inspected', responseId, originalOperationReplayed: false, outcomeUnknown: true,
              ...inspected.result
            };
        }
        if (receipt.verified) {
          pending.delete(responseId);
          persist(null, responseId);
          return receipt.result ?? { status: 'previously-delivered', responseId, cleanup: 'confirmed' };
        }
        throw Error('No completed response file is visible; the original operation was not replayed');
      }
      if (!receipt.key) throw Error('The original response decryption key is unavailable; acquisition identity is retained and the operation was not replayed');
      if (receipt.verified && Object.hasOwn(receipt, 'result')) {
        await direct('response.close', { responseId, sourceId: response.result.file.source.location.id, sha256: response.result.file.descriptor.sha256 });
        pending.delete(responseId); persist(null, responseId); if (!receipt.result?.cleanupPending) await removeAcquisition(responseId); return receipt.result;
      }
      const result = await finish(receipt, response.result.file, options);
      if (!result?.cleanupPending) await removeAcquisition(responseId);
      return result;
    },
    async forget(responseId) { await ready; pending.delete(responseId); persist(null, responseId); await removeAcquisition(responseId); }
  });
}
