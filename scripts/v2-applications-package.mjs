import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { bundle } from '../runtime/scripts/bundle-runtime.mjs';
import { packageAssetTree } from '../runtime/scripts/package-assets.mjs';
import { inspectPackage } from './offline-package-input.mjs';
import { readOfflineZip } from '../runtime/scripts/offline-zip.mjs';
import { injectTemplateContent } from './template-content.mjs';
import { themeInitSource } from '../web/theme.mjs';
import { buildZip } from '../runtime/scripts/zip-builder.mjs';
import { verifyExtractedPackage } from '../src/cache-integrity.mjs';

// Applications ships with the framework. It is not an installed catalog app;
// every management operation retains the shared backend's authorization.
// target: the Epicor build lane (native/build-targets.json); Applications refuses packages built for another.
export async function buildV2ApplicationsPackage(root, revision, commit = 'unknown', target = '') {
  const read = path => readFile(resolve(root, path), 'utf8');
  let html = injectTemplateContent(await read('web/home.html'), '<!--THEME_INIT-->', `<script>${themeInitSource}</script>`);
  html = injectTemplateContent(html, '<!--STYLE-->', `<style>${await read('web/design.css')}\n${await read('web/home.css')}</style>`);
  const js = await bundle(resolve(root, 'web/home.mjs'), root);
  // Package-inspection code contains quoted HOST marker strings. Escape the
  // exclamation byte in script source so the HTML assembler cannot treat those
  // string literals as unresolved HTML slots; JavaScript sees identical values.
  const inline = js.replaceAll('<!--HOST_', '<\\x21--HOST_').replaceAll('<!--PACKAGE_DATA-->', '<\\x21--PACKAGE_DATA-->').replace(/<\/script/gi, '<\\/script');
  // Build identity for the About dialog. Data attributes, not a JSON <script>: the native
  // loader accepts only classic JavaScript script elements.
  const attr = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  html = injectTemplateContent(
    html,
    '<!--APP-->',
    `<div id="inlay-build" hidden data-version="${attr(revision)}" data-commit="${attr(commit)}"${target ? ` data-target="${attr(target)}"` : ''}></div><script>${inline}</script>`
  );
  html = html.replace('</head>', '<!--PACKAGE_DATA--></head>');
  const built = await packageAssetTree({ appId: 'inlay-applications', revision, files: { 'index.html': html }, slots: [], data: [] });
  built.manifest.inlay = { name: 'Inlay Applications', framework: 2, dependencies: [] };
  const files = await readOfflineZip(built.variants.deflate.bytes);
  files.set('manifest.json', Buffer.from(JSON.stringify(built.manifest)));
  const bytes = buildZip(Object.fromEntries(files), 8);
  const { descriptor } = await inspectPackage(bytes);
  // Use the actual hosted acquisition verifier, including framework identity.
  await verifyExtractedPackage(files, descriptor);
  return {
    descriptor,
    bindings: [],
    packageFiles: { entries: Object.fromEntries([...files].map(([path, value]) => [path, Buffer.from(value).toString('base64')])) }
  };
}
