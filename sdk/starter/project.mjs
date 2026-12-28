// Reads an app's inlay-app.json and builds its Inlay package: the installable release package, or the development
// build that loads the app's page, styles and scripts from the developer's disk while `inlay-app dev` runs.
// Uses only Inlay's own packaging scripts, the same ones the developer guide's builder uses.
import { readFile, writeFile, mkdir, realpath, rename, rm } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { resolve, relative, sep, isAbsolute } from 'node:path';
import { compileFunction } from 'node:vm';
import { packageAssetTree } from '../../runtime/scripts/package-assets.mjs';
import { safePath } from '../../runtime/src/providers/package-integrity.mjs';
import { buildOfflineZip } from '../../runtime/scripts/offline-zip.mjs';
import { inspectPackage, expandAppMenu } from '../../scripts/offline-package-input.mjs';
import { addCharts } from './charts.mjs';
import { addThree } from './three.mjs';
import { addProvider, PROVIDER_KEYS } from './providers.mjs';
import { devLoaderSource, DEV_SLOT, DEV_LOADER_PATH } from './dev-loader.mjs';
import { builtWith } from '../built-with.mjs';

export const INLAY_ROOT = resolve(import.meta.dirname, '../..');
export const CONFIG_FILE = 'inlay-app.json';

const fail = message => { throw Object.assign(Error(message), { code: 'INLAY_APP_CONFIG' }); };
const APP_ID = /^[a-z0-9][a-z0-9.-]*$/;
const REVISION = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const COMPONENT_ID = /^[A-Za-z][A-Za-z0-9]*$/;
const PARAMETER = /^[A-Za-z_][A-Za-z0-9_]*$/;
// A .NET type by its full name, as Kinetic stores Function parameters (System.String, System.Data.DataSet,
// System.Int32[], System.Environment+SpecialFolder); generic arguments in square brackets are allowed.
const TYPE_NAME = /^[A-Za-z_][A-Za-z0-9_]*([.+][A-Za-z_][A-Za-z0-9_`]*)+(\[.*\])?$/;
// Contracts as the package format accepts them (src/contracts.mjs), ending in a version.
const CONTRACT = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*\.v[0-9]+$/;
// The keys of the manifest's inlay block that Inlay reads (DEVELOPER-GUIDE.md, "Manifest reference",
// and the tiles and extension points sections). Others are packaged as written, with a warning, so a typo such as
// "seeddata" does not silently drop data.
const INLAY_KEYS = ['name', 'accessMenu', 'menu', 'nativeApps', 'menus', 'launch', 'dependencies', 'queries', 'reports', 'searches',
  'layers', 'configuration', 'seedData', 'dataHistory', 'schedules', 'bpm', 'requires', 'capabilities', 'icon', 'brand', 'licence',
  'tiles', 'extensionPoints'];
// C# keywords cannot name a parameter without "@"; Kinetic generates the Function's variables from these names.
const CSHARP_KEYWORDS = new Set(('abstract as base bool break byte case catch char checked class const continue decimal default delegate do ' +
  'double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long ' +
  'namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof ' +
  'stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while').split(' '));
const CONFIG_KEYS = ['appId', 'name', 'revision', 'target', 'page', 'styles', 'scripts', 'assets', 'server', ...PROVIDER_KEYS, 'inlay'];

// The Kinetic release each build target is for, as developers know them.
export const RELEASES = { 'epicor-11.3.200-ef6': '2024.2', 'epicor-12.1-ef6': '2025.2', 'epicor-12.2-efcore': '2026.100' };

export function checkAppId(appId) {
  if (appId === undefined) fail(`${CONFIG_FILE} needs an "appId": lowercase letters, digits, "." and "-", starting with a letter or digit.`);
  if (typeof appId !== 'string' || !APP_ID.test(appId)) fail(`The app ID "${appId}" is not valid. Use lowercase letters, digits, "." and "-", starting with a letter or digit.`);
  if (appId.startsWith('inlay.')) fail('App IDs that start with "inlay." are reserved for Inlay.');
  return appId;
}

export async function readTargets() {
  return JSON.parse(await readFile(resolve(INLAY_ROOT, 'native/build-targets.json'), 'utf8'));
}

export async function readProject(appDir) {
  const path = resolve(appDir, CONFIG_FILE);
  let text;
  try { text = await readFile(path, 'utf8'); }
  catch { fail(`No ${CONFIG_FILE} in ${appDir}. Run this command in your app's folder, or pass --app <folder>.`); }
  let config;
  // Editors on Windows may save a byte-order mark; JSON itself has none.
  try { config = JSON.parse(text.replace(/^﻿/, '')); } catch (error) { fail(`${CONFIG_FILE} is not valid JSON: ${error.message}`); }
  if (!config || typeof config !== 'object' || Array.isArray(config)) fail(`${CONFIG_FILE} must hold one JSON object.`);
  // A misspelled key would otherwise be dropped without a word. Keys starting with "$" or "//" are left for editors
  // and notes.
  const unknown = Object.keys(config).filter(key => !CONFIG_KEYS.includes(key) && !key.startsWith('$') && !key.startsWith('//'));
  if (unknown.length) fail(`${CONFIG_FILE} has "${unknown[0]}", which the kit does not use. Known keys: ${CONFIG_KEYS.join(', ')}.`);
  checkAppId(config.appId);
  if (typeof config.revision !== 'string' || !REVISION.test(config.revision)) fail(`"revision" in ${CONFIG_FILE} must be a version such as 1.0.0.`);
  if (config.name !== undefined && (typeof config.name !== 'string' || !config.name.trim())) fail('"name" must be a non-blank string.');
  for (const key of ['styles', 'scripts', 'assets']) {
    if (config[key] === undefined) continue;
    if (!Array.isArray(config[key]) || config[key].some(item => typeof item !== 'string' || !item)) fail(`"${key}" must be a list of file paths.`);
  }
  if (config.inlay !== undefined && (!config.inlay || typeof config.inlay !== 'object' || Array.isArray(config.inlay))) fail('"inlay" must be an object.');
  const aliases = new Map();
  for (const key of PROVIDER_KEYS) {
    const value = config[key];
    if (value !== undefined && typeof value !== 'boolean' && (!value || typeof value !== 'object' || Array.isArray(value)))
      fail(`"${key}" must be true, false or an object of options such as { "optional": false }.`);
    if (!value) continue;
    const alias = value.alias ?? key;
    if (aliases.has(alias)) fail(`"${aliases.get(alias)}" and "${key}" use the same alias; give one of them another "alias".`);
    aliases.set(alias, key);
  }
  return { appDir: resolve(appDir), config };
}

const outside = (root, full) => { const inside = relative(root, full); return !inside || inside.startsWith('..') || isAbsolute(inside); };

// A path in inlay-app.json must stay inside the app folder, also after following links and junctions; the package
// uses it with forward slashes. The file read is the resolved one that was checked. Files that go into the
// package follow the package format's file-name rule (runtime/src/providers/package-integrity.mjs safePath).
async function packagePath(appDir, path, { packaged = true } = {}) {
  const full = resolve(appDir, path);
  if (outside(appDir, full)) fail(`The file "${path}" is outside the app folder.`);
  const name = relative(appDir, full).split(sep).join('/');
  if (name === 'manifest.json') fail('"manifest.json" is written by the build; rename that file.');
  if (packaged && !safePath(name)) fail(`The file "${path}" cannot go into a package: file and folder names may use only letters, digits, ".", "_" and "-", and must start with a letter or digit.`);
  const real = await realpath(full).catch(() => fail(`Cannot read ${name}. Check that the file exists, or the path in ${CONFIG_FILE} that names it.`));
  if (outside(await realpath(appDir), real)) fail(`The file "${path}" is a link to a file outside the app folder.`);
  return { full: real, name };
}

// The app's dist folder, refused when it (or the file about to be written) leads outside the app folder.
export async function outputPath(appDir, file) {
  const folder = resolve(appDir, 'dist');
  await mkdir(folder, { recursive: true });
  if (outside(await realpath(appDir), await realpath(folder))) fail('The dist folder is a link to a folder outside the app folder. Remove the link.');
  return resolve(folder, file);
}

// Writes a fresh file in dist and then puts it in place, so a link or an interrupted write never changes another
// file or leaves a half-written one.
export async function writeOutput(appDir, file, bytes) {
  const output = await outputPath(appDir, file);
  const fresh = `${output}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(fresh, bytes, { flag: 'wx' });
    await rename(fresh, output);
  } catch (error) { await rm(fresh, { force: true }); throw error; }
  return output;
}

const readText = async full => (await readFile(full, 'utf8')).replace(/\r\n/g, '\n');

// Inlay runs each script of the page as the body of one strict function whose parameters are the app scope's names
// (src/native-editor-controller.mjs, execute; the test keeps this list equal to that one). The script slot's files
// run as one such body, joined with "\n;\n". Compiling the same way here (never run) finds a script that cannot
// start, with its file and line, before anything is installed.
export const SCOPE_NAMES = Object.freeze(['window', 'self', 'document', 'globalThis', 'console', 'inlay', 'inlayHost', 'setTimeout',
  'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'cancelIdleCallback', 'ResizeObserver', 'MutationObserver', 'IntersectionObserver', 'addEventListener', 'removeEventListener',
  'dispatchEvent', 'fetch', 'getComputedStyle', 'matchMedia', 'Event', 'CustomEvent', 'HTMLElement', 'Node', 'URL', 'Worker']);
const STRICT = '"use strict";\n';
// The line of a compile error in the source as written (the strict prologue above it is one line).
function compileError(source, filename) {
  try { compileFunction(STRICT + source, [...SCOPE_NAMES], { filename }); return null; }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    const line = Number(/:(\d+)\s*$/.exec(String(error.stack ?? '').split('\n')[0] ?? '')?.[1]) - 1;
    return { message: error.message, line: line > 0 ? line : null };
  }
}
// Lines as JavaScript counts them (a lone CR and the Unicode separators end a line too).
const lineCount = text => text.split(/\r\n|[\n\r\u2028\u2029]/).length;
// An attribute of a start tag, by its exact name.
const attribute = (attributes, name) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attributes);

export function checkScripts({ page, scripts }) {
  // Classic scripts written in index.html run one by one. Only those are checked here. Comments and scripts are
  // matched in the order they appear, as HTML reads them: a comment hides a script, and "<!--" inside a script is text.
  for (const match of page.matchAll(/<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (match[0].startsWith('<!--') || attribute(match[1], 'src')) continue;
    const typeMatch = attribute(match[1], 'type');
    const type = typeMatch ? (typeMatch[1] ?? typeMatch[2] ?? typeMatch[3]).trim().toLowerCase() : '';
    if (type && type !== 'text/javascript' && type !== 'application/javascript') continue;
    const found = compileError(match[2], 'index.html');
    if (found) {
      const first = lineCount(page.slice(0, match.index + match[0].indexOf('>') + 1)); // the line the script's text starts on
      fail(`index.html${found.line ? ` line ${first + found.line - 1}` : ''}: ${found.message}.`);
    }
  }
  // The script files run as one, so a name declared in two of them also stops the start.
  if (!scripts.length) return;
  // A lone CR becomes LF for the check only (the same line either way), so a file that ends in CR cannot join with
  // the "\n" that follows it into one line break and shift the lines of the files after it.
  const texts = scripts.map(file => file.text.replace(/\r(?!\n)/g, '\n'));
  const found = compileError(texts.join('\n;\n'), scripts.map(file => file.name).join(', '));
  if (!found) return;
  let start = 1;
  for (const [index, file] of scripts.entries()) {
    const lines = lineCount(texts[index]), end = start + lines - 1;
    if (found.line && found.line >= start && found.line <= end) fail(`${file.name} line ${found.line - start + 1}: ${found.message}.`);
    // The joining "\n;\n" puts ";" on a line of its own: an error there means the file before it ends unfinished.
    if (found.line === end + 1 && index < scripts.length - 1) fail(`${file.name} line ${lines}: ${found.message} (the file ends before the statement does).`);
    start = end + 2;
  }
  fail(`${scripts.map(file => file.name).join(', ')}: ${found.message}${scripts.length > 1 ? ' (the script files run together as one script)' : ''}.`);
}

// Reads the files the app is made of. Text files are normalized to LF so a build is the same on every machine.
export async function readSources({ appDir, config }) {
  const page = await packagePath(appDir, config.page ?? 'index.html');
  if (page.name !== 'index.html') fail('"page" must be index.html at the top of the app folder.');
  const list = key => Promise.all((config[key] ?? []).map(path => packagePath(appDir, path)));
  const styles = await list('styles'), scripts = await list('scripts'), assets = await list('assets');
  const read = async ({ full, name }) => {
    try { return { name, text: await readText(full) }; } catch { fail(`Cannot read ${name}. Check that the file exists, or the path in ${CONFIG_FILE} that names it.`); }
  };
  return {
    page: (await read(page)).text,
    styles: await Promise.all(styles.map(read)),
    scripts: await Promise.all(scripts.map(read)),
    assets: await Promise.all(assets.map(async ({ full, name }) => {
      try { return { name, bytes: await readFile(full) }; } catch { fail(`Cannot read ${name}. Check "assets" in ${CONFIG_FILE}.`); }
    }))
  };
}

// The server Function library, written as a Kinetic library export for the target's release.
export async function buildLibrary({ appDir, config }, target) {
  const server = config.server;
  if (!server) return null;
  if (typeof server !== 'object' || Array.isArray(server)) fail('"server" must be an object with "library" and "functions".');
  const extra = (object, known, where) => {
    const key = Object.keys(object).find(name => !known.includes(name) && !name.startsWith('$') && !name.startsWith('//'));
    if (key) fail(`${where} has "${key}", which the kit does not use. Known keys: ${known.join(', ')}.`);
  };
  extra(server, ['library', 'description', 'references', 'functions'], '"server"');
  const libraryReferences = serverReferences(server.references, extra, server.library);
  if (!COMPONENT_ID.test(server.library ?? '')) fail('"server.library" must start with a letter and hold only letters and digits.');
  if (server.library.toLowerCase() === 'inlay') fail('"server.library" cannot be "Inlay": that is Inlay\'s own library. Choose another name.');
  if (!Array.isArray(server.functions) || !server.functions.length) fail('"server.functions" must list at least one Function.');
  const functions = [], dependencies = [], seen = new Set(), contracts = new Map();
  for (const fn of server.functions) {
    if (!fn || typeof fn !== 'object' || Array.isArray(fn)) fail('Each entry of "server.functions" must be an object such as { "id": "Hello", "inputs": {}, "outputs": {} }.');
    if (!COMPONENT_ID.test(fn.id ?? '')) fail(`Function ID "${fn.id}" must start with a letter and hold only letters and digits.`);
    extra(fn, ['id', 'description', 'code', 'usings', 'inputs', 'outputs', 'contract', 'requireTransaction'], `Function "${fn.id}"`);
    if (seen.has(fn.id.toLowerCase())) fail(`Function "${fn.id}" is listed twice.`);
    seen.add(fn.id.toLowerCase());
    const code = await readText((await packagePath(appDir, fn.code ?? `server/${fn.id}.cs`, { packaged: false })).full).catch(error => {
      if (error.code === 'INLAY_APP_CONFIG') throw error;
      fail(`Cannot read the code of Function "${fn.id}" (${fn.code ?? `server/${fn.id}.cs`}).`);
    });
    const signature = [], names = new Set();
    for (const [response, group] of [[false, fn.inputs === undefined ? {} : fn.inputs], [true, fn.outputs === undefined ? {} : fn.outputs]]) {
      if (group === null || typeof group !== 'object' || Array.isArray(group))
        fail(`"${response ? 'outputs' : 'inputs'}" of Function "${fn.id}" must map each name to a type, for example { "Name": "System.String" }.`);
      let order = 0;
      for (const [name, type] of Object.entries(group)) {
        if (!PARAMETER.test(name)) fail(`Parameter "${name}" of Function "${fn.id}" is not a valid C# name.`);
        if (CSHARP_KEYWORDS.has(name)) fail(`Parameter "${name}" of Function "${fn.id}" is a C# keyword. Choose another name.`);
        if (names.has(name.toLowerCase())) fail(`Function "${fn.id}" has two parameters named "${name}" (inputs and outputs together, ignoring case). Rename one.`);
        names.add(name.toLowerCase());
        if (typeof type !== 'string' || !TYPE_NAME.test(type)) fail(`Parameter "${name}" of Function "${fn.id}" needs a full .NET type name such as System.String (not "${type}").`);
        order++;
        signature.push({ Response: response, ParameterID: order, Order: order, ArgumentName: name, DataType: type, Optional: false });
      }
    }
    // The contract names the Function's inputs and outputs for callers; raise its version when they change incompatibly.
    const contract = fn.contract ?? `${config.appId}.${fn.id.toLowerCase()}.v1`;
    if (fn.contract === undefined && !CONTRACT.test(contract))
      fail(`Function "${fn.id}" needs a "contract", because the app ID "${config.appId}" does not start with a letter. For example: "app-${config.appId}.${fn.id.toLowerCase()}.v1".`);
    if (typeof contract !== 'string' || !CONTRACT.test(contract))
      fail(`The contract of Function "${fn.id}" must look like "${CONTRACT.test(`${config.appId}.x.v1`) ? config.appId : 'my-app'}.${fn.id.toLowerCase()}.v2": lowercase letters, digits, "." and "-", starting with a letter and ending in .v and a number.`);
    if (contracts.has(contract)) fail(`Functions "${contracts.get(contract)}" and "${fn.id}" have the same contract "${contract}". Give each its own.`);
    contracts.set(contract, fn.id);
    functions.push({
      FunctionID: fn.id, Description: fn.description ?? fn.id, Kind: 2,
      RequireTransaction: fn.requireTransaction === true, SingleRowMode: false, Private: false, Disabled: false, Invalid: false,
      Notes: contract,
      Body: JSON.stringify({ Code: code, Usings: fn.usings ?? 'using System;' }),
      FunctionSignature: signature
    });
    dependencies.push({ kind: 'function', library: server.library, function: fn.id, contract });
  }
  const efxj = {
    Mode: 'Backup', Version: target.packageVersion, SystemCode: 'ERP', LibraryId: server.library,
    Library: {
      OriginalID: server.library, Description: server.description ?? `${config.name ?? config.appId} server code`,
      EpicorVersion: target.epicorVersion, Revision: 1, Published: false, Private: false, Disabled: false,
      Mode: 0, AllowCustomCodeWidgets: false, AllowCustomCodeFunctions: true, DirectDBAccess: 0,
      LibraryReferences: libraryReferences,
      // No GlobalID, OwnedByCompany, Owner or LibraryMappings: Inlay sets them when it installs the library.
      Functions: functions
    }
  };
  const path = `backend/${server.library}.efxj`;
  return { path, bytes: Buffer.from('﻿' + JSON.stringify(efxj)), dependencies, backend: { library: server.library, path },
    libraries: libraryReferences.filter(reference => reference.ReferenceType === 3).map(reference => reference.ReferenceID) };
}

// What the library's code uses beyond the default references: assemblies such as Newtonsoft.Json.dll (reference type 0)
// business object services such as ERP:BO:CustShip (reference type 2) and other Function libraries such as Ferry
// (reference type 3), the forms a Kinetic library export uses. An app that calls other libraries also references
// Inlay's own, so its Functions can check access with AppAccess (DEVELOPER-GUIDE.md, "Checking access in your own
// Functions"). Activation checks that each library is there.
function serverReferences(references, extra, ownLibrary) {
  if (references === undefined) return [];
  if (!references || typeof references !== 'object' || Array.isArray(references))
    fail('"server.references" must be an object such as { "assemblies": ["Newtonsoft.Json.dll"], "services": ["ERP:BO:CustShip"], "libraries": ["Ferry"] }.');
  extra(references, ['assemblies', 'services', 'libraries'], '"server.references"');
  const list = [];
  for (const [key, type, pattern, example] of [
    ['assemblies', 0, /^[A-Za-z][A-Za-z0-9._-]*\.dll$/i, 'Newtonsoft.Json.dll'],
    ['services', 2, /^(ERP|ICE):BO:[A-Za-z][A-Za-z0-9]*$/i, 'ERP:BO:CustShip'],
    ['libraries', 3, COMPONENT_ID, 'Ferry']
  ]) {
    let names = references[key] ?? [];
    if (!Array.isArray(names)) fail(`"server.references.${key}" must be a list, for example ["${example}"].`);
    if (type === 3 && names.length && !names.some(name => typeof name === 'string' && name.toLowerCase() === 'inlay')) names = ['Inlay', ...names];
    const seen = new Set();
    for (const name of names) {
      if (typeof name !== 'string' || !pattern.test(name)) fail(`"${name}" in "server.references.${key}" must look like "${example}".`);
      if (seen.has(name.toLowerCase())) fail(`"${name}" is listed twice in "server.references.${key}".`);
      seen.add(name.toLowerCase());
      if (type === 3 && name.toLowerCase() === String(ownLibrary).toLowerCase()) fail(`"${name}" in "server.references.libraries" is this app's own library. List only other libraries.`);
      list.push({ ReferenceType: type, ReferenceID: name, ...(type === 3 ? { Updatable: false } : {}) });
    }
  }
  return list;
}

// Startup slots for the page. A marker whose list is empty is removed, so an app without styles needs no edit.
function releasePage(page, styles, scripts) {
  let html = page;
  for (const [marker, files] of [['HOST_CSS', styles], ['HOST_APP', scripts]]) {
    const count = html.split(`<!--${marker}-->`).length - 1;
    if (files.length && count !== 1) fail(`index.html must contain <!--${marker}--> exactly once.`);
    if (!files.length) html = html.replaceAll(`<!--${marker}-->`, '');
  }
  if (html.split('<!--PACKAGE_DATA-->').length !== 2) fail('index.html must contain <!--PACKAGE_DATA--> exactly once, in <head>.');
  const stray = html.match(/<!--HOST_[A-Z0-9_]*-->/g)?.filter(marker => !['<!--HOST_CSS-->', '<!--HOST_APP-->'].includes(marker));
  if (stray?.length) fail(`index.html contains ${stray[0]}, which no list in ${CONFIG_FILE} fills. Remove it.`);
  return html;
}

// The page as a release package would start it, as Inlay's asset assembly does
// (runtime/src/providers/asset-assembly.mjs): the script slot's files become one <script>, joined with "\n;\n", so
// they share one scope as in a release. Styles keep one <style> per file, carrying its name in data-inlay-dev, so a
// saved stylesheet can be swapped on its own; CSS reads the same either way.
export function assemblePage(sources) {
  const page = releasePage(sources.page, sources.styles, sources.scripts).replace('<!--PACKAGE_DATA-->', '');
  const attribute = name => name.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const styles = sources.styles.map(file => `<style data-inlay-dev="${attribute(file.name)}">${file.text.replace(/<\/style/gi, '<\\/style')}</style>`).join('');
  const joined = sources.scripts.map(file => file.text).join('\n;\n').replace(/<\/script/gi, '<\\/script');
  const scripts = sources.scripts.length ? `<script data-inlay-dev="${attribute(sources.scripts.map(file => file.name).join(', '))}">${joined}</script>` : '';
  return page.replace('<!--HOST_CSS-->', () => styles).replace('<!--HOST_APP-->', () => scripts);
}

// The development build's page holds only the loader. The app's own page (markup, inline scripts, styles) comes
// from disk and is mounted once, by the loader, so nothing in it runs twice.
export const DEV_PAGE = `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<!--PACKAGE_DATA-->\n</head>\n<body>\n<!--${DEV_SLOT}-->\n</body>\n</html>\n`;
export const devPage = () => DEV_PAGE;

function manifestInlay(config, { target, library }) {
  const inlay = structuredClone(config.inlay ?? {});
  for (const key of ['framework', 'target', 'backends']) if (key in inlay) fail(`Leave "inlay.${key}" out of ${CONFIG_FILE}; the build sets it.`);
  // Same rule as the package format (src/contracts.mjs): settings are plain text, numbers or true/false.
  const settings = inlay.configuration;
  // null counts as no settings, as in the package format.
  if (settings !== undefined && settings !== null) {
    if (typeof settings !== 'object' || Array.isArray(settings)) fail('"inlay.configuration" must be an object of settings, for example { "greeting": "Hello" }.');
    for (const [key, value] of Object.entries(settings)) {
      if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(key)) fail(`The setting "${key}" in "inlay.configuration" needs a name of letters, digits, "_" and "-", starting with a letter.`);
      if (!['string', 'number', 'boolean'].includes(typeof value) || typeof value === 'number' && !Number.isFinite(value))
        fail(`The setting "${key}" in "inlay.configuration" must be text, a number or true/false (lists, objects and null are not allowed).`);
    }
  }
  inlay.name ??= config.name ?? config.appId;
  inlay.framework = 2;
  if (target) inlay.target = target;
  // No accessMenu means no administrator restriction (DEVELOPER-GUIDE.md, "Choosing the access menu"); the file
  // `create` writes says "INLAY" itself. An explicit null has always meant INLAY.
  if (inlay.accessMenu === null) inlay.accessMenu = 'INLAY';
  inlay.dependencies = [...(inlay.dependencies ?? []), ...(library?.dependencies ?? [])];
  if (library) inlay.backends = [library.backend];
  return inlay;
}

// What the package asks for, in words. Its menu items and their folders decide who can open the app (DEVELOPER-GUIDE.md,
// "Choosing the access menu"); accessMenu names the menu whose security code Inlay gives a new item. An item that is
// already installed keeps its code, and what a code allows is set on the system, so the text does not promise either.
function accessText({ accessMenu, menus }) {
  const name = accessMenu || '', items = menus ?? [];
  if (!items.length) return 'Access: no administrator restriction. The app has no menu item of its own, so anyone signed in may use it.';
  if (items.every(item => item.enabled === false)) return 'Access: closed. The app\'s menu item is switched off in this package, so no one can open the app from it.';
  const kept = ' A menu item that is already installed keeps its security code.';
  const or = ', or its folder\'s code when that menu is missing or disabled.';
  if (name === 'INLAY') return 'Access: for administrators (accessMenu INLAY). A new menu item takes the security code of Inlay\'s Applications menu, which normally admits only administrators' + or + kept;
  if (name) return `Access: as menu ${name} (accessMenu). A new menu item takes that menu's security code` + or + kept;
  return 'Access: no administrator restriction (no accessMenu). A new menu item takes the security code of the folder chosen for it at activation.' + kept;
}

// What the app uses that must already be on the system.
function needsText(manifest, library) {
  const providers = Object.entries(manifest.providers ?? {}).map(([alias, { alias: pack }]) => {
    const target = manifest.packages[pack];
    return `${target.appId.replace(/^inlay-provider-/, '')} (${target.optional ? 'optional' : 'required'})`;
  });
  return [...(providers.length ? [`Shared providers: ${providers.join(', ')}.`] : []),
    ...(library?.libraries.length ? [`Function libraries: ${library.libraries.join(', ')}.`] : [])];
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Builds one package. `dev: true` builds the development build: same manifest and server code, with a page that
// loads the app's styles and scripts from the developer's disk. Its revision is the app's revision plus
// "-dev." and a hash of its contents, so a changed development build is always a new version and an unchanged
// one has the same version again.
export async function buildPackage(project, { dev = false, targetName, revision } = {}) {
  const { config } = project;
  const targets = await readTargets();
  const name = targetName ?? config.target;
  if (config.server && !name) fail(`An app with server code needs a target. Set "target" in ${CONFIG_FILE} or pass --target (${Object.keys(targets).join(', ')}).`);
  if (name !== undefined && !Object.hasOwn(targets, name)) fail(`Unknown target "${name}". Use one of: ${Object.keys(targets).join(', ')}.`);
  if (revision !== undefined && !REVISION.test(revision)) fail(`--revision must be a version such as 1.0.0 (not "${revision}").`);
  const sources = await readSources(project);
  const library = name ? await buildLibrary(project, targets[name]) : null;
  const files = {};
  for (const asset of sources.assets) files[asset.name] = asset.bytes;
  if (library) files[library.path] = library.bytes;
  let slots;
  if (dev) {
    releasePage(sources.page, sources.styles, sources.scripts); // the page must still be valid for a release
    files['index.html'] = Buffer.from(DEV_PAGE);
    files[DEV_LOADER_PATH] = Buffer.from(devLoaderSource({ appId: config.appId, name: config.name ?? config.appId }));
    slots = [{ name: DEV_SLOT, type: 'script', files: [DEV_LOADER_PATH] }];
  } else {
    checkScripts(sources);
    files['index.html'] = Buffer.from(releasePage(sources.page, sources.styles, sources.scripts));
    for (const file of [...sources.styles, ...sources.scripts]) {
      if (Object.hasOwn(files, file.name)) fail(`${file.name} is listed twice in ${CONFIG_FILE}.`);
      files[file.name] = Buffer.from(file.text);
    }
    slots = [];
    if (sources.styles.length) slots.push({ name: 'HOST_CSS', type: 'style', files: sources.styles.map(file => file.name) });
    if (sources.scripts.length) slots.push({ name: 'HOST_APP', type: 'script', files: sources.scripts.map(file => file.name) });
  }
  const inlay = manifestInlay(config, { target: name, library });
  const warnings = Object.keys(config.inlay ?? {}).filter(key => !INLAY_KEYS.includes(key)).map(key => {
    if (key === 'contributes') return '"inlay.contributes" is for resource packages only; Applications refuses it in an app.';
    const like = INLAY_KEYS.find(known => known.toLowerCase() === key.toLowerCase());
    return `"inlay.${key}" is not a key Inlay reads${like ? `; did you mean "${like}"?` : '. It is packaged as written; check the spelling.'}`;
  });
  // The Inlay checkout this kit belongs to (sdk/built-with.mjs). A development build is never shipped, so it is
  // also made while that checkout has uncommitted changes.
  const stamp = builtWith(INLAY_ROOT, dev ? { allowDirty: true } : undefined);
  const assemble = async version => {
    const built = await packageAssetTree({ appId: config.appId, revision: version, files, slots });
    let manifest = built.manifest;
    manifest.inlay = structuredClone(inlay);
    if (config.charts) manifest = addCharts(manifest, config.charts === true ? {} : config.charts);
    if (config.three) manifest = addThree(manifest, config.three === true ? {} : config.three);
    for (const key of PROVIDER_KEYS) if (!['charts', 'three'].includes(key) && config[key]) {
      try { manifest = addProvider(manifest, key, config[key] === true ? {} : config[key]); } catch (error) { fail(error.message); }
    }
    if (manifest.inlay.menu !== undefined) manifest = expandAppMenu(manifest);
    manifest.inlay.builtWith = { ...stamp };
    return manifest;
  };
  let version = revision ?? config.revision;
  if (dev) {
    // The hash covers everything in the package except the revision itself.
    const probe = await assemble(version);
    const content = sha256(JSON.stringify({ ...probe, revision: null }));
    version = `${version}-dev.${content.slice(0, 10)}`;
  }
  const manifest = await assemble(version);
  const bytes = buildOfflineZip({ ...files, 'manifest.json': Buffer.from(JSON.stringify(manifest)) }, 8);
  const inspected = await inspectPackage(bytes);
  return { bytes, manifest, descriptor: inspected.descriptor, target: name ?? null, dev, warnings,
    access: accessText(manifest.inlay), needs: needsText(manifest, library) };
}

// Packages for different Kinetic releases get different names, so building for one never replaces another.
export const packageFileName = ({ manifest, target }) =>
  `${manifest.appId}-${manifest.revision}${target ? `-kinetic-${RELEASES[target] ?? target}` : ''}.zip`;

export async function writePackage(project, built) {
  return writeOutput(project.appDir, packageFileName(built), built.bytes);
}
