import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { packageResources } from '../runtime/scripts/package-resources.mjs';
import { build } from './node_modules/esbuild/lib/main.js';
import { localDir } from '../scripts/scratch.mjs';
import { assertNoMachinePaths } from '../scripts/machine-path-guard.mjs';
// Every packaged file is checked for build-machine paths before anything is written (scripts/machine-path-guard.mjs).
const guard = files => assertNoMachinePaths(files, { roots: [resolve(import.meta.dirname, '..')] });
const option = name => {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index+1];
  if (!value || value.startsWith('--')) throw Error(name+' requires a value');
  return value;
};
const root = import.meta.dirname;
const output = resolve(option('--output') ?? resolve(localDir(resolve(root, '..')), 'providers'));
await mkdir(output, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const canonical = value => JSON.stringify(value, function (_, item) {
  return item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]]))
    : item;
});
// The revision each shared component is published under (providers/revisions.json): the common revision, or the
// component's own entry under "revisions" once its content changed. A content change under the same revision is
// refused here, before Inlay would refuse it at install.
const revisions = JSON.parse(await readFile(resolve(root, 'revisions.json'), 'utf8'));
const revisionOf = id => revisions.revisions?.[id] ?? revisions.revision;
const checkContent = (id, artifactDigest) => {
  if (revisions.artifactDigests[id] !== artifactDigest)
    throw Error(`The ${id} package content changed (${artifactDigest}). Give it a new revision in providers/revisions.json.`);
};
const definitions = [
  {
    id: 'axe',
    package: 'axe-core',
    version: '4.11.0',
    profile: 'standalone',
    contract: 'inlay/axe/1',
    files: { 'axe.min.js': 'axe.min.js', 'LICENSE.txt': 'LICENSE' },
    factory: 'axe-factory.js',
  },
  {
    id: 'html',
    package: 'dompurify',
    version: '3.5.1',
    profile: 'dom',
    contract: 'inlay/html/1',
    files: { 'purify.cjs.js': 'dist/purify.cjs.js', 'LICENSE.txt': 'LICENSE' },
    factory: 'html-factory.js',
  },
  {
    id: 'monaco',
    package: 'monaco-editor',
    version: '0.57.0',
    profile: 'editor-features',
    contract: 'inlay/monaco/1',
    files: { 'LICENSE.txt': 'LICENSE', 'ThirdPartyNotices.txt': 'ThirdPartyNotices.txt' },
    factory: 'monaco-factory.js',
  },
];
// The Monaco descriptor records the tools that actually built it, read from the installed packages, and the
// DOMPurify copy Monaco bundles. Monaco ships its own copy (esm/vs/base/browser/dompurify/dompurify.js) and uses
// only that one, not the npm dompurify package the html provider is built from.
const installedVersion = async path => JSON.parse(await readFile(resolve(root, 'node_modules', path, 'package.json'), 'utf8')).version;
const monacoPurify = /DOMPurify\.version = '([^']+)'/.exec(await readFile(
  resolve(root, 'node_modules', 'monaco-editor', 'esm', 'vs', 'base', 'browser', 'dompurify', 'dompurify.js'), 'utf8'
))?.[1];
if (!monacoPurify) throw Error('Could not read the DOMPurify version Monaco bundles');
const monacoBuild = { esbuild: await installedVersion('esbuild'), dompurify: monacoPurify };
const inventory = files => Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, { bytes: bytes.length, sha256: hash(bytes) }]));
const receipt = [];
const selected = option('--provider');
if (selected && selected !== 'about' && !definitions.some(item => item.id === selected) && !revisions.external?.[selected]) throw Error('Unknown provider: '+selected);
for (const item of definitions.filter(item => !selected || item.id === selected)) {
  const directory = resolve(root, 'node_modules', item.package);
  const pkg = JSON.parse(await readFile(resolve(directory, 'package.json'), 'utf8'));
  if (pkg.version !== item.version) throw Error('Unexpected provider version');
  const files = { 'factory.js': await readFile(resolve(root, item.factory)) };
  for (const [name, path] of Object.entries(item.files)) files[name] = await readFile(resolve(directory, path));
  if (item.id === 'monaco') {
    const built = await build({
      entryPoints: [resolve(root, 'monaco-entry.mjs')],
      bundle: true,
      format: 'iife',
      globalName: 'MonacoEngine',
      outfile: resolve(output, 'editor.js'),
      write: false,
      loader: { '.ttf': 'dataurl' },
      minify: true,
    });
    const javascript = built.outputFiles.find(file => file.path.endsWith('.js')).text;
    files['factory.js'] = Buffer.from(files['factory.js'].toString().replace('/*__MONACO_BUNDLE__*/', () => javascript));
    files['editor.css'] = Buffer.from(built.outputFiles.find(file => file.path.endsWith('.css')).contents);
    const worker = await build({
      entryPoints: [resolve(directory, 'esm/vs/editor/editor.worker.js')],
      bundle: true,
      format: 'iife',
      write: false,
      minify: true,
    });
    files['editor.worker.js'] = Buffer.from(worker.outputFiles[0].contents);
  }
  const descriptor = {
    contract: 'inlay/provider/1',
    id: item.id,
    version: item.version,
    profile: item.profile,
    apiContract: item.contract,
    initialization: { kind: 'scoped-factory', entry: 'factory.js' },
    sharing: item.id === 'axe' ? 'document' : 'application',
    ...(item.id === 'monaco' ? {
      styles: ['editor.css'],
      workers: { editor: 'editor.worker.js' },
      build: { ...monacoBuild, monacoCommit: pkg.monacoCommitId },
    } : {}),
    licenses: Object.keys(item.files).filter(name => /LICENSE|Notices/.test(name)),
    inventory: inventory(files),
  };
  const artifactDigest = hash(Buffer.from(canonical(descriptor)));
  files['provider.json'] = Buffer.from(JSON.stringify(descriptor));
  guard(files);
  checkContent(item.id, artifactDigest);
  const built = await packageResources({
    appId: 'inlay-provider-'+item.id,
    revision: revisionOf(item.id),
    files,
  });
  const target = resolve(output, item.id);
  await mkdir(target, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) await writeFile(resolve(target, name), bytes);
  await writeFile(resolve(output, item.id+'.zip'), built.bytes);
  receipt.push({ ...built.descriptor, provider: item.id, artifactDigest, apiContract: item.contract, profile: item.profile });
}
// The shared About card media: one copy, installed with Inlay, usable by any app.
// Not an npm package: the files live in providers/about. Resolved by the reserved shared name inlay-about.
if (!selected || selected === 'about') {
  const aboutFiles = {};
  for (const name of ['about-animation.json', 'mascot-v5-frames.webp', 'mascot-v5-audio.m4a', 'CREDITS.md']) {
    aboutFiles[name] = await readFile(resolve(root, 'about', name));
  }
  const animation = JSON.parse(aboutFiles['about-animation.json']);
  for (const part of [animation.atlas, animation.audio]) {
    if (hash(aboutFiles[part.file]) !== part.sha256 || aboutFiles[part.file].length !== part.bytes) {
      throw Error('About media differs from about-animation.json: '+part.file);
    }
  }
  const descriptor = {
    contract: 'inlay/about-media/1',
    id: 'about',
    assetId: animation.assetId,
    animation: 'about-animation.json',
    credits: 'CREDITS.md',
    inventory: inventory(aboutFiles),
  };
  const artifactDigest = hash(Buffer.from(canonical(descriptor)));
  aboutFiles['about.json'] = Buffer.from(JSON.stringify(descriptor));
  guard(aboutFiles);
  checkContent('about', artifactDigest);
  const built = await packageResources({
    appId: 'inlay-about',
    revision: revisionOf('about'),
    files: aboutFiles,
  });
  await writeFile(resolve(output, 'about.zip'), built.bytes);
  receipt.push({ ...built.descriptor, provider: 'about', artifactDigest, apiContract: 'inlay/about-media/1' });
}
// Shared components built by their own projects (revisions.json "external"): the built ZIP and its build receipt are
// passed in, checked against the pinned SHA-256 and size, and copied as <id>.zip with a receipt entry. Building all
// providers without them is refused, so a release folder cannot leave one out.
for (const [id, pin] of Object.entries(revisions.external ?? {})) {
  if (selected && selected !== id) continue;
  const zipPath = option('--'+id+'-zip'), receiptPath = option('--'+id+'-receipt');
  if (!zipPath || !receiptPath) throw Error(`--${id}-zip and --${id}-receipt are required (${pin.appId} ${pin.revision} from ${pin.source})`);
  const bytes = await readFile(resolve(zipPath));
  if (bytes.length !== pin.byteLength || hash(bytes) !== pin.sha256) throw Error(`${zipPath} is not the pinned ${pin.appId} ${pin.revision} (${pin.sha256})`);
  const external = JSON.parse(await readFile(resolve(receiptPath), 'utf8'));
  if (external.appId !== pin.appId || external.revision !== pin.revision || external.sha256 !== pin.sha256 || external.provider !== id)
    throw Error(`${receiptPath} does not describe the pinned ${pin.appId} ${pin.revision}`);
  await writeFile(resolve(output, id+'.zip'), bytes);
  const { builtAt, evidence, ...entry } = external;
  receipt.push({ ...entry, source: pin.source });
}
await writeFile(resolve(output, 'build-receipt.json'), JSON.stringify(receipt, null, 2));
console.log(JSON.stringify(receipt, null, 2));
