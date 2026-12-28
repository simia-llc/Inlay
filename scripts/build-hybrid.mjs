import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '../runtime/scripts/bundle-runtime.mjs';
import { packageAssetTree } from '../runtime/scripts/package-assets.mjs';
import { readOfflineZip as readZip } from '../runtime/scripts/offline-zip.mjs';
import { buildZip } from '../runtime/scripts/zip-builder.mjs';
import { inspectPackage } from './offline-package-input.mjs';
import { buildOutput } from './build-output.mjs';
import { readViewFolder } from './view-folder.mjs';
import { injectAbout } from '../src/about.mjs';
import { sourceCommit, stampOwnBuild } from './build-stamp.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const out = buildOutput(root);
const revisionIndex=process.argv.indexOf('--revision');
const revision=revisionIndex<0?'1.0.0':process.argv[revisionIndex+1];
if(!revision||!/^[A-Za-z0-9._-]+$/.test(revision))throw Error('Supply a package revision safe for the generated filename.');
const packagePath=resolve(out,`inlay-hybrid-demo-${revision}.zip`);
// Explicit candidate identities preserve immutable package bytes on rebuild.
if(revisionIndex>=0)try{
  await access(packagePath);
  throw Error('This Hybrid candidate revision already exists. Select a new revision.');
}catch(error){
  if(error.code!=='ENOENT')throw error;
}
const read = async name => (await readFile(resolve(root, name), 'utf8')).replace(/\r\n/g, '\n');
const built = await packageAssetTree({ appId: 'inlay-hybrid-demo', revision, files: {
  'native/InlayHybridDemo.json': JSON.stringify((
    ({viewId,companyId,files})=>({ViewId:viewId,CompanyId:companyId,Files:files})
  )(await readViewFolder(resolve(out,'views/InlayHybridDemo')))),
  'index.html': injectAbout(await read('apps/hybrid/index.html'), { version: revision, commit: sourceCommit(root) }, {
    name: 'Inlay Hybrid Demo',
    description: 'Demo of an Inlay app sharing a page with native Kinetic components, using synthetic data.'
  }),
  'app.css': await read('apps/hybrid/style.css'),
  'tabulator.css': await read('vendor/tabulator/tabulator.min.css'),
  'tabulator.js': await read('vendor/tabulator/tabulator.min.js'),
  'LICENSE-Tabulator.txt': await read('vendor/tabulator/LICENSE'),
  'app.js': await bundle(resolve(root, 'apps/hybrid/app.mjs'), root)
}, slots: [
  { name: 'HOST_CSS', type: 'style', files: ['tabulator.css', 'app.css'] },
  { name: 'HOST_APP', type: 'script', files: ['tabulator.js', 'app.js'] }
] });
built.manifest.inlay = {
  name: 'Inlay Hybrid Demo',
  framework: 2,
  accessMenu: 'INLAY',
  dependencies: [],
  nativeApps: [{id:'InlayHybridDemo',path:'native/InlayHybridDemo.json',title:'Production grid & analytics'}],
  launch: {kind:'native-app',id:'InlayHybridDemo'},
  configuration: { role: 'chart', dataView: 'HybridState' } };
const accessIndex = process.argv.indexOf('--access-menu');
const accessMenu = accessIndex < 0 ? 'INLAY' : process.argv[accessIndex + 1];
if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(accessMenu ?? '')) throw Error('Supply a valid --access-menu');
built.manifest.inlay.accessMenu = accessMenu;
built.manifest.inlay.menus = [{
  id: 'HybridDemo',
  title: 'Inlay Hybrid Demo',
  parentMenu: 'INLAYMN',
  enabled: true,
  order: 30,
  entryContract: 'inlay/entry/2',
  target: { kind: 'native-app', id: 'InlayHybridDemo' }
}];
// The Inlay checkout this package is built with, except in a release build (build-stamp.mjs stampOwnBuild).
stampOwnBuild(built.manifest, root);
const files = Object.fromEntries(await readZip(built.variants.deflate.bytes));
files['manifest.json'] = Buffer.from(JSON.stringify(built.manifest));
const bytes = buildZip(files, 8); await inspectPackage(bytes);
await mkdir(out, { recursive: true });
await writeFile(packagePath, bytes, revisionIndex>=0?{flag:'wx'}:{});
console.log(`Built inlay-hybrid-demo-${revision}.zip (${bytes.length} bytes). Local build only.`);
