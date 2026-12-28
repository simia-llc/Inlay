import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export function option(args, name, { allowEmpty = false } = {}) {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (value === undefined || (!allowEmpty && !value) || value.startsWith('--')) throw Error(`${name} requires a value`);
  return value;
}

export async function nativeBuildTarget(root, args = process.argv) {
  const targets = JSON.parse(await readFile(resolve(root, 'native/build-targets.json'), 'utf8'));
  const defaults = JSON.parse(await readFile(resolve(root, 'native/dev-target.json'), 'utf8'));
  const name = option(args, '--target') ?? 'epicor-12.2-efcore';
  if (!Object.hasOwn(targets, name)) throw Error(`Unknown native target: ${name}`);
  const target = { ...defaults, ...targets[name], name };
  // A build lane describes compatibility; it never chooses a deployment environment.
  delete target.environment;
  delete target.versionEvidence;
  // On-premises single-tenant sessions can have an empty TenantID (for example
  // on Epicor 2024.2); an explicit empty --tenant is preserved in the build.
  for (const key of ['company', 'tenant', 'owner']) target[key] = option(args, '--' + key, { allowEmpty: key === 'tenant' }) ?? target[key];
  const schemaPath = option(args, '--native-schema');
  if (schemaPath) {
    const schema = JSON.parse((await readFile(schemaPath, 'utf8')).replace(/^\ufeff/, ''));
    if (schema.SystemCode !== 'ERP' || schema.Version !== target.packageVersion || schema.Library?.EpicorVersion !== target.epicorVersion)
      throw Error(`Native export does not match ${name}; select the matching target explicitly`);
  }
  return target;
}
