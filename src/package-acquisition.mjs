import { openPackageArchive } from './archive-package-source.mjs';
import { verifyEntryBatch } from '../runtime/src/providers/acquired-package-provider.mjs';
import { verifyExtractedPackage } from './cache-integrity.mjs';

// Every invocation owns its exact resolution, cache/files and recovery callbacks.
export async function acquireResolvedPackage({
  resolved, verified, ferry, call, signal, requestedChunkBytes, remember, onProgress, cache, selector, launchLease
}) {
  signal?.throwIfAborted();
  const descriptor = resolved.descriptor;
  const context = verified ? { readFiles: async () => verified, close: async () => ({ closed: true, cleanupPending: false }) }
    : resolved.packageFiles ? {
      readFiles: () => verifyEntryBatch(resolved.packageFiles, descriptor),
      close: async () => ({ closed: true, cleanupPending: false })
    }
    : await openPackageArchive(ferry, { source: resolved.source, descriptor, signal, call, requestedChunkBytes, remember, onProgress });
  return { ...context, async readFiles(identity) {
    const result = await context.readFiles(identity);
    await verifyExtractedPackage(result.files, descriptor, resolved.cacheIntegrity);
    signal?.throwIfAborted();
    if (cache && resolved.cacheIntegrity)
      cache.persist(resolved, result, { appId: descriptor.appId, selector, signal, launchLease }).catch(error =>
        onProgress?.({ notice: 'Browser package cache was not saved: ' + error.message }));
    return result;
  }, async close() {
    const cleanup = await context.close();
    return { ...cleanup, cleanupPending: cleanup?.cleanupPending === true || resolved.cleanupPending === true,
      ...(resolved.cleanupReceipts ? { cleanupReceipts: structuredClone(resolved.cleanupReceipts) } : {}) };
  } };
}
