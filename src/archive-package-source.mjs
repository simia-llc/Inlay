import { unwrapFerry, packagePlugin } from './ferry-packages.mjs';
import { downloadChunkBytes, DEFAULT_PACKAGE_UPLOAD_BYTES, DEFAULT_ARCHIVE_PAGE_SIZE } from './transport-policy.mjs';
import { safePath, sha256 } from '../runtime/src/providers/package-integrity.mjs';

export const archivePlugin = 'FerryZip/FerryPlugin_Zip';
const requiredOperations = [
  'archive.open', 'archive.status', 'archive.close', 'archive.edit', 'archive.save', 'archive.reconcile', 'list',
  'read.begin', 'read.close'
];

// Ferry's native UUID contract returns Guid.ToString("N"). Keep returned
// locations opaque; only compare the two documented UUID representations.
export function sameRequestIdentity(left, right) {
  if (left === right) return true;
  const uuid = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i;
  return typeof left === 'string' && typeof right === 'string' && uuid.test(left) && uuid.test(right) &&
    left.replaceAll('-', '').toLowerCase() === right.replaceAll('-', '').toLowerCase();
}

export async function discoverPackageArchive(ferry) {
  const discovery = unwrapFerry(await ferry.plugins.list());
  const plugin = discovery.plugins?.[archivePlugin];
  if (!plugin || plugin.contractVersion !== 1 || plugin.capabilities?.zip64 !== true ||
      !requiredOperations.every(operation => plugin.operations?.includes(operation)))
    throw Error('Inlay requires FerryZip contract 1 with ZIP64 and archive acquisition operations in this company.');
  if (!discovery.plugins?.[packagePlugin]) throw Error('Inlay requires Ferry FileStore storage in this company.');
  return plugin;
}

// Assign and persist the ID before Ferry dispatch. Ferry hashes Blob slices; this
// path never calls arrayBuffer on the complete File or holds a compressed ZIP.
export async function uploadPackageBlob(ferry, { blob, fileName = blob?.name, requestId = crypto.randomUUID(), remember, onProgress, signal }) {
  // A ZIP requires archive bytes. Reject an empty/missing browser selection
  // before discovery or publication, matching the archive descriptor contract.
  if (!Number.isSafeInteger(blob?.size) || blob.size < 1) throw Error('Choose a nonempty application ZIP');
  await discoverPackageArchive(ferry);
  // Application-owned byte source implementing Ferry's public source contract.
  // Transfer, verification and recovery remain with the installed Ferry client.
  const source = { fileName, byteLength: blob.size,
    read: async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()) };
  const recovery = {
    kind: 'packageUpload',
    requestId,
    fileName,
    byteLength: source.byteLength,
    phase: 'prepared',
    requestedChunkBytes: DEFAULT_PACKAGE_UPLOAD_BYTES,
    admittedChunkBytes: null
  };
  await remember?.(structuredClone(recovery));
  try {
    // Requests DEFAULT_PACKAGE_UPLOAD_BYTES (8 MiB, src/transport-policy.mjs); Ferry admits the effective size.
    const receipt = unwrapFerry(await ferry.upload({ requestId, source, destination: { plugin: packagePlugin, location: { fileName } },
      onExists: 'fail', requestedChunkBytes: DEFAULT_PACKAGE_UPLOAD_BYTES, onProgress, signal }));
    if (!receipt.destinationVerified || !sameRequestIdentity(receipt.transferId, requestId) || !/^[a-f0-9]{64}$/.test(receipt.stagedSha256 ?? '') ||
        receipt.byteLength !== source.byteLength || receipt.destination?.plugin !== packagePlugin || typeof receipt.destination.location?.id !== 'string')
      throw Error('Ferry package publication was not confirmed');
    const result = {
      source: receipt.destination,
      sha256: receipt.stagedSha256,
      byteLength: receipt.byteLength,
      cleanupPending: receipt.cleanupPending === true,
      requestId,
      requestedChunkBytes: DEFAULT_PACKAGE_UPLOAD_BYTES,
      admittedChunkBytes: receipt.admittedChunkBytes ?? null,
      publicationReceipt: structuredClone(receipt)
    };
    Object.assign(recovery, { phase: 'published', ...structuredClone(result) });
    await remember?.(structuredClone(recovery));
    return result;
  } catch (error) {
    error.recovery = recovery;
    throw error;
  }
}

export async function openPackageArchive(ferry, {
  source, descriptor, requestId = crypto.randomUUID(), remember, onProgress, signal, requestedChunkBytes,
  pageSize = DEFAULT_ARCHIVE_PAGE_SIZE, call
}) {
  if (!Number.isSafeInteger(descriptor?.byteLength) || descriptor.byteLength < 1 || !/^[a-f0-9]{64}$/.test(descriptor.sha256 ?? ''))
    throw Error('Invalid package descriptor');
  await discoverPackageArchive(ferry);
  // The provider requires a positive Int32 page size. Its documented recipe
  // uses 100 records per response; this tunes metadata transport, never totals.
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 2147483647) throw Error('Archive page size must fit Ferry\'s positive Int32 parameter');
  const recovery = {
    kind: 'packageArchive', requestId, source: structuredClone(source), descriptor: structuredClone(descriptor),
    entries: [], cleanupPending: false
  };
  await remember?.(structuredClone(recovery));
  let archive, closed = false;
  const downloads = new Map();
  async function close() {
    if (closed) return structuredClone(recovery);
    // SDK entry downloads close their own snapshots. Explicitly settle any
    // recorded unresolved entry first; never discard a failed-cleanup identity.
    for (const [id, entry] of downloads) {
      if (!entry.cleanupPending) continue;
      if (!call) { recovery.cleanupPending = true; continue; }
      try {
        const response = await call('plugin.call', {
          plugin: archivePlugin,
          pluginOperation: 'read.close',
          arguments: { location: entry.source.location, snapshotId: id }
        });
        unwrapFerry(response.result); entry.cleanupPending = false;
      } catch (error) { entry.cleanupError = { message: error.message, code: error.code }; }
    }
    recovery.cleanupPending = [...downloads.values()].some(entry => entry.cleanupPending);
    if (recovery.cleanupPending) { await remember?.(structuredClone(recovery)); return structuredClone(recovery); }
    const result = await ferry.archives.close({ plugin: archivePlugin, requestId });
    if (!result.ok) { recovery.cleanupPending = true; recovery.cleanupError = result.error; }
    else closed = true;
    recovery.closed = closed;
    await remember?.(structuredClone(recovery));
    return structuredClone(recovery);
  }
  try {
    onProgress?.({ phase: 'opening', requestId });
    archive = unwrapFerry(await ferry.archives.open({ plugin: archivePlugin, requestId, source, signal }));
    recovery.archive = structuredClone(archive);
    await remember?.(structuredClone(recovery));
    if (!sameRequestIdentity(archive.requestId, requestId)
      || archive.phase !== 'ready'
      || archive.byteLength !== descriptor.byteLength
      || archive.sha256 !== descriptor.sha256
      || !archive.rootLocation)
      throw Error('Package hash or length differs from the registered version');
    const inventory = new Map(), names = new Map(), cursors = new Set();
    let cursor;
    do {
      const page = unwrapFerry(await ferry.files.list(
        {
          plugin: archivePlugin, location: archive.rootLocation, recursive: true, kind: 'both', pageSize,
            ...(cursor ? { cursor } : {})
        },
        signal
      ));
      if (!Array.isArray(page.files)) throw Error('Ferry returned no package inventory');
      for (const file of page.files) {
        const path = file.location?.path, directory = file.kind === 'directory';
        if (!['file', 'directory'].includes(file.kind) || typeof path !== 'string') throw Error('Invalid archive inventory entry');
        const name = directory && path.endsWith('/') ? path.slice(0, -1) : path;
        const key = name.normalize('NFC').toLowerCase();
        if (!safePath(name) || names.has(key)) throw Error('Unsafe or duplicate package path: ' + name);
        names.set(key, file.kind);
        if (!directory) {
          if (!Number.isSafeInteger(file.byteLength) || file.byteLength < 0) throw Error('Invalid archive entry size');
          inventory.set(path, structuredClone(file));
        }
      }
      cursor = page.nextCursor;
      if (cursor && cursors.has(cursor)) throw Error('Ferry inventory cursor repeated');
      if (cursor) cursors.add(cursor);
      onProgress?.({ phase: 'inventory', entries: inventory.size });
    } while (cursor);
    for (const name of names.keys()) {
      const parts = name.split('/');
      for (let i = 1; i < parts.length; i++) if (names.get(parts.slice(0, i).join('/')) === 'file') throw Error('Package file/directory collision');
    }
    async function readEntry(path, expected) {
      if (closed || !inventory.has(path)) throw Error('Package entry is absent or archive is closed: ' + path);
      const file = inventory.get(path), id = crypto.randomUUID();
      const entry = { requestId: id, source: { plugin: archivePlugin, location: file.location }, path, cleanupPending: true };
      downloads.set(id, entry); recovery.entries.push(entry);
      await remember?.(structuredClone(recovery));
      let bytes, written = 0, verified = false;
      const result = await ferry.download({ requestId: id, source: entry.source, signal, requestedChunkBytes: downloadChunkBytes(requestedChunkBytes),
        onProgress: value => onProgress?.({ ...value, phase: 'entry', path, requestId: id }), sink: {
          async prepare({ file: snapshot }) {
            if (snapshot.byteLength !== file.byteLength || expected && snapshot.byteLength !== expected.bytes)
              throw Error('Package entry length differs: ' + path);
            bytes = new Uint8Array(snapshot.byteLength); return { acceptedBytes: 0 };
          },
          async write(offset, chunk) {
            if (!(chunk instanceof Uint8Array) || offset !== written || offset + chunk.length > bytes.length) throw Error('Invalid package entry range');
            bytes.set(chunk, offset); written += chunk.length;
            onProgress?.({ phase: 'entry', path, requestId: id, bytesTransferred: written });
          },
          async finish({ byteLength, sha256: digest }) {
            if (byteLength !== written || written !== bytes.length || expected && digest !== expected.sha256 || await sha256(
              bytes
            ) !== digest)
              throw Error('Package entry hash differs: ' + path);
            verified = true; return { byteLength, sha256: digest };
          },
          async close() { bytes = undefined; }
        } });
      if (!result.ok) {
        entry.cleanupPending = result.error.context?.cleanupPending === true;
        entry.error = result.error;
        await remember?.(structuredClone(recovery));
        throw Object.assign(Error(result.error.message), result.error, { recovery });
      }
      entry.cleanupPending = result.value.cleanupPending === true;
      if (!verified || result.value.byteLength !== written || expected && result.value.sha256 !== expected.sha256)
        throw Error('Ferry entry verification was not confirmed');
      // Settled downloads have no recovery obligation. Retaining every successful
      // entry would grow browser receipts with the complete file set unnecessarily.
      if (!entry.cleanupPending) { downloads.delete(id); recovery.entries = recovery.entries.filter(item => item.requestId !== id); }
      await remember?.(structuredClone(recovery));
      return bytes;
    }
    async function readFiles({ appId = descriptor.appId, revision = descriptor.revision } = {}) {
      const manifestBytes = await readEntry('manifest.json');
      const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
      if (![1, 2].includes(manifest.format) || manifest.loader !== manifest.format || manifest.protocol !== 1 || manifest.backend !== 1 ||
          manifest.appId !== appId || manifest.revision !== revision) throw Error('PACKAGE_INCOMPATIBLE');
      const declared = manifest.files;
      if (!declared
        || typeof declared !== 'object'
        || Array.isArray(declared)
        || Object.hasOwn(declared, 'manifest.json')
        || inventory.size !== Object.keys(declared).length + 1)
        throw Error('PACKAGE_ASSET_SET');
      const files = new Map([['manifest.json', manifestBytes]]);
      onProgress?.({
        phase: 'download-plan',
          entries: Object.fromEntries([
            ['manifest.json', manifestBytes.length],
            ...Object.entries(declared).map(([path, info]) => [path, info.bytes])
          ])
      });
      onProgress?.({ phase: 'entry', path: 'manifest.json', requestId, bytesTransferred: manifestBytes.length });
      for (const [path, info] of Object.entries(declared)) {
        if (!safePath(path)
          || !inventory.has(path)
          || !Number.isSafeInteger(info?.bytes)
          || info.bytes < 0
          || !/^[a-f0-9]{64}$/.test(info?.sha256 ?? ''))
          throw Error('PACKAGE_ASSET_SET');
        files.set(path, await readEntry(path, info));
      }
      onProgress?.({ phase: 'verifying' });
      return { manifest, files };
    }
    return { archive, inventory, readEntry, readFiles, close, recovery };
  } catch (error) {
    error.recovery = recovery;
    // Open uncertainty requires status/readback under this identity before close.
    if (archive) error.cleanup = await close();
    await remember?.(structuredClone(recovery));
    throw error;
  }
}
