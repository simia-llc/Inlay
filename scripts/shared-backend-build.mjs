import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { MAX_DIRECT_PACKAGE_BYTES, MAX_DIRECT_RESPONSE_BYTES, DEFAULT_ARCHIVE_PAGE_SIZE, DEFAULT_SCHEDULE_PAGE_SIZE } from '../src/transport-policy.mjs';
import { nativeUserStateCode } from './native-genx-binding.mjs';
import { splitExecute } from './execute-split.mjs';
import { libraryDescription } from './release-name.mjs';
import { homeTileScripts, csharpString } from './home-tile-scripts.mjs';

export function nativeMetaFxCode(code, target) {
  // ICE 4.3.200.39's actual compiler rejects ImportLayerRequest.overrideCompanyId.
  // The older import uses the company already stamped into each layer record;
  // base app IDs include the owning company, and native readback checks scope.
  // Targets that set metaFxCompanyOverride: false (Epicor 2024.2) get the older call.
  return target.metaFxCompanyOverride === false
    ? code.replace(/,\s*overrideCompanyId\s*=\s*Session\.CompanyID\b/g, '')
    : code;
}

// Inlay compiles in no licence trust: trust belongs to the apps. The verifier takes the caller's
// trust on every call; an app declares its vendor's roots in its manifest and carries them in its own code.
// report (optional): filled with the unsplit Execute body and the split result, for comparing the two.
export async function buildSharedBackend({ root, target, frameworkFunctions, report }) {
const read = async name => (await readFile(resolve(root,name),'utf8')).replace(/\r\n/g,'\n').replace(/^\ufeff/,'');
const licenceVerify = await read('server/licence-verify.cs');
if (licenceVerify.includes('__LICENCE_')) throw Error('server/licence-verify.cs must not carry build placeholders: trust is passed in by the caller');
const licenceCode = licenceVerify + '\n' + await read('server/licence-genx.cs') + '\n' + await read('server/licence-store.cs');
// LicenceStatus, LicenceKeys and AppAccess share server/licence-status.cs; the mode is its one placeholder.
const licenceFunction = (source, mode, code) => {
  if (source.split('"__LICENCE_MODE__"').length !== 2) throw Error('server/licence-status.cs must contain "__LICENCE_MODE__" exactly once');
  return source.replace('"__LICENCE_MODE__"', () => JSON.stringify(mode)).replace('//#include licence.cs', () => code);
};
const appAccess = await read('server/app-access.cs');
const inlayStore = await read('server/inlay-store.cs');
const storageSecure = await read('server/storage-secure.cs');
const tileScripts = await homeTileScripts(root);
const homeTiles = (await read('server/home-tiles.cs')).replace('__TILE_RUNTIME__', () => JSON.stringify(tileScripts.runtime))
  .replace('__TILE_LOADER__', () => JSON.stringify(tileScripts.loader))
  .replace('__TILE_EDIT_LOADER__', () => csharpString(tileScripts.editLoader))
  .replace('__TILE_EDIT_RUNTIME__', () => csharpString(tileScripts.editRuntime));
const homeLayout = await read('server/home-layout.cs');
const stableEntries = await read('server/stable-entries.cs');
const resourceLifecycle = await read('server/resource-lifecycle.cs');
const packageStartupIndex = await read('server/package-startup-index.cs');
const loadingBrand = await read('server/loading-brand.cs');
const nativeObservation = await read('server/native-job-observation.cs');
const installationSettings = await read('server/installation-settings.cs');
const scheduledBackendCall = await read('server/scheduled-backend-call.cs');
const backendArchives = await read('server/backend-archives.cs');
const queryBpm = await read('server/query-bpm.cs');
const queryFingerprint = await read('server/query-fingerprint.cs');
const unchangedReports = await read('server/unchanged-reports.cs');
// Every inserted value uses a function replacer: a string replacement would expand $&, $' and $` inside it.
const tenant = () => target.tenant;
// The build lane, which Execute compares with a package's inlay.target (src/package-target.mjs). A target
// without a name keeps the placeholder, and Execute then checks nothing.
if (target.name !== undefined && !/^[a-z0-9][a-z0-9.-]*$/.test(target.name)) throw Error(`Invalid native target name: ${target.name}`);
const nativeTargetName = () => target.name ?? '__NATIVE_TARGET__';
const verbatimJson = async name => { const text = JSON.stringify(JSON.parse(await read(name))).replaceAll('"','""'); return () => text; };
// NativeApps matches templates by id and digest. Repository file paths and notes stay out of the
// Function body, so a source copy that ships only the active template builds the same bytes.
const templateRegistryJson = async () => {
  const { note, ...registry }
  = JSON.parse(await read('native/host-entry-template-registry.json'));
  const text =
    JSON.stringify({ ...registry, templates: registry.templates.map(({ path, ...template }) => template) }).replaceAll('"','""');
  return () => text;
};
const backendReferenceGuard = (await read('server/backend-reference-guard.cs')).replace(
  '__BACKEND_REFERENCE_QUERY__', await verbatimJson('server/backend-references.json')
).replace(
  '__BACKEND_SCHEDULE_QUERY__', await verbatimJson('server/backend-native-schedules.json')
);
// NativeApps reads Inlay's active host entry template from its own
// release-pinned company file (fwEntryRead), using the same readers and
// descriptor as GetContent; it never reads the launch asset.
// A backend built without host functions gets an empty descriptor: a contract-only host entry then fails with a clear
// message. build-native-lane.mjs refuses a release without the template.
const frameworkDescriptor = frameworkFunctions.find(f => f.FunctionID === 'GetContent')?.Notes ?? '{}';
const frameworkAssetHelpers = (await read('server/framework-assets.cs')).replace('__DESCRIPTOR__', () => JSON.stringify(frameworkDescriptor));
const packageContextScope = await read('server/execute-package-context.cs');
const packageContextHelper = await read('server/use-package-context.cs');
const packageRetentionHelper = await read('server/package-retention-boundary.cs');
const packageRetentionFactory = await read('server/create-package-retention.cs');
const sig = (response, values) => values.map(([name, type], n) =>
  ({ Response: response, ParameterID: n + 1, Order: n + 1, ArgumentName: name, DataType: type, Optional: false, Description: '' }));
function fn(id, code, inputs, outputs, options = {}) {
  code = code.replace('//#include app-access.cs', () => appAccess).replace('//#include inlay-store.cs', () => inlayStore);
  if (/^\s*\/\/#include\s+/m.test(code)) throw Error(`Unresolved native source include in ${id}`);
  if(id==='Execute') code=packageRetentionFactory+'\n'+code;
  if(id==='AcquirePackage') code=packageRetentionHelper+'\n'+code;
  if (inputs.some(([name]) => name === 'iContext')) code = packageContextHelper + '\n' + code;
  return {
    FunctionID: id,
    Description: `Inlay ${id}`,
    Kind: 2,
    RequireTransaction: false,
    SingleRowMode: false,
    Private: false,
    Disabled: false,
    Invalid: false,
    Body: JSON.stringify({
      Code: code,
        Usings: 'using System;\r\nusing System.Linq;\r\nusing System.Collections.Generic;\r\nusing Newtonsoft.Json.Linq;'
          + (options.usings ?? '')
    }),
    FunctionSignature: [...sig(false, inputs), ...sig(true, outputs)],
    ...Object.fromEntries(Object.entries(options).filter(([k]) => k !== 'usings'))
  };
}
function library(id, guid, functions, services, assemblies = []) {
  return {
    Mode: 'Backup',
    Version: target.packageVersion,
    SystemCode: 'ERP',
    LibraryId: id,
    Library: {
      OriginalID: id,
      Description: id === 'Inlay' ? libraryDescription('shared application framework') : id,
      GlobalID: guid,
      EpicorVersion: target.epicorVersion,
      Revision: 1,
      Published: false,
      Private: false,
      Disabled: false,
      Mode: 0,
      AllowCustomCodeWidgets: false,
      AllowCustomCodeFunctions: true,
      // Database access for two purposes. server/inlay-store.cs reads Inlay's own protected rows from the FileStore
      // table, because FileStoreSvc hides them from users who are not security managers (read-only reference).
      // server/home-layout.cs writes Ice.ShellLayoutPersonal, where Kinetic keeps each user's Home page: Kinetic has no
      // method that changes another user's page, and that file runs only for security managers. Writing needs full
      // access (2); every other table stays out of reach because only the two tables below are referenced.
      DirectDBAccess: 2,
      OwnedByCompany: target.company,
      Owner: target.owner,
      Functions: functions,
      LibraryReferences: [
        ...['Newtonsoft.Json.dll', 'Epicor.ServiceModel.dll', ...assemblies].map(ReferenceID => ({ ReferenceType: 0, ReferenceID })),
        ...services.map(ReferenceID => ({ ReferenceType: 2, ReferenceID })),
        { ReferenceType: 1, ReferenceID: 'ICE.FileStore', Updatable: false },
        { ReferenceType: 1, ReferenceID: 'ICE.ShellLayoutPersonal', Updatable: true }
      ],
      LibraryMappings: [{ Company: target.company, Allowed: true }]
    }
  };
}
// Execute is composed twice from the same sources: unsplit (as it was, for the binding check) and with only the
// licence verifier inlined (it checks declared roots at install); the licence store moves with the licence
// administration region (server/execute-split.json).
const composeExecute = async licence => packageContextHelper + '\n' + (await read('server/package-ferry-boundary.cs'))
  + (await read('server/use-snapshot-copy.cs')) + '\n'
  + (await read('server/execute.cs')).replace('//#include licence.cs', () => licence)
    .replace('//#include app-access.cs', () => appAccess)
    .replace('//#include stable-entries.cs', () => stableEntries)
    .replace('//#include unchanged-reports.cs', () => unchangedReports)
    .replace('//#include resource-lifecycle.cs', () => resourceLifecycle)
    .replace('//#include package-startup-index.cs', () => packageStartupIndex)
    .replace('//#include loading-brand.cs', () => loadingBrand)
    .replace('//#include native-job-observation.cs', () => nativeObservation)
    .replace('//#include installation-settings.cs', () => installationSettings)
    .replace('//#include scheduled-backend-call.cs', () => scheduledBackendCall)
    .replace('//#include inlay-store.cs', () => inlayStore)
    .replace('//#include storage-secure.cs', () => storageSecure)
    .replace('//#include home-tiles.cs', () => homeTiles)
    .replace('//#include home-layout.cs', () => homeLayout)
    .replace('__PACKAGE_CONTEXT_SCOPE__', () => packageContextScope)
    .replaceAll('__TENANT__', tenant)
    .replaceAll('__NATIVE_TARGET__', nativeTargetName)
    .replaceAll('__MAX_DIRECT_PACKAGE_BYTES__', String(MAX_DIRECT_PACKAGE_BYTES))
    .replaceAll('__MAX_DIRECT_RESPONSE_BYTES__', String(MAX_DIRECT_RESPONSE_BYTES));
const splitConfig = JSON.parse(await read('server/execute-split.json'));
const unsplitExecute = await composeExecute(licenceCode);
const split = splitExecute(await composeExecute(licenceVerify), splitConfig, { licence: licenceCode });
// The checked bodies carry the prefix fn() gives Execute, so names it declares are seen as Execute's own.
if (report)
  Object.assign(report, {
    unsplitExecute: packageRetentionFactory + '\n' + unsplitExecute,
    splitExecute: packageRetentionFactory + '\n' + split.code,
    split,
    splitConfig,
    prologues: { licence: licenceCode }
  });
const shared = library('Inlay', 'dac96c1a-9009-4fbe-9600-9b3dc4b2b031', [
  ...frameworkFunctions,
  fn('Execute', split.code, [['iRequest', 'System.String']], [['oResponse', 'System.String']]),
  // Cold regions of Execute (server/execute-split.json): Private, called by Execute only, with its context carrier.
  ...split.functions.map(moved => fn(
    moved.id,
    moved.code,
    [['iRequestContext', 'System.Data.DataSet'], ['iRegion', 'System.Int32']],
    [['oDone', 'System.Boolean']],
    { Private: true }
  )),
  // Public: an app's licence status for the signed-in user (server/licence-status.cs), for apps with server code to
  // call inside their own requests. Paid server work verifies the keys from LicenceKeys against the app's own roots.
  fn(
    'LicenceStatus',
    licenceFunction(await read('server/licence-status.cs'), 'status', licenceCode),
    [['iAppId', 'System.String']],
    [['oStatus', 'System.String']],
    { Notes: 'inlay/licence/1' }
  ),
  // Public: the stored key texts an app verifies with its own roots (DEVELOPER-GUIDE.md, "Licenses for paid apps").
  fn(
    'LicenceKeys',
    licenceFunction(await read('server/licence-status.cs'), 'keys', licenceCode),
    [['iAppId', 'System.String']],
    [['oStatus', 'System.String']],
    { Notes: 'inlay/licence-keys/1' }
  ),
  // Public: the access check an app's own Function calls first (DEVELOPER-GUIDE.md, "Checking access in
  // your own Functions"). Same rule and live reads as Inlay's runtime; throws on anything but a pass.
  fn(
    'AppAccess',
    licenceFunction(await read('server/licence-status.cs'), 'access', licenceCode),
    [['iAppId', 'System.String']],
    [['oStatus', 'System.String']],
    { Notes: 'inlay/app-access/1' }
  ),
  fn(
    'SaveAcquisitionJournal',
    (await read('server/save-acquisition-journal.cs')).replaceAll('__TENANT__',tenant),
    [['iJournal','System.String'],['iExpectedHash','System.String']],
    [['oSuccess','System.Boolean'],['oMessage','System.String']],
    {Private:true,RequireTransaction:true}
  ),
  fn(
    'ScheduledBackend',
    await read('server/scheduled-backend.cs'),
    [['iAppId','System.String'],['iLibrary','System.String'],['iFunction','System.String'],['iParameters','System.String']],
    [['oResponse','System.String']],
    {Notes:'inlay.scheduled-backend.v1'}
  ),
  fn(
    'Backends',
    'bool iInstall = iMode == "install";\n' + (await read('server/job-progress.cs'))
      + (await read('server/backends.cs')).replace('//#include backend-archives.cs', () => backendArchives)
        .replace('//#include backend-reference-guard.cs', () => backendReferenceGuard)
        .replaceAll('__TENANT__',tenant),
    [['iContext', 'System.Data.DataSet'], ['iMode', 'System.String'], ['iOwned', 'System.String'], ['iJobId', 'System.String']],
    [['oSuccess', 'System.Boolean'], ['oBindings', 'System.String'], ['oMessage', 'System.String']],
    { Private: true }
  ),
  fn(
    'Queries',
    'bool iInstall = iMode == "install" || iMode == "delete";\n' + (await read('server/job-progress.cs'))
      + (await read('server/queries.cs')).replace('//#include query-fingerprint.cs', () => queryFingerprint)
        .replace('//#include query-bpm.cs', () => queryBpm),
    [['iContext', 'System.Data.DataSet'], ['iMode', 'System.String'], ['iOwned', 'System.String'], ['iJobId', 'System.String']],
    [['oSuccess', 'System.Boolean'], ['oBindings', 'System.String'], ['oMessage', 'System.String']],
    { Private: true }
  ),
  fn('Reports', 'bool iInstall = iMode == "install" || iMode == "repair";\n' + (await read('server/job-progress.cs')) + (await read('server/reports.cs')).replaceAll('__TENANT__', tenant), [['iContext', 'System.Data.DataSet'], ['iBindings', 'System.String'], ['iMode', 'System.String'], ['iOwned', 'System.String'], ['iJobId', 'System.String']], [['oSuccess', 'System.Boolean'], ['oBindings', 'System.String'], ['oMessage', 'System.String']], { Private: true }),
  fn(
    'Searches',
    'bool iInstall = iMode != \"verify\";\n' + (await read('server/job-progress.cs')) + (await read('server/searches.cs')),
    [
      ['iContext','System.Data.DataSet'], ['iMode','System.String'], ['iOwned','System.String'],
      ['iDependencies','System.String'], ['iJobId','System.String']
    ],
    [['oSuccess','System.Boolean'], ['oBindings','System.String'], ['oMessage','System.String']],
    { Private: true }
  ),
  fn(
    'Layers',
    'bool iInstall = iMode != "verify";\n' + (await read('server/job-progress.cs'))
      + nativeMetaFxCode(await read('server/layers.cs'), target),
    [['iContext','System.Data.DataSet'], ['iMode','System.String'], ['iOwned','System.String'], ['iJobId','System.String']],
    [['oSuccess','System.Boolean'], ['oBindings','System.String'], ['oMessage','System.String']],
    { Private: true }
  ),
  fn(
    'Schedules',
    'bool iInstall = iMode != "verify";\n' + (await read('server/job-progress.cs'))
      + (((await read('server/schedule-task-inventory.cs')) + '\n' + (await read('server/schedules.cs'))).replaceAll(
        '__SCHEDULE_PAGE_SIZE__', String(DEFAULT_SCHEDULE_PAGE_SIZE)
      )),
    [
      ['iContext','System.Data.DataSet'], ['iMode','System.String'], ['iOwned','System.String'],
      ['iDependencies','System.String'], ['iMenu','System.String'], ['iJobId','System.String']
    ],
    [['oSuccess','System.Boolean'], ['oBindings','System.String'], ['oMessage','System.String']],
    { Private: true }
  ),
  fn(
    'BpmForms',
    await read('server/bpm-forms.cs'),
    [['iMode','System.String'], ['iOwner','System.String'], ['iFormData','System.String'], ['iOwned','System.String']],
    [['oSuccess','System.Boolean'], ['oBinding','System.String'], ['oMessage','System.String']],
    { Private: true }
  ),
  fn(
    'BpmHolds',
    await read('server/bpm-holds.cs'),
    [['iMode','System.String'], ['iOwner','System.String'], ['iHoldData','System.String'], ['iOwned','System.String']],
    [['oSuccess','System.Boolean'], ['oBinding','System.String'], ['oMessage','System.String']],
    { Private: true }
  ),
  fn(
    'Bpm',
    'bool iInstall = iMode != "verify";\n' + (await read('server/job-progress.cs'))
      + (await read('server/compiler-diagnostic-policy.cs')) + (await read('server/bpm.cs')),
    [['iContext','System.Data.DataSet'], ['iMode','System.String'], ['iOwned','System.String'], ['iJobId','System.String']],
    [['oSuccess','System.Boolean'], ['oBindings','System.String'], ['oMessage','System.String']],
    { Private: true }
  ),
  fn(
    'Menus',
    'bool iInstall = iMode != "verify";\n' + (await read('server/job-progress.cs')) + (await read('server/menus.cs')),
    [
      ['iContext','System.Data.DataSet'], ['iMode','System.String'], ['iOwned','System.String'],
      ['iDependencies','System.String'], ['iMenu','System.String'], ['iJobId','System.String']
    ],
    [['oSuccess','System.Boolean'], ['oBindings','System.String'], ['oMessage','System.String']],
    { Private: true }
  ),
  fn(
    'StableEntryNative',
    await read('server/stable-entry-native.cs'),
    [['iRequest','System.String']],
    [['oResponse','System.String']],
    { Private: true, RequireTransaction: true }
  ),
  fn(
    'UserState',
    await nativeUserStateCode(root, target, await read('server/user-state.cs')),
    [['iAppId','System.String'], ['iRequest','System.String']],
    [['oResponse','System.String']],
    { Private: true, RequireTransaction: true }
  ),
  fn(
    'Data',
    (await read('server/data.cs')).replaceAll('__TENANT__', tenant),
    [
      ['iAppId','System.String'], ['iMode','System.String'], ['iDefaults','System.String'], ['iSeed','System.String'],
      ['iPayload','System.String'], ['iMenu','System.String']
    ],
    [['oSuccess','System.Boolean'], ['oData','System.String'], ['oMessage','System.String']],
    { Private: true }
  ),
  fn(
    'NativeApps',
    'bool iInstall = iMode != "verify";\n' + (await read('server/job-progress.cs'))
      + nativeMetaFxCode(
        (await read('server/native-apps.cs')).replace('__HOST_ENTRY_TEMPLATES__', await templateRegistryJson()).replace(
          '//#include framework-assets.cs', () => frameworkAssetHelpers
        ),
        target
      ),
    [
      ['iContext','System.Data.DataSet'], ['iMode','System.String'], ['iOwned','System.String'],
      ['iMenu','System.String'], ['iJobId','System.String']
    ],
    [['oSuccess','System.Boolean'], ['oBindings','System.String'], ['oMessage','System.String']],
    { Private: true }
  ),
  fn(
    'AcquirePackage',
    (await read('server/package-ferry-boundary.cs')) + '\n' + (await read('server/use-snapshot-session.cs')) + '\n' + (((
      await read('server/resource-manifest-contract.cs')
    ) + '\n' + (await read('server/acquire-package.cs'))).replaceAll('__ARCHIVE_PAGE_SIZE__', String(DEFAULT_ARCHIVE_PAGE_SIZE))),
    [
      ['iSource','System.String'], ['iByteLength','System.Int64'], ['iSha256','System.String'],
      ['iRequestId','System.String'], ['iRetention','System.Data.DataSet']
    ],
    [['oContext','System.Data.DataSet'], ['oSuccess','System.Boolean'], ['oMessage','System.String'], ['oCleanup','System.Data.DataSet']],
    { Private: true }
  ),
  fn(
    'ValidatePackage',
    await read('server/validate-package.cs'),
    [['iContext', 'System.Data.DataSet']],
    [['oSuccess', 'System.Boolean'], ['oManifest', 'System.String'], ['oMessage', 'System.String']],
    { Private: true }
  )
], [
  'ICE:BO:GenXData', 'ICE:BO:BpMethod', 'ICE:BO:BpHolds', 'ICE:BO:InfoPromptForm', 'ICE:Lib:SessionMod',
  'ICE:BO:SysTask', 'ICE:BO:SysAgent', 'ICE:BO:NamedSearch', 'ICE:BO:QuickSearch', 'ICE:Lib:MetaFX',
  'ICE:Lib:FileStore', 'ICE:BO:UserFile', 'ICE:BO:Menu', 'ICE:Lib:EfxLibraryDesigner', 'ICE:BO:BAQDesigner',
  'ICE:BO:DynamicQuery', 'ICE:BO:DynamicReport', 'ICE:BO:Report', 'ICE:Rpt:BAQReport', 'ICE:BO:ReportMonitor',
  'ICE:Proc:ScheduledFunction',
  // Home Tiles: published layouts (server/home-layout.cs, ShellLayoutSvc) and who a security code lets in (SecuritySvc).
  'ICE:BO:ShellLayout', 'ICE:BO:Security'
], ['System.IO.Compression.dll', 'System.Xml.dll', 'Epicor.MetaFX.Core.dll', ...(target.additionalBackendAssemblies ?? [])]);
// Ferry transfers files; Inlay installation/activation run on the task agent.
shared.Library.LibraryReferences.push({ ReferenceType: 3, ReferenceID: 'Ferry', Updatable: false });
shared.Library.LibraryReferences.push({ ReferenceType: 3, ReferenceID: 'CallLib', Updatable: false });
return shared;
}
