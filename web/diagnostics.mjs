// Copy diagnostics (Applications header): one plain-text report to paste into a support request.
// It holds the Inlay and Kinetic versions, the company and site, the signed-in user ID, each app's version and state,
// and the Inlay problems this page knows of. Nothing else about users, no tokens, no business data.
// Pure functions; home.mjs gathers the inputs and copies the text.
import { appState } from './app-state.mjs';
import { versionText, kineticRelease } from '../src/version-text.mjs';
import { operationLabels } from './app-list.mjs';
import { heldBackVersion } from './update-offer.mjs';

// A second layer only: the person copying reviews the text first (home.mjs showDiagnosticsText), because no pattern
// can recognize every secret or business detail in a free-form message. Replaced here: bearer and basic
// authorization values, JSON Web Tokens, email addresses, and the value of any name=value or name: value pair whose
// name says token, password, secret, key or session (quoted names too; an unquoted value runs to the end of its clause),
// and the key Epicor quotes in "Invalid API Key <key>.".
export function redactSecrets(text) {
  return String(text ?? '')
    .replace(/(\bInvalid\s+API[\s_-]*Key\b\s*[:=]?\s*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s,;]+?)(?=[.,;]?(?:\s|$))/gi, '$1[removed]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [removed]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[removed]')
    .replace(/\b([A-Za-z_]*(?:token|password|passwd|pwd|secret|apikey|api[_-]key|sessionid|session[_-]id)[A-Za-z_]*)(["']?\s*[=:]\s*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^,;&\n}]+)/gi, '$1$2[removed]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[removed]');
}

const line = value => redactSecrets(value).replace(/\s*\r?\n\s*/g, ' ').trim();

// One app: "Fetch (fetch): Active · version 1.2.0 (Kinetic 2026.100) [1.2.0-epicor12.2] · 3 stored".
export function appLine(app, { admin = false, update, heldBack } = {}) {
  const state = appState(app), raw = app.active ? ` [${app.active}]` : '';
  const parts = [
    `${line(app.name ?? app.appId)} (${app.appId}): ${state.label}`,
    app.active ? `version ${versionText(app.active)}${versionText(app.active) !== app.active ? raw : ''}` : 'no active version',
    admin ? `${app.versions?.length ?? 0} stored` : '',
    app.kind === 'resources' ? 'resource' : '',
    update ? `newer stored: ${versionText(update)}${versionText(update) !== update ? ` [${update}]` : ''}` : '',
    heldBack ? `newer stored, not offered because the active version was chosen: ${versionText(heldBack)}${versionText(heldBack) !== heldBack ? ` [${heldBack}]` : ''}` : ''
  ];
  return parts.filter(Boolean).join(' · ');
}

// Problems Inlay records on the catalog: recovery, unfinished deletion, schedule problems, and an app's last
// recorded change when it did not finish. The catalog carries the last two to administrators only.
export function recordedProblems(apps) {
  const problems = [];
  for (const app of apps ?? []) {
    const name = `${line(app.name ?? app.appId)} (${app.appId})`;
    if (app.recoveryRequired) problems.push(`${name}: recovery required`);
    if (app.deletionPending) problems.push(`${name}: deletion incomplete`);
    for (const [revision, entry] of Object.entries(app.versionScheduleAttention ?? {}))
      problems.push(`${name} ${versionText(revision)}: schedules need repair${entry?.messages?.length ? ` — ${entry.messages.map(line).join('; ')}` : ''}`);
    const change = app.lastChange;
    if (change && ['failed', 'interrupted'].includes(change.status))
      problems.push(`${change.at ?? 'unknown time'} ${name}: ${operationLabels[change.kind] ?? change.kind ?? 'operation'}`
        + `${change.revision ? ' ' + versionText(change.revision) : ''} ${change.status}${change.jobId ? ` (job ${change.jobId})` : ''}`
        + `${change.message ? ` — ${line(change.message)}` : ''}`);
  }
  return problems;
}

// Adds one error to the page's list (home.mjs keeps it for the life of the page). operation names the failed request;
// a status-line message has none. A cancellation is not an error. source is the error object itself: a failed request
// records it, and when the status line then shows that same error with the same text, no second entry is added. Any
// other status message is its own entry, even with the same text as an earlier one, so no failure is lost.
export function recordPageError(errors, text, operation, at = new Date(), source = undefined) {
  if (!text || /^Cancell?ed\.$/.test(text)) return;
  const object = source !== null && typeof source === 'object' ? source : undefined;
  if (!operation && object && errors.some(entry => entry.source === object && entry.message === text)) return;
  const entry = { at: at.toISOString(), message: text, ...(operation ? { operation } : {}) };
  // Kept out of the text and out of JSON: only used to recognise the same failure.
  if (object) Object.defineProperty(entry, 'source', { value: object });
  errors.push(entry);
}

// inputs:
//   build: { version, commit, target } stamped into Applications;
//   catalog: the app.catalog answer;
//   errors: [{ at, message }] shown on this page since it opened (newest last);
//   updates: Map appId → newer stored revision (update-offer.mjs);
//   jobMessages: Map jobId → the failed job's own message, for the failed last changes;
//   now: Date.
export function diagnosticsText({ build = {}, catalog = {}, errors = [], updates = new Map(), jobMessages = new Map(), now = new Date() }) {
  const admin = catalog.admin === true, kinetic = kineticRelease(build.target);
  const apps = [...(catalog.apps ?? [])].sort((a, b) => String(a.appId).localeCompare(String(b.appId)));
  const out = [
    'Inlay diagnostics',
    `Generated: ${now.toISOString()}`,
    `Inlay: ${versionText(build.version) || 'unknown'}${build.commit ? ` (build ${build.commit})` : ''}`,
    `Kinetic: ${kinetic || 'unknown'}${build.target ? ` (Inlay build lane ${build.target})` : ''}`,
    `Company: ${line(catalog.company) || 'unknown'} · Site: ${line(catalog.site) || 'unknown'}`,
    `User: ${line(catalog.user) || 'unknown'}${admin ? ' (administrator)' : ''}`,
    ...(admin && catalog.storage ? [`Protected store: ${catalog.storage.secured ? 'yes' : 'not yet'}`] : []),
    '',
    `Apps (${apps.length}${admin ? '' : ', those this user can open'}):`,
    ...(apps.length ? apps.map(app => '- ' + appLine(app, { admin, update: updates.get(app.appId), heldBack: heldBackVersion(app) })) : ['- none']),
    ''
  ];
  const recorded = recordedProblems(apps.map(app => {
    const message = app.lastChange?.jobId ? jobMessages.get(app.lastChange.jobId) : undefined;
    return message ? { ...app, lastChange: { ...app.lastChange, message } } : app;
  }));
  out.push('Recorded problems:', ...(recorded.length ? recorded.map(text => '- ' + text) : [admin ? '- none' : '- none visible to this user']), '');
  out.push('Errors on this page since it opened:',
    ...(errors.length ? errors.map(error => `- ${error.at ?? ''} ${error.operation ? line(error.operation) + ': ' : ''}${line(error.message)}`.replace('-  ', '- ')) : ['- none']));
  return out.join('\n') + '\n';
}
