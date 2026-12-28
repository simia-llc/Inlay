#!/usr/bin/env node
// Inlay starter kit: create an app, run it live inside Kinetic, and package it for Applications.
//
//   node <Inlay>/sdk/inlay-app.mjs create <folder> [--name "Display name"] [--id app-id] [--target <release>]
//   node <Inlay>/sdk/inlay-app.mjs dev [--url <Kinetic address>] [--cdp <DevTools address>] [--browser <path>]
//   node <Inlay>/sdk/inlay-app.mjs package [--target <release>] [--revision <version>]
//
// dev and package work on the app in the current folder, or the one given by --app <folder>.
// Needs Node.js 22 or later and Python 3 (INLAY_PYTHON), as Inlay's packaging scripts do.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp } from './starter/create.mjs';
import { readProject, buildPackage, writePackage, readTargets, RELEASES } from './starter/project.mjs';
import { startDevHost, rememberedUrl } from './starter/dev.mjs';

const HELP = `Inlay starter kit

  create <folder>   Make a new app in <folder>.
                    --name "Display name"   --id app-id   --target <release>   --library LibraryId
  dev               Run the app live inside Kinetic. Saving a file updates the app.
                    --url <Kinetic address, for example https://host/server/apps/erp/home/> (remembered)
                    --cdp <DevTools address of a browser you already run>   --browser <path>   --profile <folder>
                    --target <release>
  package           Build dist/<app>-<version>-kinetic-<release>.zip for Applications.
                    --target <release>   --revision <version>   --json (print the details as JSON)

  --app <folder>    The app folder for dev and package (default: the current folder).

Kinetic releases (--target): `;

export function parseArgs(argv) {
  const options = {}, positional = [];
  for (let index = 0; index < argv.length; index++) {
    const value = argv[index];
    if (value === '--help' || value === '-h') options.help = true;
    else if (value === '--json') options.json = true;
    else if (value.startsWith('--')) {
      const eq = value.indexOf('=');
      if (eq > 0) options[value.slice(2, eq)] = value.slice(eq + 1);
      else {
        // An option without a value is recorded as such; main says whether the option is unknown or needs one.
        const next = argv[index + 1];
        if (next === undefined || next.startsWith('--')) options[value.slice(2)] = MISSING;
        else { options[value.slice(2)] = next; index++; }
      }
    } else positional.push(value);
  }
  return { command: positional[0], positional: positional.slice(1), options };
}

const MISSING = Symbol('no value');

const KNOWN = {
  create: ['name', 'id', 'target', 'library'],
  dev: ['app', 'url', 'cdp', 'browser', 'profile', 'target'],
  package: ['app', 'target', 'revision', 'json']
};
// How many plain arguments each command takes (create takes the folder).
const ARGUMENTS = { create: 1, dev: 0, package: 0 };

const release = target => RELEASES[target] ? `Kinetic ${RELEASES[target]}` : target;

const KINETIC_ADDRESS = 'the address of your Kinetic home page, for example https://host/server/apps/erp/home/';

export async function main(argv, { log = message => console.log(message), cwd = process.cwd() } = {}) {
  const { command, positional, options } = parseArgs(argv);
  if (command && !options.help && !Object.hasOwn(KNOWN, command) && options.json)
    throw Error(`Unknown command "${command}". Use create, dev or package.`);
  if (!command || options.help || !Object.hasOwn(KNOWN, command)) {
    if (command && !options.help && !Object.hasOwn(KNOWN, command)) log(`Unknown command "${command}". Use create, dev or package.\n`);
    log(HELP + Object.entries(await readTargets()).map(([key]) => key).join(', '));
    return command && !options.help && !Object.hasOwn(KNOWN, command) ? 1 : 0;
  }
  const unknown = Object.keys(options).filter(key => !KNOWN[command].includes(key));
  if (unknown.length) throw Error(`Unknown option --${unknown[0]} for ${command}. Run with --help.`);
  const empty = Object.keys(options).find(key => options[key] === MISSING);
  if (empty) throw Error(`--${empty} needs a value.`);
  if (positional.length > ARGUMENTS[command])
    throw Error(`Unexpected "${positional[ARGUMENTS[command]]}" after ${command}. Options start with --; put a name with spaces in quotes.` +
      (command === 'create' ? '' : ' With npm, put options after --, for example: npm run package -- --revision 0.2.0.') + ' Run with --help.');
  const appDir = resolve(cwd, options.app ?? '.');

  if (command === 'create') {
    const made = await createApp({ folder: positional[0], appId: options.id, name: options.name, target: options.target, library: options.library, cwd });
    log(`Created ${made.name} (${made.appId}) in ${made.appDir}.`);
    log('Next:');
    log(`  cd "${made.appDir}"`);
    log('  npm run dev -- --url https://<server>/<instance>/apps/erp/home/');
    return 0;
  }

  if (command === 'package') {
    const project = await readProject(appDir);
    const built = await buildPackage(project, { targetName: options.target, revision: options.revision });
    const output = await writePackage(project, built);
    if (options.json) log(JSON.stringify({ output, ...built.descriptor, target: built.target, access: built.access, needs: built.needs, warnings: built.warnings }, null, 2));
    else {
      for (const warning of built.warnings) log(`Warning: ${warning}`);
      log(`Wrote ${output}`);
      log(`${built.descriptor.appId} version ${built.descriptor.revision}, ${built.target ? `for ${release(built.target)}` : 'with no server code, for any Kinetic release'}.`);
      log(built.access);
      for (const line of built.needs) log(line);
      log('Install it in Applications: Validate and upload, then Activate this version.');
    }
    return 0;
  }

  // dev
  await readProject(appDir);
  if (options.url && !URL.canParse(options.url)) throw Error(`"${options.url}" is not a web address. Use ${KINETIC_ADDRESS}.`);
  // A new address is remembered once a page at it, or under it (Kinetic may redirect deeper), has opened, so a
  // mistyped one is not kept; a tab open elsewhere in the same system does not count.
  const url = options.url ? new URL(options.url).href : await rememberedUrl(appDir);
  if (!url) throw Error(`Pass --url the first time, with ${KINETIC_ADDRESS}.`);
  if (options.cdp && !/^https?:\/\/[^/]/i.test(options.cdp)) throw Error(`--cdp needs the browser's DevTools address with http://, for example http://127.0.0.1:9222 (not "${options.cdp}").`);
  const place = value => { const parsed = new URL(value); return parsed.origin + parsed.pathname.toLowerCase().replace(/\/?$/, '/'); };
  const onAttached = options.url ? opened => {
    if (!place(opened).startsWith(place(url))) return false;
    rememberedUrl(appDir, url).catch(error => log(`Could not remember the address: ${error.message}`));
    return true;
  } : undefined;
  const host = await startDevHost({ appDir, url, cdp: options.cdp, browser: options.browser, profile: options.profile, targetName: options.target, log, onAttached });
  log('Watching for changes. Press Ctrl+C to stop.');
  await new Promise(resolveStop => {
    const finish = () => { host.stop().finally(resolveStop); };
    process.once('SIGINT', finish);
    process.once('SIGTERM', finish);
  });
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    // With --json a failure is JSON too, so a script reading the output sees it.
    if (process.argv.includes('--json')) console.log(JSON.stringify({ error: error.message }, null, 2));
    else console.error(error.message);
    process.exitCode = 1;
  });
}
