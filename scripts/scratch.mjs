import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

// Where local scratch and build output go. By default they stay in the checkout
// (`.local/` and `dist/`, both ignored by Git). To keep them out of a synced folder,
// set INLAY_SCRATCH to an absolute folder, or put that path on the first line of a
// `.inlay-scratch` file in the checkout root (also ignored by Git). Scratch then goes
// to <folder>/local and build output to <folder>/dist.
export function scratchBase(root) {
  let base = process.env.INLAY_SCRATCH?.trim();
  if (!base) {
    try { base = readFileSync(resolve(root, '.inlay-scratch'), 'utf8').split(/\r?\n/)[0].trim(); } catch { /* no pointer file */ }
  }
  if (!base) return null;
  if (!isAbsolute(base)) throw new Error(`INLAY_SCRATCH must be an absolute path: ${base}`);
  return base;
}

// The `.local` scratch folder for this checkout.
export const localDir = root => { const base = scratchBase(root); return base ? resolve(base, 'local') : resolve(root, '.local'); };

// The `dist` build output folder for this checkout.
export const distDir = root => { const base = scratchBase(root); return base ? resolve(base, 'dist') : resolve(root, 'dist'); };
