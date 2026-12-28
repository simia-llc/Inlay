// Applications > Package recovery: each record kept in this browser (src/package-recovery.mjs) named for a person,
// its state in plain words, and whether the page can show it is resolved. Pure functions; no DOM here.
import { displayName } from './review-text.mjs';
import { dateTimeText } from './dates.mjs';
import { versionText } from '../src/version-text.mjs';

export const RECOVERY_INTRO =
  'Uploads and installations that did not finish in this browser are kept here, so you can find out what happened. Inspect and reconcile checks a record; nothing is repeated automatically. A record that has finished can then be dismissed. Save for support downloads a record as a file you can send to support.';

// Upload file names carry the upload's request ID in front ("<uuid>-name.zip"); people chose "name.zip".
const chosenName = name => String(name ?? '').replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i, '');
// Server requests that kept package files open (src/result-transfer.mjs `operation`).
const requestNames = { install: 'Installation', 'resource.resolve': 'Loading a shared resource' };

// The record's title: the app's name and version when the package was read, else the file the user chose.
export function recoveryTitle(receipt = {}, apps = [], updatedAt) {
  if (receipt.kind === 'nativePackageAcquisitionRecovery') return `${requestNames[receipt.operation] ?? 'An earlier request'}: package files kept open`;
  const manifest = receipt.manifest;
  if (manifest?.appId) {
    const app = apps.find(item => item.appId === manifest.appId);
    return `${displayName(app ?? { appId: manifest.appId })}${manifest.revision ? ' ' + versionText(manifest.revision) : ''}`;
  }
  // Any fact that names the upload: the app details typed under Package options, then the stored file's name
  // (the upload's own record, the destination Ferry confirmed, or the location it chose), then when it was kept.
  const input = receipt.installationInput ?? {};
  if (input.appId || input.name) return `${input.name || input.appId}${input.revision ? ' ' + versionText(input.revision) : ''}`;
  const named = [receipt, receipt.original, ...(receipt.receipts ?? []).map(entry => entry?.receipt)].filter(Boolean)
    .flatMap(item => [item.fileName, item.source?.location?.fileName, item.publicationReceipt?.destination?.location?.fileName, item.source?.fileName]);
  const file = chosenName(named.find(value => typeof value === 'string' && value));
  if (file) return `Upload of ${file}`;
  return updatedAt && Number.isFinite(Date.parse(updatedAt)) ? `Upload kept on ${dateTimeText(Date.parse(updatedAt))}` : 'An earlier upload';
}

// What to do next with a record that cannot be dismissed yet, in one line; empty when it can be dismissed.
export function recoveryNext(record = {}, apps = []) {
  const receipt = record.receipt ?? {};
  if (recoveryResolved(record, apps)) return '';
  if (record.legacyScope)
    return 'Kept by an older version of Inlay, which did not record where it ran, so it cannot be checked or dismissed here. Nothing is repeated; Save for support keeps a copy.';
  if (receipt.kind === 'nativePackageAcquisitionRecovery') return 'Select Check package files. Once they are closed, you can dismiss this record.';
  if (receipt.operationUnresolved === undefined) return 'Select Inspect and reconcile to find out what happened. If it has finished, you can then dismiss it.';
  if (receipt.operationUnresolved === true) return 'What happened is still unknown. Select Inspect and reconcile again later.';
  if (receipt.cleanupPending === true || (receipt.unusedSources ?? []).some(source => source.cleanupPending === true))
    return 'Temporary files still need removing. Select Inspect and reconcile again later.';
  const native = receipt.nativeOperation;
  if (native && !native.jobId)
    return 'The server reply to this upload was lost. Look in Operations for an Upload of this app, then select Inspect and reconcile.';
  if (native && jobState(native) === 'interrupted')
    return 'Storing this version was interrupted. Review it in Operations; this record is kept in case support needs it.';
  if (native) return 'The server was still storing this version. Select Inspect and reconcile once it has finished.';
  if (receipt.needsOriginalFile) return 'To finish this upload, choose the same file again.';
  return 'This package was checked but not installed. Install this package installs it.';
}

// The installation job's state, from the last reconcile (status) or from what this page saw (phase).
const jobState = native => native?.status ?? (native?.phase === 'completed' ? 'done' : null);

// What happened, in plain words.
export function recoveryState(record = {}) {
  const receipt = record.receipt ?? {};
  if (record.legacyScope) return 'Kept by an earlier Inlay version';
  if (receipt.kind === 'nativePackageAcquisitionRecovery') {
    const journal = receipt.nativeInspection?.journal;
    if (!journal) return 'The server reply was lost; package files may still be open';
    if (journal.cleanupPending) return 'Package files still open; close them';
    return ['completed', 'failed'].includes(journal.state) ? 'Finished: package files closed' : 'Package files are still being used';
  }
  if (receipt.operationUnresolved === true) return 'Outcome unknown; inspect and reconcile';
  const cleanup = receipt.cleanupPending === true
    || (receipt.unusedSources ?? []).some(source => source.cleanupPending === true)
    ? ' Temporary files still need removing.'
    : '';
  const native = receipt.nativeOperation;
  if (native) {
    const state = jobState(native);
    if (state === 'done') return `Finished: the version is stored.${cleanup}`;
    if (state === 'failed') return `Finished: storing the version failed.${cleanup}`;
    if (state === 'interrupted') return `Finished: storing the version was interrupted.${cleanup}`;
    if (native.phase === 'queueing') return 'Upload checked; sending it to the server may not have finished';
    return 'Upload checked; the server was still storing it when this page stopped watching';
  }
  if (receipt.kind === 'packageUpload') {
    if (receipt.phase === 'notAdmitted') return 'Finished: the upload never reached the server';
    if (receipt.phase === 'cancelled') return `Finished: upload canceled.${cleanup}`;
    if (receipt.phase === 'published') return 'Uploaded, not checked yet';
    return 'Upload started, not finished';
  }
  if (receipt.kind === 'packageInspection') return receipt.phase === 'reconciled' ? `Upload checked, not installed.${cleanup}` : 'Upload checked, not finished';
  return 'Not finished';
}

// A record the page can show is resolved: it was reconciled with no unresolved outcome and nothing left to clean
// up, and its installation job (if any) has ended, or the upload never reached the server or was cancelled. An
// upload that was checked but never installed is not resolved: its package is still stored and Continue can use
// it. A record from an earlier build (legacyScope) is never dismissed here.
// `apps` (the catalog) settles one more case: a reconciled upload whose queue reply was lost (no job ID) is
// finished once the catalog lists its version as stored, because only the finished install job stores it.
export function recoveryResolved(record = {}, apps = []) {
  if (record.legacyScope) return false;
  const receipt = record.receipt ?? {};
  if (receipt.kind === 'nativePackageAcquisitionRecovery') {
    const journal = receipt.nativeInspection?.journal;
    return Boolean(journal) && journal.cleanupPending !== true && ['completed', 'failed'].includes(journal.state);
  }
  if (receipt.operationUnresolved !== false
    || receipt.cleanupPending === true
    || receipt.publicationUncertain === true
    || receipt.pendingOperation)
    return false;
  if ((receipt.unusedSources ?? []).some(source => source.cleanupPending === true)) return false;
  if (receipt.nativeOperation && !receipt.nativeOperation.jobId && receipt.manifest?.appId)
    return Boolean(apps.find(app => app.appId === receipt.manifest.appId)?.versions?.includes(receipt.manifest.revision));
  // An interrupted job may still need recovery from Operations, so its record stays.
  if (receipt.nativeOperation) return ['done', 'failed'].includes(jobState(receipt.nativeOperation));
  return ['cancelled', 'notAdmitted'].includes(receipt.phase);
}

// The identities support asks for, kept out of the title: [label, value] pairs, empty values left out.
export function recoveryFacts(record = {}) {
  const receipt = record.receipt ?? {};
  let id = ''; try { id = JSON.parse(record.id)[1]; } catch { id = record.id ?? ''; }
  return [
    ['Record', id],
    ['Kind', receipt.kind],
    ['Step', receipt.phase],
    ['Upload request', receipt.requestId],
    ['Original upload request', receipt.original?.requestId],
    ['Stored file', receipt.source?.location?.id ?? receipt.original?.source?.location?.id],
      ['Job', receipt.nativeOperation?.jobId],
      ['Server request', receipt.responseId],
    ['App ID', receipt.manifest?.appId],
      ['Updated', record.updatedAt]].filter(([, value]) => value !== undefined && value !== null && value !== '').map((
        [label, value]
      ) => [
        label, String(value)
      ]);
}
