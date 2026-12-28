// The manifest entries for Inlay's shared charts provider (inlay-provider-charts, contract inlay/charts/1), in
// the shape the charts project's own helper writes. Active selection, so the app always uses the build installed
// with Inlay; Inlay refuses an app that pins a shared component's revision.
export const CHARTS_APP_ID = 'inlay-provider-charts';
export const CHARTS_CONTRACT = 'inlay/charts/1';
const PROFILES = Object.freeze({ standard: '/', maps: '/maps/', '3d': '/3d/' });

export function addCharts(manifest, { alias = 'charts', optional = true, profile = 'standard' } = {}) {
  if (typeof alias !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(alias)) throw TypeError('charts.alias is not a valid alias');
  if (!Object.hasOwn(PROFILES, profile)) throw TypeError("charts.profile must be 'standard', 'maps' or '3d'");
  return {
    ...manifest,
    packages: { ...(manifest.packages ?? {}), [alias]: { appId: CHARTS_APP_ID, selection: 'active', optional: optional === true } },
    providers: {
      ...(manifest.providers ?? {}),
      [alias]: { source: 'shared', alias, root: PROFILES[profile], selection: 'active', id: 'charts', profile, contract: CHARTS_CONTRACT }
    }
  };
}
