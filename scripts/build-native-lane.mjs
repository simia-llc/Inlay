import { readFile, writeFile, mkdir, access, readdir, rm } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { assertNoMachinePaths } from './machine-path-guard.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { nativeBuildTarget, option } from './native-build-target.mjs';
import { buildSharedBackend } from './shared-backend-build.mjs';
import { readViewFolder, writeViewFolder } from './view-folder.mjs';
import { distDir } from './scratch.mjs';
import { BUILD_ID_PATTERN, sourceCommit } from './build-stamp.mjs';
import { readShippedApps, assertNoShippedAppConflicts } from './shipped-apps.mjs';
import { assertNoBuilderIdentities } from './package-identity-guard.mjs';

// A release view is written once per candidate, never over an existing one.
const assertNewFolder = async folder => {
  try {
    await access(folder);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  throw Error(`${folder} already exists`);
};

const root = resolve(import.meta.dirname, '..');
if (!option(process.argv, '--target')) throw Error('Select --target explicitly for a release build');
const target = await nativeBuildTarget(root);
const version = option(process.argv, '--version');
if (!version || !/^[A-Za-z0-9._-]+$/.test(version)) throw Error('Supply an immutable --version');
const schema = option(process.argv, '--native-schema');
if (!schema) throw Error('Supply --native-schema from a fresh target export');
// Inlay builds carry no licence trust, so there are no test-trust builds; licence trust belongs to the apps.
if (option(process.argv, '--licence-test-trust'))
  throw Error('--licence-test-trust is retired: Inlay carries no licence trust; a test build of an app declares the test root');
// --build-id: the neutral build ID a release records instead of a commit (build-stamp.mjs). Every builder this
// script runs inherits it through INLAY_BUILD_ID.
const buildId = option(process.argv, '--build-id');
if (buildId !== undefined) {
  if (!BUILD_ID_PATTERN.test(buildId)) throw Error('--build-id may hold only letters, digits, ".", "_" and "-", starting with a letter or digit.');
  process.env.INLAY_BUILD_ID = buildId;
}
const output = resolve(root, option(process.argv, '--output-dir') ?? resolve(distDir(root), 'native', target.name, version));
await mkdir(resolve(output, '..'), { recursive: true });
// A failed candidate remains available for diagnosis. Never replace an identity.
await mkdir(output);
const chunkBytes = option(process.argv, '--ferry-chunk-bytes');
execFileSync(process.execPath, [resolve(root, 'scripts/build-v2-host.mjs'), '--target', target.name,
  '--version', version, '--company', target.company, '--owner', target.owner, '--tenant', target.tenant,
  '--native-schema', resolve(schema), '--output-dir', output, ...(chunkBytes ? ['--ferry-chunk-bytes', chunkBytes] : [])], { cwd: root, stdio: 'pipe' });
execFileSync(process.execPath, [resolve(root, 'scripts/build-v2-applications-view.mjs'), '--view-id', 'Ice.UIDbd.Inlay',
  '--output-dir', output], { cwd: root, stdio: 'pipe' });
// The release view, as a view folder (scripts/view-folder.mjs): Applications (Ice.UIDbd.Inlay) for the
// target company. Inlay has no setup view; the Simia installer runs FrameworkSetup for each company.
const applications = await readViewFolder(resolve(output, 'views/InlayV2'));
await assertNewFolder(resolve(output, 'views/Inlay'));
await writeViewFolder(resolve(output, 'views/Inlay'), { ...applications, companyId: target.company });
const host = JSON.parse((await readFile(resolve(output, 'InlayHost.efxj'), 'utf8')).replace(/^\ufeff/, ''));
// Contract-only host entries read Inlay's active template from the framework asset.
if (!JSON.parse(host.Library.Functions.find(fn => fn.FunctionID === 'GetContent')?.Notes ?? '{}').hostEntry)
  throw Error('The host build carries no host entry template');
// Shared compatibility endpoints read the same immutable native-host asset.
// The build ID (the --build-id value, else the source commit), as the About panels show it (build-stamp.mjs),
// recorded in the lane manifest's "commit" field.
const commit = sourceCommit(root);
const backend = await buildSharedBackend({ root, target, frameworkFunctions: host.Library.Functions });
const bytes = Buffer.from('\ufeff' + JSON.stringify(backend));
await writeFile(resolve(output, 'Inlay.efxj'), bytes, { flag: 'wx' });
const hostManifest = JSON.parse(await readFile(resolve(output, 'host-manifest.json'), 'utf8'));
// The two reference apps come with every Inlay install: Inlay Reference and Inlay Hybrid Demo,
// installed and activated after the shared components (INSTALLING.md). Reference carries
// queries built for this lane, so its revision names the lane; Hybrid Demo has no lane-specific content.
// The packages are built for this lane's company, which is written into their bytes; Inlay sets the backend's
// company and owner and the view's company for the receiving company at install.
const laneVersion = target.name.match(/^epicor-(\d+\.\d+)/);
if (!laneVersion) throw Error(`Build target ${target.name} does not start with epicor-<major>.<minor>, so the Reference revision cannot name its lane.`);
const laneTag = 'epicor' + laneVersion[1];
// --app-build <appId>=<n>[,<appId>=<n>...]: a bundled app changed since a release that shipped it at this label, so
// its revision gets the build tag "-build.<n>" (src/version-text.mjs shows it as the same version). A stored revision
// never takes new bytes, and an installer skips an app already active at the pinned revision.
const bundledIds = ['inlay-reference', 'inlay-hybrid-demo', 'inlay-home-tiles'];
const appBuilds = {};
for (const entry of (option(process.argv, '--app-build') ?? '').split(',').filter(Boolean)) {
  const match = /^([a-z0-9-]+)=([1-9]\d*)$/.exec(entry);
  if (!match || !bundledIds.includes(match[1])) throw Error(`--app-build takes <appId>=<whole number from 1>, with appId one of ${bundledIds.join(', ')}`);
  appBuilds[match[1]] = match[2];
}
const tagged = (appId, revision) => revision + (appBuilds[appId] ? `-build.${appBuilds[appId]}` : '');
const referenceRevision = tagged('inlay-reference', `${version}-${laneTag}`);
const hybridRevision = tagged('inlay-hybrid-demo', version);
const homeTilesRevision = tagged('inlay-home-tiles', `${version}-${laneTag}`);
const work = resolve(output, 'apps-build');
const run = (script, args) => execFileSync(process.execPath, [resolve(root, script), ...args, '--output-dir', work], { cwd: root, stdio: 'pipe' });
run('scripts/build-hybrid-view.mjs', ['--company', target.company]);
run('scripts/build-hybrid.mjs', ['--revision', hybridRevision]);
run('scripts/build-reference.mjs', [
  '--target', target.name, '--company', target.company, '--owner', target.owner, '--tenant', target.tenant,
  '--revision', referenceRevision
]);
// Home Tiles (docs/HOME-TILES.md) ships with Inlay. Its directive exports name the Epicor release, so its revision
// names the lane too. Unlike the reference apps it changes the Home page for everyone in a company once active,
// so an installer offers it as a step of its own.
run('scripts/build-home-tiles.mjs', [
  '--target', target.name, '--company', target.company, '--owner', target.owner, '--tenant', target.tenant,
  '--revision', homeTilesRevision
]);
await mkdir(resolve(output, 'apps'));
const bundledApps = [];
for (const [appId, revision] of [['inlay-reference', referenceRevision], ['inlay-hybrid-demo', hybridRevision], ['inlay-home-tiles', homeTilesRevision]]) {
  const file = `apps/${appId}-${revision}.zip`, zip = await readFile(resolve(work, `${appId}-${revision}.zip`));
  await writeFile(resolve(output, file), zip, { flag: 'wx' });
  bundledApps.push({ appId, revision, file, sha256: createHash('sha256').update(zip).digest('hex') });
}
await rm(work, { recursive: true });
// A revision a release already shipped for this company must keep its bytes (scripts/shipped-apps.mjs).
// A refused build stays for diagnosis.
assertNoShippedAppConflicts(
  await readShippedApps(resolve(root, option(process.argv, '--shipped-apps') ?? 'native/shipped-apps.json')),
  target.company,
  bundledApps
);
const manifest = { schema: 'inlay/native-lane/1', version, commit, target,
  libraries: ['InlayCarrier', 'InlayHost', 'Inlay'],
  applications: ['views/Inlay'],
  apps: bundledApps,
  backendFunctions: backend.Library.Functions.map(fn => fn.FunctionID),
  backendSha256: createHash('sha256').update(bytes).digest('hex'),
  host: hostManifest.installation,
  nativeCompilationVerified: false, installed: false,
  dependencyContract: 'inlay/native-dependencies/1' };
await writeFile(resolve(output, 'lane-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
// No built file, and no entry inside a built ZIP, may carry a user name in a native user field
// (scripts/package-identity-guard.mjs) or a path from this machine (scripts/machine-path-guard.mjs).
// A refused build stays for diagnosis.
const builtFiles = {};
for (const entry of await readdir(output, { recursive: true, withFileTypes: true })) if (entry.isFile()) {
  const path = resolve(entry.parentPath, entry.name);
  builtFiles[relative(output, path)] = await readFile(path);
}
const expandedFiles = await assertNoBuilderIdentities(builtFiles, { allowedUsers: [target.owner] });
assertNoMachinePaths(expandedFiles, { roots: [root] });
console.log(JSON.stringify({ output, ...manifest }, null, 2));
