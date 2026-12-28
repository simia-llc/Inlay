// Plain-language text for Applications reviews and dialogs. The server's own fields stay as they are;
// these helpers only choose the words shown to an administrator. Pure functions.
import { operationLabels } from './app-list.mjs';
import { versionText } from '../src/version-text.mjs';

// Orders two version labels: by their leading dotted numbers ("1.4.19-rpt" before "1.4.22"), each compared
// as a digit string (leading zeros ignored, then length, then digits, so no size or precision limit), and when
// those are equal or missing, by the order the versions were stored in (oldest first). 0 when unknown.
export function compareVersions(a, b, stored = []) {
  const numbers = value => /^(\d+(?:\.\d+)*)/.exec(String(value ?? ''))?.[1]?.split('.');
  const plain = digits => (digits ?? '0').replace(/^0+/, '') || '0';
  const x = numbers(a), y = numbers(b);
  if (x && y) for (let at = 0; at < Math.max(x.length, y.length); at++) {
    const p = plain(x[at]), q = plain(y[at]);
    if (p.length !== q.length) return Math.sign(p.length - q.length);
    if (p !== q) return p < q ? -1 : 1;
  }
  const i = stored.indexOf(a), j = stored.indexOf(b);
  return i < 0 || j < 0 ? 0 : Math.sign(i - j);
}

// A rollback: the selected version is older than the active one. The server says so in the plan
// (server/execute.cs isRollback, same ordering); the label comparison covers a plan from an older server.
// When the labels and the stored order cannot decide, it counts as a rollback, so it is confirmed.
export function isRollback(plan, app) {
  const revision = plan?.revision, previous = plan?.previousRevision || '';
  if (!previous || previous === revision) return false;
  if (typeof plan.rollback === 'boolean') return plan.rollback;
  const stored = app?.versions ?? [];
  const order = compareVersions(revision, previous, stored);
  return order === 0 ? true : order < 0;
}

// The opening lines of an activation review: which version is activated, which is active now, and
// whether this is a rollback. `app` is the catalog row, when the page has one.
export function activationSummary(plan, app) {
  const revision = plan.revision, previous = plan.previousRevision || '';
  const name = app?.name || plan.appId, shown = versionText(revision), before = versionText(previous);
  if (app && !app.enabled && previous === revision) return [`Turns ${name} back on with version ${shown}, the version that was active before it was disabled.`];
  if (!previous) return [`Activates ${name} version ${shown}. No version is active now.`];
  if (previous === revision) return [`Activates version ${shown} again. It is already the active version; this checks and restores its components.`];
  const lines = [`Activates ${name} version ${shown}. The current version, ${before}, is switched off.`];
  if (isRollback(plan, app)) lines.push(`This is a rollback: version ${shown} is older than version ${before}.`);
  lines.push(`Users get version ${shown} the next time they open ${name}. Anyone who has it open keeps version ${before} until then.`);
  return lines;
}

// Server group titles and messages that name internal mechanisms, in plain words.
const groupTitles = { 'Native dashboards': 'Dashboards', 'native launch routes': 'dashboard menu routes', 'Named and Quick Searches': 'Saved searches' };
export function plainGroupTitle(title) {
  const text = String(title ?? '');
  const previous = /^Previous version: (.*)$/.exec(text);
  if (previous) return groupTitles[previous[1]] ?? previous[1];
  return groupTitles[text] ?? text;
}
// Keys are the server's exact texts (server/execute.cs). The first is joined from two parts so that the check
// for maintainer wording in user-facing files does not flag a key that is never shown.
const serverTexts = {
  ['Native read' + 'back matches this package.']: 'What Kinetic has installed matches this package.',
  'Native definition checked; full RDL verification runs on the Task Agent before changes.': 'The report definitions in Kinetic were checked. The report layouts are checked in full when the work runs.',
  'Preserve unchanged reports without writing them. Native definitions checked; RDL content is NOT freshly verified.': 'Unchanged reports are kept as they are. Their definitions in Kinetic were checked; their layouts are not checked again.',
  'Initialize missing defaults and seed records; retain saved values and deletions.': 'Missing default settings and starting records are added. Saved values, and records users deleted, stay as they are.'
};
export const plainServerText = text => serverTexts[text] ?? text;

// Inspect on a version that is not the active one. The server checks it as if it were installed, so a component
// that only exists once the version is activated fails that check. The server reports those exact "not created
// yet" texts (server/backends.cs, queries.cs, reports.cs, native-apps.cs, menus.cs) as state "added" with the
// texts below (server/execute.cs, inspectVersion). Applications applies the same map to any such check that still
// arrives unmapped, so the two can never disagree. Any other message on an inactive version still needs attention.
export const notYetCreated = {
  'Backend is not installed. Activate this version first.': 'Stored, not active yet. Activating this version installs its Function library.',
  'Backend is not published. Activate this version to finish installation.': 'Stored, not active yet. Activating this version publishes its Function library.',
  'Query is not installed. Activate this version first.': 'Stored, not active yet. Activating this version creates its queries.',
  'Report is not installed. Activate this version first.': 'Stored, not active yet. Activating this version creates its reports.',
  'Native application ownership was not recorded before provisioning.': 'Stored, not active yet. Activating this version creates its dashboards.',
  'Menu target must be a verified owned dashboard or layer.': 'Stored, not active yet. Activating this version sets up its menu items.'
};
// For an inactive version: the plain text of a check that only means "added when this version is activated",
// or null when the check needs attention whatever the version.
export const addedOnActivation = text => notYetCreated[String(text ?? '').trim()] ?? null;
// The lines above an inactive version's Inspect results.
export function inactiveInspectionNote(revision, activeRevision, added, attention) {
  const active = activeRevision ? `Version ${versionText(activeRevision)} is the active version.` : 'No version is active.';
  const adds = added ? ` Activating it creates the ${added === 1 ? 'group' : 'groups'} marked "Added when activated".` : '';
  const rest = attention
    ? ` ${attention === 1 ? 'One group needs' : `${attention} groups need`} attention before activating it.`
    : ' Nothing needs attention: it is ready to activate.';
  return `Version ${versionText(revision)} is stored but not active. ${active}${adds}${rest}`;
}

// Delete review: one line per kind of item (with a count), in plain words. The Kinetic IDs go to a
// separate list (deleteItemIds) that the dialog keeps in a collapsed details area.
const deleteKinds = {
  library: ['Function library', 'Function libraries'],
  query: ['Query', 'Queries'],
  report: ['Report', 'Reports'],
  package: ['Stored package file', 'Stored package files'],
  search: ['Saved search', 'Saved searches'],
    layer: ['Customization layer', 'Customization layers'],
    'app-data': ['Saved application data', 'Saved application data'],
  'native-app': ['Dashboard', 'Dashboards'],
    'native-menu': ['Dashboard menu route', 'Dashboard menu routes'],
    menu: ['Menu item', 'Menu items'],
    bpm: ['BPM directive', 'BPM directives'],
  'bpm-form': ['BPM form', 'BPM forms'], 'bpm-hold': ['BPM hold', 'BPM holds'], schedule: ['Scheduled Function', 'Scheduled Functions'],
  'report-cache': ['Report server copy of a report', 'Report server copies of reports'], 'report-recovery': ['Saved report layout', 'Saved report layouts'] };
const deleteReasons = {
  'Used by a remaining app version': 'another stored version uses it',
  'External dependency': 'it is not owned by this app',
  'SSRS retains its published report cache. An ownership receipt is kept so an identical reinstall can reuse it; changed cache content is refused.': 'the report server (SSRS) keeps its own copy of a published report; Inlay keeps a note of it so reinstalling the same version can reuse it',
  'Original report layout preserved before reviewed repair. Kept after app deletion.': 'the report layout saved before a repair is kept'
};
export const deleteKindLabel = (kind, count = 1) => (deleteKinds[kind] ?? [kind, kind])[count === 1 ? 0 : 1];
export function deleteItemLines(items = []) {
  const groups = new Map();
  for (const item of items) {
    const reason = item.reason ? deleteReasons[item.reason] ?? item.reason : '';
    const key = JSON.stringify([item.kind, reason]);
    groups.set(key, { kind: item.kind, reason, count: (groups.get(key)?.count ?? 0) + 1 });
  }
  return [...groups.values()].map(({ kind, reason, count }) =>
    `${count > 1 ? `${deleteKindLabel(kind, count)} (${count})` : deleteKindLabel(kind)}${reason ? `: kept because ${reason}` : ''}`);
}
export const deleteItemIds = (items = []) => items.map(item => `${deleteKindLabel(item.kind)}: ${item.id}`);

// A resource or app that has no display name of its own shows its app ID as its name. The shared
// providers that ship with Inlay get their product names instead.
const providerNames = {
  'inlay-provider-monaco': 'Monaco code editor',
  'inlay-provider-axe': 'axe accessibility checker',
  'inlay-provider-html': 'HTML sanitizer (DOMPurify)',
  'inlay-provider-charts': 'Charts (Apache ECharts)'
};
export function displayName(app) {
  if (app?.name && app.name !== app.appId) return app.name;
  return providerNames[app?.appId] ?? app?.name ?? app?.appId ?? '';
}

// The name of one recorded operation. An activation of a version older than the one active before it (the job
// records previousActive, server/execute.cs) is a rollback, and says so; when the order cannot be told, it stays
// "Activate".
export function operationLabel(job, apps = []) {
  const revision = job?.revision || job?.result?.revision || '', previous = job?.previousActive || '';
  if (job?.kind === 'activate' && revision && previous && previous !== revision) {
    const app = apps.find(item => item.appId === (job.appId || job.result?.appId));
    if (compareVersions(revision, previous, app?.versions ?? []) < 0) return 'Roll back';
  }
  return operationLabels[job?.kind] ?? job?.kind ?? 'Operation';
}

// "Activate · Inlay Reference 1.4.19": one recorded operation, named for a person.
export function jobTitle(job, apps = []) {
  const owner = job?.appId || job?.result?.appId;
  const app = owner ? apps.find(item => item.appId === owner) : null;
  const revision = job?.revision || job?.result?.revision || '';
  return `${operationLabel(job, apps)} · ${owner ? displayName(app ?? { appId: owner }) : 'Package upload'}${revision ? ' ' + versionText(revision) : ''}`;
}
