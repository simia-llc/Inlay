// Licence verification, contract simia-licence/1, in JavaScript. The same rules as server/licence-verify.cs,
// checked against the same shared test vectors.
//
// Inlay decides no trust of its own. The caller passes the trust it accepts: an app passes its vendor's roots from its
// own code, so the decision is the app's, not Inlay's.
//
//   trust = { roots: [ { id, publicKey } ], deny: [ keyOrCertificateId, … ] }
//   publicKey is canonical padded base64 of the P-256 point X || Y (64 bytes, no 0x04 prefix; see rootKeyBytes).
//
// ECDSA P-256 with SHA-256 in plain JavaScript (src/licence-p256.mjs), not WebCrypto: crypto.subtle is a property of
// the shared page and a host can replace it. The signature is IEEE P1363 (r || s) with no low-s
// rule, like .NET. The root lookup, deny list and signature check use only operators and index loops, never methods
// on shared built-ins, so a host cannot hand the check a different root by patching Array.prototype. Parsing the key
// text still uses ordinary built-ins; a host that rewrites the page can defeat any in-page check.
import { readLicenceKey, LicenceFormatError } from './licence-format.mjs';
import { p256Verify, rootKeyBytes } from './licence-p256.mjs';

// "simia-licence/1" then a zero byte, as bytes.
const SIGNED_PREFIX = [115, 105, 109, 105, 97, 45, 108, 105, 99, 101, 110, 99, 101, 47, 49, 0];
const refuse = (reason, message) => ({ ok: false, reason, message });
// Real arrays only, so a list's length is its real size: an array-like can claim any length.
const isList = value => Array.isArray(value);
const isId = text => { if (typeof text !== 'string' || text.length === 0) return false; for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (!((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 46 || c === 95 || c === 45)) return false; } return true; };

/** Checks a trust document's shape; answers a list of problems (empty when usable). A trust with no roots is a
 *  problem: it would verify nothing, and the app should see that as a configuration error, not as plain Free. */
export function trustProblems(trust) {
  const problems = [];
  if (!trust || typeof trust !== 'object') return ['The trust is not an object.'];
  if (!isList(trust.roots)) problems[problems.length] = 'The trust has no roots list.';
  else if (trust.roots.length === 0) problems[problems.length] = 'The trust lists no roots, so no key can verify.';
  else {
    for (let i = 0; i < trust.roots.length; i++) {
      const root = trust.roots[i];
      if (!root || !isId(root.id)) { problems[problems.length] = 'A root has no valid id.'; continue; }
      for (let j = 0; j < i; j++) if (trust.roots[j] && trust.roots[j].id === root.id) problems[problems.length] = `Root ${root.id} is listed twice.`;
      if (rootKeyBytes(root.publicKey) === null) problems[problems.length] = `Root ${root.id} has no public key in canonical padded base64 of 64 bytes.`;
    }
  }
  if (trust.deny !== undefined) {
    if (!isList(trust.deny)) problems[problems.length] = 'The deny list is not a list of ids.';
    else for (let i = 0; i < trust.deny.length; i++) if (typeof trust.deny[i] !== 'string') { problems[problems.length] = 'The deny list is not a list of ids.'; break; }
  }
  return problems;
}

/** ECDSA P-256 / SHA-256 over "simia-licence/1\0" + payload. Any key or signature that cannot be used is false, never an error. */
export async function ecdsaVerify(publicKey, payload, signature) {
  if (!publicKey || publicKey.length !== 64 || !signature || signature.length !== 64 || !payload) return false;
  const signed = [];
  for (let i = 0; i < SIGNED_PREFIX.length; i++) signed[i] = SIGNED_PREFIX[i];
  for (let i = 0; i < payload.length; i++) signed[SIGNED_PREFIX.length + i] = payload[i];
  try { return p256Verify(publicKey, signed, signature); } catch { return false; }
}

/** Verifies a licence key (text form), with its issuing certificate when it has one, against the caller's trust.
 *  Answers { ok: true, licence, signer: 'root' | 'issuer', issuerKeyId } or { ok: false, reason, message }.
 *  Reasons: MALFORMED, UNTRUSTED, BAD_SIGNATURE, DENIED, CHAIN (the same as server/licence-verify.cs). */
export async function verifyLicence(keyText, issuerText, trust) {
  // Index loops over the caller's own lists: no Array.prototype method a host could have replaced.
  const roots = trust && isList(trust.roots) ? trust.roots : [];
  const deny = trust && isList(trust.deny) ? trust.deny : [];
  const rootOf = id => { for (let i = 0; i < roots.length; i++) { const root = roots[i]; if (root && root.id === id) return root; } return null; };
  const rootKey = root => rootKeyBytes(root.publicKey);
  const denied = id => { for (let i = 0; i < deny.length; i++) if (deny[i] === id) return true; return false; };
  let key;
  try { key = readLicenceKey(keyText); } catch (error) { if (error instanceof LicenceFormatError) return refuse('MALFORMED', error.message); throw error; }
  if (key.kind === 'issuer') return refuse('MALFORMED', 'An issuing certificate is not a license.');
  const { payload, signature, ...licence } = key;
  if (denied(key.keyId)) return refuse('DENIED', 'This license key has been withdrawn.');
  const direct = rootOf(key.signerKeyId);
  if (direct) {
    if (!await ecdsaVerify(rootKey(direct), payload, signature)) return refuse('BAD_SIGNATURE', "The license key's signature does not match.");
    return Object.freeze({ ok: true, licence: Object.freeze(licence), signer: 'root', issuerKeyId: null });
  }
  if (typeof issuerText !== 'string' || !issuerText.trim()) return refuse('UNTRUSTED', 'The license key was signed by a key this app does not trust.');
  let cert;
  try { cert = readLicenceKey(issuerText); } catch (error) { if (error instanceof LicenceFormatError) return refuse('MALFORMED', `Issuing certificate: ${error.message}`); throw error; }
  if (cert.kind !== 'issuer') return refuse('CHAIN', 'The issuer is not an issuing certificate.');
  if (denied(cert.keyId)) return refuse('DENIED', 'The issuing certificate has been withdrawn.');
  if (rootOf(cert.keyId)) return refuse('CHAIN', "An issuing certificate may not use a root key's id.");
  const certRoot = rootOf(cert.signerKeyId);
  if (!certRoot) return refuse('CHAIN', 'The issuing certificate was not signed by a trusted root.');
  if (!await ecdsaVerify(rootKey(certRoot), cert.payload, cert.signature)) return refuse('BAD_SIGNATURE', "The issuing certificate's signature does not match.");
  if (key.signerKeyId !== cert.keyId) return refuse('CHAIN', 'The license key was not signed by this issuing certificate.');
  return chainChecks(key, cert, payload, signature, licence);
}

// The certificate-to-licence half of the chain, shared with selfConsistency (which has no roots to check the certificate against).
async function chainChecks(key, cert, payload, signature, licence) {
  if (!await ecdsaVerify(cert.publicKey, payload, signature)) return refuse('BAD_SIGNATURE', "The license key's signature does not match.");
  const kindBit = key.kind === 'site' ? 1 : 2;
  if ((cert.allowedKinds & kindBit) === 0) return refuse('CHAIN', 'The issuing certificate may not sign this kind of license.');
  if (key.issued < cert.issued || key.issued > cert.expires) return refuse('CHAIN', "The license key was issued outside its certificate's dates.");
  if (key.expires - key.issued > cert.maxTermDays) return refuse('CHAIN', 'The license key runs longer than its certificate allows.');
  if (key.graceDays > cert.maxGraceDays) return refuse('CHAIN', "The license key's grace runs longer than its certificate allows.");
  return Object.freeze({ ok: true, licence: Object.freeze(licence), signer: 'issuer', issuerKeyId: cert.keyId });
}

/** Without any roots: is the key well-formed, and, when it comes with an issuing certificate, is the chain from the
 *  certificate to the key consistent? Answers the root id the key depends on (rootId), so a screen can show it.
 *  This is not trust: anyone can make a self-consistent key. */
export async function selfConsistency(keyText, issuerText) {
  let key;
  try { key = readLicenceKey(keyText); } catch (error) { if (error instanceof LicenceFormatError) return refuse('MALFORMED', error.message); throw error; }
  if (key.kind === 'issuer') return refuse('MALFORMED', 'An issuing certificate is not a license.');
  const { payload, signature, ...licence } = key;
  // A certificate that cannot be read, or that did not sign the key, is ignored, as verifyLicence never reads it for a
  // root-signed key; so every key that verifies for some trust is self-consistent.
  const asRoot = Object.freeze({ ok: true, licence: Object.freeze(licence), signer: 'root', issuerKeyId: null, rootId: key.signerKeyId });
  if (typeof issuerText !== 'string' || !issuerText.trim()) return asRoot;
  let cert;
  try { cert = readLicenceKey(issuerText); } catch (error) { if (error instanceof LicenceFormatError) return asRoot; throw error; }
  if (key.signerKeyId !== cert.keyId) return asRoot;
  if (cert.kind !== 'issuer') return refuse('CHAIN', 'The issuer is not an issuing certificate.');
  const checked = await chainChecks(key, cert, payload, signature, licence);
  return checked.ok ? Object.freeze({ ...checked, rootId: cert.signerKeyId }) : checked;
}

/** Whole UTC days since 1970-01-01. */
export const licenceToday = (now = new Date()) => Math.floor(now.getTime() / 86400000);

/** A verified licence's state on a day: wrong-site, valid, grace or lapsed. */
export function licenceState(licence, day, siteId) {
  if (licence.kind === 'site' && licence.siteId !== siteId) return 'wrong-site';
  if (day <= licence.expires) return 'valid';
  if (day <= licence.expires + licence.graceDays) return 'grace';
  return 'lapsed';
}
