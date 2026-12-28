// Host entry templates: the App Studio shell that opens an Inlay app full-page
// from its own Kinetic menu. Packages either request Inlay's active template by
// contract (no template file, no digest) or carry an exact copy and name its
// digest. The digest is the same content fingerprint the server computes in
// server/native-apps.cs: SHA-256 of the canonical JSON (sorted keys) of the
// parsed sections. Runs in Node and in the browser (Applications validates
// packages before upload), so it uses WebCrypto.
import { sha256 } from '../runtime/src/providers/package-integrity.mjs';

export const HOST_ENTRY_CONTRACT = 'inlay/native-editor-entry/1';
export const HOST_ENTRY_SECTIONS = ['layout.jsonc', 'events.jsonc', 'dataviews.jsonc', 'rules.jsonc', 'tools.jsonc', 'strings.jsonc', 'patch.jsonc'];

const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;

export function hostEntryTemplateDigest(files) {
  return sha256(new TextEncoder().encode(JSON.stringify(canonical(Object.fromEntries(Object.entries(files).map(([key, value]) => [key, JSON.parse(value)]))))));
}

// True when the declaration asks Inlay for its active template instead of
// carrying one. validateMetadata has already checked the declaration's shape.
export const requestsActiveTemplate = app => !!app.hostEntry && app.hostEntry.templateDigest === undefined;

// The template Inlay supplies at activation: registry.active, which must be a
// registered template whose bytes match its digest. Used by the host build.
export async function activeHostEntryTemplate(registry, readTemplate) {
  if (registry?.contract !== HOST_ENTRY_CONTRACT || !/^[a-f0-9]{64}$/.test(registry.active ?? ''))
    throw Error('Host entry template registry has no active template');
  const entry = registry.templates?.find(t => t.digest === registry.active);
  if (!entry || entry.selector !== 'active') throw Error('Active host entry template is not registered');
  const template = await readTemplate(entry.path);
  if (template.ViewId !== 'Ice.UIDbd.' + entry.id
    || !template.Files
    || Object.keys(template.Files).length !== HOST_ENTRY_SECTIONS.length
    || HOST_ENTRY_SECTIONS.some(k => typeof template.Files[k] !== 'string'))
    throw Error('Active host entry template has an invalid section set');
  if (await hostEntryTemplateDigest(template.Files) !== entry.digest) throw Error('Active host entry template bytes differ from its registered digest');
  return { contract: registry.contract, id: entry.id, digest: entry.digest, editorGuid: entry.editorGuid, files: template.Files };
}
