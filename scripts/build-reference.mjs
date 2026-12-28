import { themeInitSource } from '../web/theme.mjs';
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '../runtime/scripts/bundle-runtime.mjs';
import { packageAssetTree } from '../runtime/scripts/package-assets.mjs';
import { buildZip } from '../runtime/scripts/zip-builder.mjs';
import { readOfflineZip as readZip } from '../runtime/scripts/offline-zip.mjs';
import { inspectPackage, expandAppMenu } from './offline-package-input.mjs';
import { injectTemplateContent } from './template-content.mjs';
import { buildOutput } from './build-output.mjs';
import { nativeBuildTarget } from './native-build-target.mjs';
import { injectAbout } from '../src/about.mjs';
import { sourceCommit, stampOwnBuild } from './build-stamp.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const out = buildOutput(root);
const revisionIndex=process.argv.indexOf('--revision');
const revision=revisionIndex<0?'1.0.0':process.argv[revisionIndex+1];
if(!revision||!/^[A-Za-z0-9._-]+$/.test(revision))throw Error('Supply a package revision safe for the generated filename.');
const packagePath=resolve(out,`inlay-reference-${revision}.zip`);
// Explicit candidate identities cannot replace bytes already built under that
// revision. Default historical generator output remains a local build artifact.
if(revisionIndex>=0)try{
  await access(packagePath);
  throw Error('This Reference candidate revision already exists. Select a new revision.');
}catch(error){
  if(error.code!=='ENOENT')throw error;
}
const read = async path => (await readFile(resolve(root, path), 'utf8')).replace(/\r\n/g, '\n');
const target = await nativeBuildTarget(root);
// These synthetic sample queries use the common BAQ schema. The selected lane owns
// both query and embedded BPM export metadata; native import/runtime checks
// remain the compatibility proof, not the rewritten version marker.
const queryPackage = async path => {
  const files = Object.fromEntries(await readZip(await readFile(resolve(root, path))));
  for (const key of ['BAQVersion', 'version']) if (files[key]) files[key] = Buffer.from(target.packageVersion + '.0');
  return buildZip(files, 8);
};
// --licence-test-trust <file>: a test build that proves the vendor-code licence check (DEVELOPER-GUIDE.md,
// "Licenses for paid apps": the app's own code verifies its keys). The file holds public roots only ({ roots: [{id, publicKey}], deny }); they are
// written into this app's own bundle and declared in its manifest, never into Inlay. The revision must say "testtrust"
// so a test build can never pass for a release. --licence-entitlements names what the build declares.
const licenceTrustIndex = process.argv.indexOf('--licence-test-trust');
let licenceTrust = null;
if (licenceTrustIndex >= 0) {
  if (!/testtrust/.test(revision)) throw Error('A --licence-test-trust Reference build needs "testtrust" in its --revision');
  const { trustProblems } = await import('../src/licence-verify.mjs');
  const document = JSON.parse((await readFile(resolve(process.argv[licenceTrustIndex + 1]), 'utf8')).replace(/^﻿/, ''));
  const scan = (value, where) => {
    if (value && typeof value === 'object') for (const [name, inner] of Object.entries(value)) {
      if (/priv|secret|seed|pkcs8|^d$/i.test(name))
        throw Error(`${where}.${name} looks like private key material; a trust file holds public keys only`);
      scan(inner, `${where}.${name}`);
    }
  };
  scan(document, 'trust');
  licenceTrust = { roots: (document.roots ?? []).map(({ id, publicKey }) => ({ id, publicKey })), deny: document.deny ?? [] };
  const problems = trustProblems(licenceTrust);
  if (problems.length || !licenceTrust.roots.length) throw Error(`Unusable licence trust: ${problems.join(' ') || 'no roots'}`);
}
else if (/testtrust/.test(revision)) throw Error('Only a --licence-test-trust build may use "testtrust" in its --revision');
// Writes the test trust into apps/reference/licence.mjs's private TRUST constant inside the bundle (never a global).
// The marker must appear exactly once; a normal build leaves it null.
function withReferenceTrust(code, trust) {
  const marker = '/*INLAY_REFERENCE_TRUST*/null';
  if (code.split(marker).length !== 2) throw Error('The Reference bundle must contain the licence trust marker exactly once');
  return trust ? code.replace(marker, () => JSON.stringify(trust)) : code;
}
const entitlementsIndex = process.argv.indexOf('--licence-entitlements');
const licenceEntitlements = (entitlementsIndex < 0 ? 'simia.suite' : process.argv[entitlementsIndex + 1]).split(',').map(name => name.trim()).filter(Boolean);
const accessIndex = process.argv.indexOf('--access-menu');
const accessMenu = accessIndex < 0 ? 'INLAY' : process.argv[accessIndex + 1];
if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(accessMenu ?? '')) throw Error('Supply a valid --access-menu');
const signature = (Response, names) => names.map(([ArgumentName, DataType], i) => ({
  Response, ParameterID: i + 1, Order: i + 1, ArgumentName, DataType, Optional: false
}));
const backend = { Mode: 'Backup', Version: target.packageVersion, SystemCode: 'ERP', LibraryId: 'InlayReference', Library: {
  OriginalID: 'InlayReference',
    Description: 'Inlay reference app synthetic fixtures',
    GlobalID: 'e1566750-1391-4a39-b537-0e369459b4c9',
    EpicorVersion: target.epicorVersion,
  Revision: 1, Published: false, Private: false, Disabled: false, Mode: 0, AllowCustomCodeWidgets: false, AllowCustomCodeFunctions: true, DirectDBAccess: 0,
  OwnedByCompany: target.company, Owner: target.owner, LibraryReferences: [
    'ICE:BO:DynamicReport', 'ICE:Rpt:BAQReport', 'ICE:BO:ReportMonitor'
  ].map(ReferenceID => ({ ReferenceType: 2, ReferenceID })), LibraryMappings: [{ Company: target.company, Allowed: true }],
  Functions: [{
    FunctionID: 'Echo',
      Description: 'Named parameter and multiple named outputs; no database access',
      Kind: 2,
      RequireTransaction: false,
      SingleRowMode: false,
    Private: false,
      Disabled: false,
      Invalid: false,
      Notes: 'inlay.reference.echo.v1',
      Body: JSON.stringify({ Code: 'Reply = Message; Length = (Message ?? "").Length;', Usings: 'using System;' }),
    FunctionSignature: [...signature(false, [['Message', 'System.String']]), ...signature(true, [['Reply', 'System.String'], ['Length', 'System.Int32']])] }]
} };
backend.Library.Functions.push({
  FunctionID: 'RenderReport',
    Description: 'Render the packaged synthetic BAQ report through native BOs',
    Kind: 2,
    RequireTransaction: false,
    SingleRowMode: false,
  Private: false, Disabled: false, Invalid: false, Notes: 'inlay.reference.report.v1', Body: JSON.stringify({
    Code: await read('apps/reference/render-report.cs'), Usings: 'using System;\r\nusing System.Linq;'
  }),
  FunctionSignature: [...signature(false, [['ReportId', 'System.String']]), ...signature(true, [['ReportSysRowID', 'System.String']])] });
const built = await packageAssetTree({ appId: 'inlay-reference', revision, files: {
  'index.html': injectAbout(injectTemplateContent(
    injectTemplateContent(await read('apps/reference/index.html'), '<!--THEME_INIT-->', `<script>${themeInitSource}</script>`),
    '<!--INLAY_GUIDE-->',
    await read('apps/reference/guide.html')
  ),
    {
      version: revision, commit: sourceCommit(root)
    }, {
      name: 'Inlay Reference',
      description: 'Reference app for Inlay: native workflows, the bridge to the Epicor session, diagnostics and limits.'
    }), 'app.css': (await read('web/design.css')) + '\n' + (await read('apps/reference/style.css')),
  'app.js': withReferenceTrust(await bundle(resolve(root, 'apps/reference/app.mjs'), root), licenceTrust),
    'backend/InlayReference.efxj': '\ufeff' + JSON.stringify(backend),
  'queries/InlayProbe.baq': await queryPackage('apps/query-probe/InlayProbe.baq'),
  'queries/InlayUProbe.baq': await queryPackage('apps/query-probe/InlayUProbe.baq'),
  'queries/InlayReferenceParams.baq': await queryPackage('apps/reference/InlayReferenceParams.baq'),
  'reports/InlayReference.rdl': await read('apps/query-probe/InlayProbe.rdl'),
  'brand/mark.svg': await read('apps/reference/brand/mark.svg')
}, slots: [{ name: 'HOST_CSS', type: 'style', files: ['app.css'] }, { name: 'HOST_APP', type: 'script', files: ['app.js'] }] });
built.manifest.inlay = {
  name: 'Inlay Reference',
  framework: 2,
  accessMenu: 'INLAY',
  dependencies: [
    { kind: 'function', library: 'InlayReference', function: 'Echo', contract: 'inlay.reference.echo.v1' },
    { kind: 'function', library: 'InlayReference', function: 'RenderReport', contract: 'inlay.reference.report.v1' }
  ],
  backends: [{ library: 'InlayReference', path: 'backend/InlayReference.efxj' }],
  queries: [
    { kind: 'baq', id: 'InlayProbe', path: 'queries/InlayProbe.baq' },
    { kind: 'baq', id: 'InlayReferenceParams', path: 'queries/InlayReferenceParams.baq' },
    { kind: 'ubaq', id: 'InlayUProbe', path: 'queries/InlayUProbe.baq' }
  ],
  reports: [{
    kind: 'baq-report', id: 'InlayReferenceReport', query: 'InlayProbe', path: 'reports/InlayReference.rdl', title: 'Inlay reference synthetic report'
  }] };
built.manifest.inlay.accessMenu = accessMenu;
// The Epicor build lane this package's queries and backend were built for; Inlay refuses it on another (src/package-target.mjs).
built.manifest.inlay.target = target.name;
// The Reference proves the app-brand path (manifest.inlay.brand): its mark is a package file read at install.
built.manifest.inlay.brand = {
  mark: 'brand/mark.svg',
  motion: 'draw',
  tagline: 'Native workflows and diagnostics',
  palette: { dark: { accent: '#5cc4b6' }, light: { accent: '#2f8f83' } }
};
if (licenceTrust) built.manifest.inlay.licence = { default: 'free', entitlements: licenceEntitlements, roots: licenceTrust.roots, deny: licenceTrust.deny };
// The menu shorthand: one Kinetic menu item that opens the app full-page.
// expandAppMenu turns it into a contract-only host entry (Inlay supplies and
// later updates the view) and one stable inlay/entry/2 menu kept across
// versions. title defaults to inlay.name and parentMenu to INLAYMN. The
// Reference keeps the ids it had before the shorthand existed (Reference,
// InlayHostEntry) so installed copies keep their menu item and view; a new
// app writes `menu: true` or just the fields it wants to change.
built.manifest.inlay.menu = { id: 'Reference', nativeAppId: 'InlayHostEntry', order: 20 };
built.manifest.inlay.launch = { kind: 'native-app', id: 'InlayHostEntry' };
built.manifest = expandAppMenu(built.manifest);
// The Inlay checkout this package is built with, except in a release build (build-stamp.mjs stampOwnBuild).
stampOwnBuild(built.manifest, root);
const files = Object.fromEntries(await readZip(built.variants.deflate.bytes)); files['manifest.json'] = Buffer.from(JSON.stringify(built.manifest));
const bytes = buildZip(files, 8); await inspectPackage(bytes);
await mkdir(out, { recursive: true });
await writeFile(packagePath, bytes, revisionIndex>=0?{flag:'wx'}:{});
await writeFile(resolve(out, 'InlayReference.efxj'), '\ufeff' + JSON.stringify(backend));
console.log(`Built inlay-reference-${revision}.zip (${bytes.length} bytes). Local build only.`);
