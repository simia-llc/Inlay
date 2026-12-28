// The manifest entries for Inlay's shared three.js provider (inlay-provider-three, contract inlay/three/1), in the
// shape the provider's own helper writes. Active selection, so the app always uses the build installed with Inlay;
// Inlay refuses an app that pins a shared component's revision. The provider has one profile.
export const THREE_APP_ID = 'inlay-provider-three';
export const THREE_CONTRACT = 'inlay/three/1';

export function addThree(manifest, { alias = 'three', optional = true } = {}) {
  if (typeof alias !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(alias)) throw TypeError('three.alias is not a valid alias');
  return {
    ...manifest,
    packages: { ...(manifest.packages ?? {}), [alias]: { appId: THREE_APP_ID, selection: 'active', optional: optional === true } },
    providers: {
      ...(manifest.providers ?? {}),
      [alias]: { source: 'shared', alias, root: '/', selection: 'active', id: 'three', profile: 'standard', contract: THREE_CONTRACT }
    }
  };
}
