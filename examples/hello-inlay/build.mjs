import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { packageAssetTree } from '../../runtime/scripts/package-assets.mjs';
import { readZip } from '../../runtime/src/providers/zip-reader.mjs';
import { buildZip } from '../../runtime/scripts/zip-builder.mjs';
import { inspectPackage } from '../../src/package-input.mjs';
import { injectAbout } from '../../src/about.mjs';
import { sourceCommit } from '../../scripts/build-stamp.mjs';
import { stampBuiltWith } from '../../sdk/built-with.mjs';

const folder = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(folder, '../..');
const revision = '1.0.0';
// The page's About section names this example and the Inlay source it was built from.
const about = text => injectAbout(text, { version: revision, commit: sourceCommit(root) },
  { name: 'Hello Inlay', description: 'Example Inlay app: reads the current company and its own region.' });
const built = await packageAssetTree({
  appId: 'hello-inlay', revision,
  files: Object.fromEntries(await Promise.all(['index.html', 'app.css', 'app.js'].map(async name => {
    const text = (await readFile(resolve(folder, name), 'utf8')).replace(/\r\n/g, '\n');
    return [name, Buffer.from(name === 'index.html' ? about(text) : text)];
  }))),
  slots: [
    { name: 'HOST_CSS', type: 'style', files: ['app.css'] },
    { name: 'HOST_APP', type: 'script', files: ['app.js'] }
  ]
});
// A first test, so access menu INLAY: a menu item added to it takes the security code of Applications. An app that
// ordinary users open leaves accessMenu out; the administrator picks the folder for its menu item at activation.
built.manifest.inlay = { name: 'Hello Inlay', framework: 2, accessMenu: 'INLAY', dependencies: [] };
// The Inlay checkout this package is built with.
stampBuiltWith(built.manifest, root);
const files = Object.fromEntries(await readZip(built.variants.deflate.bytes));
files['manifest.json'] = Buffer.from(JSON.stringify(built.manifest));
const bytes = buildZip(files, 8);
const inspected = await inspectPackage(bytes);
const output = resolve(root, 'dist/hello-inlay-1.0.0.zip');
await mkdir(resolve(root, 'dist'), { recursive: true });
await writeFile(output, bytes);
console.log(JSON.stringify({ output, ...inspected.descriptor, locallyValidated: true, nativeInstalled: false }, null, 2));
