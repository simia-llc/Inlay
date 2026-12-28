const sha256 = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');

// A small app-owned synthetic fixture. Ferry owns transport and storage semantics.
export async function transferDemo({ signal, onProgress, ferry = globalThis.inlay.ferry } = {}) {
  const unwrap = result => { if (!result.ok) throw Object.assign(Error(result.error.message), { details: result.error }); return result.value; };
  const plugin = 'FerryStorage/FerryPlugin_FileStore';
  const discovered = unwrap(await ferry.plugins.list());
  if (!discovered.plugins[plugin]) throw Error('The Ferry FileStore plugin is unavailable.');
  const requestId = crypto.randomUUID(), fileName = `inlay-reference-${requestId}.bin`;
  // Deliberately bounded demo; production apps should supply a Blob/file-backed source and sink.
  const bytes = Uint8Array.from({ length: 1024 * 1024 + 17 }, (_, i) => i % 251);
  const expectedHash = await sha256(bytes);
  const source = { fileName, byteLength: bytes.length, sha256: expectedHash, read: async (offset, length) => bytes.slice(offset, offset + length) };
  let published, failure, receipt;
  const cleanup = [];
  try {
    const uploaded = await ferry.upload({ requestId, source, destination: { plugin, location: { fileName } },
      onExists: 'fail', requestedChunkBytes: 256 * 1024, signal, onProgress });
    if (!uploaded.ok) {
      // Stopping a local request does not prove the server stopped. Reconcile the SAME ID.
      if (uploaded.error.uncertain || uploaded.error.code === 'ABORTED') {
        const status = await ferry.transfers.status({ requestId });
        let reconciliation;
        if (status.ok && ['transfer', 'verifying', 'ready', 'cancelled'].includes(status.value.phase))
          reconciliation = { ok: true, value: { status: 'notCommitted' } };
        else if (status.ok && ['complete', 'closed'].includes(status.value.phase))
          reconciliation = { ok: true, value: { status: 'complete', receipt: status.value.receipt } };
        else reconciliation = await ferry.transfers.reconcile({ requestId });
        if (reconciliation.ok && reconciliation.value.status === 'complete') {
          const settled = reconciliation.value.receipt;
          if (!settled?.destinationVerified || settled.byteLength !== bytes.length || settled.stagedSha256 !== expectedHash || settled.destination?.plugin !== plugin || !settled.destination?.location?.id)
            throw Object.assign(Error('Reconciled receipt did not verify this demo file. Preserve the request ID.'), { details: { requestId, reconciliation } });
          published = settled.destination;
        }
        else if (!reconciliation.ok || reconciliation.value.status !== 'notCommitted')
          throw Object.assign(Error('Transfer outcome needs inspection. Preserve this request ID; do not blindly retry.'), { details: { requestId, reconciliation, upload: uploaded.error } });
      }
      // A publication the reconciliation verified carries on to the round trip; any other failure is reported.
      if (!published) unwrap(uploaded);
    }
    published ??= uploaded.value.destination;
    const received = new Uint8Array(bytes.length);
    const downloaded = unwrap(await ferry.download({ source: published, requestedChunkBytes: 256 * 1024, signal, onProgress,
      sink: {
        prepare: async () => ({ acceptedBytes: 0 }),
        write: async (offset, chunk) => { received.set(chunk, offset); },
        finish: async ({ byteLength, sha256: expected }) => {
          const actual = await sha256(received);
          if (actual !== expected || actual !== expectedHash || byteLength !== bytes.length) throw Error('Demo file did not round-trip intact.');
          return { byteLength: received.length, sha256: actual };
        }
      }
    }));
    receipt = { requestId, byteLength: downloaded.byteLength, sha256: downloaded.sha256, verified: true };
  } catch (error) { failure = error; }
  finally {
    if (published) {
      const stat = await ferry.files.stat(published);
      if (stat.ok && stat.value.exists) {
        const removed = await ferry.files.delete(published, stat.value.file.revision);
        if (!removed.ok) cleanup.push({ deleteFailed: removed.error, source: published });
        else {
          const after = await ferry.files.stat(published);
          cleanup.push(after.ok && !after.value.exists ? 'Verified deletion of exact synthetic destination file.' : { deletionUnverified: after, source: published });
        }
      } else if (!stat.ok) cleanup.push({ statFailed: stat.error, source: published });
    }
    // Unknown publication must remain available for inspection. Never cancel or erase its evidence.
    if (!failure?.details?.reconciliation) {
      if (failure && !published) {
        const cancelled = await ferry.transfers.cancel({ requestId });
        if (!cancelled.ok) cleanup.push({ cancelFailed: cancelled.error });
      }
      const closed = await ferry.transfers.close({ requestId });
      if (!closed.ok && closed.error.code === 'NOT_FOUND' && published) cleanup.push('Closed transfer staging was already cleaned by Ferry.');
      else if (!closed.ok) cleanup.push({ closeFailed: closed.error });
      else {
        const cleaned = await ferry.transfers.cleanup({ requestId, dryRun: false });
        if (!cleaned.ok && cleaned.error.code !== 'NOT_FOUND') cleanup.push({ cleanupFailed: cleaned.error });
        else cleanup.push('Closed transfer staging cleaned.');
      }
    }
  }
  if (failure) { failure.details = { ...failure.details, requestId, cleanup }; throw failure; }
  return { ...receipt, cleanup };
}
