import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { stampBuiltWith } from '../sdk/built-with.mjs';

// The build ID shown in About sections and recorded in the lane manifest.
// - A release build sets INLAY_BUILD_ID (build-native-lane.mjs --build-id passes it to every builder it runs), so
//   the packages carry a neutral ID instead of a commit. The same source and the same ID give the same bytes, so
//   anyone with the public source can rebuild a released package and compare it.
// - Otherwise it is this checkout's own commit. A tree without Git reports "unknown" rather than failing the build.
//   Only this checkout's own Git counts (a source copy unpacked inside another repository reports "unknown"), and
//   uncommitted changes to tracked files add "-dirty".
export const BUILD_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function sourceCommit(root) {
  const id = process.env.INLAY_BUILD_ID;
  if (id !== undefined && id !== '') {
    if (!BUILD_ID_PATTERN.test(id)) throw Error('INLAY_BUILD_ID may hold only letters, digits, ".", "_" and "-", starting with a letter or digit.');
    return id;
  }
  try {
    const run = args => execFileSync(process.env.INLAY_GIT || 'git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (resolve(run(['rev-parse', '--show-toplevel'])).toLowerCase() !== resolve(root).toLowerCase()) return 'unknown';
    const commit = run(['rev-parse', '--short=12', 'HEAD']);
    if (!commit) return 'unknown';
    return run(['status', '--porcelain', '--untracked-files=no']) ? commit + '-dirty' : commit;
  } catch { return 'unknown'; }
}

// inlay.builtWith for the apps Inlay builds and ships itself (Inlay Reference, Hybrid Demo, Home Tiles). A release or
// pin build sets INLAY_BUILD_ID and records no builtWith: release builds must rebuild to the same bytes from the
// public copy, whose Git history and commits differ, and native/shipped-apps.json holds those bytes. Applications
// gives these apps no "did not record" notice (src/built-with.mjs OWN_APPS). Any other build records the checkout.
export function stampOwnBuild(manifest, root) {
  const id = process.env.INLAY_BUILD_ID;
  return id !== undefined && id !== '' ? manifest : stampBuiltWith(manifest, root);
}
