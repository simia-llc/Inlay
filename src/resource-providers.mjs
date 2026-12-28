import { validatePackageAliases } from '../runtime/src/providers/resource-contract.mjs';
import { AcquiredPackageProvider } from '../runtime/src/providers/acquired-package-provider.mjs';

export function createResourceProviders({ declarations, consumer, resolve, acquire }) {
  const aliases = validatePackageAliases(declarations), providers = Object.create(null);
  for (const [alias, declaration] of Object.entries(aliases)) providers[alias] = Object.freeze({
    async openFiles(signal, options) {
      try {
      signal?.throwIfAborted();
      // Resolution always reauthorizes. No generation-long memoization of active selection.
      const resolved = await resolve({ appId: consumer.appId, revision: consumer.revision, alias }, { signal, declaration });
      signal?.throwIfAborted();
      if (resolved.descriptor?.appId !== declaration.appId
        || declaration.revision && resolved.descriptor.revision !== declaration.revision
        || resolved.descriptor?.kind !== 'resources')
        throw Object.assign(Error('Resolved resource identity differs from the declaration'), { code: 'PACKAGE_INTEGRITY_FAILURE' });
      const provider = new AcquiredPackageProvider({
        appId: resolved.descriptor.appId,
          descriptor: resolved.descriptor,
          acquire: (_, signal) => acquire(resolved, signal, { ...declaration, alias })
      });
      return await provider.openFiles(signal, options);
      } catch (error) {
        if (!error.code && /^(PACKAGE_(?:ASSET|HASH|MANIFEST|ENTRYPOINT)|ZIP_(?:INVALID|INTEGRITY))/.test(error.message))
          error.code = 'PACKAGE_INTEGRITY_FAILURE';
        error.details = {
          ...error.details,
          alias,
          appId: declaration.appId,
          ...(declaration.revision ? { revision: declaration.revision } : { selection:'active' }),
          ...(error.cleanupPending ? { cleanupPending: true, cleanupReceipts: error.cleanupReceipts } : {}),
            ...(error.recovery ? { recovery: error.recovery } : {}) };
        throw error;
      }
    }
  });
  return providers;
}

// How a resource request names its target: the shared About media, an extension point, or an alias.
export const resourceSelector = declaration => declaration.shared
  ? { shared: declaration.shared }
  : declaration.point
  ? { point: declaration.point, target: declaration.appId }
  : { alias: declaration.alias };

// The shared About card media, installed with Inlay as the resource package inlay-about. Any app may open it
// with no declaration; the server serves only its active revision.
export const SHARED_ABOUT = Object.freeze({ appId: 'inlay-about', shared: 'inlay-about' });
export function createSharedAboutProvider({ resolve, acquire }) {
  return Object.freeze({
    async openFiles(signal, options) {
      signal?.throwIfAborted();
      const declaration = { ...SHARED_ABOUT };
      const resolved = await resolve({ shared: SHARED_ABOUT.shared }, { signal, declaration });
      signal?.throwIfAborted();
      if (resolved.descriptor?.appId !== SHARED_ABOUT.appId || resolved.descriptor?.kind !== 'resources')
        throw Object.assign(Error('Resolved About media identity differs'), { code: 'PACKAGE_INTEGRITY_FAILURE' });
      const provider = new AcquiredPackageProvider({
        appId: SHARED_ABOUT.appId,
          descriptor: resolved.descriptor,
          acquire: (_, acquireSignal) => acquire(resolved, acquireSignal, declaration)
      });
      return provider.openFiles(signal, options);
    }
  });
}

// Extension points. The server lists the active,
// openable contributors to a point the consumer declares, and resolves one by
// { point, target } with the same checks as an alias. Every open reauthorizes.
export function createExtensionContributions({ consumer, list, resolve, acquire }) {
  const bound = point => ({ appId: consumer.appId, revision: consumer.revision, point });
  return Object.freeze({
    list: (point, signal) => list(bound(point), { signal }),
    async openFiles(point, target, signal, options) {
      const declaration = { appId: target, point };
      try {
        signal?.throwIfAborted();
        const resolved = await resolve({ ...bound(point), target }, { signal, declaration });
        signal?.throwIfAborted();
        if (resolved.descriptor?.appId !== target || resolved.descriptor?.kind !== 'resources')
          throw Object.assign(Error('Resolved contributor identity differs from the request'), { code: 'PACKAGE_INTEGRITY_FAILURE' });
        const provider = new AcquiredPackageProvider({
          appId: target, descriptor: resolved.descriptor, acquire: (_, signal) => acquire(resolved, signal, declaration)
        });
        return await provider.openFiles(signal, options);
      } catch (error) {
        if (!error.code && /^(PACKAGE_(?:ASSET|HASH|MANIFEST|ENTRYPOINT)|ZIP_(?:INVALID|INTEGRITY))/.test(error.message))
          error.code = 'PACKAGE_INTEGRITY_FAILURE';
        error.details = {
          ...error.details,
          point,
          appId: target,
          ...(error.cleanupPending ? { cleanupPending: true, cleanupReceipts: error.cleanupReceipts } : {}),
          ...(error.recovery ? { recovery: error.recovery } : {})
        };
        throw error;
      }
    }
  });
}
