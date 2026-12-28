import { versionText } from '../src/version-text.mjs';
import { isStaleRegistry } from './stale-registry.mjs';

export function elapsed(start, end = Date.now()) {
  const seconds = Math.max(0, Math.floor((end - Date.parse(start)) / 1000));
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} m ${seconds % 60} s`;
  // Re-opened old jobs can span hours or days; keep the time column short.
  const hours = Math.floor(seconds / 3600);
  return hours < 48 ? `${hours} h ${Math.floor(seconds % 3600 / 60)} m` : `${Math.floor(hours / 24)} d ${hours % 24} h`;
}
export function mergeActivity(existing, incoming) {
  const events = new Map(existing.map(event => [event.id, event]));
  for (const event of incoming || []) events.set(event.id, event);
  // A queue reply can arrive after Task Agent history has already advanced.
  // Merge by identity, then order by the aligned event time rather than receipt
  // order. Preserve insertion order when timestamps are absent or equal.
  return [...events.values()].map((event,index)=>({event,index,time:Date.parse(event.at)}))
    .sort((a,b)=>Number.isFinite(a.time)&&Number.isFinite(b.time)
      ?a.time-b.time||a.index-b.index
      :Number.isFinite(a.time)
      ?-1
      :Number.isFinite(b.time)
      ?1
      :a.index-b.index)
    .map(item=>item.event);
}
// Align server events to the browser clock using the midpoint of the status request.
// Preserve original server timestamps in the expandable diagnostic record.
export function alignJobClock(job, midpoint) {
  const observed = Date.parse(job.observedAt);
  const offset = Number.isFinite(observed) ? midpoint - observed : 0;
  const shift = value => value ? new Date(Date.parse(value) + offset).toISOString() : value;
  return {
    ...job,
    at: shift(job.at),
    stepAt: shift(job.stepAt),
    finishedAt: shift(job.finishedAt),
    activity: (job.activity || []).map(event => ({...event, serverAt:event.at, at:shift(event.at)}))
  };
}
// Server step and event texts that name internal records are shown in plain words. The original text
// stays in the activity panel's Technical details.
const removedKinds = {
  library: 'Function library', query: 'query', report: 'report', search: 'saved search', layer: 'customization layer',
  'native-app': 'dashboard', 'native-menu': 'menu entry'
};
export function plainStep(text) {
  const value = String(text ?? '');
  if (/^Submitting to Task Agent\b/.test(value)) return 'Sending the work to the Epicor Task Agent';
  if (value === 'Closing verified package acquisitions') return 'Closing the package files';
  if (value === 'Waiting for the task agent') return 'Waiting for the Epicor Task Agent';
  if (value === 'Task agent started') return 'The Epicor Task Agent started';
  const removing = /^Removing (library|query|report|package|search|layer|native-app|native-menu):(.*)$/.exec(value);
  if (removing) return removing[1] === 'package' ? 'Removing a stored package' : `Removing ${removedKinds[removing[1]]} ${removing[2]}`;
  return value;
}
// What the server's record of the Task Agent says, in plain words (server/native-job-observation.cs).
function nativeText(native) {
  if (!native) return 'Watching the operation';
  if (native.state === 'active') return 'The Epicor Task Agent is running this operation';
  if (native.state === 'terminal') return 'The Epicor Task Agent has finished; waiting for the final record';
  if (native.state === 'inconsistent') return 'The Epicor Task Agent\'s record does not match this operation. Review it in Operations';
  if (native.reason === 'HISTORY_UNAVAILABLE') return 'Waiting for the Epicor Task Agent to start this operation';
  return 'Watching the operation. The Epicor Task Agent\'s record could not be checked yet';
}
const pausedReasons = {
  authority: 'your session is not allowed to read this operation',
  'invalid-job': 'this operation could not be found',
  'invalid-response': 'Epicor sent an unexpected reply',
  disconnected: 'Inlay is disconnected'
};
// One line about watching a job. Codes, messages and identities stay in Technical details.
export function observationText(value) {
  const at = Number.isFinite(value?.lastObservedAt) ? ` · last checked ${new Date(value.lastObservedAt).toLocaleTimeString()}` : '';
  if (value?.state === 'observing') return nativeText(value.native) + at;
  if (value?.state === 'retrying') return 'Epicor did not answer. Checking again…' + at;
  if (value?.state === 'paused' && value.reason)
    return `Stopped watching: ${pausedReasons[value.reason] ?? 'the status could not be read'}. The operation itself is not affected; Resume watching follows it again.${at}`;
  return value?.message ? value.message + at : '';
}
// Counts components, each once. The same component can be reported several times in one operation (for
// example "created and verified", then "verified and reused" by a later check), and the journal's
// component map keeps only the last of those. So the activity, when present, is read per component:
// a component that was created or changed at any point counts as changed. Events without a component
// count one each; the component map is used only when the activity has no component events.
export function componentCounts(job) {
  const byTarget = new Map(), untargeted = [];
  for (const event of job.activity || []) {
    if (event.state !== 'complete' && event.state !== 'reused') continue;
    if (!event.target) untargeted.push(event.state);
    else if (byTarget.get(event.target) !== 'complete') byTarget.set(event.target, event.state);
  }
  if (!byTarget.size && !untargeted.length && job.components) for (const [target, state] of Object.entries(job.components)) byTarget.set(target, state);
  const states = [...byTarget.values(), ...untargeted];
  return { changed: states.filter(state => state === 'complete').length, unchanged: states.filter(state => state === 'reused').length };
}
// result.manifestWarnings (server/execute.cs installPackage): fields from a newer Inlay that this one ignored. The
// install still succeeded; the text names each field so the administrator knows what this Inlay will not use.
export function manifestWarningText(result) {
  const fields = (Array.isArray(result?.manifestWarnings) ? result.manifestWarnings : []).map(w =>
    String(w?.field ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim()).filter(Boolean);
  if (!fields.length) return '';
  return ` This Inlay ignores ${fields.length === 1 ? 'one manifest field it does not know' : `${fields.length} manifest fields it does not know`}: ${fields.join(', ')}. A newer Inlay may use ${fields.length === 1 ? 'it' : 'them'}.`;
}
function recordedJobSummary(job) {
  const { changed, unchanged } = componentCounts(job);
  const counts = `${changed} ${changed === 1 ? 'component' : 'components'} created or changed · ${unchanged} unchanged`;
  if (job.status === 'failed')
    return `Stopped at: ${plainStep(job.failedStep || job.step)}. ${counts}. Later steps were not run. ${job.kind === 'activate' ? `Before activation: ${job.previousEnabled ? `version ${versionText(job.previousActive)} was active` : 'app was disabled'}. ` : ''}Components already created may remain; refresh the app list and review the details before retrying.`;
  if (job.status === 'interrupted') return 'The journal was closed as interrupted. Inspect components and review repair or deletion; no work was replayed.';
  if (job.status === 'done')
    return job.kind === 'activate'
      ? `Version ${versionText(job.revision)} activated. ${counts}. Users who have the app open keep the old version until they reopen it.`
      : job.kind === 'install'
      ? (job.result?.status === 'unchanged'
        ? 'Identical package already stored; no replacement needed.'
        : 'Package verified and staged. Activate the version to prepare its components and enable it.')
        + manifestWarningText(job.result)
      : 'Server operation completed.';
  return job.status === 'queued'
    ? 'Queued for the Epicor Task Agent. Component work has not started.'
    : 'Epicor is processing this step. Elapsed time continues while the server works.';
}
// result.scheduleAttention: native messages from enabling or verifying schedules. The version is
// active (or repaired) but its schedules did not come up; Repair version re-applies them.
export function scheduleAttention(job) {
  const value = job?.result?.scheduleAttention;
  return Array.isArray(value) ? value.filter(item => typeof item === 'string' && item) : [];
}
export function scheduleAttentionText(job) {
  const messages = scheduleAttention(job); if (!messages.length) return '';
  const version = job.revision ? `Version ${versionText(job.revision)}` : 'The version';
  return `${version} ${job.kind === 'repair' ? 'was repaired' : 'is active'}, but its schedules need repair: ${messages.join('; ')}. Use Repair version to apply them again.`;
}
export function jobSummary(job) {
  const attention = job.status === 'done' ? scheduleAttentionText(job) : '';
  const summary = attention || recordedJobSummary(job);
  return job.cleanupPending || job.result?.cleanupPending
    ? summary + ' Acquisition cleanup is pending; retain the recovery record and inspect Details.'
    : summary;
}
export function eventLines(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  return lines.length > 1 && lines.at(-1) === '' ? lines.slice(0, -1) : lines;
}
// Applications puts an "Open Package recovery" button beside the status line for this case.
const REFUSED_KEPT = 'Refused. Nothing was installed. The uploaded file could not be removed yet; Package recovery removes it.';
export function createActivityPanel(root) {
  const doc = root.ownerDocument;
  const make = (tag, className) => { const node = doc.createElement(tag); if (className) node.className = className; return node; };
  let observation = '';
  let events = [], started, ended, currentAt, lastUpdate, timer, jobId = '', headingText = '';
  const heading = make('h2'), current = make('p', 'activity-current'), timing = make('p', 'note');
  const health = make('p', 'activity-observation'); health.setAttribute('role','status');
  const summary = make('p', 'activity-summary'), list = make('ol', 'activity-log');
  const details = make('details'), toggle = make('summary'), technical = make('pre');
  toggle.textContent = 'Technical details'; details.append(toggle, technical);
  root.append(heading, current, timing, health, summary, list, details);
  const tick = () => {
    if (!started) return;
    const now = ended || Date.now();
    timing.textContent =
      `${elapsed(started, now)} total · ${elapsed(currentAt || started, now)} on latest step${!ended && lastUpdate ? ` · last server response ${elapsed(lastUpdate)} ago` : ''}`;
  };
  // Multi-line events (for example "Backend X: 262 compiler diagnostics" followed by one line per
  // diagnostic) show their first line as the row and the rest in a collapsed block, as text only.
  // The list is rebuilt on every update, so an opened block is remembered by event identity.
  const openEvents = new Set();
  const render = () => {
    const follow = list.scrollTop + list.clientHeight >= list.scrollHeight - 4;
    list.replaceChildren(...events.map(event => {
      const row = make('li'); row.dataset.state = event.state;
      const time = make('time'); time.dateTime = event.at; time.textContent = `+${elapsed(started, Date.parse(event.at))}`;
      const [first, ...rest] = eventLines(event.text);
      const text = make('span'); text.textContent = plainStep(first); row.append(time, text);
      if (rest.length) {
        const more = make('details', 'activity-lines'), label = make('summary'), body = make('div', 'activity-lines-body');
        label.textContent = `${rest.length} more ${rest.length === 1 ? 'line' : 'lines'}`; body.textContent = rest.join('\n');
        more.open = openEvents.has(event.id);
        more.addEventListener('toggle', () => { if (more.open) openEvents.add(event.id); else openEvents.delete(event.id); });
        more.append(label, body); row.append(more);
      }
      return row;
    }));
    if (follow) list.scrollTop = list.scrollHeight;
    technical.textContent = [
      headingText,
      jobId ? `Job: ${jobId}` : '',
      observation,
      'Recorded activity. Original timestamps below are from their source clock.',
      ...events.map(event =>
        `${event.serverAt || event.at} [${event.state}] ${event.text}${event.target ? ` (${event.target})` : ''}`)
    ].filter(Boolean).join('\n');
    tick();
  };
  // Once the operation has ended, the heading says it is the last operation, not a running one.
  const stop = (at = Date.now()) => { ended = at; clearInterval(timer); heading.textContent = `Last operation: ${headingText}`; tick(); };
  // The job this page stopped watching while it still ran (detach); settle() ends that record once a list read
  // shows the job finished.
  let detachedJob = '';
  return {
    get detachedJob() { return detachedJob; },
    // Watching stopped (Stop watching, or paused) while the operation still runs on the server. The clock stops,
    // because this page no longer sees the operation, and the panel says so once; the status line says what to do.
    detach(text, id = jobId) {
      if (!started || ended) return;
      detachedJob = id || ''; observation = text; health.textContent = ''; current.textContent = '';
      summary.textContent = `Stopped watching at ${new Date().toLocaleTimeString()}. The operation itself was not stopped.`;
      ended = Date.now(); clearInterval(timer); heading.textContent = `Stopped watching: ${headingText}`; render();
    },
    // A later list read (catalog app.lastChange, or the job's own status) says how the detached job ended.
    settle(change) {
      if (!detachedJob || change?.jobId !== detachedJob || ['queued', 'running'].includes(change.status)) return false;
      detachedJob = ''; heading.textContent = `Last operation: ${headingText}`;
      summary.textContent = change.status === 'done' ? 'This operation has finished. The list is up to date.'
        : change.status === 'failed' ? 'This operation failed. Operations shows where it stopped.'
        : 'This operation has ended. Operations shows how.';
      return true;
    },
    start(title) {
      detachedJob = '';
      clearInterval(timer);
      events = [];
      started = new Date().toISOString();
      currentAt = started;
      ended = null;
      lastUpdate = null;
      jobId = '';
      headingText = title;
      observation = '';
      health.textContent = '';
      root.hidden = false;
      heading.textContent = title;
      current.textContent = '';
      summary.textContent = '';
      details.open = false;
      render(); timer = setInterval(tick, 1000);
    },
    add(text, state = 'info', target = '') {
      if (!started || ended) return;
      const at = new Date().toISOString(); events = mergeActivity(events, [{ id: crypto.randomUUID(), at, text, state, target }]);
      current.textContent = plainStep(eventLines(text)[0]); currentAt = at; render();
    },
    job(source, midpoint = Date.now()) {
      const job = alignJobClock(source, midpoint);
      if (job.at && (!started || Date.parse(job.at) < Date.parse(started))) started = job.at;
      jobId = job.id; lastUpdate = new Date().toISOString(); events = mergeActivity(events, job.activity);
      current.textContent = job.status === 'failed' ? `Failed: ${plainStep(job.failedStep || job.step)}` : plainStep(job.step);
      currentAt = job.stepAt || job.at || started; summary.textContent = jobSummary(job); render();
      if (['done', 'failed', 'interrupted'].includes(job.status)) stop(Number.isFinite(Date.parse(job.finishedAt)) ? Date.parse(job.finishedAt) : Date.now());
    },
    observation(value) {
      observation = JSON.stringify(value, null, 2);
      // Once the operation has ended, "still watching" no longer says anything; the summary does.
      health.textContent = value.state === 'observing' && ended ? '' : observationText(value);
      render();
    },
    dispose() { clearInterval(timer); },
    // An action that does not use this panel (Disable, a menu change) hides the previous operation's record,
    // so its heading is not read as describing the new action.
    hide() { if (started && !ended) return; clearInterval(timer); root.hidden = true; },
    finish(text) { summary.textContent = text; if (!ended) stop(); },
    // error.notSent: the failure happened in the browser before any request was sent, so no server
    // request can still be running. error.refused: the package was refused before any install job existed, so
    // the outcome is final; error.cleanupPending says its unused upload could not be deleted. A stale-registry
    // refusal ("Registry changed. Refresh first.") is final too: the server changed nothing, and the status line
    // above the panel already says so.
    fail(error) {
      if (!started || ended) return;
      // A refusal is final and the status line above the panel already gives its reason, so the panel does not repeat
      // it as the current step and a log row; it says only the outcome. Technical details keep the reason.
      const stale = isStaleRegistry(error);
      if (error.refused || stale) {
        current.textContent = '';
        observation = error.message;
        summary.textContent = error.cleanupPending ? REFUSED_KEPT
          : stale ? 'Refused. Nothing was done.' : 'Refused. Nothing was installed.';
        stop();
        render();
        return;
      }
      // A canceled transfer reports "Canceled." (older Ferry clients: "Cancelled.").
      const canceled = /^Cancell?ed\.$/.test(error.message);
      this.add(error.message, canceled ? 'info' : 'failed');
      summary.textContent = canceled ? 'Upload canceled.' : error.notSent ? 'Nothing was sent to the server.'
        : error.refused ? (error.cleanupPending ? REFUSED_KEPT : 'Refused. Nothing was installed.')
        : 'The operation could not be confirmed as complete. A server request may still be running; inspect its status before retrying.';
      stop();
    }
  };
}
