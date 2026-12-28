// The licence check a paid app bundles into its own package (developer guide, "Licences for paid apps").
//
//   import { checkLicence } from '<inlay>/src/licence-check.mjs';   // bundled at the app's build time
//   const VENDOR = { roots: [ { id, publicKey } ], deny: [] };       // the app's own copy, in its own module scope
//   const licence = await checkLicence(inlay, VENDOR, { signal });   // inlay/licence/1, has() included
//
// The app's bundled code does the verifying. Inlay supplies only the stored key texts (inlay.licence.keys()), the site
// identity, this user's seats and the day; it never supplies the verdict or the verifier. A modified Inlay can misreport
// those inputs (accepted gap). The verdict is built here with language operators, index loops and plain objects, not
// with methods of shared built-ins (Map, Set, Array.prototype, Object.freeze, crypto.subtle), so a host cannot inject an
// entitlement by patching them. A host that rewrites the page can still defeat
// any in-page check: that is circumvention under the licence agreement, and an app-owned server gate is the stronger line.
//
// Never let startup wait on this: show Free features at once and switch on Pro when the result arrives. Pass an
// AbortSignal to stop waiting; the check then answers Free with LICENCE_CANCELLED.
import { verifyLicence, licenceState, trustProblems } from './licence-verify.mjs';
import { dayToDate } from './licence-format.mjs';
import { LICENCE_RESULT_CONTRACT } from './licence-contract.mjs';

export const LICENCE_CONTRACT = LICENCE_RESULT_CONTRACT;
export const LICENCE_KEYS_CONTRACT = 'inlay/licence-keys/1';
const COUNTING_STATE = state => state === 'valid' || state === 'grace';

// An error's code and message, read without trusting its accessors: a throwing getter or an odd value gives the fallback.
function safeError(error, fallbackCode, fallbackMessage) {
  let code = fallbackCode, message = fallbackMessage;
  try { const value = error !== null && (typeof error === 'object' || typeof error === 'function') ? error.code : undefined; if (typeof value === 'string' && value.length > 0 && value.length <= 200) code = value; } catch { /* keep the fallback */ }
  try { const value = error !== null && (typeof error === 'object' || typeof error === 'function') ? error.message : undefined; if (typeof value === 'string') message = value.length > 500 ? value.slice(0, 500) : value; } catch { /* keep the fallback */ }
  return { code, message };
}

// The result object: a plain array of entitlements and has() over a private copy, so neither depends on shared methods.
function result(appId, mode, entitlements, error) {
  const names = [];
  for (let i = 0; i < entitlements.length; i++) names[i] = entitlements[i].name;
  const has = name => { for (let i = 0; i < names.length; i++) if (names[i] === name) return true; return false; };
  return { contract: LICENCE_CONTRACT, appId, mode, entitlements, error, has };
}
const free = (appId, code, message) => result(appId, 'free', [], { code, message });

/** The inlay/licence/1 result for a keys() answer verified against the caller's trust, by the same rules as Inlay's
 *  status: every stored copy is verified, and per key id the
 *  first copy that verifies counts (so a forged copy never displaces the real key, and copies never add seats); site
 *  keys only for this database and only when this user is seated; site before Partner, then the latest expiry.
 *  Never throws for licence reasons. */
export async function licenceFromKeys(answer, trust, appId, signal) {
  // Stops between keys when the caller cancels. Reading the signal can throw; that counts as cancelled.
  const stopped = () => { try { return !!(signal && signal.aborted); } catch { return true; } };
  try {
    if (answer === null || typeof answer !== 'object') return free(appId, 'LICENCE_MALFORMED', 'The license keys answer is not usable.');
    if (answer.contract !== LICENCE_KEYS_CONTRACT) return free(appId, 'LICENCE_CONTRACT', `The license keys answer is not ${LICENCE_KEYS_CONTRACT}.`);
    if (answer.error != null) { const e = safeError(answer.error, 'LICENCE_UNAVAILABLE', 'The license keys could not be read.'); return free(appId, e.code, e.message); }
    const problems = trustProblems(trust);
    if (problems.length) { let text = ''; for (let i = 0; i < problems.length; i++) text += (i ? ' ' : '') + problems[i]; return free(appId, 'LICENCE_TRUST', text); }
    const today = answer.today, site = answer.site, partner = answer.partner, declared = answer.declared;
    // Real arrays only: an array-like object can claim any length (e.g. 1e12) and hold the thread.
    // A real array's length is bounded by what was actually received.
    const isList = v => Array.isArray(v);
    if (typeof today !== 'number' || today !== (today | 0) || !isList(site) || !isList(partner) || !isList(declared)) return free(appId, 'LICENCE_MALFORMED', 'The license keys answer has no day, declared names or key lists.');
    const wanted = name => { for (let i = 0; i < declared.length; i++) if (declared[i] === name) return true; return false; };
    const seen = [];
    const wasSeen = id => { for (let i = 0; i < seen.length; i++) if (seen[i] === id) return true; return false; };
    const best = []; // { name, source, licensee, keyId, expires, graceUntil, state, day }
    let noSeat = false, lapsed = false;
    const offer = (licence, source, state) => {
      for (let n = 0; n < licence.entitlements.length; n++) {
        const name = licence.entitlements[n];
        if (!wanted(name)) continue;
        let at = -1;
        for (let i = 0; i < best.length; i++) if (best[i].name === name) { at = i; break; }
        if (at >= 0) { const have = best[at]; if ((have.source === 'site' && source !== 'site') || (have.source === source && have.day >= licence.expires)) continue; }
        const entry = { name, source, licensee: licence.licensee, keyId: licence.keyId, expires: dayToDate(licence.expires), graceUntil: dayToDate(licence.expires + licence.graceDays), state, day: licence.expires };
        if (at >= 0) best[at] = entry; else best[best.length] = entry;
      }
    };
    const lists = [[site, 'site'], [partner, 'partner']];
    for (let l = 0; l < 2; l++) {
      const list = lists[l][0], kind = lists[l][1];
      for (let i = 0; i < list.length; i++) {
        if (stopped()) return free(appId, 'LICENCE_CANCELLED', 'The license check was stopped before it finished.');
        const item = list[i];
        if (!item || typeof item.key !== 'string') continue;
        const verdict = await verifyLicence(item.key, typeof item.issuer === 'string' ? item.issuer : null, trust);
        if (verdict.ok !== true || verdict.licence.kind !== kind || wasSeen(verdict.licence.keyId)) continue;
        seen[seen.length] = verdict.licence.keyId;
        const licence = verdict.licence;
        let listsWanted = false;
        for (let n = 0; n < licence.entitlements.length; n++) if (wanted(licence.entitlements[n])) { listsWanted = true; break; }
        if (!listsWanted) continue;
        const state = licenceState(licence, today, answer.siteId);
        if (state === 'wrong-site') continue;
        if (state === 'lapsed') { lapsed = true; continue; }
        if (kind === 'site' && item.seated !== true) { noSeat = true; continue; }
        offer(licence, kind, state);
      }
    }
    // Sorted by name with a plain insertion sort, then stripped of the internal day.
    for (let i = 1; i < best.length; i++) { const entry = best[i]; let j = i - 1; while (j >= 0 && best[j].name > entry.name) { best[j + 1] = best[j]; j--; } best[j + 1] = entry; }
    const entitlements = [];
    let anySite = false;
    for (let i = 0; i < best.length; i++) { const b = best[i]; if (!COUNTING_STATE(b.state)) continue; if (b.source === 'site') anySite = true; entitlements[entitlements.length] = { name: b.name, source: b.source, licensee: b.licensee, keyId: b.keyId, expires: b.expires, graceUntil: b.graceUntil, state: b.state }; }
    const mode = anySite ? 'pro' : entitlements.length ? 'partner' : noSeat ? 'no-seat' : lapsed ? 'lapsed' : 'free';
    return result(appId, mode, entitlements, null);
  } catch (error) {
    const e = safeError(error, 'LICENCE_UNAVAILABLE', 'The license check could not complete.');
    return free(appId, e.code, e.message);
  }
}

/** Asks Inlay for the stored key texts after inlay.ready(), then verifies them here with the app's own trust.
 *  Never rejects, and never waits past an aborted signal: anything that stops the check is Free with an error.
 *  An Inlay without keys() is Free. */
export function checkLicence(inlay, trust = {}, options) {
  let appId = null, refresh = false, signal;
  // Options are read inside protection: a throwing getter resolves Free instead of escaping.
  try { refresh = !!(options && options.refresh); signal = options ? options.signal : undefined; }
  catch { return Promise.resolve(free(appId, 'LICENCE_UNAVAILABLE', 'The license check options could not be read.')); }
  const run = (async () => {
    try {
      const keys = inlay && inlay.licence ? inlay.licence.keys : undefined;
      if (typeof keys !== 'function') return free(appId, 'LICENCE_UNAVAILABLE', 'This Inlay cannot hand out license keys.');
      if (typeof inlay.ready === 'function') await inlay.ready();
      const answer = await keys.call(inlay.licence, { refresh });
      try { appId = answer && typeof answer.appId === 'string' ? answer.appId : null; } catch { appId = null; }
      return await licenceFromKeys(answer, trust, appId, signal);
    } catch (error) {
      const e = safeError(error, 'LICENCE_UNAVAILABLE', 'The license check could not complete.');
      return free(appId, e.code, e.message);
    }
  })();
  if (!signal) return run;
  return new Promise(resolve => {
    const cancelled = () => resolve(free(appId, 'LICENCE_CANCELLED', 'The license check was stopped before it finished.'));
    try { if (signal.aborted) return cancelled(); signal.addEventListener('abort', cancelled, { once: true }); } catch { /* an unusable signal is ignored */ }
    run.then(resolve, () => resolve(free(appId, 'LICENCE_UNAVAILABLE', 'The license check could not complete.')));
  });
}
