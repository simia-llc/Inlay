import { createInstalledFerryClient } from './installed-ferry-client.mjs';
import { uploadPackageBlob, openPackageArchive, archivePlugin, sameRequestIdentity } from './archive-package-source.mjs';
import { unwrapFerry, packagePlugin } from './ferry-packages.mjs';
import { validateIdentity, FRAMEWORK_VERSION } from './contracts.mjs';
import { validatePackageContent } from './package-content.mjs';
import { packageTargetProblem } from './package-target.mjs';
import { sharedComponentPinProblem } from '../runtime/src/providers/resource-contract.mjs';
import { sha256 } from '../runtime/src/providers/package-integrity.mjs';
import { downloadChunkBytes } from './transport-policy.mjs';

export function createHostedPackageClient(epicor) {
  const client = createInstalledFerryClient({
    invoke: (
      { library, function: functionId, parameters }, signal
    ) => epicor.functions.call(library, functionId, parameters, { signal })
  });
  return { call: client.call, ferry: client.ferry, close: client.close };
}

const GUID = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i;

// Whether the FileStore row at a temporary source is the one this transfer created. Two forms:
// - Current Ferry creates the row with SysRowID equal to the transfer ID and leaves Category
//   blank, so the row's location ID is the transfer ID itself.
// - Older Ferry keeps its own row ID and writes Category "Ferry.<transfer ID, 32 hex>".
// A row matching neither is not ours.
export function ownedFerryRow(locationId, category, transferId) {
  if (typeof transferId !== 'string' || !GUID.test(transferId)) return false;
  if (typeof locationId === 'string' && GUID.test(locationId) && sameRequestIdentity(locationId, transferId)) return true;
  return category === 'Ferry.' + transferId.replaceAll('-', '').toLowerCase();
}

// Delete only a receipt-owned temporary input after a fresh verified snapshot,
// bound to its current FileStore revision. No uncertain delete is replayed.
export async function deleteTemporarySource(ferry, owned, remember, signal) {
  // upload.close removes the transfer journal. Retain its verified publication
  // receipt and check the FileStore provider's durable operation marker instead.
  const publication = owned.publicationReceipt;
  if (!sameRequestIdentity(publication?.transferId, owned.requestId) ||
      !publication?.destinationVerified || publication.stagedSha256 !== owned.sha256 || publication.byteLength !== owned.byteLength ||
      publication.destination?.plugin !== packagePlugin || owned.source?.plugin !== packagePlugin ||
      publication.destination.location?.id !== owned.source.location?.id)
    throw Error('Temporary source deletion requires its exact owned Ferry publication receipt');
  const current = unwrapFerry(await ferry.files.stat(owned.source, signal));
  if (!current.exists) { await remember?.({ ...owned, kind: 'temporarySource', phase: 'deleted' }); return; }
  if (!ownedFerryRow(owned.source.location?.id, current.file?.provider?.category, publication.transferId))
    throw Error('Temporary source no longer has its owned Ferry operation marker');
  const requestId = crypto.randomUUID(); let written = 0, verified = false;
  const downloaded = unwrapFerry(await ferry.download({ requestId, source: owned.source, requestedChunkBytes: downloadChunkBytes(), signal, sink: {
    async prepare({ file }) { if (file.byteLength !== owned.byteLength) throw Error('Temporary source length changed'); return { acceptedBytes: 0 }; },
    async write(offset, bytes) { if (offset !== written) throw Error('Invalid cleanup verification range'); written += bytes.length; },
    async finish({ byteLength, sha256: digest }) {
      if (written !== owned.byteLength || byteLength !== written || digest !== owned.sha256)
        throw Error('Temporary source content changed; deletion refused');
      verified = true;
      return { byteLength, sha256: digest };
    },
    async close() {}
  } }));
  if (!verified || downloaded.cleanupPending || !downloaded.file?.revision)
    throw Error('Temporary source deletion needs verified snapshot cleanup and revision');
  await remember?.({ ...owned, kind: 'temporarySource', phase: 'deleting', expectedRevision: downloaded.file.revision });
  unwrapFerry(await ferry.files.delete(owned.source, downloaded.file.revision, signal));
  const absent = unwrapFerry(await ferry.files.stat(owned.source, signal));
  if (absent.exists) throw Error('Temporary source deletion was not confirmed');
  await remember?.({ ...owned, kind: 'temporarySource', phase: 'deleted' });
}

export async function inspectHostedPackage({ ferry, call }, uploaded, supplied = {}, options = {}) {
  const { remember, onProgress, signal } = options;
  const temporarySources = [], contexts = [], recovery = {
    kind: 'packageInspection', requestId: crypto.randomUUID(), original: uploaded, cleanupPending: false, receipts: []
  };
  const receiptSlots = new Map();
  const retain = async receipt => {
    const key = JSON.stringify([receipt.kind, receipt.requestId]);
    let slot = receiptSlots.get(key);
    if (slot === undefined) { slot = recovery.receipts.length; receiptSlots.set(key, slot); }
    recovery.receipts[slot] = structuredClone(receipt);
    await remember?.(structuredClone(recovery));
  };
  const open = async receipt => {
    const context = await openPackageArchive(ferry, {
      source: receipt.source, descriptor: receipt, requestId: crypto.randomUUID(), remember: retain, onProgress, signal,
      call
    });
    contexts.push(context); return context;
  };
  const stage = async (bytes, suffix) => {
    // Multiple nested BAQ/BPM containers use the same suffix. Bind each
    // create-only destination to its retained transfer identity, not just the
    // inspection operation, so one component cannot collide with another.
    const transferId = crypto.randomUUID();
    const receipt = await uploadPackageBlob(ferry, {
      blob: new Blob([bytes]),
      fileName: `Inlay.${recovery.requestId}.${transferId}.${suffix}`,
      requestId: transferId,
      remember: value => retain({ ...value, temporary: true }),
      onProgress,
      signal
    });
    temporarySources.push(receipt); return receipt;
  };
  let packageReceipt = uploaded, manifest, files, normalized = false;
  try {
    await remember?.(structuredClone(recovery));
    const original = await open(uploaded);
    if (original.inventory.has('manifest.json')) {
      const bytes = await original.readEntry('manifest.json');
      manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      // A package built for another Epicor version is refused before its files are read; the server
      // refuses it again when it stores or activates the version.
      const targetProblem = packageTargetProblem(manifest?.inlay?.target, options.runningTarget);
      if (targetProblem) throw Object.assign(Error(targetProblem), { code: 'PACKAGE_TARGET_MISMATCH' });
      // So is an app that pins its own build of a shared component (resource-contract.mjs sharedComponentPinProblem).
      const pinProblem = sharedComponentPinProblem(manifest);
      if (pinProblem) throw Object.assign(Error(pinProblem), { code: 'SHARED_COMPONENT_PINNED' });
      // Identity comes from the manifest for installation; server adoption repeats
      // the complete check under the Task Agent's own execution context.
      ({ files } = await original.readFiles({ appId: manifest.appId, revision: manifest.revision }));
    } else {
      const { appId, revision, name = appId, entrypoint = 'index.html' } = supplied;
      validateIdentity(appId, revision);
      if (!original.inventory.has(entrypoint)) throw Error('Select an entrypoint contained in the ZIP');
      if (entrypoint !== 'index.html' && original.inventory.has('index.html')) throw Error('Entrypoint normalization would overwrite index.html');
      files = new Map();
      for (const path of original.inventory.keys()) files.set(path, await original.readEntry(path));
      let html = new TextDecoder('utf-8', { fatal: true }).decode(files.get(entrypoint));
      if (!/<head(?:\s[^>]*)?>/i.test(html)) throw Error('A simple ZIP entrypoint must contain a head element');
      if (/<(?:script|link|img|iframe|source)\b[^>]*(?:src|href)\s*=\s*["'](?!data:|https?:|#)/i.test(html))
        throw Error('Simple ZIPs need self-contained HTML; use manifest startup slots for local scripts and styles');
      html = html.replace(/<head(?:\s[^>]*)?>/i, '$&<!--PACKAGE_DATA-->');
      files.delete(entrypoint); files.set('index.html', new TextEncoder().encode(html));
      manifest = {
        format: 2,
        protocol: 1,
        loader: 2,
        backend: 1,
        appId,
        revision,
        entrypoint: 'index.html',
        files: {},
        slots: [],
        data: [],
        inlay: { name, framework: FRAMEWORK_VERSION, dependencies: [] }
      };
      for (const [path, bytes] of files) manifest.files[path] = { bytes: bytes.length, sha256: await sha256(bytes) };
      const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest)); files.set('manifest.json', manifestBytes);
      const htmlSource = await stage(files.get('index.html'), 'index.html'), manifestSource = await stage(manifestBytes, 'manifest.json');
      // Changes address the immutable original. Delete/add performs entrypoint
      // replacement without depending on sequential rename+replace semantics.
      const changes = [
        { action: 'delete', entryName: entrypoint },
        { action: 'add', entryName: 'index.html', kind: 'file', source: htmlSource.source },
        { action: 'add', entryName: 'manifest.json', kind: 'file', source: manifestSource.source }
      ];
      const editId = crypto.randomUUID();
      const editFacts = {
        kind: 'archiveEdit',
        requestId: editId,
        archiveId: original.archive.archiveId,
        expectedArchiveSha256: original.archive.sha256,
        changes
      };
      await retain(editFacts);
      recovery.pendingOperation = { kind: 'archiveEdit', requestId: editId, archiveId: original.archive.archiveId };
      const edited = unwrapFerry(await ferry.archives.edit({
        plugin: archivePlugin, requestId: editId, archiveId: original.archive.archiveId, expectedArchiveSha256: original.archive.sha256, changes, signal
      }));
      delete recovery.pendingOperation;
      await retain({ ...editFacts, phase: 'ready', archive: edited });
      // Retain the derivative's owning operation so cleanup never closes the parent
      // before an unresolved SaveAs has been reconciled.
      const saveId = crypto.randomUUID(), destination = { plugin: packagePlugin, location: { fileName: `Inlay.${recovery.requestId}.normalized.zip` } };
      const saveFacts = {
        kind: 'archiveSave', requestId: saveId, archiveId: edited.archiveId, saveMode: 'SaveAs', destination,
        sha256: edited.sha256, byteLength: edited.byteLength
      };
      await retain(saveFacts);
      recovery.pendingOperation = saveFacts;
      const saved = unwrapFerry(await ferry.archives.save({
        plugin: archivePlugin, requestId: saveId, archiveId: edited.archiveId, saveMode: 'SaveAs', destination, signal
      }));
      const receipt = saved;
      if (!receipt?.destinationVerified
        || receipt.stagedSha256 !== edited.sha256
        || receipt.byteLength !== edited.byteLength
        || receipt.destination?.plugin !== packagePlugin)
        throw Error('Normalized package SaveAs was not confirmed');
      packageReceipt = {
        source: receipt.destination,
        sha256: receipt.stagedSha256,
        byteLength: receipt.byteLength,
        requestId: receipt.transferId,
        archiveSaveId: saveId,
        cleanupPending: saved.cleanupPending === true,
        publicationReceipt: structuredClone(receipt)
      };
      delete recovery.pendingOperation;
      await retain({ ...saveFacts, phase: 'saved', receipt: packageReceipt });
      const closedSave = await ferry.archives.close({ plugin: archivePlugin, requestId: saveId });
      if (!closedSave.ok) { recovery.cleanupPending = true; await retain({ ...saveFacts, cleanupPending: true, error: closedSave.error }); }
      const closedEdit = await ferry.archives.close({ plugin: archivePlugin, requestId: editId });
      if (!closedEdit.ok) {
        recovery.cleanupPending = true;
        await retain({ kind: 'archiveEdit', requestId: editId, cleanupPending: true, error: closedEdit.error });
      }
      const derivative = await open(packageReceipt);
      ({ files, manifest } = await derivative.readFiles({ appId, revision })); normalized = true;
    }
    const metadata = await validatePackageContent(files, manifest, { readComponentArchive: async bytes => {
      const source = await stage(bytes, 'component.zip'), context = await open(source), entries = new Map();
      for (const path of context.inventory.keys()) entries.set(path, await context.readEntry(path));
      return entries;
    } });
    return {
      manifest,
      metadata,
      descriptor: { ...packageReceipt, appId: manifest.appId, revision: manifest.revision },
      uploaded: packageReceipt,
      original: uploaded,
      normalized,
      recovery
    };
  } catch (error) {
    error.recovery = recovery;
    // Never issue another edit/save/upload on an uncertain response. The retained
    // same-ID receipts remain available for explicit reconciliation.
    if (error.uncertain) recovery.publicationUncertain = true;
    if (recovery.pendingOperation) {
      recovery.cleanupPending = true;
      // A missing reply does not establish whether preparation/publication
      // finished. Keep exact parents/inputs until same-ID status/reconciliation.
      recovery.operationUnresolved = true;
    }
    throw error;
  } finally {
    for (const context of recovery.operationUnresolved ? [] : contexts.reverse()) {
      const cleanup = await context.close();
      if (cleanup.cleanupPending) recovery.cleanupPending = true;
    }
    if (!recovery.publicationUncertain && !recovery.operationUnresolved) for (const source of temporarySources) {
      try { await deleteTemporarySource(ferry, source, retain); }
      catch (error) {
        recovery.cleanupPending = true;
        await retain({ ...source, kind: 'temporarySource', cleanupPending: true, error: { message: error.message, code: error.code } });
      }
    }
    await remember?.(structuredClone(recovery));
  }
}
