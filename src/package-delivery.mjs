import { resolveWithCache } from './package-cache.mjs';
import { prepareZipResolution } from './zip-package-source.mjs';
import { downloadChunkBytes } from './transport-policy.mjs';

// Both host surfaces use this selection/verification operation. The caller's
// resolver always asks the server for current authorization and selection; a
// cache hint can omit transfer, never authorize a package on its own.
export async function resolvePackageDelivery({ cache, appId, revision, resolve, initial, launchLease, signal, onProgress }) {
  await cache?.ready; signal?.throwIfAborted();
  return cache ? resolveWithCache({ cache, appId, revision, resolve, initial, launchLease, signal, onProgress })
    : { resolved: initial ?? await resolve(appId, revision) };
}

export async function preparePackageDelivery({ delivery, appId, revision, resolveLegacy, ferry, defaultChunkBytes, signal, remember, owner, onProgress }) {
  const requestedChunkBytes = downloadChunkBytes(delivery.resolved?.descriptor.transport?.requestedChunkBytes ?? defaultChunkBytes);
  const zip = delivery.resolved && !delivery.verified ? await prepareZipResolution({ resolved: delivery.resolved, appId, revision,
    resolveLegacy, ferry, requestedChunkBytes, signal, remember, owner, onProgress }) : null;
  signal?.throwIfAborted();
  if (zip) { delivery.resolved = zip.resolved; if (zip.verified) delivery.verified = zip.verified; }
  return { resolved: delivery.resolved, verified: delivery.verified, zip, requestedChunkBytes };
}
