// ECDSA P-256 / SHA-256 signature verification in plain JavaScript, for the licence check an app bundles
// (developer guide, "Licences for paid apps").
//
// Why not WebCrypto: crypto.subtle is a property of the page's global object, and a host that shares the page can
// replace it, so a check that calls it can be told "valid" for a bad signature. This module uses only language
// operators on BigInt and Number values and its own functions: no crypto.subtle, no Math, no BigInt() calls, no
// methods on shared built-ins. A host that rewrites the page itself can still defeat any in-page check; that is
// circumvention under the licence agreement, and app-owned server gates are the stronger line.
//
// Speed: verification is two 256-bit scalar multiplications in Jacobian coordinates, a few milliseconds per key.
// Correctness is checked against shared test vectors and against WebCrypto.

// ---- SHA-256 (FIPS 180-4), on 32-bit words with operators only ----
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
const rotr = (x, n) => (x >>> n) | (x << (32 - n));

/** SHA-256 of a byte array-like (indexable numbers 0–255, with length). Returns an array of 32 bytes. */
export function sha256Bytes(bytes) {
  const length = bytes.length;
  const total = (((length + 9 + 63) / 64) | 0) * 64;
  const m = [];
  for (let i = 0; i < total; i++) m[i] = i < length ? bytes[i] & 0xff : i === length ? 0x80 : 0;
  const bitsHigh = (length / 0x20000000) | 0, bitsLow = (length << 3) >>> 0;
  m[total - 8] = (bitsHigh >>> 24) & 0xff; m[total - 7] = (bitsHigh >>> 16) & 0xff; m[total - 6] = (bitsHigh >>> 8) & 0xff; m[total - 5] = bitsHigh & 0xff;
  m[total - 4] = (bitsLow >>> 24) & 0xff; m[total - 3] = (bitsLow >>> 16) & 0xff; m[total - 2] = (bitsLow >>> 8) & 0xff; m[total - 1] = bitsLow & 0xff;
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a, h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = [];
  for (let block = 0; block < total; block += 64) {
    for (let t = 0; t < 16; t++) { const o = block + t * 4; w[t] = ((m[o] << 24) | (m[o + 1] << 16) | (m[o + 2] << 8) | m[o + 3]) | 0; }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let t = 0; t < 64; t++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[t] + w[t]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  const words = [h0, h1, h2, h3, h4, h5, h6, h7], out = [];
  for (let i = 0; i < 8; i++) { const word = words[i]; out[i * 4] = (word >>> 24) & 0xff; out[i * 4 + 1] = (word >>> 16) & 0xff; out[i * 4 + 2] = (word >>> 8) & 0xff; out[i * 4 + 3] = word & 0xff; }
  return out;
}

// ---- P-256 (NIST curve, SEC 2) ----
const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const A = P - 3n;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const GX = 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n;
const GY = 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n;

const mod = (x, m) => { const r = x % m; return r < 0n ? r + m : r; };
const powMod = (base, exp, m) => { let result = 1n, b = mod(base, m), e = exp; while (e > 0n) { if (e & 1n) result = (result * b) % m; b = (b * b) % m; e >>= 1n; } return result; };
const invMod = (x, m) => powMod(x, m - 2n, m); // m is prime

// Big-endian bytes to a BigInt, with operators only.
const toBig = (bytes, start, count) => { let v = 0n; for (let i = 0; i < count; i++) { const byte = bytes[start + i]; for (let bit = 7; bit >= 0; bit--) v = (v << 1n) | (((byte >> bit) & 1) === 1 ? 1n : 0n); } return v; };

// Jacobian points [X, Y, Z]; Z = 0n is the point at infinity.
const INF = [0n, 1n, 0n];
function double([x, y, z]) {
  if (z === 0n || y === 0n) return INF;
  const yy = (y * y) % P, s = (4n * x * yy) % P;
  const zz = (z * z) % P, mm = mod(3n * (x - zz) * (x + zz), P); // a = -3
  const x3 = mod(mm * mm - 2n * s, P);
  const y3 = mod(mm * (s - x3) - 8n * yy * yy, P);
  const z3 = (2n * y * z) % P;
  return [x3, y3, z3];
}
function add(p1, p2) {
  const [x1, y1, z1] = p1, [x2, y2, z2] = p2;
  if (z1 === 0n) return p2;
  if (z2 === 0n) return p1;
  const z1z1 = (z1 * z1) % P, z2z2 = (z2 * z2) % P;
  const u1 = (x1 * z2z2) % P, u2 = (x2 * z1z1) % P;
  const s1 = (y1 * z2 * z2z2) % P, s2 = (y2 * z1 * z1z1) % P;
  if (u1 === u2) return s1 === s2 ? double(p1) : INF;
  const h = mod(u2 - u1, P), r = mod(s2 - s1, P);
  const hh = (h * h) % P, hhh = (h * hh) % P, v = (u1 * hh) % P;
  const x3 = mod(r * r - hhh - 2n * v, P);
  const y3 = mod(r * (v - x3) - s1 * hhh, P);
  const z3 = (z1 * z2 * h) % P;
  return [x3, y3, z3];
}
function multiply(point, k) {
  let result = INF;
  for (let bit = 255n; bit >= 0n; bit--) { result = double(result); if ((k >> bit) & 1n) result = add(result, point); }
  return result;
}
const affineX = ([x, , z]) => { const zi = invMod(z, P); return (x * zi * zi) % P; };

// ---- Root public keys: one encoding rule everywhere ----
// A root's publicKey is canonical, padded base64 of exactly 64 bytes: 86 characters from A–Z a–z 0–9 + / then "==".
// No whitespace, no URL-safe alphabet, no missing padding. Manifest validation and both verifiers apply this rule.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const b64Value = ch => { for (let i = 0; i < 64; i++) if (B64[i] === ch) return i; return -1; };
/** The 64 bytes of a canonical root publicKey, or null when the text breaks the rule. */
export function rootKeyBytes(text) {
  if (typeof text !== 'string' || text.length !== 88 || text[86] !== '=' || text[87] !== '=') return null;
  const out = [];
  let acc = 0, bits = 0;
  for (let i = 0; i < 86; i++) {
    const value = b64Value(text[i]);
    if (value < 0) return null;
    acc = ((acc << 6) | value) & 0xffffff; bits += 6;
    if (bits >= 8) { bits -= 8; out[out.length] = (acc >> bits) & 0xff; }
  }
  if ((acc & ((1 << bits) - 1)) !== 0) return null; // the unused trailing bits must be zero (canonical)
  return out.length === 64 ? out : null;
}

/** True when publicKey (64 bytes: X then Y) is a point on P-256 and signature (64 bytes: r then s, IEEE P1363) is a
 *  valid ECDSA signature over SHA-256(message). Any malformed or off-curve input is false, never an error. */
export function p256Verify(publicKey, message, signature) {
  if (!publicKey || publicKey.length !== 64 || !signature || signature.length !== 64 || !message) return false;
  const qx = toBig(publicKey, 0, 32), qy = toBig(publicKey, 32, 32);
  if (qx >= P || qy >= P) return false;
  if (mod(qy * qy - (qx * qx * qx + A * qx + B), P) !== 0n) return false; // not on the curve
  const r = toBig(signature, 0, 32), s = toBig(signature, 32, 32);
  if (r <= 0n || r >= N || s <= 0n || s >= N) return false;
  const e = toBig(sha256Bytes(message), 0, 32); // a 256-bit hash for a 256-bit order: no truncation
  const w = invMod(s, N);
  const point = add(multiply([GX, GY, 1n], (e * w) % N), multiply([qx, qy, 1n], (r * w) % N));
  if (point[2] === 0n) return false;
  return affineX(point) % N === r;
}
