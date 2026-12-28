// Build guard: built output must not carry paths from the machine that built it.
// A bundler can name a module by its absolute path (for example through a node_modules link that points
// outside the project), which would publish the builder's drive layout and user name.
// Builders call assertNoMachinePaths on every file they write. Findings name the file and the rule only.
import { homedir, userInfo } from 'node:os';

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A folder as it can appear in built text: separators as \ or / or URL-encoded (%5C, %2F), spaces raw, as %20 or as +
// (file URLs and query strings), and the drive colon raw or as %3A. Build paths
// can contain spaces, and every encoded form must still match.
const slashes = path => path.replace(/[\\/]+$/, '').split(/[\\/]+/)
  .map(part => part.split(' ').map(word => escape(word).replace(/:/g, '(?::|%3A)')).join('(?: |%20|\\+)'))
  .join('(?:[\\\\/]|%5C|%2F)+');

// Generic absolute paths that no shipped file needs: any drive-letter path with at least two folders,
// and Unix home folders. Monaco and other vendored code contain none.
const GENERIC = [
  { rule: 'drive-path', regex: /(?<![A-Za-z0-9])[A-Za-z]:[\\/]{1,2}[A-Za-z0-9_ .$-]+[\\/]{1,2}[A-Za-z0-9_ .$-]+[\\/]/ },
  { rule: 'unix-home', regex: /(?<![A-Za-z0-9.])\/(?:Users|home)\/[A-Za-z0-9._-]+\// }
];

// The builder's own folders and account name, in any slash style and case.
export function machineNeedles({ roots = [] } = {}) {
  const needles = [];
  for (const root of [...roots, homedir()]) if (root && root.length > 3) needles.push({ rule: 'build-machine-folder', regex: new RegExp(slashes(root), 'i') });
  let user = '';
  try { user = userInfo().username ?? ''; } catch {}
  if (user.length >= 4) needles.push({ rule: 'build-machine-user', regex: new RegExp(`(?<![A-Za-z0-9])${escape(user)}(?![A-Za-z0-9])`, 'i') });
  return [...needles, ...GENERIC];
}

// Encoded forms are decoded and checked too, so a long base64 path, unpadded base64 and \u-escaped paths are found:
// - base64 and base64url runs, padded or not, from 10 characters: the shortest path any rule matches ("C:/a/b/", seven
//   bytes) encodes to 10 before padding, so no run that could hold one is skipped.
//   Decoded text is unescaped too, so a \u-escaped path inside base64 is found. A run is decoded from its start, where an
//   encoder starts, and a run that begins with a word ending in base64 letters is also tried from each of the next
//   three positions, so a payload glued to a preceding identifier still decodes on its own boundary.
// - JavaScript and JSON string escapes (\uXXXX, \u{X…}, \xXX, \/ and doubled backslashes) are unescaped.
const BASE64_MIN = 10;
const BASE64_RUN = /[A-Za-z0-9+/_-]{10,}={0,2}/g;
const unescapeJs = text => text
  .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_, hex) => String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)))
  .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  .replace(/\\\//g, '/').replace(/\\\\/g, '\\');
const decodeBase64 = run => Buffer.from(run.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('latin1');
export function machinePathFindings(name, bytes, needles) {
  const text = Buffer.isBuffer(bytes) || bytes instanceof Uint8Array ? Buffer.from(bytes).toString('latin1') : String(bytes);
  const texts = [text, unescapeJs(text)];
  for (const source of [text, texts[1]]) for (const [run] of source.matchAll(BASE64_RUN))
    for (let offset = 0; offset < 4 && run.length - offset >= BASE64_MIN; offset++) {
      const decoded = decodeBase64(run.slice(offset));
      texts.push(decoded, unescapeJs(decoded));
    }
  return needles.filter(({ regex }) => texts.some(t => regex.test(t))).map(({ rule }) => ({ file: name, rule }));
}

// files: { name: bytes|string }. Throws when any file carries a machine path.
export function assertNoMachinePaths(files, options = {}) {
  const needles = machineNeedles(options);
  const findings = Object.entries(files).flatMap(([name, bytes]) => machinePathFindings(name, bytes, needles));
  if (findings.length) throw Error('Built output carries build-machine paths: ' + findings.map(f => `${f.file} (${f.rule})`).join(', '));
}
