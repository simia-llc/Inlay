// Card state for one catalog row: what a user needs before choosing an action. Pure functions.
// The catalog is the source of truth for schedule problems (versionScheduleAttention):
// { "<revision>": { jobId, at, messages: [...] } }, set when an activation, repair, compensation or
// backend recovery could not enable or verify a version's schedules, cleared by a later successful
// activation or repair. Non-administrators always receive {}.
import { versionListText, versionText } from '../src/version-text.mjs';

export function scheduleEntries(app) {
  const value = app?.versionScheduleAttention;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.entries(value)
    .map(([revision, entry]) => ({
      revision,
        jobId: entry?.jobId ?? '',
        at: entry?.at ?? '',
        messages: Array.isArray(entry?.messages) ? entry.messages.filter(m => typeof m === 'string' && m) : []
    }))
    // The active version first, then by version order in the catalog (newest last there, so reverse).
    .sort((a, b) => (b.revision === app.active) - (a.revision === app.active)
      || (app.versions ?? []).indexOf(b.revision) - (app.versions ?? []).indexOf(a.revision));
}

export function appState(app) {
  if (app.recoveryRequired)
    return {
      tone: 'attention',
      label: 'Recovery required',
      detail: 'Recovery required — inspect the active version, then repair or complete deletion.'
    };
  if (app.deletionPending)
    return { tone: 'attention', label: 'Deletion incomplete', detail: 'Deletion incomplete — disabled. Review Delete app to finish cleanup.' };
  const schedules = scheduleEntries(app), activeNeedsRepair = schedules.some(entry => entry.revision === app.active);
  if (schedules.length) {
    const others = schedules.filter(entry => entry.revision !== app.active).map(entry => entry.revision);
    const active = versionText(app.active);
    const base = app.enabled ? `Active version ${active}` : app.active ? `Disabled · version ${active} was last active` : 'Not activated';
    const which = activeNeedsRepair
      ? (others.length ? `its schedules and those of ${versionListText(others)} need repair` : 'its schedules need repair')
      : `schedules of ${versionListText(others)} need repair`;
    return { tone: 'attention', label: 'Schedules need repair', detail: `${base} · ${which}. Use Repair version.` };
  }
  if (app.enabled) return { tone: 'active', label: 'Active', detail: `Active version ${versionText(app.active)}` };
  // A disabled app with an active version comes back with Enable (Manage versions); one never activated needs Activate version.
  if (app.active)
    return { tone: 'idle', label: 'Disabled', detail: `Disabled — Enable to turn it back on. Version ${versionText(app.active)} was last active.` };
  return {
    tone: 'idle', label: 'Disabled',
    detail: app.versions.length
      ? `Not activated yet · newest stored version ${versionText(app.versions.at(-1))}. Activate a version to turn it on.`
      : 'Disabled · no stored versions',
  };
}

// Version list label: active / last active / deletion incomplete / newest, plus schedule problems.
export function versionLabel(app, version) {
  const state = version === app.active
    ? (app.enabled ? ' (active)' : ' (last active)')
    : app.versionDeletionPending?.includes(version)
    ? ' (deletion incomplete)'
    : version === app.versions.at(-1)
    ? ' (newest)'
    : '';
  const schedules = app.versionScheduleAttention?.[version] ? ' · schedules need repair' : '';
  return versionText(version) + state + schedules;
}
