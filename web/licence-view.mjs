// Text and rows for the Applications Licence screen (administrator guide, "Licences"). No DOM here, so it is testable.
import { dayText } from './dates.mjs';

// Applications warns this many days before a key expires. An operating default and a business choice, not a
// constraint. It changes only when the warning shows, never what a key grants.
export const LICENCE_WARNING_DAYS = 30;

const DAY = 86400000;
// Whole days from one yyyy-mm-dd date to another (UTC).
export const daysBetween = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY);

const STATES = { valid: 'Valid', grace: 'In grace', lapsed: 'Lapsed', 'wrong-site': 'For another database' };
// Inlay decides no trust: a stored key is either readable and self-consistent ("consistent") or not, and each
// installed app decides for itself whether it accepts it (acceptedBy, from the app's declared roots).
const REASONS = { MALFORMED: 'damaged or not a license key', BAD_SIGNATURE: 'its signature does not match its issuing certificate',
  CHAIN: 'its issuing certificate does not allow it' };

export function stateText(key) {
  if (!key.consistent) return `Unreadable: ${REASONS[key.reason] ?? key.reason ?? 'unknown reason'}`;
  return STATES[key.state] ?? String(key.state);
}

// The sentence the Licences window shows once, above the keys, so "Accepted by" needs no guessing.
export const ACCEPTED_BY_NOTE =
  'Accepted by lists the installed apps that use a key: an app accepts a key when its own publisher signed it. An app that is not listed does not use the key, even when the key names it.';

// Which installed apps accept a key (their vendor's roots verify it and they declare one of its entitlements).
export function acceptedText(key) {
  if (!key.consistent) return '';
  const apps = (key.acceptedBy ?? []).map(app => app.name || app.appId);
  return apps.length ? apps.join(', ') : 'No installed app accepts this key';
}

// A grant ("caret.pro") as a product name ("Caret Pro"): the part before the first dot names the product, using
// the installed app's own name when an app that accepts the key has that app ID; the rest is the edition. A grant
// of another shape is shown as it is.
export function grantName(id, apps = []) {
  const match = /^([A-Za-z0-9-]+)\.([A-Za-z0-9.-]+)$/.exec(String(id ?? ''));
  if (!match) return String(id ?? '');
  const words = text => text.split(/[-.]/).filter(Boolean).map(word => word[0].toUpperCase() + word.slice(1)).join(' ');
  const app = apps.find(item => item.appId === match[1] && item.name);
  return `${app ? app.name : words(match[1])} ${words(match[2])}`;
}
export const grantsText = key => (key.entitlements ?? []).map(id => grantName(id, key.acceptedBy ?? [])).join(', ');

// What Remove asks before a key is removed: which key, and which installed apps lose what it gives them.
export function removeQuestion(key, label, note = '') {
  if (!key.keyId) return [`Remove every unreadable ${label} entry?`, 'They give no app anything, so no app loses a feature.'];
  const apps = key.consistent ? (key.acceptedBy ?? []).map(app => app.name || app.appId) : [];
  return [`Remove ${label} ${key.keyId}?`,
    apps.length
      ? `Installed apps that use this key: ${apps.join(', ')}. They lose what it gives them (${grantsText(key) || 'its grants'}) unless another key gives them the same.`
      : 'No installed app uses this key.',
    ...(note ? [note] : []), 'This cannot be undone here; to use the key again, add it again from its license file.'];
}

// A warning line for a key that needs attention soon, or null.
export function expiryWarning(key, today, warningDays = LICENCE_WARNING_DAYS) {
  if (!key.consistent) return null;
  if (key.state === 'grace') return `Expired on ${dayText(key.expires)}. Still working until ${dayText(key.graceUntil)}; renew before then.`;
  if (key.state === 'lapsed') return `Expired on ${dayText(key.expires)}; grace ended ${dayText(key.graceUntil)}.`;
  if (key.state !== 'valid' || !today) return null;
  const left = daysBetween(today, key.expires);
  return left <= warningDays ? `Expires in ${left} ${left === 1 ? 'day' : 'days'} (${dayText(key.expires)}).` : null;
}

// Seats for a site key. 0 seats means everyone in the database is covered.
export function seatSummary(key) {
  if (key.kind !== 'site' || !key.consistent) return '';
  const seats = Number(key.seats), assigned = key.assigned?.length ?? 0;
  if (seats === 0) return 'Unlimited seats: everyone is covered';
  const over = assigned - seats;
  return `${Math.min(assigned, seats)} of ${seats} ${seats === 1 ? 'seat' : 'seats'} assigned`
    + (over > 0 ? `; ${over} listed without a seat (earliest in the list keep theirs)` : '');
}

// The facts shown for one stored key. Never key text: the server does not return it.
export function keyRows(key) {
  const rows = [['Key', key.keyId ?? '(unreadable)'], ['Status', stateText(key)]];
  if (!key.consistent) { if (key.message) rows.push(['Detail', key.message]); return rows; }
  rows.push(['Licensee', key.licensee], ['Grants', grantsText(key)], ['Accepted by', acceptedText(key)]);
  // The ID of the publisher key the licence was signed with, as the licence names it; Inlay does not know whose it is.
  if (key.rootId) rows.push(['Signed by key', key.rootId]);
  if (key.kind === 'site') rows.push(['Seats', seatSummary(key)]);
  rows.push(['Valid until', dayText(key.expires)], ['Grace until', dayText(key.graceUntil)]);
  if (key.orderId) rows.push(['Order', key.orderId]);
  if (key.addedBy) rows.push(['Added', `${key.addedBy}${key.addedAt ? ', ' + dayText(key.addedAt.slice(0, 10)) : ''}`]);
  return rows;
}

// Seat list text (commas, spaces or new lines between ids) to the ordered, unique, upper-case list the server stores.
export function parseSeatList(text) {
  const seen = new Set(), out = [];
  for (const id of String(text ?? '').split(/[\s,;]+/)) {
    const user = id.trim().toUpperCase();
    if (user && !seen.has(user)) { seen.add(user); out.push(user); }
  }
  return out;
}

// Start a trial links from licence.site.read ("trials": each publisher page the installed apps declare as
// inlay.licence.trialUrl, with the apps that name it), as { url, label }. Only https addresses with no user name or
// password are offered, and the address is used exactly as declared: nothing is added to it.
export function trialLinks(trials) {
  const links = [];
  for (const trial of Array.isArray(trials) ? trials : []) {
    const text = typeof trial?.url === 'string' ? trial.url : '';
    let url;
    try { url = new URL(text); } catch { continue; }
    if (url.protocol !== 'https:' || url.username || url.password || /[\s\p{Cc}]/u.test(text)) continue;
    const apps = (Array.isArray(trial.apps) ? trial.apps : []).map(app => app?.name || app?.appId).filter(Boolean);
    links.push({ url: text, label: apps.length ? `Start a trial of ${apps.join(', ')}` : 'Start a trial' });
  }
  return links;
}

// Get renewed key (DEVELOPER-GUIDE.md, renewUrl under "Licenses for paid apps"). The renewal endpoint of a stored key: the renewUrl stored with it from
// its licence file, or else one an installed app accepting the key declares, checked as trialLinks checks addresses.
// Only paid keys (graceUntil after expires; trials have no grace) are offered. null when there is none.
export function renewUrl(key) {
  if (!key?.consistent || !key.keyId || !key.graceUntil || key.graceUntil === key.expires) return null;
  for (const candidate of [key, ...(key.acceptedBy ?? [])]) {
    const text = typeof candidate?.renewUrl === 'string' ? candidate.renewUrl : '';
    let url;
    try { url = new URL(text); } catch { continue; }
    if (url.protocol === 'https:' && !url.username && !url.password && !/[\s\p{Cc}]/u.test(text)) return text;
  }
  return null;
}

// What the screen says after Get renewed key, from licence.renew's answer (the Epicor server makes the request; see
// server/execute.cs). The first line of a renewal comes from outcomeMessage's done text. { text, error }.
export function renewalMessage(answer, url) {
  let host = typeof answer?.host === 'string' && answer.host ? answer.host : '';
  if (!host) try { host = new URL(url).host; } catch { host = 'the publisher'; }
  const paste = `get the renewed key from ${host} on another device and paste it in the box above`;
  if (answer?.status === 'renewed') return { text: `Renewed until ${dayText(answer.key?.expires)}.`, error: false };
  // The publisher's own message, shown as written (the server makes it one line of plain text).
  if (answer?.status === 'current') return { text: `${host}: ${answer.message || 'this key is already the latest one.'}`, error: false };
  if (answer?.status === 'refused') return { text: `${host}: ${answer.message}`, error: true };
  if (answer?.status === 'bad-answer')
    return { text: `${host} answered, but not with a renewed key${answer.http ? ` (HTTP ${answer.http})` : ''}. Try again later, or ${paste}.`, error: true };
  return { text: `The Epicor server could not reach ${host}. If it has no internet access, or its network blocks that site, ${paste}.`, error: true };
}

// Renew keys automatically (licence.site.read "autoRenew"): the setting's state and its last check, as lines.
export function autoRenewLines(auto) {
  const lines = [auto?.on === true
    ? `On: once a day, while someone uses Inlay, paid site keys that expire within ${LICENCE_WARNING_DAYS} days or are in grace are renewed from their publisher.`
    : 'Off: nothing is sent unless you press Get renewed key.'];
  const check = auto?.lastCheck;
  if (!check?.day) return [...lines, 'No automatic check yet.'];
  const results = Array.isArray(check.results) ? check.results : [];
  if (check.running && !results.length) return [...lines, `Last check ${dayText(check.day)}: did not finish.`];
  if (!results.length) return [...lines, `Last check ${dayText(check.day)}: no key was due.`];
  return [...lines, `Last check ${dayText(check.day)}:`, ...results.map(line => `${line.keyId ?? '?'}: ${autoRenewResult(line)}`)];
}
function autoRenewResult(line) {
  if (line.status === 'renewed') return `renewed until ${dayText(line.expires)}`;
  if (line.status === 'current') return line.message || 'already the latest key';
  if (line.status === 'refused' || line.status === 'failed') return line.message || 'refused';
  if (line.status === 'unreachable') return `could not reach ${line.host ?? 'the publisher'}`;
  if (line.status === 'no-address') return 'no renewal address';
  return `unexpected answer${line.http ? ` (HTTP ${line.http})` : ''}`;
}

// The site identity file an administrator sends to the publisher (contract inlay-site-identity/1).
export const identityFileText = read => JSON.stringify(read.identity, null, 2) + '\n';

// A licence file chosen by the user: simia-licence-file/1 JSON. Refuses anything else before it reaches the server.
export function readLicenceFile(text) {
  let file;
  try { file = JSON.parse(String(text).replace(/^﻿/, '')); } catch { throw Error('This file is not a license file (it is not JSON).'); }
  if (file?.contract !== 'simia-licence-file/1' || typeof file.key !== 'string') throw Error('This file is not a license file (simia-licence-file/1).');
  return file;
}

// The text an admin confirms before a Restore: when the list was recorded, by whom and by which change, and every key
// it would put back with its seats. Never key text.
// The record is not authenticated, so every value is shown as plain one-line text: control and format characters
// (line breaks, U+2028 and U+2029, bidirectional marks and overrides) become spaces. Applications shows it in a box
// that scrolls (web/licence-panel.mjs), so long text cannot push the key list out of view; nothing is cut short.
const plain = value => String(value ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
export function restoreSummary(snapshot) {
  const keys = (snapshot?.keys ?? []).map(key =>
    `- ${plain(key.keyId ?? '(unreadable)')}: ${plain(key.licensee)}, ${(key.entitlements ?? []).map(plain).join(', ')}, expires ${dayText(plain(key.expires ?? '?'))}`
    + (key.kind === 'site'
      ? `, seats ${Number(key.seats) > 0 ? `${plain(key.seats)}: ${(key.assigned ?? []).map(plain).join(', ') || 'none assigned'}` : 'unlimited'}`
      : ''));
  return [
    `Restore the site key list recorded ${plain(snapshot?.at ?? 'at an unknown time')} by ${plain(snapshot?.user ?? 'an unknown user')} (${plain(snapshot?.operation ?? 'unknown change')})?`,
    keys.length ? `It holds ${keys.length} key${keys.length === 1 ? '' : 's'}:` : 'It holds no keys.', ...keys,
    'The current list is replaced. The restore is recorded as your change.'].join('\n');
}

// What the screen says after a site change (server/execute.cs licenceSiteCommit): the change itself, then an audit
// record that could not be written, never hidden and never contradicting it. { text, error }.
export function outcomeMessage(result, done = 'Saved.') {
  const parts = [done];
  const audit = result?.audit ?? (result?.audited === false ? 'failed' : result?.audited === true ? 'recorded' : null);
  if (audit === 'failed') parts.push('Its audit record could not be written, so Restore cannot return to this change.');
  if (audit === 'unknown') parts.push('Its audit record may not have been written, so Restore may not return to this change.');
  return { text: parts.join(' '), error: parts.length > 1 };
}

// Pasted text: a whole licence file, or a key typed or copied on its own (SL1-…, any spacing, hyphens or case;
// the server stores it canonical). Answers the operation payload. A key on its own carries no issuer certificate,
// so a key signed through one must be added from its file.
export function readPastedLicence(text) {
  const trimmed = String(text ?? '').replace(/^﻿/, '').trim();
  if (!trimmed) throw Error('Paste a license key or the contents of a license file.');
  if (trimmed.startsWith('{')) return { file: readLicenceFile(trimmed) };
  if (!/^sl1-/i.test(trimmed)) throw Error('This is not a license key: keys start with SL1-.');
  return { key: trimmed };
}
