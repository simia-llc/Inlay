import { readOfflineZip, buildOfflineZip } from '../runtime/scripts/offline-zip.mjs';
import { sha256 } from '../runtime/src/providers/package-integrity.mjs';
import { validateIdentity, FRAMEWORK_VERSION } from '../src/contracts.mjs';
import { validatePackageContent } from '../src/package-content.mjs';
// App builders that already import this module can expand the `inlay.menu` shorthand from here.
export { expandAppMenu, APP_MENU_DEFAULTS } from '../src/menu-contract.mjs';

export function writeStoredZip(files) { return new Uint8Array(buildOfflineZip(Object.fromEntries(files), 0)); }
export async function inspectPackage(input, supplied = {}) {
  const original = new Uint8Array(input), originalHash = await sha256(original);
  const files = await readOfflineZip(original);
  let bytes = original, manifest, normalized = false;
  if (files.has('manifest.json')) {
    manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files.get('manifest.json')));
  } else {
    const { appId, revision, name = appId, entrypoint = 'index.html' } = supplied;
    validateIdentity(appId, revision);
    if (!files.has(entrypoint)) throw Error('Select an entrypoint contained in the ZIP');
    if (entrypoint !== 'index.html' && files.has('index.html')) throw Error('Entrypoint normalization would overwrite index.html');
    const html = new TextDecoder('utf-8', { fatal: true }).decode(files.get(entrypoint));
    if (!/<head(?:\s[^>]*)?>/i.test(html)) throw Error('A simple ZIP entrypoint must contain a head element');
    // No relative-URL rewriting. Simple packages must be self-contained HTML.
    if (/<(?:script|link|img|iframe|source)\b[^>]*(?:src|href)\s*=\s*["'](?!data:|https?:|#)/i.test(html))
      throw Error('Simple ZIPs need self-contained HTML; use manifest startup slots for local scripts and styles');
    files.delete(entrypoint);
    files.set('index.html', new TextEncoder().encode(html.replace(/<head(?:\s[^>]*)?>/i, '$&<!--PACKAGE_DATA-->')));
    manifest = {
      format: 2,
      protocol: 1,
      loader: 2,
      backend: 1,
      appId,
      revision,
      entrypoint: 'index.html',
      files: {},
      slots: [],
      data: [],
      inlay: { name, framework: FRAMEWORK_VERSION, dependencies: [] }
    };
    for (const [path, value] of files) manifest.files[path] = { bytes: value.length, sha256: await sha256(value) };
    files.set('manifest.json', new TextEncoder().encode(JSON.stringify(manifest)));
    bytes = writeStoredZip(files); normalized = true;
  }
  const metadata = await validatePackageContent(files, manifest, { readComponentArchive: readOfflineZip });
  const descriptor = {
    ...(manifest.kind === 'resources' ? { kind: 'resources' } : {}),
    appId: manifest.appId,
    revision: manifest.revision,
    byteLength: bytes.length,
    sha256: await sha256(bytes)
  };
  return { original, originalHash, bytes, normalized, manifest, metadata, descriptor };
}
