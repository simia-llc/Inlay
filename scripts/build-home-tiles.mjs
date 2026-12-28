// Builds the Home Tiles app (docs/HOME-TILES.md): the placement editor and the directives that add tiles to the Kinetic
// Home page and store where the user moves them. A directive export names the Epicor release, so the package is per build lane:
//   node scripts/build-home-tiles.mjs --target epicor-12.2-efcore --revision 1.0.0-epicor12.2 --output-dir <folder>
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { themeInitSource } from '../web/theme.mjs';
import { bundle } from '../runtime/scripts/bundle-runtime.mjs';
import { packageAssetTree } from '../runtime/scripts/package-assets.mjs';
import { buildZip } from '../runtime/scripts/zip-builder.mjs';
import { readOfflineZip as readZip } from '../runtime/scripts/offline-zip.mjs';
import { inspectPackage, expandAppMenu, APP_MENU_DEFAULTS } from './offline-package-input.mjs';
import { HOST_ENTRY_CONTRACT } from '../src/host-entry-template.mjs';
import { injectTemplateContent } from './template-content.mjs';
import { buildOutput } from './build-output.mjs';
import { nativeBuildTarget, option } from './native-build-target.mjs';
import { injectAbout } from '../src/about.mjs';
import { sourceCommit, stampOwnBuild } from './build-stamp.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const NONE = '00000000-0000-0000-0000-000000000000';
const PAGE = JSON.stringify({ wellknownType: 2, namespace: 'Ice.Tablesets', name: 'HomePageTableset', assembly: 'Ice.Contracts.BO.ShellLayout', options: 2, elementType: null, genericArguments: null });
const LAYOUT = ['homePageType', 'subType', 'layoutId'].map(name => [name, 'System.String', 'INPUT']);
const DIRECTIVES = [
  { id: 'Home', code: 'directive.cs', path: 'bpm/home.bpm', method: 'GetHomePageForUser', name: 'InlayHomeTiles', title: 'Add Inlay tiles',
    directiveId: '6d0f3c52-8f0b-4c7e-9a51-2b7c94e1d860', stepId: 'b1a3f0de-55a2-4f0e-8a43-7c1f2d9e6b04',
    arguments: [...LAYOUT, ['warningLayoutNoAccess', 'System.String', 'OUTPUT'], ['result', 'Ice.Tablesets.HomePageTableset', 'RETVAL', PAGE]] },
  { id: 'HomeSave', code: 'save.cs', path: 'bpm/home-save.bpm', method: 'UpdateHomePageForUser', name: 'InlayHomeTilesSave', title: 'Store the places of Inlay tiles',
    directiveId: '0c9b7e14-6a3d-4d58-b2f7-91e5a8c3d046', stepId: '5e27d9a1-3c84-4b6f-a0d2-f8b61c7e4935',
    arguments: [...LAYOUT, ['homePageData', 'Ice.Tablesets.HomePageTableset', 'INPUT', PAGE]] },
  // Administrator edits of another user's Home page (server/home-layout.cs): the read stamp runs after Inlay's tiles
  // are added, and the guard runs before Kinetic saves.
  { id: 'HomeStamp', code: 'stamp.cs', path: 'bpm/home-stamp.bpm', method: 'GetHomePageForUser', name: 'InlayHomeReadStamp', title: 'Mark when the page was read',
    directiveId: '3f8e2a61-4b7d-4c19-a5e0-8d2c6b9f1e47', stepId: '9a4c1e73-2d8b-4f65-b0a7-e3f5d2c18b96', order: 200,
    arguments: [...LAYOUT, ['warningLayoutNoAccess', 'System.String', 'OUTPUT'], ['result', 'Ice.Tablesets.HomePageTableset', 'RETVAL', PAGE]] },
  { id: 'HomeGuard', code: 'guard.cs', path: 'bpm/home-guard.bpm', method: 'UpdateHomePageForUser', name: 'InlayHomeSaveGuard', title: 'Refuse a save older than an administrator change',
    directiveId: 'c2d75b18-9e46-4a3f-8b21-6f0e4d9a7c35', stepId: '71b9e4c2-5a3d-4e8f-9c06-2b8d1f7a4e53', phase: 'pre',
    arguments: [...LAYOUT, ['homePageData', 'Ice.Tablesets.HomePageTableset', 'INPUT', PAGE]] }
];
const methodCode = directive => `Ice.BO.ShellLayout.${directive.method}`;
const ORDER = 100;
const phaseOf = directive => directive.phase ?? 'post';
const orderOf = directive => directive.order ?? ORDER;
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\n', '&#xA;');
const row = (name, fields) => `<${name}>${Object.entries(fields).map(([field, value]) => `<${field}>${escape(value)}</${field}>`).join('')}</${name}>`;

// A Kinetic directive export (.bpm) with one pre- or post-processing directive that runs one block of custom code.
// The body is exactly what Kinetic stores, its empty AdditionalReferences list included: Inlay compares the two after import.
export function homeDirective(directive, code, target) {
  const common = { Source: 'BO', BpMethodCode: methodCode(directive) };
  const last = { SysRevID: 0, SysRowID: NONE, BitFlag: 0, RowMod: '' };
  const argument = ([BpArgumentName, Type, Direction, TypeInfo], Order) =>
    row('BpArgument', { ...common, Order, BpArgumentName, Type, Direction, ...(TypeInfo ? { TypeInfo } : {}), SystemFlag: false, ...last });
  const body = '<DirectiveDefinition2 xmlns="clr-namespace:Ice.Lib.Bpm.Model;assembly=Ice.Lib.Bpm.Shared" xmlns:icbb="clr-namespace:Ice.Contracts.BO.BpMethod;assembly=Ice.Contracts.BO.BpMethod" xmlns:ilbma="clr-namespace:Ice.Lib.Bpm.Model.Actions;assembly=Ice.Lib.Bpm.Shared" xmlns:scg="clr-namespace:System.Collections.Generic;assembly=System.Private.CoreLib" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" AdditionalUsings="" Version="3">'
    + '<DirectiveDefinition2.AdditionalReferences><scg:List x:TypeArguments="icbb:ReferencesGroup" Capacity="0" /></DirectiveDefinition2.AdditionalReferences>'
    + '<DirectiveDefinition2.Nodes><x:Reference>__ReferenceID0</x:Reference></DirectiveDefinition2.Nodes>'
    + `<DirectiveDefinition2.StartNode><DirectiveStep Next="{x:Null}" x:Name="__ReferenceID0" DisplayName="${directive.title}" Id="${directive.stepId}"><DirectiveStep.Action>`
    + `<ilbma:CustomCodeAction Code="${escape(code)}" ExecutionRule="OnceForAllAffected" Id="0" IsAsync="False" PrimaryTable="" RecordMode="Nothing" TerminateOnError="False" ValidationState="NotConfigured" />`
    + '</DirectiveStep.Action><DirectiveStep.VisualProperties><VisualPropertiesStorage><x:Int64 x:Key="ElementX">320</x:Int64><x:Int64 x:Key="ElementY">120</x:Int64></VisualPropertiesStorage></DirectiveStep.VisualProperties></DirectiveStep></DirectiveDefinition2.StartNode>'
    + '<DirectiveDefinition2.Variables><scg:List x:TypeArguments="DirectiveVariable2" Capacity="0" /></DirectiveDefinition2.Variables>'
    + '<DirectiveDefinition2.VisualProperties><VisualPropertiesStorage><x:Int64 x:Key="ElementX">10</x:Int64><x:Int64 x:Key="ElementY">10</x:Int64><LinkProperties x:Key="ExitLink" DestinationConnectorId="1" SourceConnectorId="4"><LinkProperties.Points><Point>74,62</Point><Point>415,120</Point></LinkProperties.Points></LinkProperties></VisualPropertiesStorage></DirectiveDefinition2.VisualProperties></DirectiveDefinition2>';
  const dataset = '<BpMethodDataSet xmlns="http://www.epicor.com/Ice/300/BO/BpMethod/BpMethod">'
    + row('BpMethod', {
      ...common, SystemCode: 'ICE', ObjectNS: 'BO', BusinessObject: 'ShellLayout', Name: directive.method, HasRootTransaction: false, SignatureStatus: 1,
      Disabled: false, SystemFlag: false, DebugMode: false, DumpSources: false, AdvTracing: false, HasOutdatedDirectives: false,
      HasPreProcessing: phaseOf(directive) === 'pre', HasBaseProcessing: false, HasPostProcessing: phaseOf(directive) === 'post', IsMDRSEnabled: true, ...last
    })
    + directive.arguments.map(argument).join('')
    + row('BpDirective', {
      DirectiveID: directive.directiveId, ...common, DirectiveType: phaseOf(directive) === 'pre' ? 1 : 3, Name: directive.name, Order: orderOf(directive), IsEnabled: true, ReenterMax: 1000, PreventDeadloops: false,
      VisibilityScope: 0, Company: target.company, DirectiveGroup: 'InlayHomeTiles', IsUpToDate: true, Body: body, Description: '', IsProtected: false,
      DisplayOrder: orderOf(directive), CompilerDiagnostics: '', ...last
    })
    + '</BpMethodDataSet>';
  return buildZip({ version: Buffer.from(target.packageVersion + '.0\n'), BpMethodDataset: Buffer.from(dataset) }, 8);
}

export async function buildHomeTiles({ revision, target }) {
  const read = async path => (await readFile(resolve(root, path), 'utf8')).replace(/\r\n/g, '\n');
  const about = { name: 'Home Tiles', description: 'Puts tiles from Inlay apps on the Kinetic Home page.' };
  const shared = await read('apps/home-tiles/page.cs'), directives = {};
  for (const one of DIRECTIVES) directives[one.path] = homeDirective(one, shared + await read(`apps/home-tiles/${one.code}`), target);
  const built = await packageAssetTree({ appId: 'inlay-home-tiles', revision, files: {
    'index.html': injectAbout(injectTemplateContent(await read('apps/home-tiles/index.html'), '<!--THEME_INIT-->', `<script>${themeInitSource}</script>`),
      { version: revision, commit: sourceCommit(root) }, about),
    'app.css': `${await read('web/design.css')}\n${await read('apps/home-tiles/style.css')}\n${await read('apps/home-tiles/admin.css')}`,
    'app.js': await bundle(resolve(root, 'apps/home-tiles/app.mjs'), root),
    ...directives
  }, slots: [{ name: 'HOST_CSS', type: 'style', files: ['app.css'] }, { name: 'HOST_APP', type: 'script', files: ['app.js'] }] });
  built.manifest.inlay = {
    name: about.name, framework: 2, dependencies: [], target: target.name,
    bpm: DIRECTIVES.map(one => ({ id: one.id, path: one.path, source: 'BO', method: methodCode(one), phase: phaseOf(one), scope: 'company', enabled: true, order: orderOf(one), directiveId: one.directiveId })),
    // No menu item: every user reaches Home Tiles through Edit Home on the Home page. An app without menu items is
    // open to anyone signed in, and the editor saves only the user's own layout unless they are an administrator.
    // The launch route stays as the shortcut in Inlay > All apps, where administrators open the whole app.
    nativeApps: [{ id: APP_MENU_DEFAULTS.nativeAppId, title: about.name, hostEntry: { contract: HOST_ENTRY_CONTRACT, selector: 'active' } }],
    launch: { kind: 'native-app', id: APP_MENU_DEFAULTS.nativeAppId }
  };
  const files = Object.fromEntries(await readZip(built.variants.deflate.bytes));
  // The Inlay checkout this package is built with, except in a release build (build-stamp.mjs stampOwnBuild).
  files['manifest.json'] = Buffer.from(JSON.stringify(stampOwnBuild(expandAppMenu(built.manifest), root)));
  const bytes = buildZip(files, 8);
  await inspectPackage(bytes);
  return bytes;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = await nativeBuildTarget(root), out = buildOutput(root);
  const revision = option(process.argv, '--revision') ?? `1.0.0-${target.name}`;
  const bytes = await buildHomeTiles({ revision, target });
  await mkdir(out, { recursive: true });
  // A revision's bytes never change once built.
  await writeFile(resolve(out, `inlay-home-tiles-${revision}.zip`), bytes, { flag: 'wx' });
  console.log(`Built inlay-home-tiles-${revision}.zip (${bytes.length} bytes). Local build only.`);
}
