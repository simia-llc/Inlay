#!/usr/bin/env node
// Records which Inlay an app package was built with, as the manifest's inlay.builtWith { commit, sdk }
// (BUILD.md, "Which Inlay built a package"). commit is the full Git commit of the Inlay checkout and
// sdk the Inlay version in its package.json. A checkout with uncommitted changes to tracked files is refused, because
// no commit describes it; Inlay's own tests pass allowDirty (or set INLAY_ALLOW_DIRTY_BUILD=1) to build anyway.
//
// From a build script, just before the manifest is written into the ZIP:
//   import { stampBuiltWith } from '<Inlay>/sdk/built-with.mjs'; stampBuiltWith(manifest, '<Inlay>');
// From a command line, before zipping (rewrites the file in place):
//   node <Inlay>/sdk/built-with.mjs <manifest.json> [--inlay <Inlay root>]
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILT_WITH_COMMIT, BUILT_WITH_SDK } from '../src/built-with.mjs';

// The Inlay checkout this file belongs to, used when no root is given.
export const INLAY_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const fail = message => { throw Object.assign(Error(message), { code: 'INLAY_BUILT_WITH' }); };

export function builtWith(inlayRoot = INLAY_ROOT, { allowDirty = process.env.INLAY_ALLOW_DIRTY_BUILD === '1' } = {}) {
  const root = resolve(inlayRoot);
  const git = args => {
    try { return execFileSync(process.env.INLAY_GIT || 'git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
    catch (error) { fail(`Cannot read the Git commit of the Inlay checkout at ${root}: ${String(error.stderr || error.message).trim()}. Build from a Git checkout of Inlay (set INLAY_GIT to choose the Git executable).`); }
  };
  // Only the checkout's own Git counts: an Inlay copy inside another repository would otherwise report that
  // repository's commit.
  const same = (a, b) => { try { return realpathSync.native(a).toLowerCase() === realpathSync.native(b).toLowerCase(); } catch { return false; } };
  if (!same(git(['rev-parse', '--show-toplevel']), root))
    fail(`${root} is not the top of a Git checkout of Inlay, so its commit is unknown. Build with a Git checkout of Inlay.`);
  const commit = git(['rev-parse', 'HEAD']);
  if (!BUILT_WITH_COMMIT.test(commit)) fail(`The Inlay checkout at ${root} reported "${commit}" as its commit, which is not a full Git commit.`);
  if (!allowDirty) {
    const changed = git(['status', '--porcelain', '--untracked-files=no']);
    if (changed)
      fail(`The Inlay checkout at ${root} has uncommitted changes to tracked files, so no commit describes the Inlay this package would be built with:\n${changed}\nCommit or discard them, or build with a clean checkout of the Inlay release you target.`);
  }
  let sdk;
  try { sdk = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8').replace(/^﻿/, '')).version; }
  catch (error) { fail(`Cannot read the Inlay version from ${resolve(root, 'package.json')}: ${error.message}`); }
  if (typeof sdk !== 'string' || !BUILT_WITH_SDK.test(sdk)) fail(`${resolve(root, 'package.json')} does not hold an Inlay version such as 1.0.0.`);
  return { commit, sdk };
}

// Sets manifest.inlay.builtWith, creating manifest.inlay when it is missing. Returns the manifest.
export function stampBuiltWith(manifest, inlayRoot = INLAY_ROOT, options) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) fail('stampBuiltWith needs the package manifest object.');
  if (manifest.inlay === undefined) manifest.inlay = {};
  else if (!manifest.inlay || typeof manifest.inlay !== 'object' || Array.isArray(manifest.inlay)) fail('The manifest\'s inlay block must be an object.');
  manifest.inlay.builtWith = builtWith(inlayRoot, options);
  return manifest;
}

export function main(argv) {
  const args = [...argv];
  let inlay = INLAY_ROOT, file;
  while (args.length) {
    const arg = args.shift();
    if (arg === '--inlay') { inlay = args.shift(); if (!inlay) fail('--inlay needs the Inlay checkout folder.'); }
    else if (arg.startsWith('--')) fail(`Unknown option ${arg}. Usage: node built-with.mjs <manifest.json> [--inlay <Inlay root>]`);
    else if (file === undefined) file = arg;
    else fail('Give one manifest file.');
  }
  if (!file) fail('Usage: node built-with.mjs <manifest.json> [--inlay <Inlay root>]');
  const manifest = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  stampBuiltWith(manifest, inlay);
  writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
  return { file, builtWith: manifest.inlay.builtWith };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { file, builtWith: stamped } = main(process.argv.slice(2));
    console.log(`Recorded Inlay ${stamped.sdk} (${stamped.commit}) in ${file}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
