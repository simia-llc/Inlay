// How Applications shows an app version to a person. A stored revision may end in a build-lane tag
// ("1.0.0-epicor12.1"): the same app version built for one Kinetic release. People see the version and the Kinetic
// release name instead ("1.0.0 (Kinetic 2025.2)"); the raw revision stays in diagnostics and Inspect detail.
// A revision may also end in a build tag ("1.0.0-build.2"): the same version rebuilt with new content, because a
// stored revision cannot take new bytes. People see the version ("1.0.0").
// Display only: revisions are stored, compared and confirmed unchanged.

// The internal Epicor version of each supported build lane, and the Kinetic release name people know it by.
export const KINETIC_RELEASES = Object.freeze({ '11.3': '2024.2', '12.1': '2025.2', '12.2': '2026.100' });

export function versionText(revision) {
  if (typeof revision !== 'string') return revision ?? '';
  const build = /^(.+)-build\.\d+$/.exec(revision);
  if (build) return versionText(build[1]);
  const match = /^(.+)-epicor(\d+\.\d+)$/.exec(revision);
  const release = match && KINETIC_RELEASES[match[2]];
  return release ? `${match[1]} (Kinetic ${release})` : revision;
}

export const versionListText = revisions => revisions.map(versionText).join(', ');

// The Kinetic release name for an Inlay build lane ("epicor-12.2-efcore" → "2026.100"); '' when unknown.
export function kineticRelease(target) {
  const match = /^epicor-(\d+\.\d+)(?:[.-]|$)/.exec(typeof target === 'string' ? target : '');
  return (match && KINETIC_RELEASES[match[1]]) || '';
}
