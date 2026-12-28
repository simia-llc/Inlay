// Inlay routing and operating defaults. None is a payload, package or inventory size limit:
// a larger package goes through Ferry, and listings read every page.
//
// Inline packages up to 8 MiB and 8 MiB Ferry chunks (download reads and requested upload
// chunks). Apps open several times faster with a multi-MiB direct cutoff than with small Ferry
// reads, because each Ferry round trip adds fixed overhead; 8 MiB is a tunable default in that
// range, not a measured boundary. A package is base64 encoded inside a base64
// response: 8 MiB becomes about 14.22 MiB before metadata, so the 16 MiB response allowance
// routes such a response directly and anything larger through Ferry.
export const MAX_DIRECT_PACKAGE_BYTES = 8 * 1024 * 1024;
export const MAX_DIRECT_RESPONSE_BYTES = 16 * 1024 * 1024;
// A host can be built with a smaller download read instead (build-v2-host.mjs
// --ferry-chunk-bytes). Upload admission can still choose a smaller effective chunk.
export const DEFAULT_FERRY_CHUNK_BYTES = 8 * 1024 * 1024;
export const DEFAULT_PACKAGE_UPLOAD_BYTES = 8 * 1024 * 1024;
// Page sizes for the server's archive-entry reads and scheduled-task inventory. They size each
// request, not the result: every listing reads all pages before acting. 100 is a tunable
// default, not a measured limit.
export const DEFAULT_ARCHIVE_PAGE_SIZE = 100;
export const DEFAULT_SCHEDULE_PAGE_SIZE = 100;
export function downloadChunkBytes(value = DEFAULT_FERRY_CHUNK_BYTES) {
  if (!Number.isSafeInteger(value) || value < 1)
    throw Error('Ferry requestedChunkBytes must be a positive safe integer (SDK representation)');
  return value;
}
// No Inlay payload rejection ceiling. Actual serialization/transport capacity still applies.
export const MAX_MESSAGE_BYTES = Number.MAX_SAFE_INTEGER;
export const base64Bytes = size => 4 * Math.ceil(size / 3);
export function canInlinePackage(packageBytes, metadataBytes = 0) {
  return Number.isSafeInteger(packageBytes) && packageBytes >= 0 && packageBytes <= MAX_DIRECT_PACKAGE_BYTES
    && base64Bytes(base64Bytes(packageBytes) + metadataBytes) <= MAX_DIRECT_RESPONSE_BYTES;
}
