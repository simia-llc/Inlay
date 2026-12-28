import { validatePackageKind } from '../runtime/src/providers/resource-contract.mjs';
import { safePath, sha256 } from '../runtime/src/providers/package-integrity.mjs';
export async function verifyExtractedPackage(files, descriptor, integrity) {
  if (!(files instanceof Map) || !files.has('manifest.json')) throw Error('PACKAGE_ASSET_SET');
  const raw = files.get('manifest.json');
  if (!(raw instanceof Uint8Array)) throw Error('PACKAGE_MANIFEST_BYTES');
  if (integrity
    && (integrity.version !== 1
      || typeof integrity.scope !== 'string'
      || !integrity.scope
      || !/^[a-f0-9]{64}$/.test(integrity.manifestSha256 ?? '')
      || await sha256(raw) !== integrity.manifestSha256))
    throw Error('PACKAGE_MANIFEST_HASH');
  const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  if (![1, 2].includes(manifest.format)
    || manifest.loader !== manifest.format
    || manifest.protocol !== 1
    || manifest.backend !== 1
    || manifest.appId !== descriptor.appId
    || manifest.revision !== descriptor.revision
    || (manifest.inlay?.framework ?? 2) !== 2)
    throw Error('PACKAGE_INCOMPATIBLE');
  const declared = manifest.files;
  const kind = validatePackageKind(manifest);
  if (descriptor.kind && descriptor.kind !== kind) throw Error('PACKAGE_INCOMPATIBLE');
  if (kind === 'app' && !files.has('index.html')) throw Error('PACKAGE_ENTRYPOINT');
  if (!declared
    || typeof declared !== 'object'
    || Array.isArray(declared)
    || Object.hasOwn(declared, 'manifest.json')
    || files.size !== Object.keys(declared).length + 1)
    throw Error('PACKAGE_ASSET_SET');
  const names = new Set(['manifest.json']); let extractedBytes = raw.length;
  for (const [path, info] of Object.entries(declared)) {
    const name = path.normalize('NFC').toLowerCase(), bytes = files.get(path);
    if (!safePath(path)
      || names.has(name)
      || !(bytes instanceof Uint8Array)
      || !Number.isSafeInteger(info?.bytes)
      || info.bytes < 0
      || !/^[a-f0-9]{64}$/.test(info?.sha256 ?? ''))
      throw Error('PACKAGE_ASSET_SET');
    names.add(name);
    if (bytes.length !== info.bytes || await sha256(bytes) !== info.sha256) throw Error('PACKAGE_ASSET_HASH: ' + path);
    extractedBytes += bytes.length;
  }
  for (const path of names) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) if (names.has(parts.slice(0, i).join('/'))) throw Error('PACKAGE_ASSET_SET');
  }
  if (!Number.isSafeInteger(extractedBytes)) throw Error('PACKAGE_ACCOUNTING_UNREPRESENTABLE');
  return { files, manifest, extractedBytes };
}
