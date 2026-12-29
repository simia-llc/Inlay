// inlay.builtWith: the Inlay checkout an app package was built with, { commit, sdk } (sdk/built-with.mjs writes it).
// commit is the full Git commit of that checkout and sdk its Inlay version. Installing checks the shape here and in
// server/execute.cs installPackage; Inspect in Applications compares it with the running Inlay (builtWithNotice).
export const BUILT_WITH_COMMIT = /^[a-f0-9]{40}$/;
export const BUILT_WITH_SDK = /^[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.-]+)?$/;

// The refusal for a builtWith value that is present but not exactly { commit, sdk } in the shapes above; '' when it
// is absent or valid.
export function builtWithProblem(value) {
  if (value === undefined) return '';
  const valid = value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === 2
    && typeof value.commit === 'string' && BUILT_WITH_COMMIT.test(value.commit)
    && typeof value.sdk === 'string' && BUILT_WITH_SDK.test(value.sdk);
  return valid ? '' : 'Invalid inlay.builtWith: it records the Inlay the package was built with as { commit, sdk }, a full 40-character Git commit in lower case and an Inlay version such as 1.0.0. Rebuild the package with Inlay\'s sdk/built-with.mjs.';
}

// Apps Inlay builds and ships with each release; a release build of them records no builtWith (scripts/build-stamp.mjs).
export const OWN_APPS = Object.freeze(['inlay-reference', 'inlay-hybrid-demo', 'inlay-home-tiles']);

export const UNRECORDED_BUILD_TEXT = 'Built with an Inlay that did not record its version.';

// The Inspect notice for a stored version: builtWith is the version's inlay.builtWith (undefined when it recorded
// none), release the running Inlay's build stamp { version }, the release version such as 1.0.0. Versions are
// compared, not commits: a release build stamps a build ID instead of its commit, and the commit is provenance for
// Simia Setup's bundle check. Releases that differ only in the last number (1.1.0 and 1.1.1) hold fixes, not SDK or
// package-format changes, so they count as the same; a pre-release such as 1.1.0-dev.3 never does. '' when there is nothing to say: the same version, or a running
// Inlay whose stamp holds no version.
// resources: a resource package (shared provider) that recorded nothing gets no notice; one that recorded a build is
// compared like an app. appId: one of OWN_APPS that recorded nothing gets no notice either.
export function builtWithNotice(builtWith, release, { resources = false, appId = '' } = {}) {
  if (!builtWith || typeof builtWith.sdk !== 'string') return resources || OWN_APPS.includes(appId) ? '' : UNRECORDED_BUILD_TEXT;
  const running = typeof release?.version === 'string' ? release.version : '';
  const line = version => /^\d+\.\d+\.\d+$/.test(version) ? version.slice(0, version.lastIndexOf('.')) : version;
  if (!BUILT_WITH_SDK.test(running) || line(builtWith.sdk) === line(running)) return '';
  return `Built with Inlay ${builtWith.sdk}; this system runs Inlay ${running}. Ask the app's publisher for a build on this Inlay.`;
}
