// Build guard: shipped packages must not carry the user names of the people or accounts that built them.
// Native exports record who wrote a query, library or row (AuthorID, LastUpdatedBy, Owner and similar), and those
// fields sit inside compressed archives (an app ZIP holds .baq archives), where a plain text scan cannot see them.
// This guard opens every ZIP, including ZIPs inside ZIPs, and checks:
// - every user field: its value must be empty or one of the allowed values (the build's chosen owner, and
//   "manager", the neutral author found in stock Epicor exports);
// - optional extra terms given by the caller ({ id, regex }).
// The field rule needs no list of names: any user ID other than the allowed ones is refused. Findings name the file
// and the rule only, never the value.
import { readOfflineZip } from '../runtime/scripts/offline-zip.mjs';

// Fields in native exports that hold a user ID. XML elements (BAQ datasets) and JSON keys (Function libraries,
// manifests) in any case.
export const USER_FIELDS = ['AuthorID', 'LastUpdatedBy', 'CreatedBy', 'ChangedBy', 'UpdatedBy', 'EntryPerson', 'DcdUserID', 'UserID', 'Owner', 'SysRevBy'];
export const NEUTRAL_USERS = ['manager'];
const names = USER_FIELDS.join('|');
const XML_FIELD = new RegExp(`<(${names})>([^<]*)</\\1>`, 'gi');
const JSON_FIELD = new RegExp(`"(${names})"\\s*:\\s*"([^"]*)"`, 'gi');
const isZip = bytes => bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

// { name: bytes } -> { name or name!entry: bytes }, ZIPs opened recursively. A ZIP also stays in the list as itself.
export async function expandArchives(files) {
  const out = {};
  const visit = async (name, bytes) => {
    const data = Buffer.from(bytes);
    out[name] = data;
    if (!isZip(data)) return;
    for (const [entry, inner] of await readOfflineZip(data)) await visit(`${name}!${entry}`, inner);
  };
  for (const [name, bytes] of Object.entries(files)) await visit(name, bytes);
  return out;
}

export function identityFindings(name, bytes, { allowedUsers = [], terms = [] } = {}) {
  const text = Buffer.from(bytes).toString('utf8');
  const allowed = new Set(['', ...NEUTRAL_USERS, ...allowedUsers].map(value => value.toLowerCase()));
  const findings = [];
  for (const pattern of [XML_FIELD, JSON_FIELD]) for (const match of text.matchAll(pattern))
    if (!allowed.has(match[2].trim().toLowerCase())) findings.push({ file: name, rule: `user-field-${match[1]}` });
  for (const term of terms) if (term.regex.test(text) || term.regex.test(name)) findings.push({ file: name, rule: term.id });
  return [...new Map(findings.map(f => [`${f.file}\n${f.rule}`, f])).values()];
}

// files: { name: bytes }. Throws when any file, or any entry of a ZIP among them, carries a user name.
export async function assertNoBuilderIdentities(files, options = {}) {
  const expanded = await expandArchives(files);
  const findings = Object.entries(expanded).flatMap(([name, bytes]) => identityFindings(name, bytes, options));
  if (findings.length) throw Error('Built output carries user names: ' + findings.map(f => `${f.file} (${f.rule})`).join(', '));
  return expanded;
}
