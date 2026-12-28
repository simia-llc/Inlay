import { assembleAssets } from './asset-assembly.mjs';
import { sha256, safePath } from './package-integrity.mjs';
import { validatePackageKind } from './resource-contract.mjs';

export async function verifyEntryBatch(batch, descriptor) {
  const files = new Map();
  if (!batch?.entries || typeof batch.entries !== 'object' || Array.isArray(batch.entries)) throw Error('PACKAGE_ASSET_SET');
  for (const [path, base64] of Object.entries(batch.entries)) {
    if (!safePath(path) || typeof base64 !== 'string') throw Error('PACKAGE_ASSET_SET');
    files.set(path, Uint8Array.from(atob(base64), character => character.charCodeAt(0)));
  }
  const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files.get('manifest.json')));
  const kind = validatePackageKind(manifest);
  if (descriptor.kind && descriptor.kind !== kind) throw Error('PACKAGE_INCOMPATIBLE');
  if (![1, 2].includes(manifest.format) || manifest.loader !== manifest.format || manifest.protocol !== 1 || manifest.backend !== 1 ||
      manifest.appId !== descriptor.appId || manifest.revision !== descriptor.revision) throw Error('PACKAGE_INCOMPATIBLE');
  if (files.size !== Object.keys(manifest.files ?? {}).length + 1 || Object.hasOwn(manifest.files ?? {}, 'manifest.json')) throw Error('PACKAGE_ASSET_SET');
  for (const [path, info] of Object.entries(manifest.files ?? {})) {
    const bytes = files.get(path);
    if (!bytes || bytes.length !== info.bytes || await sha256(bytes) !== info.sha256) throw Error('PACKAGE_ASSET_HASH: ' + path);
  }
  return { files, manifest };
}

// Hosted provider takes verified entries from Inlay's canonical Ferry adapter.
// It contains no ZIP decoder and preserves the synchronous PackageFiles API.
export class AcquiredPackageProvider {
  constructor({ appId, descriptor, acquire, decorate = value => value }) {
    this.appId = appId; this.descriptor = descriptor; this.acquire = acquire; this.decorate = decorate; this.timing = {};
  }
  async resolve(appId = this.appId, revision) {
    if (appId !== this.appId || revision && revision !== this.descriptor.revision) throw Error('PACKAGE_NOT_REGISTERED');
    return this.descriptor;
  }
  async read(descriptor, signal) {
    const started = performance.now();
    const context = await this.acquire(descriptor, signal);
    let cleanup, result;
    try {
      result = await context.readFiles({ appId: this.appId, revision: descriptor.revision });
      this.timing = { ...result.timing, requestMs: performance.now() - started, entries: result.files.size };
    } finally {
      // Acquisition lifetime ends before the iframe is mounted. Stale generation,
      // failed mount, navigation and resource reads cannot inherit this lease.
      cleanup = await context.close();
      this.cleanup = cleanup;
    }
    signal?.throwIfAborted();
    return { ...result, descriptor, timing: this.timing, cleanup };
  }
  async prepare({ files, manifest }, capabilities, signal) {
    signal?.throwIfAborted();
    if (validatePackageKind(manifest) !== 'app' || manifest.entrypoint !== 'index.html') throw Error('PACKAGE_INCOMPATIBLE');
    const started = performance.now();
    let html;
    if (manifest.format === 2) html = await assembleAssets(files, manifest, { decorate: (html, bootstrap) => this.decorate(html, bootstrap) });
    else {
      const required = ['index.html', 'app.js', 'app.css'];
      if (files.size !== 4 || Object.keys(manifest.files).length !== 3 || required.some(path => !files.has(path))) throw Error('PACKAGE_ASSET_SET');
      const text = path => new TextDecoder('utf-8', { fatal: true }).decode(files.get(path));
      html = text('index.html');
      for (const slot of ['<!--HOST_APP_CSS-->', '<!--HOST_APP_JS-->']) if (html.split(slot).length !== 2) throw Error('PACKAGE_ASSEMBLY_SLOT');
      html = html.replace('<!--HOST_APP_CSS-->', () => '<style>' + text('app.css').replace(/<\/style/gi, '<\\/style') + '</style>')
        .replace('<!--HOST_APP_JS-->', () => '<script>' + text('app.js').replace(/<\/script/gi, '<\\/script') + '</script>');
    }
    files.clear(); this.timing.assembleMs = performance.now() - started;
    signal?.throwIfAborted();
    return { content: manifest.format === 2 ? html : this.decorate(html), manifest, timing: { ...this.timing }, cleanup: this.cleanup, dispose() {} };
  }
  async openFiles(signal, { encoding = 'base64' } = {}) {
    const { files, manifest, descriptor, timing, cleanup } = await this.read(await this.resolve(), signal);
    const entries = Object.create(null);
    const encodeStarted = performance.now();
    if (!['base64', 'uint8array'].includes(encoding)) throw Object.assign(Error('Unsupported resource encoding'), { code: 'INVALID_REQUEST' });
    for (const [path, bytes] of files) {
      if (encoding === 'uint8array') { entries[path] = bytes.slice(); continue; }
      let binary = '';
      for (let at = 0; at < bytes.length; at += 16384) binary += String.fromCharCode(...bytes.subarray(at, at + 16384));
      entries[path] = btoa(binary);
    }
    signal?.throwIfAborted();
    files.clear();
    return {
      manifest,
      entries,
      encoding,
      descriptor,
      timing: { ...timing, encodeMs: performance.now() - encodeStarted },
      cleanup,
      cleanupPending: cleanup?.cleanupPending === true
    };
  }
}
