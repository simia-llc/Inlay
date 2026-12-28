import { readFileSync } from 'node:fs';
// The product release customers see (package.json "version"), used in the Epicor library descriptions.
// Build labels (--version) add the lane and stay in the build records; descriptions name the release only.
export const INLAY_RELEASE = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
export const libraryDescription = role => `Inlay ${INLAY_RELEASE}: ${role}`;
