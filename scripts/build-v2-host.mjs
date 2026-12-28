import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { sourceCommit } from './build-stamp.mjs';
import { bundle } from '../runtime/scripts/bundle-runtime.mjs';
import { buildOutput } from './build-output.mjs';
import { nativeBuildTarget, option } from './native-build-target.mjs';
import { DEFAULT_FERRY_CHUNK_BYTES, downloadChunkBytes } from '../src/transport-policy.mjs';
import { buildFrameworkInstallation } from './framework-build.mjs';
import { buildV2ApplicationsPackage } from './v2-applications-package.mjs';
import { activeHostEntryTemplate } from '../src/host-entry-template.mjs';
import { libraryDescription } from './release-name.mjs';
import { distDir } from './scratch.mjs';

const root = resolve(import.meta.dirname, '..'), output = buildOutput(
  root,
  process.argv.includes('--output-dir') ? process.argv : [...process.argv, '--output-dir', resolve(distDir(root), 'v2-host')]
);
const config = JSON.parse(await readFile(resolve(root, 'native/v2-host.json'), 'utf8'));
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
pkg.version = option(process.argv, '--version') ?? pkg.version;
const nativeTarget = await nativeBuildTarget(root);
config.company = nativeTarget.company; config.owner = nativeTarget.owner;
delete config.environment;
if (config.hostLibrary === config.backendLibrary) throw Error('The V2 host must have a distinct deployment identity');
const host = await bundle(resolve(root, 'src/native-installed-launch.mjs'), root);
new Function('return ' + host);
// The host's Ferry download read size lives in the hash-pinned framework payload, so another
// size (such as a smaller fallback read) is a separate build.
const chunkOption = option(process.argv, '--ferry-chunk-bytes');
const ferryChunkBytes = chunkOption === undefined ? DEFAULT_FERRY_CHUNK_BYTES : downloadChunkBytes(Number(chunkOption));
// The source commit shown in Applications' About panel; see build-stamp.mjs.
// The stamp is part of the framework asset, so every commit changes the asset hash and an
// install must reinstall the framework asset (docs/INSTALL.md).
const commit = sourceCommit(root);
const content = JSON.stringify({
  backendLibrary: config.backendLibrary,
    editorGuid: config.editorGuid,
    launch: '',
    home: await buildV2ApplicationsPackage(root, pkg.version, commit, nativeTarget.name),
    // target: the Epicor build lane, so apps can show the Kinetic release (inlay.about.versions()).
    release: { version: pkg.version, commit, target: nativeTarget.name },
    transport: { ferryChunkBytes, zipSource: true }
});
// The active host entry template, for packages that request it by contract.
// It is its own release-pinned company file, not part of the launch asset
// that GetContent reads on every app start (scripts/framework-build.mjs).
const hostEntry = await activeHostEntryTemplate(
  JSON.parse(await readFile(resolve(root, 'native/host-entry-template-registry.json'), 'utf8')),
  async path => JSON.parse(await readFile(resolve(root, path), 'utf8'))
);
const notes = JSON.stringify({
  loader: `return ${host}.bootstrapNativeInstalled(content,trans,typeof options==='undefined'?{nativeWindow:window}:options);`, content
});
const schemaIndex = process.argv.indexOf('--native-schema');
const schema = schemaIndex < 0 ? null : JSON.parse((await readFile(process.argv[schemaIndex+1],'utf8')).replace(/^\ufeff/,''));
const framework = await buildFrameworkInstallation({
  root, profile:'v2', hostLibrary:config.hostLibrary, hostGlobalId:config.hostGlobalId, payload:notes,
    editorGuid:config.editorGuid, target:nativeTarget, hostEntry
});
const assets = {
  'native-host.js':host,
  'GetContent.cs':framework.getContentCode,
  'GetContent.notes.json':JSON.stringify(framework.descriptor),
  'FrameworkSetup.cs':framework.setupCode,
  [framework.descriptor.carrierLibrary+'.efxj']:'\ufeff'+JSON.stringify(framework.carrier),
    'framework-installation.json':JSON.stringify(framework.descriptor,null,2) };
if (schemaIndex >= 0) {
  const target = schema;
  if (!target.Version || !target.Library?.EpicorVersion || target.SystemCode !== 'ERP')
    throw Error('Supply a current native ERP EFXJ export for target schema metadata');
  const candidate = { Mode: 'Backup', Version: target.Version, SystemCode: target.SystemCode, LibraryId: config.hostLibrary,
    Library: {
      OriginalID: config.hostLibrary,
      Description: libraryDescription('native editor host'),
      GlobalID: config.hostGlobalId,
      EpicorVersion: target.Library.EpicorVersion,
      Revision: 1, Published: false, Private: false, Disabled: false, Mode: 0, AllowCustomCodeWidgets: false,
        AllowCustomCodeFunctions: true, Owner: config.owner, OwnedByCompany: config.company,
      // Read-only database access, for one purpose: GetContent and FrameworkSetup read the framework files and the
      // installation settings from the FileStore table, because FileStoreSvc hides rows on the protected code
      // INLAYADM from users who are not security managers (server/framework-assets.cs). No Db writes.
      DirectDBAccess: 1,
      Functions: framework.functions,
      LibraryReferences: [
        { ReferenceType: 0, ReferenceID: 'Newtonsoft.Json.dll' },
        { ReferenceType: 0, ReferenceID: 'Epicor.ServiceModel.dll' },
        { ReferenceType: 2, ReferenceID: 'ICE:Lib:EfxLibraryDesigner' },
        { ReferenceType: 2, ReferenceID: 'ICE:Lib:FileStore' },
        { ReferenceType: 2, ReferenceID: 'ICE:BO:SysAgent' },
        { ReferenceType: 1, ReferenceID: 'ICE.FileStore', Updatable: false }
      ],
      LibraryMappings: [{ Company: config.company, Allowed: true }] } };
  assets[config.hostLibrary + '.efxj'] = '\ufeff' + JSON.stringify(candidate);
}
const manifest = {
  schema: 'inlay/v2-host-candidate/1',
  version: pkg.version,
  target: nativeTarget,
  owns: { library: config.hostLibrary, globalId: config.hostGlobalId },
  consumes: { backendLibrary: config.backendLibrary, function: 'Execute', sharedStorageAndAuthorization: true }, qualification: config,
  installsBackend: false, replacesV1: false, nativeImported: false,
  installation: { ...framework.descriptor },
  nativeSchemaSupplied: schemaIndex >= 0,
  prerequisites: [
    ...(schemaIndex < 0 ? ['target EFX export schema versions'] : []),
    'existing compatible Inlay.Execute backend',
    'authorized owned editor route',
    'import included carrier; run FrameworkSetup for each company (Simia Setup)'
  ],
  files: Object.entries(assets).map(([path, value]) => ({ path, bytes: Buffer.byteLength(value), sha256: createHash('sha256').update(value).digest('hex') })) };
await mkdir(output, { recursive: true });
for (const [name, value] of Object.entries(assets)) await writeFile(resolve(output, name), value);
await writeFile(resolve(output, 'host-manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify({ output, version: pkg.version, target: nativeTarget, owns: manifest.owns, consumes: manifest.consumes, nativeImported: false }));
