import { readFile, writeFile } from 'node:fs/promises';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Inlay refuses to store an app revision that already exists with different bytes ("Choose a new version").
// Any change to a bundled app changes its bytes, so a server that already holds the delivered bytes would refuse
// the new package. native/shipped-apps.json records every app revision handed to an installer (a release or a pin
// folder), per build company (the bytes depend on the company the build targets). A build for that company must
// reproduce those bytes exactly or use a new revision (--app-build <appId>=<n>, or a new release version).
// Builds are checked against each entry's sha256. A delivery folder is checked the other way
// as well: every app in it must be recorded first, with "record" below, so the next build knows its bytes. An
// unrecorded app could be rebuilt with new bytes under the same revision.

export async function readShippedApps(path) {
  const record = JSON.parse((await readFile(path, 'utf8')).replace(/^\ufeff/, ''));
  if (record.schema !== 'inlay/shipped-apps/1' || !Array.isArray(record.apps)) throw Error(`${path} is not an inlay/shipped-apps/1 record`);
  for (const app of record.apps) {
    if (![app.company, app.appId, app.revision].every(value => typeof value === 'string' && value)
      || !/^[0-9a-f]{64}$/.test(app.sha256 ?? ''))
      throw Error(`${path} has an incomplete entry: ${JSON.stringify(app)}`);
  }
  return record;
}

// Built apps ({ appId, revision, sha256 }) whose revision was shipped for this company with other bytes.
export function shippedAppConflicts(record, company, apps) {
  const conflicts = [];
  for (const app of apps) {
    const shipped = record.apps.filter(entry => entry.company === company && entry.appId === app.appId && entry.revision === app.revision);
    if (shipped.length && !shipped.some(entry => entry.sha256 === app.sha256))
      conflicts.push({ ...app, shipped: shipped.map(entry => ({ sha256: entry.sha256, shippedIn: entry.shippedIn })) });
  }
  return conflicts;
}

export function assertNoShippedAppConflicts(record, company, apps) {
  const conflicts = shippedAppConflicts(record, company, apps);
  if (!conflicts.length) return;
  const lines = conflicts.map(c =>
    `${c.appId} ${c.revision}: built ${c.sha256.slice(0, 12)}…, shipped ${c.shipped.map(s => `${s.sha256.slice(0, 12)}… (${s.shippedIn ?? 'release'})`).join(', ')}`);
  throw Error(
    `App revisions already shipped for company ${company} were rebuilt with different bytes. Inlay refuses a stored revision with new bytes, so ship the recorded package unchanged or give the app a new revision (--app-build <appId>=<n>, or a new release version).\n${lines.join('\n')}`
  );
}

// Built apps that the record does not hold with these exact bytes: not yet recorded, or recorded with others.
export function unrecordedApps(record, company, apps) {
  return apps.filter(app => !record.apps.some(entry => entry.company === company && entry.appId === app.appId
    && entry.revision === app.revision && entry.sha256 === app.sha256));
}

// Adds the apps of one lane to the record. A revision already recorded with other bytes is refused; one recorded
// with the same bytes is left as it is. Returns the entries added.
// Every app is checked against the record as it grows, so two lanes (or one lane twice) with the same revision and
// different bytes are refused too. Nothing is added unless every app passes.
export function recordApps(record, company, apps, shippedIn, buildId) {
  const next = { ...record, apps: [...record.apps] }, added = [];
  for (const app of apps) {
    const entry = { company, appId: app.appId, revision: app.revision, sha256: app.sha256, shippedIn, ...(buildId ? { buildId } : {}) };
    if (![entry.company, entry.appId, entry.revision, entry.shippedIn].every(value => typeof value === 'string' && value)
      || !/^[0-9a-f]{64}$/.test(entry.sha256 ?? ''))
      throw Error(`Cannot record an incomplete app (company, app ID, revision, sha256 and label are needed): ${JSON.stringify(entry)}`);
    assertNoShippedAppConflicts(next, company, [app]);
    if (!unrecordedApps(next, company, [app]).length) continue;
    next.apps.push(entry);
    added.push(entry);
  }
  record.apps = next.apps;
  return added;
}

// One entry per line, as the record has always been written.
export function formatShippedApps(record) {
  const line = app => `    { ${Object.entries(app).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(', ')} }`;
  return `{\n  "schema": ${JSON.stringify(record.schema)},\n  "apps": [\n${record.apps.map(line).join(',\n')}\n  ]\n}\n`;
}

const laneManifests = folder => (existsSync(join(folder, 'lane-manifest.json')) ? ['.'] : readdirSync(folder, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && existsSync(join(folder, entry.name, 'lane-manifest.json'))).map(entry => entry.name))
  .map(lane => JSON.parse(readFileSync(join(folder, lane, 'lane-manifest.json'), 'utf8').replace(/^﻿/, '')));

// Usage: node scripts/shipped-apps.mjs record <delivery folder> --shipped-in <label> [--record <path>]
// Run it on a folder before handing it to an installer, and commit the record.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2), option = name => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
  const folder = args[1], shippedIn = option('--shipped-in');
  if (args[0] !== 'record' || !folder || !shippedIn) {
    console.error('Usage: node scripts/shipped-apps.mjs record <delivery folder> --shipped-in <label> [--record <path>]');
    process.exit(2);
  }
  const path = resolve(option('--record') ?? resolve(import.meta.dirname, '../native/shipped-apps.json'));
  const record = await readShippedApps(path);
  let added = 0;
  // Every lane is recorded in memory first; a refusal in any lane writes nothing.
  for (const manifest of laneManifests(resolve(folder)))
    added += recordApps(record, manifest.target?.company, manifest.apps ?? [], shippedIn, manifest.commit).length;
  const text = formatShippedApps(record);
  JSON.parse(text);
  await writeFile(path, text);
  console.log(`${added} app revision(s) recorded in ${path}.`);
}
