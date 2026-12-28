// Licence key format simia-licence/1: text decoding and payload parsing.
// Decode only. This module never decides trust: the server verifies signatures (server/licence-verify.cs).
// Applications uses it to preview a key before upload; tests use it to cross-check the server parser.

export const LICENCE_FILE_CONTRACT = 'simia-licence-file/1';
export const LICENCE_TEXT_PREFIX = 'SL1-';
export const SIGNATURE_BYTES = 64;
export const KINDS = Object.freeze({ 1: 'site', 2: 'partner', 3: 'issuer' });

const ID = /^[A-Za-z0-9._-]+$/;
const ENTITLEMENT = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;
const SITE_ID = /^[0-9a-f]{64}$/;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const SKIPPED = new Set([' ', '-', '\t', '\r', '\n']);
const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export class LicenceFormatError extends Error {
  constructor(message) { super(message); this.name = 'LicenceFormatError'; this.code = 'LICENCE_MALFORMED'; }
}
const fail = message => { throw new LicenceFormatError(message); };

/** Text form to bytes (payload followed by the 64-byte signature): ASCII space, tab, CR and LF
 *  around the key are ignored; SL1- in any ASCII case; after it those four and hyphens are ignored, ASCII a-z read as A-Z,
 *  0 as O and 1 as I. Nothing else is folded. Base32 must be canonical. */
export function decodeLicenceText(text) {
  if (typeof text !== 'string') fail('A license key is text.');
  const trimmed = text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');
  if (!/^[Ss][Ll]1-/.test(trimmed)) fail('A license key starts with SL1-.');
  const out = [];
  let acc = 0, bits = 0;
  for (const raw of trimmed.slice(4)) {
    if (SKIPPED.has(raw)) continue;
    let ch = raw >= 'a' && raw <= 'z' ? String.fromCharCode(raw.charCodeAt(0) - 32) : raw;
    if (ch === '0') ch = 'O'; else if (ch === '1') ch = 'I';
    const value = ch.length === 1 ? ALPHABET.indexOf(ch) : -1;
    if (value < 0) fail('The license key has a character that is not base32.');
    acc = (acc << 5) | value; bits += 5;
    if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 0xff); acc &= (1 << bits) - 1; }
  }
  if (bits >= 5 || acc !== 0) fail('The license key ends with stray bits.');
  return Uint8Array.from(out);
}

/** Bytes to the text form, in groups of five for display. */
export function encodeLicenceText(bytes, { grouped = false } = {}) {
  let acc = 0, bits = 0, body = '';
  for (const byte of bytes) {
    acc = (acc << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; body += ALPHABET[(acc >> bits) & 31]; }
    acc &= (1 << bits) - 1;
  }
  if (bits > 0) body += ALPHABET[(acc << (5 - bits)) & 31];
  return LICENCE_TEXT_PREFIX + (grouped ? body.match(/.{1,5}/g)?.join('-') ?? '' : body);
}

/** Parses one payload (without its signature). Every payload rule is enforced; nothing is guessed. */
export function parseLicencePayload(payload) {
  let at = 0;
  const take = n => { if (n < 0 || payload.length - at < n) fail('The license key is cut short.'); const part = payload.subarray(at, at + n); at += n; return part; };
  const u8 = () => take(1)[0];
  const u16 = () => { const b = take(2); return (b[0] << 8) | b[1]; };
  const varint = () => {
    let value = 0n, shift = 0n;
    for (;;) {
      const b = u8();
      if (shift === 63n && (b & 0xfe) !== 0) fail('A number in the license key is too large.');
      value |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) { if (b === 0 && shift > 0n) fail('A number in the license key is not in shortest form.'); return value; }
      shift += 7n;
    }
  };
  const str = () => {
    const length = varint();
    if (length > BigInt(payload.length)) fail('The license key is cut short.');
    let text;
    try { text = strictUtf8.decode(take(Number(length))); } catch { fail('The license key has text that is not UTF-8.'); }
    if (/[\u0000-\u001f\u007f-\u009f]/.test(text)) fail('The license key has a control character.');
    return text;
  };
  const id = () => { const value = str(); if (!ID.test(value)) fail('A license id is empty or has a character it may not have.'); return value; };

  const format = u8();
  if (format !== 1) fail('This license key format is not supported.');
  const kindNumber = u8();
  const kind = KINDS[kindNumber];
  if (!kind) fail('This kind of license key is not supported.');
  const signerKeyId = id(), keyId = id(), issued = u16(), expires = u16();
  if (expires < issued) fail('The license key expires before it is issued.');
  const result = { format, kind, signerKeyId, keyId, issued, expires };
  if (kind === 'issuer') {
    const allowedKinds = u8();
    if (allowedKinds === 0 || (allowedKinds & ~3) !== 0) fail('The issuing certificate allows no valid kind.');
    Object.assign(result, { allowedKinds, maxTermDays: u16(), maxGraceDays: u16(), publicKey: Uint8Array.from(take(64)) });
  } else {
    const orderId = str();
    if (orderId !== '' && !ID.test(orderId)) fail('The order id has a character it may not have.');
    const licensee = str();
    if (licensee === '') fail('The license names no licensee.');
    const siteId = str();
    if (kind === 'site' ? !SITE_ID.test(siteId) : siteId !== '') fail(kind === 'site' ? 'The site key has no valid site identity.' : 'A partner key names no site.');
    const seats = varint();
    if (kind === 'partner' && seats !== 0n) fail('A partner key has no seats.');
    const graceDays = u16();
    const count = varint();
    if (count < 1n) fail('The license grants no entitlement.');
    const entitlements = [];
    for (let n = 0n; n < count; n++) {
      const name = str();
      if (!ENTITLEMENT.test(name)) fail('An entitlement name is not valid.');
      if (entitlements.length && !(entitlements.at(-1) < name)) fail('Entitlements are not sorted, or one is repeated.');
      entitlements.push(name);
    }
    Object.assign(result, { orderId, licensee, siteId, seats: seats <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(seats) : seats, graceDays, entitlements });
  }
  if (at !== payload.length) fail('The license key has bytes after its last field.');
  return result;
}

/** Splits key bytes into payload and signature and parses the payload. */
export function readLicenceKey(text) {
  const bytes = decodeLicenceText(text);
  if (bytes.length <= SIGNATURE_BYTES) fail('The license key is cut short.');
  const payload = bytes.subarray(0, bytes.length - SIGNATURE_BYTES);
  return { ...parseLicencePayload(payload), payload, signature: bytes.subarray(bytes.length - SIGNATURE_BYTES) };
}

/** Reads a licence file's JSON text. */
export function readLicenceFile(text) {
  let file;
  try { file = JSON.parse(text); } catch { fail('The license file is not JSON.'); }
  if (file?.contract !== LICENCE_FILE_CONTRACT || typeof file.key !== 'string' || (file.issuer !== undefined && typeof file.issuer !== 'string')) fail('This is not a license file.');
  return { key: readLicenceKey(file.key), issuer: file.issuer === undefined ? null : readLicenceKey(file.issuer), keyText: file.key, issuerText: file.issuer ?? null };
}

/** Days since 1970-01-01 UTC as yyyy-mm-dd. */
export const dayToDate = day => new Date(day * 86400000).toISOString().slice(0, 10);
