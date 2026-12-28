import { createProviderLoader } from './provider-loader.mjs';
const fault = code => Object.assign(Error(code), { code });

// Extension points. An app lists the contributors
// to a point its manifest declares, then acquires one as a provider. Each
// contributor gets its own loader, so verification, initialization, leases and
// disposal are exactly those of a declared shared provider with active selection.
export function createExtensionAccess({ host, points = {}, evaluate, environment, lifecycle }) {
  const loaders = new Map();
  const declared = point => { if (typeof point !== 'string' || !Object.hasOwn(points, point)) throw fault('EXTENSION_POINT_UNDECLARED'); };
  return Object.freeze({
    async list(point, { signal } = {}) {
      declared(point);
      const result = await host.extensions.list(point, { signal });
      return result.contributors.map(item => Object.freeze({ ...item, provider: Object.freeze({ ...item.provider }) }));
    },
    acquire(point, contributor, { contract, signal } = {}) {
      try {
        declared(point);
        const provider = contributor?.provider;
        if (typeof contributor?.appId !== 'string'
          || !contributor.appId
          || typeof provider?.root !== 'string'
          || typeof provider.contract !== 'string')
          throw fault('EXTENSION_CONTRIBUTOR_INVALID');
      } catch (error) { return Promise.reject(error); }
      const { root, contract: declaredContract } = contributor.provider;
      // A contributor's new active revision may move its provider or change its
      // contract; the next list reports that, and it gets a loader of its own.
      // Leases on the earlier loader keep working until they are released.
      const key = JSON.stringify([point, contributor.appId, root, declaredContract]);
      let loader = loaders.get(key);
      if (!loader) {
        loader = createProviderLoader({
          declarations: { [contributor.appId]: {
            source: 'shared', alias: contributor.appId, selection: 'active', root, contract: declaredContract
          } },
          files: null, openShared: (_, options) => host.extensions.open(point, contributor.appId, options), evaluate, environment, lifecycle });
        loaders.set(key, loader);
      }
      return loader.acquire(contributor.appId, { contract: contract ?? declaredContract, signal });
    },
    status: () => [...loaders.entries()].flatMap(([key, loader]) => loader.status().map(state => ({ ...state, point: JSON.parse(key)[0] })))
  });
}
