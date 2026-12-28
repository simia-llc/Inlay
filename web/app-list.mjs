// Applications list view: the Cards / List choice, the table's columns and sorting, and the Last change
// column. Pure functions; home.mjs renders the table from these.
import { appState } from './app-state.mjs';
import { versionText } from '../src/version-text.mjs';

// The choice lives in browser storage like the theme ('inlay.theme') and the Resources section
// ('inlay.home.resourcesOpen'). The key carries the Epicor user ID, so two users who share a browser
// profile keep their own choice. Storage may be unavailable (reading globalThis.localStorage itself
// throws where the browser blocks it), so it is reached inside the try; the page then shows cards.
export const viewKey = user => `inlay.home.view:${user ?? ''}`;
const browserStorage = () => globalThis.localStorage;
export function readView(user, storage = browserStorage) {
  try { return storage()?.getItem(viewKey(user)) === 'list' ? 'list' : 'cards'; } catch { return 'cards'; }
}
export function writeView(user, view, storage = browserStorage) {
  try { storage()?.setItem(viewKey(user), view === 'list' ? 'list' : 'cards'); return true; } catch { return false; }
}

// Non-administrators see what their cards show: name, status and active version.
export function listColumns(admin) {
  return [
    { key: 'name', label: 'Name' },
    { key: 'status', label: 'Status' },
    { key: 'active', label: 'Active version' },
    ...(admin ? [
      { key: 'versions', label: 'Stored versions', optional: true },
      { key: 'accessMenu', label: 'Access menu', optional: true },
      // Dates read newest first on the first click.
      { key: 'lastChange', label: 'Last change', first: 'descending' }
    ] : [])
  ];
}

// Clicking the sorted column reverses it; another column starts in its own first direction.
export function nextSort(current, key, columns) {
  if (current?.key === key) return { key, direction: current.direction === 'ascending' ? 'descending' : 'ascending' };
  return { key, direction: columns.find(column => column.key === key)?.first ?? 'ascending' };
}

const text = (a, b) => String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true });
export const byName = (a, b) => text(a.name ?? a.appId, b.name ?? b.appId) || text(a.appId, b.appId);
// Most urgent first when ascending.
const statusOrder = ['Recovery required', 'Deletion incomplete', 'Schedules need repair', 'Active', 'Disabled'];
export const statusRank = app => { const at = statusOrder.indexOf(appState(app).label); return at < 0 ? statusOrder.length : at; };

function sortValue(app, key, changes) {
  if (key === 'status') return statusRank(app);
  if (key === 'active') return app.active || null;
  if (key === 'versions') return app.versions?.length ?? 0;
  if (key === 'accessMenu') return app.accessMenu || null;
  if (key === 'lastChange') return changes?.get(app.appId)?.time ?? null;
  return null;
}

// Missing values (no active version, no access menu, no recorded change) sort last in either direction;
// ties fall back to the name, so the order is stable between refreshes.
export function sortApps(apps, { key = 'name', direction = 'ascending' } = {}, changes) {
  const sign = direction === 'descending' ? -1 : 1;
  return [...apps].sort((a, b) => {
    if (key === 'name') return sign * byName(a, b);
    const x = sortValue(a, key, changes), y = sortValue(b, key, changes);
    if (x === null || y === null) return (x === null) - (y === null) || byName(a, b);
    return sign * (typeof x === 'number' ? x - y : text(x, y)) || byName(a, b);
  });
}

// An install job stores an uploaded package as a new version; the page calls that step Upload, so its record does too.
export const operationLabels = {
  install: 'Upload', activate: 'Activate', repair: 'Repair', delete: 'Delete app', 'version.delete': 'Delete version',
  disable: 'Disable', entry: 'Entry change', menu: 'Menu change', recover: 'Recover'
};

// Last change comes from the catalog: the server records each app's newest change on its registry
// entry (lastChange {kind, revision, status, at, jobId}) and returns it to administrators.
export function catalogChanges(apps) {
  const changes = new Map();
  for (const app of apps ?? []) {
    const change = app?.lastChange, time = Date.parse(change?.at);
    if (app?.appId && Number.isFinite(time))
      changes.set(app.appId, {
        time, kind: change.kind, status: change.status, jobId: change.jobId ?? null, revision: change.revision || ''
      });
  }
  return changes;
}

// Registries written before lastChange existed have none until the app next changes. For those apps
// only, the job journal (Operations) stands in: each app's newest operation, when it finished, or when
// it was submitted if it has not finished.
export function lastChanges(jobs) {
  const changes = new Map();
  for (const job of jobs ?? []) {
    const appId = job?.appId || job?.result?.appId; if (!appId) continue;
    const time = Date.parse(job.finishedAt) || Date.parse(job.at); if (!Number.isFinite(time)) continue;
    const current = changes.get(appId);
    if (!current || time > current.time)
      changes.set(appId, {
        time, kind: job.kind, status: job.status, jobId: job.id, revision: job.revision || job.result?.revision || ''
      });
  }
  return changes;
}

export function ago(time, now = Date.now()) {
  const seconds = Math.round((now - time) / 1000);
  return seconds < 60
    ? 'just now'
    : seconds < 3600
    ? `${Math.floor(seconds / 60)} min ago`
    : seconds < 86400
    ? `${Math.floor(seconds / 3600)} h ago`
    : `${Math.floor(seconds / 86400)} d ago`;
}

// "Activate 2.1 · 3 h ago"; a job that is not done says so ("Repair 1.0 failed · 2 d ago").
export function changeText(change, now = Date.now()) {
  if (!change) return '';
  const what = [
    operationLabels[change.kind] ?? change.kind ?? 'Change',
    versionText(change.revision),
    change.status && change.status !== 'done' ? change.status : ''
  ].filter(Boolean).join(' ');
  return `${what} · ${ago(change.time, now)}`;
}
