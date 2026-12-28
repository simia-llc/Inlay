import { shareStartupPreparation } from './startup-preparation.mjs';
import { createManagementSession } from './management-session.mjs';
import { acquireResolvedPackage } from './package-acquisition.mjs';
import { createNativeEditorHost } from './native-editor-host.mjs';
import { resolveOwnedEditor } from './native-editor-controller.mjs';
import { validateQueryPaging } from './query-paging.mjs';
import { createResourceProviders, createExtensionContributions, createSharedAboutProvider, resourceSelector } from './resource-providers.mjs';
import { watchNativeHostLifetime } from './native-host-lifetime.mjs';
import { findKineticRouting } from './kinetic-route-guard.mjs';
import { kineticOpenMessage } from './contracts.mjs';
import { createNativeDocumentState } from './native-document-state.mjs';
import { createRevisitRecovery } from './native-revisit-recovery.mjs';
import { createPackageCache } from './package-cache.mjs';
import { zipDeliveryHint } from './zip-package-source.mjs';
import { resolvePackageDelivery, preparePackageDelivery } from './package-delivery.mjs';
import { nativeRestCapabilities } from './native-http.mjs';
import { downloadChunkBytes } from './transport-policy.mjs';
import { createStartupProgress, createStartupRenderer } from './startup-progress.mjs';
import { composeBrand, readBrandCache, writeBrandCache } from './loading-brand.mjs';
import { createNativePageContainer, requireContainer, nativePageDestination } from './host-container.mjs';
import { validateLaunchConfiguration, takeLaunchArrival, linkParameters, viewLaunchValue } from './native-launch-handoff.mjs';
import { assembleAssets } from '../runtime/src/providers/asset-assembly.mjs';
import { validateRequires } from './launch-requirements.mjs';
import { resolveHostAdapter } from './host-handoff.mjs';

// Resolve answers shared between launches of one startup preparation (loading screen brand only).
const sharedBrandAnswers = new WeakMap();

// Automatic renewal ("Renew keys automatically" in Applications > Licenses): after an app or Applications is ready, ask the server
// once a day per browser whether a renewal check is due. The server does nothing unless an administrator turned
// "Renew keys automatically" on, and checks at most once a day for the whole database; it records the result for
// Applications. Not awaited and every failure ignored, so the app never waits on its answer here and nothing pops up.
// The day mark is a convenience only; without storage the server's own once-a-day rule still holds.
export const AUTO_RENEW_MARK = 'inlay.licence.autorenew.day';
// Reading localStorage itself throws where the browser blocks storage, so it is read inside the try.
export function autoRenewTick(backend, now = new Date(), storage) {
  const day = now.toISOString().slice(0, 10);
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    if (store?.getItem(AUTO_RENEW_MARK) === day) return false;
    store?.setItem(AUTO_RENEW_MARK, day);
  } catch {}
  Promise.resolve().then(() => backend.operations.invoke('licence.autorenew.tick', {}, {})).catch(() => {});
  return true;
}

// Host-only V2 entry; backend catalog, authorization and storage remain shared.
export function createNativeInstalledLauncher({ trans, guid, library = 'Inlay', transport = {}, onChange = () => {},
  management, startupPreparations, cache: suppliedCache, createHost = createNativeEditorHost,
    resolveEditor = resolveOwnedEditor, startupRenderer, home, container, hostAdapter, release }) {
  const owned = resolveEditor(trans, guid);
  const renderer = startupRenderer ?? createStartupRenderer({ documentRef: owned.wrapper?.elementRef?.nativeElement?.ownerDocument });
  const progressDisplay = createStartupProgress({ instanceId: guid, onChange: value => renderer.update(value) });
  renderer.attach(owned.wrapper?.elementRef?.nativeElement);
  const context = () => {
    const row = trans.getDataView('Constant')?.curDataRow ?? {};
    return { company: row.CurrentCompany || row.CompanyID, site: row.CurrentPlant || row.PlantID, user: row.CurrentUserID || row.UserID };
  };
  const initialContext = JSON.stringify(context()), lifetime = new AbortController();
  const backend = management ?? createManagementSession({ library, transport }, trans, context, receipt => onChange({ recovery: receipt }));
  const cacheFacts = [], resourceFacts = []; let cache = suppliedCache, cacheBase;
  if (cache === undefined) {
    try { cacheBase = nativeRestCapabilities(trans)?.routing().base; }
    catch { /* Unsupported native routing retains verified transfer. */ }
    try {
      cache = cacheBase ? createPackageCache({
        base: cacheBase, company: context().company, principal: context().user, onDiagnostic: value => cacheFacts.push(value)
      }) : null;
    }
    catch (error) { cache = null; cacheFacts.push({ phase: 'unavailable', message: error.message }); }
  }
  let current, task, closed = false, disposal, watcher;
  const assertCurrent = () => {
    lifetime.signal.throwIfAborted();
    if (JSON.stringify(context()) !== initialContext) throw Object.assign(Error('Native launch context changed'), { code: 'STALE_CONNECTION' });
    watcher?.guard();
  };
  const launcher = {
    guid, library,
    get current() { return current; },
    get closed() { return closed; },
    isCurrent() { try { assertCurrent(); return true; } catch { return false; } },
    launch(
      appId,
      {
        revision, configuration = {}, launchSource, packageDelivery, initialDocument, restoreDocument, regionId = guid,
        departureTicket, preparedDelivery
      } = {}
    ) {
      if (typeof appId !== 'string' || (!appId && !home?.descriptor)) return Promise.reject(Error('An installed application ID is required'));
      const run = async () => {
        assertCurrent(); resolveEditor(trans, guid);
        const launchStarted = preparedDelivery?.startedAt ?? performance.now(); let launchReadyMs, startupPhase = 'resolving';
        // Loading screen brand: this browser's last answer paints at once; resolve confirms it.
        // Presentation only: nothing here may stop the launch.
        const brandWindow = owned.wrapper?.elementRef?.nativeElement?.ownerDocument?.defaultView ?? globalThis.window;
        let cachedBrand;
        try {
          cachedBrand = appId ? readBrandCache(brandWindow, appId, context().company) : undefined;
          if (appId) renderer.setBrand?.(cachedBrand ? cachedBrand.brand : 'pending');
        } catch {
          cachedBrand = undefined;
        }
        const generation = crypto.randomUUID(); progressDisplay.begin(generation, cachedBrand?.name ?? appId);
        const progress = value => {
          startupPhase = value.phase ?? startupPhase;
          if (launchReadyMs === undefined) progressDisplay.update(generation, value);
          onChange({ startup: { ...value, appId } });
        };
        let brandApplied = false;
        const applyBrand = answer => {
          if (!appId || !answer || typeof answer !== 'object') return answer;
          try {
            const composed = composeBrand(answer.brand ?? {}), name = typeof answer.brand?.name === 'string' && answer.brand.name ? answer.brand.name : null;
            brandApplied = true; renderer.setBrand?.(composed);
            if (name && launchReadyMs === undefined) progressDisplay.update(generation, { appName: name, phase: startupPhase });
            writeBrandCache(brandWindow, appId, context().company, composed, name);
          } catch { try { renderer.setBrand?.(null); } catch {} }
          return answer;
        };
        // Launches that share one preparation share its resolve answer too: whichever launch runs the resolve
        // publishes it, and every launch waiting on that preparation applies it to its own screen.
        let brandShare = { answer: undefined, listeners: new Set([applyBrand]) };
        const publishBrand = answer => {
          if (answer && typeof answer === 'object') {
            brandShare.answer = answer;
            for (const listener of brandShare.listeners) listener(answer);
          }
          return answer;
        };
        // An app.launch arrives already resolved: its answer is known now.
        if (preparedDelivery?.delivery?.resolved) applyBrand(preparedDelivery.delivery.resolved);
        try {
        const remember = (kind, identity) => async receipt => {
          const key = kind + ':' + receipt.requestId, store = backend.packageRecoveryStore();
          if ((receipt.closed || receipt.state === 'closed') && !receipt.cleanupPending) await store.remove(key);
          else
            await store.remember(key, {
              kind,
              appId: identity.appId,
              revision: identity.revision,
              phase: receipt.closed ? 'cleanupPending' : 'acquiring',
              receipts: [receipt]
            });
        };
        const resolveLegacy = (id, selector) => backend.operations.invoke(
          'resolve', { appId: id, ...(selector ? { revision: selector } : {}) }, { signal: lifetime.signal }
        ).then(publishBrand);
        const resolve = (id, selector, hint) => backend.operations.invoke('resolve', { appId: id, ...(selector ? { revision: selector } : {}),
          packageDelivery: packageDelivery
            ? { ...packageDelivery, ...hint }
            : zipDeliveryHint(hint, { wholeZip: transport.zipSource === true }) },
            { signal: lifetime.signal }).then(publishBrand);
        // Resolve first: a denied/missing app must not evict the working owner.
        // The Applications document belongs to the verified framework carrier.
        // Installed apps still require fresh native authorization and selection.
        const requestedId = appId || home.descriptor.appId;
        const preparationKey = JSON.stringify([
          library,
          initialContext,
          requestedId,
          revision,
          packageDelivery,
          transport,
          preparedDelivery ? 'prepared-active' : 'resolve'
        ]);
        const preparing = shareStartupPreparation(startupPreparations, preparationKey, async () => {
        const delivery = preparedDelivery?.delivery
          ?? (appId ? await resolvePackageDelivery({
            cache, appId, revision, resolve, signal: lifetime.signal, onProgress: progress
          }) : { resolved: home, delivery: 'framework-home' });
        const resolveMs = performance.now() - launchStarted;
        let resolved = delivery.resolved;
        assertCurrent(); resolveEditor(trans, guid);
        if (resolved?.descriptor?.appId !== requestedId || !resolved.descriptor.revision || revision && resolved.descriptor.revision !== revision)
          throw Error('Resolved package identity differs from the requested application');
        const { zip, requestedChunkBytes: requestedPackageChunk }
        = await preparePackageDelivery({ delivery, appId: requestedId, revision, resolveLegacy, ferry: backend.ferry,
          defaultChunkBytes: transport.ferryChunkBytes, signal: lifetime.signal, remember: remember('packageZipLaunchRecovery', resolved.descriptor),
          owner: { instanceId: crypto.randomUUID(), generation: crypto.randomUUID() }, onProgress: progress });
        resolved = delivery.resolved;
        assertCurrent();
        if (resolved?.descriptor?.appId !== requestedId || !resolved.descriptor.revision || revision && resolved.descriptor.revision !== revision)
          throw Error('Resolved package identity differs from the requested application');
        // Finish verified acquisition before evicting the source. A denied,
        // corrupt or unavailable destination must leave its working app usable.
        const preparedAcquisition = await acquireResolvedPackage({
          resolved, verified: delivery.verified, ferry: backend.ferry, call: backend.ferryCall, signal: lifetime.signal,
          requestedChunkBytes: requestedPackageChunk,
            onProgress: progress,
            cache,
            selector: preparedDelivery ? preparedDelivery.selector : revision,
            launchLease: delivery.launchLease,
          remember: remember('packageLaunchRecovery', resolved.descriptor) });
        let preparedFiles, preparedCleanup;
        try { preparedFiles = await preparedAcquisition.readFiles({ appId: requestedId, revision: resolved.descriptor.revision });
          if (preparedFiles.manifest.format === 2) await assembleAssets(new Map(preparedFiles.files), preparedFiles.manifest);
        } finally { preparedCleanup = await preparedAcquisition.close(); }
        return { resolved, files: preparedFiles, cleanup: preparedCleanup, resolveMs,
          delivery: delivery.delivery, avoidedPackageBytes: delivery.avoidedPackageBytes === true,
          entryBatch: Boolean(resolved.packageFiles), zip: zip?.diagnostics ?? null, zipVerified: Boolean(zip?.verified),
          packageChunkBytes: zip?.verified && zip.diagnostics.acquisition === 'ferry-zip'
            ? requestedPackageChunk
            : !delivery.verified && !resolved.packageFiles
            ? requestedPackageChunk
            : null };
        });
        // The preparation task exists once shareStartupPreparation has started; a later launch joins its share.
        const preparationTask = startupPreparations?.get?.(preparationKey);
        if (preparationTask) {
          const joined = sharedBrandAnswers.get(preparationTask);
          if (!joined) sharedBrandAnswers.set(preparationTask, brandShare);
          else if (joined !== brandShare) { if (joined.answer) applyBrand(joined.answer); else joined.listeners.add(applyBrand); brandShare = joined; }
        }
        const prepared = await preparing;
        let { resolved, files: preparedFiles, cleanup: preparedCleanup } = prepared;
        // Each launch applies the resolved brand to its own screen: a prepared delivery (app.launch) or a preparation
        // shared with another launch never ran this launch's resolve callback. Without a brand, nothing stays waiting.
        if (appId && !brandApplied) {
          if (resolved?.brand && typeof resolved.brand === 'object') applyBrand(resolved);
          else if (renderer.brand === 'pending') { try { renderer.setBrand?.(null); } catch {} }
        }
        assertCurrent(); resolveEditor(trans, guid);
        const requires = validateRequires(preparedFiles?.manifest?.inlay?.requires);
        const readStartup = () => ({ resolveMs: prepared.resolveMs, launchElapsedMs: launchReadyMs ?? performance.now() - launchStarted,
          acquisition: prepared.delivery === 'browser-cache'
            ? 'browser-cache'
            : prepared.zipVerified
            ? prepared.zip.acquisition
            : prepared.entryBatch
            ? 'entry-batch'
            : 'ferry-archive',
          avoidedPackageBytes: prepared.avoidedPackageBytes === true, packageBytes: resolved.descriptor.byteLength,
          packageChunkBytes: prepared.packageChunkBytes,
          zip: prepared.zip,
            serverDelivery: resolved.deliveryDiagnostics ?? null,
            cache: structuredClone(cacheFacts),
            resources: structuredClone(resourceFacts),
            phase: startupPhase });
        let restored = initialDocument;
        if (restoreDocument) {
          if (initialDocument !== undefined
            || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(restoreDocument.collection ?? '')
            || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(restoreDocument.recordId ?? ''))
            throw Error('Supply one declared document collection/record identity');
          const data = await backend.operations.invoke('data.read', { appId }, { signal: lifetime.signal }); assertCurrent();
          const record = data.collections?.[restoreDocument.collection]?.find(row => row.id === restoreDocument.recordId);
          if (record) { if (typeof record.document !== 'string') throw Error('Saved document record is unavailable'); restored = JSON.parse(record.document); }
        }
        const preparedDocument = createNativeDocumentState({ appId: requestedId, revision: resolved.descriptor.revision, regionId, initial: restored }).read();
        if (current?.prepareDeparture) {
          const departure = departureTicket
            ?? await current.prepareDeparture({
              key: 'app:' + requestedId + ':' + resolved.descriptor.revision, reason: 'replace', validate: assertCurrent
            });
          if (departure.status !== 'accepted') { renderer.update({ phase: 'ready' }); return { status: 'cancelled', report: departure.report }; }
          await departure.commit(() => current.dispose({ reason: 'replace' }));
        } else await current?.dispose();
        current = undefined;
        assertCurrent();
        const invoke = (operation, payload, request = {}) => {
          assertCurrent();
          return backend.operations.invoke(operation, payload, {
            signal: request.signal, requestedChunkBytes: request.requestedChunkBytes ?? request.transportChunkBytes
          });
        };
        const resolveResource = async (bound, { signal, declaration }) => {
            assertCurrent();
            const resolve = (_, __, hint) => backend.operations.invoke(
              'resource.resolve',
              { ...bound, packageDelivery: zipDeliveryHint(hint, { wholeZip: transport.zipSource === true }) },
              { signal }
            );
            const resourceDelivery = await resolvePackageDelivery({
              cache, appId: declaration.appId, revision: declaration.revision, resolve, signal, onProgress: progress
            });
            assertCurrent(); return { ...resourceDelivery.resolved, resourceDelivery };
          };
        const acquireResource = async (resource, signal, declaration) => {
            assertCurrent();
            const chunk = downloadChunkBytes(resource.descriptor.transport?.requestedChunkBytes ?? transport.ferryChunkBytes),
              retained = remember('packageResourceRecovery', resource.descriptor);
            const prepared = await preparePackageDelivery({
              delivery: resource.resourceDelivery, appId: resource.descriptor.appId, revision: resource.descriptor.revision,
                resolveLegacy: () => backend.operations.invoke(
                  'resource.resolve',
                  { appId, revision: resolved.descriptor.revision, ...resourceSelector(declaration) },
                  { signal }
                ),
                ferry: backend.ferry,
                  defaultChunkBytes: chunk,
                  signal,
                  remember: retained,
                  owner: { instanceId: owner.instanceId, generation: owner.runtime?.generation } });
            assertCurrent();
            if (prepared.resolved.descriptor.sha256 !== resource.descriptor.sha256
              || prepared.resolved.descriptor.revision !== resource.descriptor.revision)
              throw Object.assign(Error('Resource selection changed during acquisition'), { code: 'CONTEXT_CHANGED' });
            resourceFacts.push({ appId: resource.descriptor.appId, revision: resource.descriptor.revision, ...resourceSelector(declaration),
              acquisition: resource.resourceDelivery.delivery === 'browser-cache'
                ? 'browser-cache'
                : prepared.zip?.verified
                ? prepared.zip.diagnostics.acquisition
                : prepared.resolved.packageFiles
                ? 'entry-batch'
                : 'ferry-archive',
              avoidedPackageBytes: resource.resourceDelivery.avoidedPackageBytes === true, packageBytes: resource.descriptor.byteLength,
              requestedChunkBytes: chunk, zip: prepared.zip?.diagnostics ?? null, serverDelivery: resource.deliveryDiagnostics ?? null });
            return acquireResolvedPackage({ ...prepared, ferry: backend.ferry, call: backend.ferryCall, signal, requestedChunkBytes: chunk, remember: retained,
              cache, selector: declaration.revision, launchLease: resource.resourceDelivery.launchLease });
          };
        // Every app, and Applications itself, can open the shared About media as 'inlay:about' with no declaration
        // (inlay.about.show; server: resource.resolve with shared 'inlay-about'). The colon keeps it apart from
        // declared aliases, which cannot contain one.
        const packages = { ...createResourceProviders({
          declarations: resolved.packages, consumer: resolved.descriptor, resolve: resolveResource, acquire: acquireResource
        }),
          'inlay:about': createSharedAboutProvider({ resolve: resolveResource, acquire: acquireResource }) };
        const contributions = createExtensionContributions({ consumer: resolved.descriptor, resolve: resolveResource, acquire: acquireResource,
          list: (bound, { signal }) => { assertCurrent(); return backend.operations.invoke('extensions.list', bound, { signal }); } });
        const applicationServices = {
          ...(cache ? {
            'app.cache.get': payload => cache.stats(appId || payload?.appId),
            'app.cache.configure': payload => cache.configure(payload?.enabled),
            'app.cache.clear': async payload => {
            const selected = appId || payload?.appId;
            if (selected && !appId && !(await invoke('catalog', {})).apps.some(app => app.appId === selected))
              throw Error('Application is not in the current authorized catalog');
            return cache.clear(selected);
          } } : {}),
          'app.catalog': async (_, request) => ({ ...await invoke('catalog', {}, request), library }),
          'app.activation.selection': async (payload, request) => {
            const selected = await invoke('activation.selection', { appId: payload.appId }, request);
            if (selected.activation?.id === payload.activationId
              && selected.enabled
              && !selected.recoveryRequired
              && !selected.backendMaintenance
              && selected.activation.kind !== 'resources') {
              const resolved = await invoke(
                'resolve',
                { appId: payload.appId, packageDelivery: { mode: 'if-missing', cacheVersion: 1, cachedSha256: payload.sha256 } },
                request
              );
              selected.resolved = { descriptor: resolved.descriptor, activation: resolved.activation, launch: resolved.launch ?? null };
            }
            return selected;
          },
          'app.userstate': (payload, request) => {
            if (!appId) throw Object.assign(Error('Installed app identity required'), { code: 'IDENTITY_UNAVAILABLE' });
            return invoke('userstate', { appId, request: payload.request }, request);
          },
          // inlay.licence.get(): always the calling app's own status, never another app's.
          'app.licence.status': (payload, request) => {
            if (!appId) throw Object.assign(Error('Installed app identity required'), { code: 'IDENTITY_UNAVAILABLE' });
            return invoke('licence.status', { appId }, request);
          },
          // inlay.licence.keys() and check(): the calling app's own stored key texts, which it verifies with its own roots.
          'app.licence.keys': (payload, request) => { if (!appId) throw Object.assign(Error('Installed app identity required'), { code: 'IDENTITY_UNAVAILABLE' }); return invoke('licence.keys', { appId }, request); },
          'app.data.read': (payload, request) => invoke('data.read', { appId: appId || payload?.appId }, request),
          'app.data.update': (payload, request) => invoke('data.update', { appId: appId || payload?.appId, change: payload?.change }, request),
          'app.data.inspect': (payload, request) => invoke('data.inspect', { appId: appId || payload?.appId }, request),
          'app.data.reconcile': (payload, request) => invoke('data.reconcile', { appId: appId || payload?.appId, change: payload?.change }, request),
          'app.query.read': (payload, request) => invoke(
            'query.read',
            {
              appId,
              revision: resolved.descriptor.revision,
              queryId: payload?.queryId,
              parameters: payload?.parameters ?? {},
              paging: validateQueryPaging(payload?.paging)
            },
            { ...request, requestedChunkBytes: payload?.requestedChunkBytes }
          ),
          'app.query.update': (payload, request) => invoke(
            'query.update',
            { appId, revision: resolved.descriptor.revision, queryId: payload?.queryId, parameters: {}, rows: payload?.rows },
            request
          ),
          'app.report.render': (payload, request) => invoke(
            'report.render',
            { appId, revision: resolved.descriptor.revision, reportId: payload?.reportId },
            { ...request, requestedChunkBytes: payload?.requestedChunkBytes }
          ),
          'app.diagnostics.responses': async () => { await backend.results.ready(); return backend.results.pending(); },
          'app.diagnostics.response.forget': async payload => { await backend.results.forget(payload?.responseId); return { status: 'forgotten' }; },
          'app.diagnostics.response.recover': (payload, request) => backend.results.recover(payload?.responseId, { signal: request.signal }),
          'app.diagnostics.response.acquisitions.close': (payload, request) => backend.results.closeAcquisitions(
            payload?.responseId, payload?.expectedHash, { signal: request.signal }
          ),
          'app.diagnostics.response.acquisitions.inspect': (payload, request) => backend.results.inspectAcquisitions(
            payload?.responseId, { signal: request.signal }
          ),
          'app.kinetic.open': payload => {
            assertCurrent();
            const message = kineticOpenMessage(payload, { sourceWindow: '', whoLaunched: 'Inlay.' + appId });
            requireContainer(container).legacyOpen(message);
            return { status: 'opening', menuId: message.options.menuId };
          },
          'app.launch': async (payload, request) => {
            const next = payload?.appId ?? '';
            if (typeof next !== 'string' || next && !/^[a-z0-9][a-z0-9.-]*$/.test(next) || !next && !home)
              throw Error('An installed application ID is required');
            // The same parameter rule for every destination, checked before anything is resolved.
            const launchConfiguration = validateLaunchConfiguration(payload?.configuration);
            // A denied destination leaves this owner intact. Native launch follows
            // its declared installed menu; browser packages replace this editor.
            // Resolve once through the normal negotiated/cache-aware path. The
            // destination check and the replacement must consume the same result;
            // a bare resolve here downloads entries that launch would discard.
            const startedAt = performance.now();
            const delivery = next ? await resolvePackageDelivery({ cache, appId: next,
              resolve: (id, selector, hint) => invoke('resolve', { appId: id,
                ...(selector ? { revision: selector } : {}), packageDelivery: zipDeliveryHint(hint, { wholeZip: transport.zipSource === true }) }, request),
              signal: lifetime.signal }) : { resolved: home, delivery: 'framework-home' };
            const destination = delivery.resolved; assertCurrent();
            let departure, navigate;
            if (destination.launch?.kind === 'native-app') {
              // The native route cannot carry configuration itself; the container hands it to
              // the destination through a channel-bound handoff, or the launch is refused here,
              // before departure. It is never dropped silently.
              const configuration = launchConfiguration, target = requireContainer(container);
              if (configuration !== undefined && target.context?.().capabilities?.launchConfiguration !== true)
                throw Object.assign(Error('This container cannot carry launch configuration to a native app.'), { code: 'UNSUPPORTED_PRESENTATION' });
              navigate = target.prepareReplace(destination.launch, configuration === undefined ? {} : { handoff: { appId: next, configuration } });
              departure = await current?.prepareDeparture?.({ key: 'native:' + destination.launch.menuId, reason: 'replace', validate: assertCurrent });
              if (departure && departure.status !== 'accepted') return { status: 'cancelled', report: departure.report };
            } else {
              departure = await current?.prepareDeparture?.({
                key: 'app:' + next + ':' + destination.descriptor.revision, reason: 'replace', validate: assertCurrent
              });
              if (departure && departure.status !== 'accepted') return { status: 'cancelled', report: departure.report };
            }
            request.afterResponse(async () => {
              assertCurrent();
              if (destination.launch?.kind === 'native-app') {
                const commit = async () => { await navigate(); return launcher.dispose({ restoreDocument: false }); };
                if (departure) await departure.commit(commit); else await commit();
              } else await launcher.launch(next, {
                revision: next ? destination.descriptor.revision : undefined,
                configuration: launchConfiguration,
                launchSource: launchConfiguration === undefined ? undefined : 'app',
                departureTicket: departure,
                preparedDelivery: { delivery, selector: undefined, startedAt }
              });
            });
            return { status: 'opening', appId: next };
          }
        };
        // Existing backend still performs SecurityMgr checks and reviewed-plan
        // validation. Exposing the same route does not grant administration.
        for (const operation of ['install','job.status','activate','activate.preview','inspect','repair.preview','repair','job.recovery.preview','job.recover','package.source.inspect','disable.preview','disable','delete','delete.preview','version.delete','version.delete.preview','menu.preview','menu.apply','entry.reconcile'])
          applicationServices['app.' + operation] = (payload, request) => invoke(operation, payload, request);
        // Licence management is reachable only from Applications itself (launched with no app id), never from an
        // installed app's service table: an app cannot read, add or remove keys on a user's behalf.
        // Installed apps get only their own status (app.licence.status above).
        if (!appId) for (const operation of ['licence.site.read','licence.site.put','licence.site.remove','licence.site.restore','licence.site.clear','licence.seats.set',
          'licence.partner.read','licence.partner.put','licence.partner.remove','licence.renew','licence.autorenew.set'])
          applicationServices['app.' + operation] = (payload, request) => invoke(operation, payload, request);
        // Registry depth repair (server/execute.cs registry.depth.*), offered by Applications when the registry is past
        // the depth limit. Administrators only, on the server.
        if (!appId) for (const operation of ['registry.depth.inspect','registry.depth.repair'])
          applicationServices['app.' + operation] = (payload, request) => invoke(operation, payload, request);
        // The site's loading screen brand, from Applications > Loading screen only. Administrators only, on the server.
        if (!appId) applicationServices['app.brand.site.put'] = (payload, request) => invoke('brand.site.put', payload, request);
        applicationServices['app.jobs'] = (payload, request) => invoke('jobs.list', payload ?? {}, request);
        const hostContainer = container?.context().kind === 'native-page' ? { ...container,
          prepareApp: async input => {
            if (input.parameters !== undefined || input.configuration !== undefined)
              throw Object.assign(
                Error('Native page replacement cannot carry app launch parameters. Use the existing in-editor app.launch route for configuration.'),
                { code: 'UNSUPPORTED_PRESENTATION' }
              );
            const destination = await invoke('resolve', { appId: input.appId, ...(input.revision ? { revision: input.revision } : {}) }); assertCurrent();
            if (destination.launch?.kind !== 'native-app')
              throw Object.assign(
                Error('This app has no native presentation; use the existing in-editor app.launch route'),
                { code: 'UNSUPPORTED_PRESENTATION' }
              );
            return { menuId: destination.launch.menuId, viewId: destination.launch.viewId };
          },
          prepareNative: async input => { assertCurrent(); return nativePageDestination(input); }
        } : container;
        const owner = createHost({
          trans,
            guid,
            regionId,
            initialDocument: preparedDocument,
            resolved,
            configuration,
            packages,
            contributions,
            onChange,
            readStartup,
            container: hostContainer,
            hostDefaultChunkBytes: transport.ferryChunkBytes,
          // Parameters from an app or a tile are merged over the saved settings, as app launches always were. A link's are
          // not: anyone can write a link, so it must not replace a setting an administrator chose. The app reads them
          // from inlay.application.launch() and decides what they may change.
          readConfiguration: async (_, request) =>
            ({ ...(appId ? (await invoke('data.read', { appId }, request)).settings : {}), ...(launchSource === 'link' ? {} : structuredClone(configuration)) }),
          acquire: async (_, signal) => {
            signal?.throwIfAborted();
            return {
              readFiles: async () => {
                const value = preparedFiles;
                preparedFiles = undefined;
                if (!value) throw Error('Prepared package already consumed');
                return value;
              },
              close: async () => preparedCleanup
            };
          },
          applicationServices, hostAdapter, requires, release,
          // inlay.application.launch(): only the parameters this launch brought, not saved settings.
          launch: { parameters: structuredClone(configuration ?? {}), from: launchSource ?? (Object.keys(configuration ?? {}).length ? 'app' : 'menu') } });
        current = owner;
        try {
          progress({ phase: 'mounting' });
          await owner.start();
          assertCurrent();
          launchReadyMs = performance.now() - launchStarted;
          startupPhase = 'ready';
          progressDisplay.update(generation, { phase: 'ready' });
          onChange({ startup: readStartup() });
          autoRenewTick(backend);
          return owner;
        }
        catch (error) { await owner.dispose(); if (current === owner) current = undefined; throw error; }
        } catch (error) {
          departureTicket?.cancel?.();
          progressDisplay.update(generation, { phase: 'failed', error: error.message });
          if (current) renderer.update({ phase: 'ready' });
          throw error;
        }
      };
      task = (task ?? Promise.resolve()).catch(() => {}).then(run);
      return task;
    },
    dispose(options = {}) {
      if (!disposal) {
        closed = true;
        watcher?.close();
        renderer.dispose();
        progressDisplay.close();
        lifetime.abort(Object.assign(Error('Native launcher is closed'), { code: 'HOST_CLOSED' }));
        disposal = Promise.resolve().then(async () => {
          try { await current?.dispose(options); } finally { try { cache?.close(); } finally { backend.close(); } }
        });
      }
      return disposal;
    }
  };
  // The launcher waits for the Kinetic leave decision like the app's own host does (kinetic-route-guard.mjs): closing the
  // launcher on Back would close the app before its leave question is answered.
  watcher = watchNativeHostLifetime({ trans, owned, readContext: context, router: findKineticRouting(trans)?.router ?? null,
    assertAttachment: () => {
      const next = resolveEditor(trans, guid);
      if (owned.editor && (next.editor !== owned.editor || next.view !== owned.view))
        throw Object.assign(Error('Native launcher attachment changed'), { code: 'STALE_CONNECTION' });
    },
    onClose: reason => launcher.dispose({ restoreDocument: false }).then(() => onChange({ launcherClosed: reason })) });
  return launcher;
}

// One menu-switch recovery per native window (native-revisit-recovery.mjs).
const recoveries = globalThis.inlayV2RevisitRecoveries ??= new WeakMap();
function revisitRecovery(windowRef) {
  if (!windowRef || typeof windowRef !== 'object') return null;
  if (!recoveries.has(windowRef)) recoveries.set(windowRef, createRevisitRecovery({ windowRef }));
  return recoveries.get(windowRef);
}

const providerTokens = new WeakMap();
let nextProviderToken = 0;
const providerToken = provider => {
  if (!providerTokens.has(provider)) providerTokens.set(provider, ++nextProviderToken);
  return providerTokens.get(provider);
};

export function bootstrapNativeInstalled(content, trans, options = {}) {
  const recovery = revisitRecovery(options.nativeWindow ?? globalThis.window);
  recovery?.starting();
  const config = JSON.parse(content), owners = globalThis.inlayV2InstalledLaunchers ??= new WeakMap();
  let editors = owners.get(trans); if (!editors) owners.set(trans, editors = new Map());
  const guid = options.guid ?? config.editorGuid, library = config.backendLibrary ?? 'Inlay';
  const resolveEditor = options.resolveEditor ?? resolveOwnedEditor, owned = resolveEditor(trans, guid);
  const appId = options.appId ?? config.launch;
  // Configuration handed over by an app.launch that replaced the previous page (native-launch-handoff.mjs).
  // App views built with an older bootstrap client pass no nativeWindow; the loader
  // still runs in the Kinetic page, so read the handoff there. Reading a channel-bound handoff grants no navigation.
  const handoffWindow = options.nativeWindow ?? globalThis.window;
  // Otherwise the route's own "inlay." parameters, when the app was opened from a link (linkParameters). They belong to
  // the app whose view the route shows, so an app embedded in another view or region never reads them.
  const embedded = options.embedded === true || options.container?.embedded === true;
  const linked = appId && handoffWindow && !embedded ? linkParameters(handoffWindow) : undefined;
  const arrival = options.configuration !== undefined ? { configuration: options.configuration, from: options.launchSource ?? 'app' }
    : (appId && handoffWindow ? takeLaunchArrival(handoffWindow, appId, 'launchValue' in options ? options.launchValue : viewLaunchValue(trans)) : undefined)
      ?? (linked ? { configuration: linked, from: 'link' } : undefined);
  const configuration = arrival?.configuration;
  // A claiming host's adapter (docs/HOST-HANDOFF.md). The view body validated it
  // with its own bundled copy; validate again with this framework's rules.
  // The provider is held only in closures, never on an object reachable from
  // trans or globalThis; the mount identity keeps an opaque number for it.
  const hostAdapter = options.hostAdapter ? resolveHostAdapter({ ...options.hostAdapter.host, local: options.hostAdapter.local ?? undefined }) : undefined;
  const localToken = hostAdapter?.local ? providerToken(hostAdapter.local) : 0;
  const identity = JSON.stringify([
    config, appId, options.revision, configuration, options.regionId ?? guid, options.initialDocument,
    options.restoreDocument, hostAdapter?.host ?? null, localToken
  ]);
  let launcher = editors.get(guid), previous;
  const mount = launcher?.mountIdentity;
  if (launcher
    && !launcher.closed
    && launcher.isCurrent?.() !== false
    && mount?.identity === identity
    && mount.editor === owned.editor
    && mount.view === owned.view
    && mount.wrapper === owned.wrapper
    && mount.container === options.container
    && mount.nativeWindow === options.nativeWindow) {
    options.startupRenderer?.dispose();
    if (launcher.guid !== guid || launcher.library !== library) throw Error('This transaction already owns a different V2 installed host');
    return launcher.startup;
  }
  if (launcher && !launcher.closed) previous = launcher.dispose({ restoreDocument: false });
  const context = () => {
    const row = trans.getDataView('Constant')?.curDataRow ?? {};
    return { company: row.CurrentCompany || row.CompanyID, site: row.CurrentPlant || row.PlantID, user: row.CurrentUserID || row.UserID };
  };
  const container = options.container
    ?? (options.nativeWindow
      ? createNativePageContainer({
        windowRef: options.nativeWindow, readContext: context, element: owned.wrapper?.elementRef?.nativeElement
      })
      : undefined);
  launcher = (options.createLauncher ?? createNativeInstalledLauncher)({
    trans,
      guid,
      library,
      transport: config.transport,
      onChange: options.onChange,
      startupRenderer: options.startupRenderer,
      home: config.home,
      container,
      hostAdapter,
      release: config.release,
      startupPreparations: editors.startupPreparations ??= new Map()
  });
  launcher.mountIdentity = {
    identity, editor: owned.editor, view: owned.view, wrapper: owned.wrapper, container: options.container,
    nativeWindow: options.nativeWindow
  };
  // Tells the view body (and through it the claiming host) that this framework honoured the adapter.
  if (hostAdapter) launcher.hostAdapterAccepted = true;
  editors.set(guid, launcher);
  return launcher.startup = Promise.resolve(previous).then(() => launcher.launch(appId, {
    revision: options.revision,
    configuration,
    launchSource: arrival?.from,
    regionId: options.regionId ?? guid,
    initialDocument: options.initialDocument,
    restoreDocument: options.restoreDocument
  }))
    .then(value => { recovery?.booted(); return value; });
}
