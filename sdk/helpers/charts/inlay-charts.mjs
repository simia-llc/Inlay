// App-side helper for Inlay's charts provider (inlay-provider-charts, contract inlay/charts/1).
// Apps import this small module instead of a chart library: the engine ships once with Inlay.
//
//   // build script: merge into the app manifest
//   Object.assign(manifest, chartsManifest());   // or merge packages/providers into existing maps
//   // app code
//   const charts = await acquireCharts(globalThis.inlay);
//   const chart = charts.create(element, { kind: 'bar', data, x: { field: 'Week' }, series: ['Shipped'] });
export const CHARTS_CONTRACT = 'inlay/charts/1';
export const CHARTS_APP_ID = 'inlay-provider-charts';

// The manifest entries an app needs: a package alias with active selection (Inlay's fixes reach the
// app without an app release) and the provider declaration Inlay's loader uses.
// profile 'standard' is 2D only. 'maps' adds the map kinds (map, pointmap, flowmap, floorplan) and
// their layer data: the US and world layers, every country's states or provinces (layer
// 'regions:<country>') and postal codes, each country read only when a chart uses it (the charts guide
// gives the figures). '3d' adds the WebGL kinds (bar3d, scatter3d, line3d, surface) and the map kinds
// with the US and world layers only. Declare the larger profiles only in apps that draw those charts.
export const CHARTS_PROFILES = Object.freeze({ standard: '/', maps: '/maps/', '3d': '/3d/' });
export function chartsManifest({ alias = 'charts', optional = false, profile = 'standard' } = {}) {
  if (typeof alias !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(alias)) throw TypeError('Invalid alias');
  if (!Object.hasOwn(CHARTS_PROFILES, profile)) throw TypeError("profile must be 'standard', 'maps' or '3d'");
  return {
    packages: { [alias]: { appId: CHARTS_APP_ID, selection: 'active', optional: optional === true } },
    providers: { [alias]: { source: 'shared', alias, root: CHARTS_PROFILES[profile], selection: 'active', id: 'charts', profile, contract: CHARTS_CONTRACT } },
  };
}

// Merges chartsManifest() into an existing manifest without dropping the app's other packages or providers.
export function addChartsToManifest(manifest, options) {
  const extra = chartsManifest(options);
  return { ...manifest, packages: { ...(manifest.packages ?? {}), ...extra.packages }, providers: { ...(manifest.providers ?? {}), ...extra.providers } };
}

const unavailable = message => Object.assign(Error(message), { code: 'CAPABILITY_UNAVAILABLE' });

// Leases the charts provider for this app instance. The lease keeps charts following Inlay's theme
// and is released by release() or when the app closes. Rejections carry Inlay's error codes
// (RESOURCE_MISSING when the provider is not installed, PROVIDER_CONTRACT on a contract mismatch).
export async function acquireCharts(inlay, { alias = 'charts', signal } = {}) {
  if (!inlay || typeof inlay.ready !== 'function') throw unavailable('Charts need Inlay. Open this app from Inlay Applications in Kinetic.');
  await inlay.ready();
  const native = inlay.client?.charts?.acquire;
  let lease;
  if (typeof native === 'function') {
    // A future Inlay may offer charts directly, as it does the code editor.
    const handle = await native({ provider: alias, signal });
    lease = { api: handle, descriptor: handle.descriptor, release: () => handle.release?.() };
  } else if (typeof inlay.providers?.acquire === 'function') {
    lease = await inlay.providers.acquire(alias, { contract: CHARTS_CONTRACT, signal });
  } else {
    throw unavailable('This Inlay cannot load shared providers. Charts need Inlay 1.0 or later.');
  }
  const api = lease.api;
  if (api?.contract !== CHARTS_CONTRACT) { lease.release?.(); throw Object.assign(Error('The charts provider does not offer ' + CHARTS_CONTRACT), { code: 'PROVIDER_CONTRACT' }); }
  const unsubscribe = typeof inlay.theme?.subscribe === 'function' ? inlay.theme.subscribe(() => api.refreshThemes()) : undefined;
  let released = false;
  const newer = member => {
    if (typeof api[member] !== 'function') throw unavailable(`charts.${member} needs a newer charts provider than ${api.version}`);
    return api;
  };
  return Object.freeze({
    contract: api.contract, version: api.version, engine: api.engine, profile: api.profile, kinds: api.kinds, tokens: api.tokens,
    descriptor: lease.descriptor,
    create: (element, spec) => api.create(element, spec),
    renderSVG: (spec, options) => api.renderSVG(spec, options),
    describe: spec => api.describe(spec),
    toCSV: (spec, options) => api.toCSV(spec, options),
    toJSON: (spec, options) => api.toJSON(spec, options),
    get messages() { return api.messages; },
    addMessages: (locale, entries) => api.addMessages(locale, entries),
    palette: mode => api.palette(mode),
    // Recipes and saved definitions arrived with the expansion; an older provider has none of them.
    template: (name, options, choice) => newer('template').template(name, options, choice),
    get templates() { return api.templates ?? Object.freeze([]); },
    registerTemplate: (name, recipe) => newer('registerTemplate').registerTemplate(name, recipe),
    toDefinition: (spec, options) => newer('toDefinition').toDefinition(spec, options),
    fromDefinition: (definition, data, options) => newer('fromDefinition').fromDefinition(definition, data, options),
    refreshThemes: () => api.refreshThemes(),
    // Linked charts (cross-filtering) arrived with the final batch; an older provider has none.
    link: (members, options) => newer('link').link(members, options),
    // Map layers and floor plans ('maps' and '3d' profiles). A provider from before the map kinds has none.
    registerMap: (name, geojson, options) => {
      if (typeof api.registerMap !== 'function') throw Object.assign(Error('This charts provider has no map kinds; it predates them'), { code: 'CHART_KIND_UNAVAILABLE' });
      return api.registerMap(name, geojson, options);
    },
    registerFloorPlan: (name, svg) => {
      if (typeof api.registerFloorPlan !== 'function') throw Object.assign(Error('This charts provider has no map kinds; it predates them'), { code: 'CHART_KIND_UNAVAILABLE' });
      return api.registerFloorPlan(name, svg);
    },
    get mapLayers() { return api.mapLayers ?? Object.freeze({ builtIn: Object.freeze([]), registered: Object.freeze([]), plans: Object.freeze([]) }); },
    release() { if (released) return; released = true; unsubscribe?.(); lease.release?.(); },
  });
}
