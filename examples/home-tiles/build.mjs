// Builds an app that only offers Home tiles: node examples/home-tiles/build.mjs [--revision 1.0.0] [--access-menu <menu ID>]
// The app has no menu item, so every signed-in user may use its tiles. It names no access menu unless you pass one; an
// access menu only gives its security code to the rows Inlay creates for the app.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { packageAssetTree } from '../../runtime/scripts/package-assets.mjs';
import { readOfflineZip as readZip } from '../../runtime/scripts/offline-zip.mjs';
import { buildZip } from '../../runtime/scripts/zip-builder.mjs';
import { inspectPackage } from '../../scripts/offline-package-input.mjs';
import { option } from '../../scripts/native-build-target.mjs';
import { buildOutput } from '../../scripts/build-output.mjs';
import { injectAbout } from '../../src/about.mjs';
import { sourceCommit } from '../../scripts/build-stamp.mjs';
import { stampBuiltWith } from '../../sdk/built-with.mjs';

const folder = fileURLToPath(new URL('.', import.meta.url)), root = resolve(folder, '../..');
const revision = option(process.argv, '--revision') ?? '1.0.0', accessMenu = option(process.argv, '--access-menu');
const read = async name => (await readFile(resolve(folder, name), 'utf8')).replace(/\r\n/g, '\n');
const about = { name: 'Sample Home Tiles', description: 'Example Inlay app that only offers tiles for the Kinetic Home page.' };
const built = await packageAssetTree({ appId: 'sample-home-tiles', revision, files: {
  'index.html': injectAbout(await read('index.html'), { version: revision, commit: sourceCommit(root) }, about),
  'tiles/menu-types.js': await read('tiles/menu-types.js'),
  'tiles/menus-chart.js': await read('tiles/menus-chart.js')
}, slots: [] });
built.manifest.inlay = { name: about.name, framework: 2, ...(accessMenu ? { accessMenu } : {}), dependencies: [], tiles: JSON.parse(await read('tiles.json')) };
// The shared charts provider for the menus-chart tile, declared as the charts SDK's chartsManifest() writes it.
built.manifest.packages = { charts: { appId: 'inlay-provider-charts', selection: 'active', optional: false } };
built.manifest.providers = { charts: { source: 'shared', alias: 'charts', root: '/', selection: 'active', id: 'charts', profile: 'standard', contract: 'inlay/charts/1' } };
// The Inlay checkout this package is built with.
stampBuiltWith(built.manifest, root);
const files = Object.fromEntries(await readZip(built.variants.deflate.bytes));
files['manifest.json'] = Buffer.from(JSON.stringify(built.manifest));
const bytes = buildZip(files, 8);
await inspectPackage(bytes);
const out = buildOutput(root);
await mkdir(out, { recursive: true });
await writeFile(resolve(out, `sample-home-tiles-${revision}.zip`), bytes);
console.log(`Built sample-home-tiles-${revision}.zip (${bytes.length} bytes). Local build only.`);
