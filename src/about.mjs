// What Inlay's About panels show (Applications and Setup). One source, so both stay in step.
import { versionText } from './version-text.mjs';

export const INLAY_ABOUT = Object.freeze({
  name: 'Inlay',
  description: 'Runs web applications inside Epicor Kinetic software on the signed-in session and manages their packaged Epicor components.',
  author: 'Simia LLC',
  project: 'https://github.com/simia-llc/Inlay',
  licence: 'Copyright 2026 Simia LLC. Licensed under the Apache License, Version 2.0.',
  notices: 'https://github.com/simia-llc/Inlay/blob/main/THIRD-PARTY-NOTICES.md'
});

// Shown once wherever the Epicor or Kinetic marks appear on an About screen.
export const TRADEMARK_ATTRIBUTION = 'Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.';

// build: { version, commit } from the package (either may be missing in a local preview).
// product: { name, description } for an app or example that ships with Inlay; it defaults
// to Inlay itself.
export function aboutRows(build = {}, product = {}) {
  return [
    { label: 'Product', value: product.name || INLAY_ABOUT.name },
    { label: 'Description', value: product.description || INLAY_ABOUT.description },
    { label: 'Version', value: versionText(build.version) || 'Unknown' },
    { label: 'Build', value: build.commit || 'Unknown' },
    { label: 'Author', value: INLAY_ABOUT.author },
    { label: 'Project', value: INLAY_ABOUT.project, href: INLAY_ABOUT.project },
    { label: 'License', value: INLAY_ABOUT.licence },
    { label: 'Third-party notices', value: 'THIRD-PARTY-NOTICES.md', href: INLAY_ABOUT.notices }
  ];
}

const escapeHtml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

// Static About section for the apps and examples that ship with Inlay. Their
// builders insert it at build time, where the version and commit are known, so it needs no
// script. Values are escaped.
export function aboutHtml(build = {}, product = {}) {
  const rows = aboutRows(build, product).map(row => `<dt>${escapeHtml(row.label)}</dt><dd>${row.href
    ? `<a href="${escapeHtml(row.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(row.value)}</a>`
    : escapeHtml(row.value)}</dd>`).join('');
  const marks = /Epicor|Kinetic/.test(rows) ? `<p>${escapeHtml(TRADEMARK_ATTRIBUTION)}</p>` : '';
  return `<details class="inlay-about"><summary>About</summary><dl>${rows}</dl>${marks}</details>`;
}

// Replaces the <!--INLAY_ABOUT--> marker in a page; a page without the marker is an error,
// so a builder cannot silently drop the section.
export function injectAbout(html, build, product) {
  if (!html.includes('<!--INLAY_ABOUT-->')) throw Error('Page has no <!--INLAY_ABOUT--> marker');
  return html.replace('<!--INLAY_ABOUT-->', () => aboutHtml(build, product));
}
