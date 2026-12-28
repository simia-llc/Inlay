import { readFile } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { createRequire } from 'node:module';

// Deliberately bounded bundler for this project's named, static ESM imports.
// Each module retains its own scope. Unsupported import/export syntax fails closed.
export async function bundle(entry, root) {
  const modules = new Map();
  async function visit(file) {
    file = resolve(file);
    const id = relative(root, file).replaceAll('\\', '/');
    if (modules.has(id)) return id;
    modules.set(id, '');
    let source = (await readFile(file, 'utf8')).replace(/\r\n/g, '\n');
    // Import and export statements are matched only at the start of a line, so the same words
    // inside a comment or string (for example a comment ending in "export" followed by a line
    // starting "const") are never rewritten. The check below already requires this form.
    const imports = [...source.matchAll(/^[ \t]*import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"];?/gm)];
    for (const match of imports) {
      const specifier = match[2];
      const dependency = specifier.startsWith('.') ? resolve(dirname(file), specifier)
        : createRequire(file).resolve(specifier);
      const dep = await visit(dependency);
      source = source.replace(match[0], `const {${match[1]}} = require(${JSON.stringify(dep)});`);
    }
    const names = [];
    source = source.replace(
      /^([ \t]*)export[ \t]+(class|const|let|(?:async[ \t]+)?function[ \t]*\*?)[ \t]+(\w+)/gm,
      (_, indent, type, name) => {
        names.push(name);
        return `${indent}${type} ${name}`;
      }
    );
    if (/^\s*(import|export)\s/m.test(source)) throw Error(`Unsupported module syntax: ${id}`);
    modules.set(id, `${source}\nObject.assign(exports,{${names.join(',')}});`);
    return id;
  }
  const id = await visit(entry);
  return `(() => {const modules={${[...modules].map(([k,v])=>`${JSON.stringify(k)}:(require,exports)=>{${v}\n}`).join(',')}};const cache={};function require(id){if(cache[id])return cache[id];const e=cache[id]={};modules[id](require,e);return e;}return require(${JSON.stringify(id)});})()`;
}
