import { downloadChunkBytes, DEFAULT_PACKAGE_UPLOAD_BYTES } from './transport-policy.mjs';
// Inlay is a Ferry consumer. This module chooses package storage; Ferry remains generic.
export const packagePlugin = 'FerryStorage/FerryPlugin_FileStore';
export function unwrapFerry(result) {
  if (result?.ok === true) return result.value;
  const detail = result?.error ?? {};
  throw Object.assign(Error(detail.message || 'Ferry returned no result'), detail);
}
export async function uploadPackage(ferry, { bytes, fileName, sha256, requestId, onProgress, signal }) {
  if (!(bytes instanceof Uint8Array)) throw Error('Package bytes are required');
  const discovered = unwrapFerry(await ferry.plugins.list());
  if (!discovered.plugins?.[packagePlugin]) throw Error('Ferry FileStore storage is unavailable in this company.');
  // Requests DEFAULT_PACKAGE_UPLOAD_BYTES (8 MiB, src/transport-policy.mjs); a request, not a size ceiling.
  const receipt = unwrapFerry(await ferry.upload({ requestId,
    source: { fileName, byteLength: bytes.length, sha256, read: async (offset, length) => bytes.subarray(offset, offset + length) },
    destination: { plugin: packagePlugin, location: { fileName } },
    onExists: 'fail', requestedChunkBytes: DEFAULT_PACKAGE_UPLOAD_BYTES, onProgress, signal
  }));
  if (!receipt.destinationVerified || receipt.stagedSha256 !== sha256 || receipt.byteLength !== bytes.length ||
      receipt.destination?.plugin !== packagePlugin || typeof receipt.destination.location?.id !== 'string')
    throw Error('Ferry package publication was not confirmed');
  return { source: receipt.destination, sha256, byteLength: receipt.byteLength, cleanupPending: receipt.cleanupPending === true,
    receipt, requestedChunkBytes: DEFAULT_PACKAGE_UPLOAD_BYTES, admittedChunkBytes: receipt.admittedChunkBytes ?? null };
}

// The ZIP provider needs the finished archive in memory. Ferry owns range reads,
// snapshots and transfer verification; the registry supplies the expected identity.
export async function downloadPackage(ferry, {
  source, descriptor, onProgress, signal, requestedChunkBytes, requestId = crypto.randomUUID(), remember, owner
}) {
  if (!Number.isSafeInteger(descriptor?.byteLength) || descriptor.byteLength < 1 || !/^[a-f0-9]{64}$/.test(descriptor.sha256))
    throw Error('Invalid package descriptor');
  const chunkBytes = downloadChunkBytes(requestedChunkBytes);
  const recovery = {
    requestId, source: structuredClone(source), descriptor: structuredClone(descriptor), owner,
    requestedChunkBytes: chunkBytes, state: 'opening', cleanupPending: false
  };
  await remember?.(structuredClone(recovery));
  let bytes, written = 0, verified = false;
  const outcome = await ferry.download({ requestId, source, requestedChunkBytes: chunkBytes, onProgress, signal,
    sink: {
      async prepare({ file }) {
        if (file.byteLength !== descriptor.byteLength) throw Error('Package size differs from the installed version');
        try { bytes = new Uint8Array(file.byteLength); }
        catch (error) { if (error instanceof RangeError) throw Object.assign(error, { code: 'ZIP_RESOURCE_UNAVAILABLE', typedFailure: true }); throw error; }
        return { acceptedBytes: 0 };
      },
      async write(offset, chunk) {
        if (!(chunk instanceof Uint8Array) || offset !== written || offset + chunk.length > bytes.length) throw Error('Invalid package range');
        bytes.set(chunk, offset); written += chunk.length;
      },
      async finish({ byteLength, sha256 }) {
        if (written !== descriptor.byteLength || byteLength !== written || sha256 !== descriptor.sha256)
          throw Error('Package hash differs from the installed version');
        verified = true;
        return { byteLength, sha256 };
      },
      async close() { bytes = undefined; }
    }
  });
  recovery.cleanupPending = outcome.ok ? outcome.value.cleanupPending === true : outcome.error.context?.cleanupPending === true;
  recovery.state = recovery.cleanupPending ? 'cleanupPending' : 'closed';
  recovery.verified = verified; if (!outcome.ok) recovery.error = outcome.error;
  await remember?.(structuredClone(recovery));
  let receipt;
  try { receipt = unwrapFerry(outcome); } catch (error) { error.recovery = recovery; throw error; }
  if (!verified || receipt.sha256 !== descriptor.sha256 || receipt.byteLength !== descriptor.byteLength)
    throw Error('Ferry package download was not confirmed');
  return { bytes, receipt, recovery, cleanupPending: receipt.cleanupPending === true };
}
