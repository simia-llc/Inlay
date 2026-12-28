// Writes sdk/inlay-test-host.mjs: src/test-host.mjs and the host code it uses, as one module that apps import from
// the Inlay source when their tests run. --check compares instead of writing, and fails when the committed copy is out of date.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bundle } from '../runtime/scripts/bundle-runtime.mjs';

const root = resolve(import.meta.dirname, '..');
const target = resolve(root, 'sdk/inlay-test-host.mjs');

export async function buildTestHost() {
  const source = await bundle(resolve(root, 'src/test-host.mjs'), root);
  return [
    '// Inlay local test host: mounts an app the way Inlay\'s native host does, for an app\'s own UI tests.',
    '// Generated from src/test-host.mjs by scripts/build-test-host.mjs. Do not edit; import it from the Inlay source.',
    '// Usage and limits: "Testing your app the way Inlay mounts it" in the developer guide.',
    `const inlayTestHost = ${source};`,
    'export const { mountInlayApp } = inlayTestHost;',
    ''
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const text = await buildTestHost();
  if (process.argv.includes('--check')) {
    const current = await readFile(target, 'utf8').catch(() => '');
    if (current !== text) { console.error('sdk/inlay-test-host.mjs is out of date; run node scripts/build-test-host.mjs'); process.exit(1); }
    console.log('sdk/inlay-test-host.mjs is current');
  } else {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text);
    console.log(`wrote ${target} (${text.length} bytes)`);
  }
}
