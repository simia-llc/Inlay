import { resolve } from 'node:path';
import { distDir } from './scratch.mjs';

// Candidate builds isolate all generated outputs, including legacy demo ZIPs.
// The ordinary developer build keeps its established dist destination (see scratch.mjs).
export function buildOutput(root, args = process.argv) {
  const index = args.indexOf('--output-dir');
  if (index < 0) return distDir(root);
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error('--output-dir requires a directory.');
  return resolve(root, value);
}
