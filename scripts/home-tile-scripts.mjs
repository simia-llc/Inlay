// The browser scripts the Inlay library carries for Home tiles (docs/HOME-TILES.md).
// - loader: web/home-tiles/loader.js, put into each tile's address as one line after "javascript:". The browser drops
//   line breaks from an address and decodes "%", so neither may appear, and comments are removed.
// - runtime: web/home-tiles/runtime.js, which the loader fetches once per page.
// - editLoader: web/home-tiles/edit-home.js, the address of the Edit Home row, joined the same way. It takes no arguments.
// - editRuntime: src/home-host.mjs bundled, which the Edit Home sheet fetches once per page when it first opens.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { bundle } from '../runtime/scripts/bundle-runtime.mjs';

// One line for an address: whole-line comments dropped, the rest joined with spaces.
export function joinAddressScript(text, name) {
  const line = text.split('\n').map(part => part.trim()).filter(part => part && !part.startsWith('//')).join(' ');
  if (line.includes('%') || line.includes('//')) throw Error(`${name} may hold no % and no // outside whole-line comments`);
  return line;
}

export async function homeTileScripts(root) {
  const read = async name => {
    const text = (await readFile(resolve(root, 'web/home-tiles', name), 'utf8')).replace(/\r\n/g, '\n');
    if (/[^\n\x20-\x7e]/.test(text)) throw Error(`web/home-tiles/${name} must hold only printable ASCII`);
    return text;
  };
  const loader = joinAddressScript(await read('loader.js'), 'web/home-tiles/loader.js');
  if (loader.split('__ARGS__').length !== 2) throw Error('web/home-tiles/loader.js must contain __ARGS__ exactly once');
  const editLoader = joinAddressScript(await read('edit-home.js'), 'web/home-tiles/edit-home.js');
  // page.cs finds Inlay's tiles by the atob('...') argument in their address; the Edit Home row is not one of them.
  if (/atob\('[A-Za-z0-9+/=]+'\)/.test(editLoader) || editLoader.includes('__ARGS__')) throw Error('web/home-tiles/edit-home.js takes no tile argument');
  const editRuntime = await bundle(resolve(root, 'src/home-host.mjs'), root);
  return { loader, runtime: await read('runtime.js'), editLoader, editRuntime };
}

// A C# string literal for the server source: JSON's escapes are valid C#, and every character outside ASCII is escaped
// too, so the Function body holds only ASCII whatever the bundled sources contain.
export const csharpString = text => JSON.stringify(text).replace(/[^\x20-\x7e]/g, character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
