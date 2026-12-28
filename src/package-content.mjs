import { validatePackageKind } from '../runtime/src/providers/resource-contract.mjs';
import { verifyExtractedPackage } from './cache-integrity.mjs';
import { validateMetadata } from './contracts.mjs';
import { inspectLayerRecord } from './layer-package.mjs';
import { assembleAssets } from '../runtime/src/providers/asset-assembly.mjs';
import { hostEntryTemplateDigest, requestsActiveTemplate } from './host-entry-template.mjs';

// Pure Inlay semantic validation. Archive acquisition is supplied by the caller.
export async function validatePackageContent(files, manifest, { readComponentArchive } = {}) {
  if (manifest.format !== 2 || manifest.loader !== 2 || manifest.protocol !== 1 || manifest.backend !== 1) throw Error('PACKAGE_INCOMPATIBLE');
  const kind = validatePackageKind(manifest);
  const metadata = validateMetadata(manifest);
  if (kind === 'resources') { await verifyExtractedPackage(files, { appId: manifest.appId, revision: manifest.revision, kind }); return metadata; }
  for (const backend of metadata.backends) {
    if (!files.has(backend.path) || !manifest.files?.[backend.path]) throw Error('Declared backend package is missing');
    const pkg = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files.get(backend.path)));
    if (pkg.Mode !== 'Backup'
      || pkg.LibraryId !== backend.library
      || pkg.Library?.OriginalID !== backend.library
      || !Array.isArray(pkg.Library.Functions)
      || !pkg.Library.Functions.length
      || !Array.isArray(pkg.Library.LibraryReferences))
      throw Error('Backend must be a complete EFXJ backup matching its declared library');
    if (pkg.Library.Private || pkg.Library.Disabled) throw Error('Packaged backend must be public and enabled');
    const referenceIds = new Set();
    for (const reference of pkg.Library.LibraryReferences.filter(r => r.ReferenceType === 3)) {
      const id = reference.ReferenceID;
      if (typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9]*$/.test(id) || referenceIds.has(id.toLowerCase()))
        throw Error('Invalid or duplicate backend library reference');
      if (metadata.backends.some(b => b.library.toLowerCase() === id.toLowerCase()))
        throw Error('Backend library references must name existing shared libraries; references to app-owned libraries require identity remapping');
      referenceIds.add(id.toLowerCase());
    }
    for (const dependency of metadata.dependencies.filter(d => d.library === backend.library)) {
      const fn = pkg.Library.Functions.find(f => f.FunctionID === dependency.function);
      if (!fn || fn.Kind !== 2 || fn.Private || fn.Disabled || fn.Invalid || fn.Notes !== dependency.contract)
        throw Error('Packaged backend does not provide the declared public contract');
    }
  }
  for (const query of metadata.queries) {
    if (!files.has(query.path) || !manifest.files?.[query.path]) throw Error('Declared query package is missing');
    const entries = await readComponentArchive(files.get(query.path));
    if (!entries.has('BAQVersion') || !entries.has('DynamicQuery') || !entries.has('DynamicQueryDesign')) throw Error('Incomplete native BAQ package');
    const allowed = ['BAQVersion', 'DynamicQuery', 'DynamicQueryDesign', 'QueryDependencies', ...(query.kind === 'ubaq' ? ['version','BpMethodDataset'] : [])];
    if ([...entries.keys()].some(k => !allowed.includes(k)))
      throw Error('Unsupported BAQ component; updatable query artifacts require an explicit UBAQ declaration');
    if (query.kind === 'ubaq' && (!entries.has('version') || !entries.has('BpMethodDataset')))
      throw Error('UBAQ package must include its native update directives');
  }
  for (const report of metadata.reports) {
    if (!files.has(report.path) || !manifest.files?.[report.path]) throw Error('Declared report RDL is missing');
  }
  for (const search of metadata.searches) {
    if (!files.has(search.path) || !manifest.files?.[search.path]) throw Error('Search tableset is missing');
    const ds = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files.get(search.path)));
    const table = search.kind === 'quick-search' ? 'QuickSearch' : 'NamedSearch';
    const allowed = table === 'QuickSearch'
      ? ['QuickSearch','QuickSearchCriteria','QuickSearchValueList','ExtensionTables']
      : ['NamedSearch','ControlSetting','WhereClause','ExtensionTables'];
    if (!ds
      || Object.keys(ds).some(k => !allowed.includes(k))
      || Object.values(ds).some(v => !Array.isArray(v))
      || ds[table]?.length !== 1
      || (ds.ExtensionTables?.length ?? 0))
      throw Error('Search package must contain exactly one complete search');
    const row = ds[table][0];
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('Invalid search parent row');
    if ((
      row.QuickSearchID ?? row.NSId
    ) !== search.id || row.SystemFlag || row.BaseDefault || row.ContextDefault || row.SuppressBaseSearch || row.IsDefault)
      throw Error('Packaged searches cannot replace system or default searches');
    const key = table === 'QuickSearch' ? 'QuickSearchID' : 'NSId';
    for (const [name, rows] of Object.entries(ds)) {
      if (name === 'ExtensionTables') continue;
      for (const child of rows) {
        if (!child || typeof child !== 'object' || Array.isArray(child) || child[key] !== search.id) throw Error('Search package contains unrelated rows');
        if (table === 'NamedSearch'
          && ((child.SearchForm !== undefined && child.SearchForm !== row.SearchForm)
            || (child.CalledFrom !== undefined && child.CalledFrom !== row.CalledFrom)))
          throw Error('Named Search child identity mismatch');
      }
    }
  }
  for (const tile of metadata.tiles ?? [])
    if (tile.view.kind === 'custom' && (!files.has(tile.view.module) || !manifest.files?.[tile.view.module]))
      throw Error(`Tile ${tile.id}: its view module ${tile.view.module} is not in the package`);
  for (const layer of metadata.layers) {
    if (!files.has(layer.path) || !manifest.files?.[layer.path]) throw Error('Customization layer is missing');
    inspectLayerRecord(JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(files.get(layer.path))), layer);
  }
  for (const app of metadata.nativeApps) {
    // Inlay supplies the template at activation; there is no file to check.
    if (requestsActiveTemplate(app)) continue;
    if (!files.has(app.path) || !manifest.files?.[app.path]) throw Error('Native app package is missing');
    const content = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files.get(app.path)));
    const expected = 'Ice.UIDbd.' + app.id;
    const sections = ['layout.jsonc','events.jsonc','dataviews.jsonc','rules.jsonc','tools.jsonc','strings.jsonc','patch.jsonc'];
    if (content.ViewId !== expected
      || !content.Files
      || Object.keys(content.Files).length !== sections.length
      || sections.some(k => typeof content.Files[k] !== 'string'))
      throw Error('Native app requires exactly seven sections and its declared view identity');
    for (const key of sections) {
      const section = JSON.parse(content.Files[key]);
      if (!section || typeof section !== 'object' || Array.isArray(section) || (section.imports?.length ?? 0))
        throw Error('Native apps must be self-contained JSON sections');
    }
    const layout = JSON.parse(content.Files['layout.jsonc']).layout;
    if (layout?.namespace !== expected || layout?.name !== app.id) throw Error('Native layout identity does not match its declaration');
    // A carried template must be the exact bytes its digest names. Whether
    // that digest is a template Inlay supports is checked at activation.
    if (app.hostEntry && await hostEntryTemplateDigest(content.Files) !== app.hostEntry.templateDigest)
      throw Error(
        'The packaged host entry template does not match its declared templateDigest. Rebuild it from the template, or remove the file, path and templateDigest to use Inlay\'s active template'
      );
  }
  await assembleAssets(files, manifest);
  return metadata;
}
