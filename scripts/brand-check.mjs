// Checks a loading screen brand (manifest.inlay.brand) the way Inlay's server will, before you ship it.
//
//   node scripts/brand-check.mjs <app manifest.json>      checks manifest.inlay.brand; mark paths are read next to it
//   node scripts/brand-check.mjs --site <brand.json>      checks a site brand file (mark as SVG text or "mark": "file.svg")
//
// Prints refusals (the server would refuse these), notices (the brand still works), and contrast advice.
// Exit code 1 when the server would refuse the brand.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { brandRefusals, checkBrand, contrastAdvice, motionAdvice } from '../src/loading-brand.mjs';

export function checkBrandFile(path, { site = false } = {}) {
  const text = readFileSync(path, 'utf8').replace(/^﻿/, ''), base = dirname(resolve(path));
  const parsed = JSON.parse(text);
  let input = site ? parsed : parsed?.inlay?.brand;
  if (!site && input === undefined)
    return {
      refusals: [],
      notices: ['This manifest declares no inlay.brand; the loading screen uses the site brand or Inlay\'s default.'],
      advice: [],
      brand: null
    };
  const readMark = relative => readFileSync(resolve(base, relative), 'utf8').replace(/^﻿/, '');
  // A site brand file may point at an SVG next to it for convenience; Applications uploads the text itself.
  if (site && typeof input?.mark === 'string' && /\.svg$/i.test(input.mark) && !input.mark.trimStart().startsWith('<'))
    input = { ...input, mark: readMark(input.mark) };
  const { brand, problems } = checkBrand(input, site ? { site: true } : { markFromPath: readMark });
  const refusals = brandRefusals(problems), notices = problems.filter(p => !refusals.includes(p));
  return { brand, refusals, notices, advice: brand?.mark ? [...contrastAdvice(brand.mark, brand.palette), ...motionAdvice(brand)] : [] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2), site = args.includes('--site'), file = args.find(a => a !== '--site');
  if (!file) { console.error('usage: node scripts/brand-check.mjs [--site] <manifest.json | brand.json>'); process.exit(2); }
  const { refusals, notices, advice, brand } = checkBrandFile(file, { site });
  for (const line of refusals) console.log('REFUSED  ' + line);
  for (const line of notices) console.log('NOTICE   ' + line);
  for (const line of advice) console.log('ADVICE   ' + line);
  if (!refusals.length) console.log(`OK       ${brand ? Object.keys(brand).join(', ') : 'no brand fields'}${brand?.motion ? ` (motion ${brand.motion})` : ''}`);
  process.exitCode = refusals.length ? 1 : 0;
}
