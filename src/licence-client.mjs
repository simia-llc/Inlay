// inlay.licence: what the host offers an app about licences.
// - get(): Inlay's answer (contract inlay/licence/1), verified on the server against the roots the app declares. For
//   display and the transition only: has() from get() is informational, never a paid app's gate.
// - keys(): the stored key texts (contract inlay/licence-keys/1) that the app verifies itself with the bundled module
//   src/licence-check.mjs. The host never supplies a verdict or a verifier: verification runs in vendor code.
// get() never rejects: anything that stops the check resolves as Free with error set.
// has(name) is built from the entitlements list, so has() and the list always agree: has(name) is true exactly when
// the list holds that name with state valid or grace, and the list holds nothing else.
// A result with an error never holds a grant, and an answer that is missing, not an object, or names another contract
// version is an explicit error, never a silent Free or a grant.
import { LICENCE_RESULT_CONTRACT } from './licence-contract.mjs';

export const LICENCE_CONTRACT = LICENCE_RESULT_CONTRACT;
const LICENCE_KEYS_CONTRACT = 'inlay/licence-keys/1';
const COUNTING = new Set(['valid', 'grace']);
const NO_GRANT_MODES = new Set(['free', 'no-seat', 'lapsed']);

const errorOf = (code, message) => Object.freeze({ code, message });

function answerError(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return errorOf('LICENCE_MALFORMED', 'The license check returned no usable answer.');
  if (raw.contract !== LICENCE_CONTRACT)
    return errorOf(
      'LICENCE_CONTRACT',
      `The license check answered with contract ${typeof raw.contract === 'string' ? raw.contract : 'none'}; this app reads ${LICENCE_CONTRACT}.`
    );
  if (raw.error != null) return typeof raw.error === 'object'
    ? errorOf(String(raw.error.code ?? 'LICENCE_UNAVAILABLE'), String(raw.error.message ?? ''))
    : errorOf('LICENCE_UNAVAILABLE', String(raw.error));
  if (!Array.isArray(raw.entitlements)) return errorOf('LICENCE_MALFORMED', 'The license check returned no entitlement list.');
  return null;
}

export function licenceResult(raw, appId) {
  const error = answerError(raw);
  const entitlements = (error ? [] : raw.entitlements)
    .filter(item => item && typeof item.name === 'string' && COUNTING.has(item.state))
    .map(({ name, source, licensee, keyId, expires, graceUntil, state }) => Object.freeze({ name, source, licensee, keyId, expires, graceUntil, state }));
  const granted = new Set(entitlements.map(item => item.name));
  // The mode follows the list: a grant means pro (any site key) or partner; no grant means free, no-seat or lapsed.
  const mode = entitlements.length ? (entitlements.some(item => item.source === 'site') ? 'pro' : 'partner')
    : !error && NO_GRANT_MODES.has(raw.mode) ? raw.mode : 'free';
  return Object.freeze({ contract: LICENCE_CONTRACT, appId, mode, entitlements: Object.freeze(entitlements), error, has: name => granted.has(name) });
}

export const licenceFallback = (appId, error) => licenceResult({ contract: LICENCE_CONTRACT, mode: 'free', entitlements: [],
  error: { code: error?.code ?? 'LICENCE_UNAVAILABLE', message: error?.message ?? 'The license check could not be asked.' } }, appId);

// call() asks the server (Execute licence.status) for the calling app; callKeys() asks for the stored key texts
// (Execute licence.keys). Each answer is kept for the life of the app's screen; { refresh: true } asks again, and an
// app does so when its own server code refuses a Pro action as not entitled. An answer with an
// error is not kept, so the next call asks again. keys() never rejects: a failure is an answer with error set.
export function createLicenceClient({ call, callKeys, appId }) {
  const cachedAsk = produce => {
    let cached;
    return ({ refresh = false } = {}) => {
      if (!refresh && cached) return cached;
      const pending = (async () => {
        await undefined; // runs the rest after `pending` and `cached` are set, even if the call throws at once
        const result = await produce();
        // Only this ask's own failure clears the cache; an older ask that fails late never clears a newer one.
        if (result.error && cached === pending) cached = undefined;
        return result;
      })();
      cached = pending;
      return pending;
    };
  };
  const get = cachedAsk(async () => { try { return licenceResult(await call(), appId); } catch (error) { return licenceFallback(appId, error); } });
  const keys = cachedAsk(async () => {
    try {
      const answer = await callKeys();
      return answer && typeof answer === 'object' ? answer : {
        contract: LICENCE_KEYS_CONTRACT,
        error: { code: 'LICENCE_MALFORMED', message: 'The license keys answer is not usable.' }
      };
    }
    catch (error) {
      return {
        contract: LICENCE_KEYS_CONTRACT,
        error: { code: error?.code ?? 'LICENCE_UNAVAILABLE', message: error?.message ?? 'The license keys could not be asked.' }
      };
    }
  });
  return Object.freeze({
    get,
      keys: options => callKeys
        ? keys(options)
        : Promise.resolve({
          contract: LICENCE_KEYS_CONTRACT,
            error: { code: 'LICENCE_UNAVAILABLE', message: 'This Inlay cannot hand out license keys.' }
        })
  });
}
