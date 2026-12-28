// inlay.about.app(details): an About card with the app maker's own details, for any app on Inlay
// (SDK.md, "About your app"). It shows the maker's name, the app's version, support and licence, plus the
// Inlay and Kinetic versions the app runs on, which support staff ask for. It carries no Simia branding: no mascot,
// no Simia credit. "Runs on Inlay" appears only when the app asks for it (runsOnInlay: true).
import { versionText, kineticRelease } from './version-text.mjs';
import { INLAY_ABOUT } from './about.mjs';

// The Epicor marks appear on the card (the Kinetic row), so their attribution does too. Unlike Inlay's own About,
// it says nothing about Simia.
export const KINETIC_TRADEMARK = 'Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation.';

const FIELDS = ['name', 'publisher', 'version', 'description', 'website', 'support', 'licence', 'licenceUrl', 'notices', 'runsOnInlay'];
const isText = value => typeof value === 'string' && value.trim() !== '';
const httpsUrl = value => { try { return new URL(value).protocol === 'https:'; } catch { return false; } };
const supportUrl = value => { try { return ['https:', 'mailto:'].includes(new URL(value).protocol); } catch { return false; } };
const fail = message => Object.assign(TypeError(message), { code: 'INVALID_ABOUT' });

// The versions an app runs on. release: { version, commit, target } from the framework; missing parts are ''.
export function runtimeVersions(release) {
  return Object.freeze({
    inlay: Object.freeze({ version: typeof release?.version === 'string' ? release.version : '', commit: typeof release?.commit === 'string' ? release.commit : '' }),
    kinetic: Object.freeze({ release: kineticRelease(release?.target) })
  });
}

// Checks the details and turns them into the shared card's options. Pure, so it is tested on its own.
// details: { name, publisher, version?, description?, website?, support?, licence?, licenceUrl?, notices?, runsOnInlay? }
//   support: an https: or mailto: address, or { url, label }.
// app: { revision, name } of the running app, used when details leave out version or name.
export function appAboutOptions(given, { versions, app = {} } = {}) {
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw fail('About details must be an object.');
  // The American spellings license and licenseUrl are accepted too; giving both spellings of one is refused.
  const details = { ...given };
  for (const [us, uk] of [['license', 'licence'], ['licenseUrl', 'licenceUrl']]) {
    if (!(us in details)) continue;
    if (uk in details) throw fail(`About takes ${uk} or ${us}, not both.`);
    details[uk] = details[us]; delete details[us];
  }
  const unknown = Object.keys(details).find(key => !FIELDS.includes(key));
  if (unknown) throw fail(`Unknown About detail: ${unknown}.`);
  const name = details.name ?? app.name;
  if (!isText(name)) throw fail('About needs the app name.');
  if (!isText(details.publisher)) throw fail('About needs the publisher: the person or company that made the app.');
  for (const key of ['version', 'description', 'licence', 'notices'])
    if (details[key] !== undefined && !isText(details[key])) throw fail(`About ${key} must be text.`);
  for (const key of ['website', 'licenceUrl'])
    if (details[key] !== undefined && !httpsUrl(details[key])) throw fail(`About ${key} must be an https address.`);
  let support = null;
  if (details.support !== undefined) {
    const value = typeof details.support === 'string' ? { url: details.support } : details.support;
    if (!value || typeof value !== 'object' || !supportUrl(value.url) || value.label !== undefined && !isText(value.label)
      || Object.keys(value).some(key => !['url', 'label'].includes(key)))
      throw fail('About support is an https: or mailto: address, or { url, label }.');
    support = { url: value.url, label: value.label ?? value.url.replace(/^mailto:/, '') };
  }
  if (details.runsOnInlay !== undefined && typeof details.runsOnInlay !== 'boolean') throw fail('About runsOnInlay must be true or false.');
  const version = details.version ?? versionText(app.revision ?? '');
  const inlay = versions?.inlay?.version, kinetic = versions?.kinetic?.release;
  const rows = [
    { label: 'Version', value: version || 'Unknown' },
    details.website ? { label: 'Website', value: details.website, href: details.website } : null,
    support ? { label: 'Support', value: support.label, href: support.url } : null,
    details.licence ? { label: 'License', value: details.licence, ...(details.licenceUrl ? { href: details.licenceUrl } : {}) } : null,
    { label: 'Inlay', value: inlay || 'Unknown' },
    { label: 'Kinetic', value: kinetic || 'Unknown' }
  ].filter(Boolean);
  return {
    product: name.trim(), lead: details.description ?? '', creator: details.publisher.trim(), rows,
    notices: details.notices, trademark: KINETIC_TRADEMARK,
    extra: details.runsOnInlay ? runsOnInlay : null
  };
}

// "Runs on Inlay", linked to Inlay's project page.
function runsOnInlay(holder) {
  const doc = holder.ownerDocument, line = doc.createElement('p'), link = doc.createElement('a');
  line.className = 'inlay-about-byline';
  link.href = INLAY_ABOUT.project; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = 'Inlay';
  line.append('Runs on ', link);
  holder.append(line);
}
