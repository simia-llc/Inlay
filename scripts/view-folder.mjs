// An App Studio view written as a plain folder: one file per view section, named and
// written exactly as App Studio stores it (layout.jsonc, events.jsonc, ...), plus view.json
// with the view id, the company and the section order.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const SECTION_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.jsonc$/;

// The folder's files as { relative name: text }, sections first, then view.json.
export function viewFolderFiles({ viewId, companyId, files }) {
  const names = Object.keys(files);
  for (const name of names) if (!SECTION_NAME.test(name) || typeof files[name] !== 'string') throw Error(`Invalid view section: ${name}`);
  if (typeof viewId !== 'string' || !viewId || typeof companyId !== 'string') throw Error('A view needs a view id and a company');
  return { ...files, 'view.json': JSON.stringify({ viewId, companyId, files: names }, null, 2) + '\n' };
}

export async function writeViewFolder(folder, view) {
  const entries = viewFolderFiles(view);
  await mkdir(folder, { recursive: true });
  // A rebuild into the same folder replaces it; view.json always lists the complete section set.
  for (const [name, text] of Object.entries(entries)) await writeFile(resolve(folder, name), text);
}

export async function readViewFolder(folder) {
  const { viewId, companyId, files: names } = JSON.parse(await readFile(resolve(folder, 'view.json'), 'utf8'));
  if (typeof viewId !== 'string' || typeof companyId !== 'string' || !Array.isArray(names)) throw Error(`Invalid view.json in ${folder}`);
  const files = {};
  for (const name of names) {
    if (!SECTION_NAME.test(name)) throw Error(`Invalid view section: ${name}`);
    files[name] = await readFile(resolve(folder, name), 'utf8');
  }
  return { viewId, companyId, files };
}
