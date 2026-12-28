import { mkdtempSync, writeFileSync, readFileSync, rmSync, openSync, closeSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// Explicit Python 3 build prerequisite. Disk transport avoids process stdout
// and command-line size caps. No Python module enters the browser bundle.
function run(request) {
  const temporaryRoot = realpathSync(tmpdir());
  const directory = mkdtempSync(join(temporaryRoot, 'inlay-zip-'));
  try {
    const input = join(directory, 'request.json'), output = join(directory, 'output');
    const diagnostics = join(directory, 'diagnostics');
    writeFileSync(input, JSON.stringify(request));
    const fd = openSync(diagnostics, 'w');
    let result;
    try {
      result = spawnSync(process.env.INLAY_PYTHON || 'python',
        [fileURLToPath(new URL('./zip-tool.py', import.meta.url)), input, output],
        { stdio: ['ignore', 'ignore', fd] });
    } finally { closeSync(fd); }
    if (result.error || result.status !== 0)
      throw Error('Offline ZIP tooling (Python 3): ' + (result.error?.message || readFileSync(diagnostics, 'utf8').trim() || 'zipfile failed'));
    return readFileSync(output);
  } finally {
    // Recursive cleanup is confined to this newly created task directory.
    // Refuse a changed/reparsed target before deleting anything on Windows.
    const cleanupTarget = realpathSync(directory);
    const samePath = (left, right) => process.platform === 'win32'
      ? resolve(left).toLowerCase() === resolve(right).toLowerCase()
      : resolve(left) === resolve(right);
    if (!samePath(cleanupTarget, directory) || !samePath(dirname(cleanupTarget), temporaryRoot)
        || !basename(cleanupTarget).startsWith('inlay-zip-'))
      throw Error('Refusing offline ZIP cleanup outside its owned temporary directory');
    rmSync(cleanupTarget, { recursive: true, force: true });
  }
}

export function buildOfflineZip(files, method = 0, { forceZip64 = false } = {}) {
  if (![0, 8].includes(method)) throw Error('Unsupported method');
  return run({ operation: 'write', method, forceZip64,
    files: Object.entries(files).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([name, bytes]) => [name, Buffer.from(bytes).toString('base64')]) });
}

export async function readOfflineZip(bytes, budgets = {}, signal) {
  signal?.throwIfAborted();
  for (const [name, value] of Object.entries(budgets ?? {}))
    if (!['archive', 'entry', 'expanded', 'entries'].includes(name) || !Number.isSafeInteger(value) || value < 1)
      throw Error('Invalid ZIP safety budget: ' + name);
  const result = JSON.parse(run({ operation: 'read', bytes: Buffer.from(bytes).toString('base64'), budgets: budgets ?? {} }).toString('utf8'));
  signal?.throwIfAborted();
  return new Map(Object.entries(result).map(([name, value]) => [name, new Uint8Array(Buffer.from(value, 'base64'))]));
}
