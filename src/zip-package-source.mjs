import { extractProfiledZip } from './zip-profile.mjs';
import { sha256 } from '../runtime/src/providers/package-integrity.mjs';
import { verifyExtractedPackage } from './cache-integrity.mjs';
import { downloadPackage } from './ferry-packages.mjs';

export function zipDeliveryHint(cacheHint, { storage = globalThis.localStorage, wholeZip = false } = {}) {
  let enabled = true; try { enabled = storage?.getItem('inlay.zipDelivery') !== 'off'; } catch { enabled = false; }
  return enabled ? { ...cacheHint, zipVersion: 1, accepted: ['inline-zip', ...(wholeZip ? ['zip-source'] : []), 'entry-batch', 'archive-entries'] } : cacheHint;
}

const clock = () => performance.now();
// Resolve/extract before constructing the acquired provider so a fresh active
// revision after compatibility fallback gets its own matching descriptor.
export async function prepareZipResolution({
  resolved, appId, revision, resolveLegacy, ferry, requestedChunkBytes, signal, remember, owner, onProgress = () => {}
}) {
  const kind = resolved.packageDelivery?.kind;
  const diagnostics = {
    acquisition: kind === 'inline-zip' ? 'inline-zip' : kind === 'zip-source' ? 'ferry-zip' : null,
    zipBytes: resolved.descriptor?.byteLength ?? null,
    extractedBytes: null,
    zipProfile: null,
    timings: { transferMs: null, decodeMs: null, zipVerifyMs: null, extractMs: null, manifestAndFileVerifyMs: null },
      calls: { resolve: null, resultTransport: null, clientPackageFerry: null, serverPackageFerry: null },
    transfer: {
      requestedChunkBytes: kind === 'zip-source' ? requestedChunkBytes : null,
      effectiveChunkBytes: kind === 'zip-source' ? requestedChunkBytes : null
    },
      fallback: null,
      cleanupPending: resolved.cleanupPending === true };
  if (!['inline-zip', 'zip-source'].includes(kind)) return { resolved, diagnostics };
  if (resolved.packageDelivery.zipVersion !== 1
    || resolved.packageDelivery.omitted
    || resolved.packageFiles
    || kind === 'inline-zip' && typeof resolved.base64 !== 'string'
    || kind === 'zip-source' && resolved.base64 != null)
    throw Object.assign(Error('Inconsistent negotiated ZIP delivery'), { code: 'ZIP_DELIVERY_INVALID' });
  let bytes, verified, copied;
  try {
    signal?.throwIfAborted();
    if (kind === 'inline-zip') {
      onProgress({ phase: 'decoding' }); const started = clock();
      try { bytes = Uint8Array.from(atob(resolved.base64), c => c.charCodeAt(0)); }
      catch (error) { throw Object.assign(error, { code: error instanceof RangeError ? 'ZIP_RESOURCE_UNAVAILABLE' : 'ZIP_INVALID' }); }
      diagnostics.timings.decodeMs = clock() - started; diagnostics.calls.clientPackageFerry = 0;
    } else {
      onProgress({ phase: 'download-plan', representation: 'compressed ZIP', entries: { '[compressed ZIP]': resolved.descriptor.byteLength } });
      const started = clock();
      copied = await downloadPackage(ferry, {
        source: resolved.source, descriptor: resolved.descriptor, requestedChunkBytes, signal, remember, owner,
        onProgress: value => onProgress({
          phase: 'entry',
            path: '[compressed ZIP]',
            bytesTransferred: value.acceptedBytes ?? value.transferredBytes ?? 0,
            representation: 'compressed ZIP'
        }) });
      bytes = copied.bytes; diagnostics.cleanupPending ||= copied.cleanupPending; diagnostics.timings.transferMs = clock() - started;
    }
    onProgress({ phase: 'verifying', detail: 'Verifying compressed ZIP' }); const zipStarted = clock();
    if (!Number.isSafeInteger(resolved.descriptor.byteLength)
      || bytes.length !== resolved.descriptor.byteLength
      || await sha256(bytes) !== resolved.descriptor.sha256)
      throw Object.assign(Error('Registered compressed ZIP identity differs'), { code: 'ZIP_INTEGRITY' });
    diagnostics.timings.zipVerifyMs = clock() - zipStarted; signal?.throwIfAborted();
    onProgress({ phase: 'extracting' }); const extractStarted = clock();
    const extracted = await extractProfiledZip(bytes, { signal });
    diagnostics.timings.extractMs = clock() - extractStarted;
    diagnostics.zipProfile = extracted.profile;
    if (extracted.profile.status === 'unsupported') diagnostics.fallback = { reason: 'unsupported-profile', details: extracted.profile.reasons };
    else {
      const started = clock(); verified = await verifyExtractedPackage(extracted.files, resolved.descriptor, resolved.cacheIntegrity); signal?.throwIfAborted();
      diagnostics.timings.manifestAndFileVerifyMs = clock() - started; diagnostics.extractedBytes = verified.extractedBytes;
    }
  } catch (error) {
    if (signal?.aborted || error.code !== 'ZIP_RESOURCE_UNAVAILABLE') throw error;
    if (error.recovery) { copied = { recovery: error.recovery }; diagnostics.cleanupPending ||= error.recovery.cleanupPending; }
    diagnostics.fallback = { reason: 'browser-resource-unavailable', details: [error.message] };
  } finally { bytes = undefined; if (copied) copied.bytes = undefined; }
  if (diagnostics.fallback) {
    if (diagnostics.cleanupPending || resolved.cleanupPending)
      throw Object.assign(
        Error('ZIP compatibility fallback awaits exact acquisition cleanup'),
        { code: 'ZIP_CLEANUP_PENDING', details: diagnostics, recovery: copied?.recovery ?? resolved.cleanupReceipts }
      );
    signal?.throwIfAborted(); onProgress({ phase: 'resolving', detail: 'Using compatible archive delivery: ' + diagnostics.fallback.details.join(', ') });
    resolved = await resolveLegacy(appId, revision); signal?.throwIfAborted();
    if (resolved.packageDelivery?.omitted || ['inline-zip', 'zip-source'].includes(resolved.packageDelivery?.kind))
      throw Object.assign(Error('Legacy fallback returned an incompatible delivery'), { code: 'ZIP_DELIVERY_INVALID' });
  }
  // Drop inline payload references promptly; extracted files carry the contract.
  if (verified) resolved = { ...resolved, base64: null };
  return { resolved, verified, diagnostics };
}
