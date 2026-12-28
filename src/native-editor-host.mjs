import { HostRuntime } from '../runtime/src/runtime/host-runtime.mjs';
import { ChildHostConnection } from '../runtime/src/sdk/child-sdk.mjs';
import { PackageFiles } from '../runtime/src/sdk/package-files.mjs';
import { applyAppIcon } from './app-icon.mjs';
import { AcquiredPackageProvider } from '../runtime/src/providers/acquired-package-provider.mjs';
import { ShellController } from '../runtime/src/shell/shell-controller.mjs';
import { EpicorCommunicatorAdapter } from '../runtime/src/epicor/native-adapter.mjs';
import { acquireResolvedPackage } from './package-acquisition.mjs';
import { createEpicorBridge } from './epicor-bridge.mjs';
import { createInlaySDK } from './inlay-sdk.mjs';
import { createResourceRegistry } from './owned-browser-resources.mjs';
import { acquireTransactionResultSlots } from './native-result-slots.mjs';
import { createNativeDocumentState } from './native-document-state.mjs';
import { watchNativeHostLifetime } from './native-host-lifetime.mjs';
import { guardKineticDeparture } from './kinetic-route-guard.mjs';
import { createNativeHttp, nativeRestCapabilities } from './native-http.mjs';
import { createTransportPreferences } from './transport-preferences.mjs';
import { createConsoleCapture } from './console-capture.mjs';
import { NativeEditorController, resolveOwnedEditor } from './native-editor-controller.mjs';
import { createDepartureCoordinator, createHostLifecycle } from './host-lifecycle.mjs';
import { createDepartureDialog } from './departure-dialog.mjs';
import { createHostFocus } from './host-focus.mjs';
import { createContainerNavigation } from './host-container.mjs';
import { createServerUserState } from './server-user-state.mjs';
import { createHostPreferences } from './host-preferences.mjs';
import { createHostDrafts } from './host-drafts.mjs';
import { createHostTheme } from './host-theme.mjs';
import { createDraftProtection } from './draft-protection.mjs';
import { createHostSupport } from './host-support.mjs';
import { createProviderLoader } from './provider-loader.mjs';
import { createExtensionAccess } from './extension-access.mjs';
import { exportSupportSnapshot } from './support-dialog.mjs';
import { chooseDraftRecovery } from './draft-recovery-dialog.mjs';
import { createBackendHandoff } from './backend-handoff.mjs';
import { resolveHostAdapter } from './host-handoff.mjs';
import { createLocalBridgeService } from './local-bridge.mjs';
import { unmetRequirements } from './launch-requirements.mjs';

// The caller supplies an authorized resolution. This adapter does not fabricate
// catalog entries, bypass app access policy or own a second installation system.
export function createNativeEditorHost({
  trans,
    guid,
    resolved,
    regionId = guid,
    initialDocument,
    configuration = {},
    readConfiguration = () => structuredClone(configuration),
    readStartup = () => ({}),
    hostDefaultChunkBytes,
    packages = {},
    contributions = null,
    acquire,
    applicationServices = {},
    qualificationServices = {},
    onChange = () => {},
    container,
    hostAdapter,
    requires = [],
    // { version, commit, target } of the running Inlay framework (scripts/build-v2-host.mjs); absent on old builds.
    release,
    // { parameters, from } this launch brought (inlay.application.launch()); none when opened from its menu.
    launch = { parameters: {}, from: 'menu' }
}) {
  const owned = resolveOwnedEditor(trans, guid);
  const descriptor = resolved?.descriptor;
  if (!descriptor?.appId || !descriptor.revision) throw Error('An authorized resolved package descriptor is required');
  const instanceId = crypto.randomUUID(), registry = createResourceRegistry();
  // Host adapter boundary (docs/HOST-HANDOFF.md): who started this screen and
  // which local provider its apps see. Unclaimed screens use the Kinetic host.
  const adapter = hostAdapter ?? resolveHostAdapter(undefined);
  let runtime, controller, sdk, resources, scope, closed = false, disposal, lifetime, appRoot, notifyClose, focusService, backendHandoff;
  // The app's display name for the departure prompt: the package's inlay.name once it is read, else the resolved name, else the app ID.
  let displayName = descriptor.name || descriptor.appId;
  const coordinator = container?.departures ?? createDepartureCoordinator({
    present: input => createDepartureDialog({ root: appRoot, signal: lifecycle.api.signal, appName: displayName })(input)
  });
  const lifecycle = createHostLifecycle({
    id: instanceId, coordinator, windowRef: owned.view.dom.ownerDocument.defaultView, notifyClose: () => notifyClose?.()
  });
  const afterResponses = new Map(), captures = new Map();
  const documentState = createNativeDocumentState({ appId: descriptor.appId, revision: descriptor.revision, regionId, initial: initialDocument,
    apply: document => controller.active.updateState({ document }) });
  const slots = acquireTransactionResultSlots(trans, instanceId), nativeContract = nativeRestCapabilities(trans);
  const http = nativeContract ? createNativeHttp(nativeContract) : null;
  const preferences = createTransportPreferences({ instanceId, generation: () => runtime?.generation, hostDefault: hostDefaultChunkBytes });
  const resourceErrors = [];
  const context = () => {
    const row = trans.getDataView('Constant')?.curDataRow ?? {};
    return { company: row.CurrentCompany || row.CompanyID, site: row.CurrentPlant || row.PlantID, user: row.CurrentUserID || row.UserID };
  };
  // The calling app as the local provider sees it. Apps share the page's
  // JavaScript realm, so this identity is advisory (docs/LOCAL-BRIDGE.md#security).
  const local = createLocalBridgeService({ provider: adapter.local, host: adapter.host, emit: (event, payload) => runtime?.emit(event, payload),
    app: {
      appId: descriptor.appId,
      revision: descriptor.revision,
      sha256: descriptor.sha256 ?? null,
      instanceId,
      regionId,
      origin: globalThis.location?.origin ?? null,
      company: context().company ?? null
    } });
  const guard = () => lifetime?.guard();
  const bridge = createEpicorBridge({
    trans,
      functionRouting: nativeContract?.routing,
      functionBindings: resolved.bindings ?? [],
      emit: value => runtime?.emit('epicor.subscription', value),
      onInvocation: value => runtime?.emit('native.invocation', value),
      onFailure: value => backendHandoff?.observe(value)
  });
  const native = new EpicorCommunicatorAdapter({ trans, contextReader: () => { guard(); return context(); },
    notifier: payload => { guard(); return bridge.call({ target: 'service', name: 'EpMessageHandlerService', method: 'toastMessage', args: [payload] }); },
    navigator: payload => {
      guard();
      return bridge.call({
        target: 'service',
          name: 'MetaFxAppOpenEventService',
          method: 'executeAppOpen',
          args: [{ ...payload, view: payload.view ?? payload.route }, { metaFxEventAction: { onSuccess: [] } }]
      });
    }
    });
  const provider = new AcquiredPackageProvider({ appId: descriptor.appId, descriptor,
    acquire: (value, signal) => acquire ? acquire(value, signal) : acquireResolvedPackage({ resolved, signal }) });
  const services = {
    'app.epicor.call': (payload, request) => bridge.call(payload, request),
    'app.epicor.post': (payload, request) => bridge.post(payload, request),
    'app.epicor.read': payload => bridge.read(payload),
    'app.epicor.subscribe': payload => bridge.subscribe(payload),
    'app.epicor.unsubscribe': payload => bridge.unsubscribe(payload),
    'app.bindings': () => structuredClone(resolved.bindings ?? []),
    'app.configuration': readConfiguration,
    'app.launch.info': () => structuredClone(launch),
    'app.region': () => ({ id: regionId, widgetId: guid, appId: descriptor.appId }),
    'app.document.read': () => documentState.read(),
    'app.document.write': payload => documentState.write(payload?.state),
    ...(http ? { 'app.epicor.http': (payload, request) => http.request(payload, request) } : {}),
    'app.transport.configure': payload => preferences.configure(payload),
    'app.transport.get': () => preferences.get(),
    'app.diagnostics.startup': () => ({
      ...runtime.getState().timings,
        descriptor,
        acquisition: runtime.provider.cleanup?.kind ?? 'verified-package',
        packageBytes: descriptor.byteLength,
        ...readStartup()
    }),
    'app.diagnostics.console.start': payload => {
      const id = payload?.subscriptionId;
      if (typeof id !== 'string' || !id || captures.has(id)) throw Error('Invalid console subscription ID');
      const fail = error => {
        runtime.emit('diagnostics.console.error', { subscriptionId: id, message: error.message });
        captures.get(id)?.stop();
        captures.delete(id);
      };
      const handle = createConsoleCapture(globalThis.window).start(batch => {
        if (!runtime.emit('diagnostics.console', {
          subscriptionId: id, ...batch, records: batch.records.map(record => ({ ...record, scope: 'host-window' }))
        }))
          throw Error('Console capture transport is closed');
      }, fail, payload.limits ?? {});
      captures.set(id, handle); return { attachedAt: handle.attachedAt };
    },
    'app.diagnostics.console.stop': payload => {
      captures.get(payload?.subscriptionId)?.stop();
      captures.delete(payload?.subscriptionId);
      return { stopped: true };
    },
    'app.nativeSlots.acquire': (payload, request) => slots.acquire(instanceId, request.signal, payload.token).then(token => ({ token })),
    'app.nativeSlots.release': payload => ({ released: slots.release(payload.token, instanceId) }),
    'app.region.close': async (payload, request) => {
      const closeContainer = container?.prepareClose?.(payload);
      const departure = await lifecycle.prepare({ key: 'close', reason: 'requested-close' });
      if (departure.status !== 'accepted') return { status: 'cancelled', report: departure.report };
      afterResponses.set(
        request.id,
        () => departure.commit(async () => {
          closeContainer?.();
          await session.dispose({ reason: 'requested-close', restoreDocument: !closeContainer });
        })
      );
      return { status: 'closing', transitionId: departure.transitionId };
    },
    ...local.services
  };
  for (const [name, handler] of Object.entries(applicationServices)) {
    if (!/^app\.[a-zA-Z0-9.-]+$/.test(name) || typeof handler !== 'function' || Object.hasOwn(services, name))
      throw Error('Application services must preserve host-owned routes');
    services[name] = (payload, request) => handler(payload, {
      ...request,
      afterResponse: callback => afterResponses.set(request.id, callback),
      transportChunkBytes: preferences.select()
    });
  }
  for (const [name, handler] of Object.entries(qualificationServices)) {
    if (!name.startsWith('app.qualification.') || typeof handler !== 'function')
      throw Error('Qualification callbacks must use the app.qualification. namespace');
    services[name] = (payload, request) => handler(payload, { ...request, session });
  }
  for (const [name, handler] of Object.entries(services)) services[name] = (payload, request) => { guard(); return handler(payload, request); };
  controller = new NativeEditorController({ trans, guid, instanceId, initialState: { document: documentState.read() },
    onWindowListener: type => { if (type === 'keydown') focusService?.connect(); },
    onHostMessage(message) {
      // Wait for this request's actual response delivery, rather than imposing a
      // timing guess that could close the connection before its acknowledgement.
      if (message.kind === 'response' && afterResponses.has(message.replyTo)) {
        const callback = afterResponses.get(message.replyTo); afterResponses.delete(message.replyTo);
        if (!message.error)
          queueMicrotask(() => Promise.resolve()
            .then(callback)
            .catch(error => {
              onChange({ transitionError: error.message });
              runtime?.emit('navigation.transition', {
                requestId: message.replyTo, status: 'failed', code: error.code ?? 'TRANSITION_FAILED'
              });
            }));
      }
    },
    createClient({ endpoint, appScope, handle }) {
      scope = appScope.scope;
      appRoot = appScope.body;
      notifyClose = () => appScope.notifyClose();
      focusService = createHostFocus({ root: appRoot, carrier: owned.view.dom, lifecycle, shellFallback: container?.dispatchCommand });
      const navigation = createContainerNavigation({ adapter: container, lifecycle,
        prepareApp: input => container.prepareApp(input), prepareNative: input => container.prepareNative(input) });
      backendHandoff = createBackendHandoff({ root: appRoot, appId: descriptor.appId, navigation, lifecycle });
      let environmentKey;
      try { environmentKey = nativeContract?.routing().base; } catch { /* Instance features still work without verified persistent identity. */ }
      const persistenceOwner = {
        ...context(), environmentKey, appId: descriptor.appId, revision: descriptor.revision, instanceId,
        generation: runtime.generation
      };
      const remoteState = applicationServices['app.userstate']
        ? createServerUserState({
          owner: persistenceOwner,
            lifecycle,
            call: (request, options) => services['app.userstate']({ request }, options),
            windowRef: appRoot.ownerDocument.defaultView
        })
        : undefined;
      const preferencesAPI = createHostPreferences({ owner: persistenceOwner, lifecycle, server: remoteState, windowRef: appRoot.ownerDocument.defaultView });
      const drafts = createHostDrafts({
        owner: persistenceOwner,
          lifecycle,
          server: remoteState,
          onProtection: createDraftProtection({ root: appRoot, lifecycle }),
          chooseRecovery: options => chooseDraftRecovery({ ...options, root: appRoot })
      });
      const theme = createHostTheme({ root: appScope.documentElement, lifecycle, container });
      const host = new ChildHostConnection({ instanceId, generation: runtime.generation, endpoint, manifest: { appId: descriptor.appId } });
      host.files = new PackageFiles(scope.applicationPackageAssets);
      // Full-page native apps own the tab icon while live (app-icon.mjs).
      if (!container?.embedded) try {
        applyAppIcon({
          files: host.files, documentRef: globalThis.window?.top?.document ?? globalThis.document, lifecycle: lifecycle.api
        });
      } catch {
        /* the icon is cosmetic */
      }
      const appManifest = host.files.readJSON('manifest.json');
      if (typeof appManifest.inlay?.name === 'string' && appManifest.inlay.name) displayName = appManifest.inlay.name;
      const providers = createProviderLoader({ declarations: appManifest.providers ?? {}, files: host.files,
        openShared: (alias, options) => host.packages.open(alias, options),
          evaluate: source => appScope.execute(source),
          environment: { scope, root: appRoot },
          lifecycle });
      const declaredPoints = appManifest.inlay?.extensionPoints;
      const extensions = contributions && declaredPoints && Object.keys(declaredPoints).length ? createExtensionAccess({ host, points: declaredPoints,
        evaluate: source => appScope.execute(source), environment: { scope, root: appRoot }, lifecycle }) : undefined;
      const support = createHostSupport({
        owner: persistenceOwner,
          lifecycle,
          readFramework: () => ({
            resourceOwners: registry.stats(),
              requests: runtime?.getState().pendingRequests,
              container: navigation.context(),
              providers: providers.status(),
              ...(extensions ? { extensions: extensions.status() } : {}),
              backend: backendHandoff.status()
          })
      });
      resources = registry.open({ instanceId, generation: runtime.generation, isCurrent: source => !closed && source === scope && handle.getState().active });
      sdk = createInlaySDK({ host, config: { instanceId, generation: runtime.generation, appId: descriptor.appId, revision: descriptor.revision, release, appName: displayName }, windowRef: scope, registrar: registry,
        lifecycle: lifecycle.api,
        focus: focusService.focus, commands: focusService.commands,
        preferences: preferencesAPI, drafts, theme, support, providers, extensions,
        exportSnapshot: () => exportSupportSnapshot({ support, root: appRoot, lifecycle, windowRef: scope }),
        navigation: Object.freeze({ ...navigation, close: result => host.services.call('app.region.close', result) }),
        clientProviders: { hostWindow: globalThis.window, serviceAvailable: name => !!trans.epSharedService?.epObjectManagerSvc?.getServiceByName(name) } });
      return { host, inlay: sdk.inlay, dispose: () => sdk.dispose() };
    }
  });
  // Navigation in Kinetic (menu, Home, Back) asks this app before leaving when it has unsaved work.
  const routeGuard = guardKineticDeparture({ trans, lifecycle, id: instanceId });
  runtime = new HostRuntime({ instanceId, native, provider, packages, contributions, iframeController: controller,
    shell: new ShellController({ support: { titleBar: false, overflowMenu: false, environmentInfo: false, mainMenu: false } }), services,
    extensions: {
      host: { ...adapter.host },
      kineticClient: 1,
      local: structuredClone(local.capability),
      nativeEditor: { version: 1, stateVersion: 1 },
      resourcePackages: { version: 1, encodings: ['uint8array', 'base64'] },
      ferryChunkPreferences: 1,
      ...(contributions ? { extensionPoints: { version: 1 } } : {}),
      ...(nativeContract ? { functions: { routes: ['published','staging'] } } : {}), ...(http?.capabilities.replayFree ? { http: http.capabilities } : {}),
      ...(typeof Worker === 'function' && typeof URL.createObjectURL === 'function' ? { blobUrls: 1, workers: 1 } : {}) },
    disposeOwned() {
      closed = true;
      lifecycle.close();
      local.close();
      routeGuard.close();
      resourceErrors.push(...(lifetime?.close() ?? []));
      slots.close();
      preferences.close();
      afterResponses.clear();
      for (const capture of captures.values()) capture.stop(); captures.clear();
      const failures = bridge.close(); resourceErrors.push(...failures, ...(http?.close() ?? []), ...(resources?.dispose() ?? []));
      if (resourceErrors.length) throw new AggregateError(resourceErrors.map(value => Error(value.message)), 'Native host resources failed cleanup');
    }
  });
  lifetime = watchNativeHostLifetime({ trans, owned, readContext: context, router: routeGuard.router,
    assertAttachment: () => {
      const current = resolveOwnedEditor(trans, guid);
      if (current.editor !== owned.editor || current.view !== owned.view)
        throw Object.assign(Error('Native editor attachment changed'), { code: 'STALE_CONNECTION' });
    },
    onClose: reason => session.dispose({ restoreDocument: false }).then(() => onChange({ lifetimeClosed: reason })) });
  runtime.onChange(onChange);
  const session = {
    instanceId, runtime, controller, descriptor,
    get scope() { return scope; },
    get inlay() { return sdk?.inlay; },
    start: async () => {
      // Refuse before mounting when the host lacks what the manifest requires.
      let operations = {};
      if (requires.some(token => token.startsWith('local:'))) try {
        operations = (await local.services['app.local.hello']()).operations;
      } catch {
        /* an unreachable provider meets no local requirement */
      }
      const unmet = unmetRequirements(requires, { kineticClient: true, operations });
      if (unmet.length)
        throw Object.assign(
          Error(`This host cannot run ${descriptor.appId}: it needs ${unmet.join(', ')}`),
          { code: 'HOST_REQUIREMENT_UNMET', unmet }
        );
      const result = await runtime.start({ appId: descriptor.appId, requestedVersion: descriptor.revision });
      lifecycle.activate();
      focusService?.connect();
      return result;
      },
    prepareDeparture: options => lifecycle.prepare(options),
    snapshot: () => ({
      ...runtime.getState(),
        closed,
        lifecycle: lifecycle.api.state(),
        startup: readStartup(),
        surface: controller.active?.getState() ?? controller.lastState,
        document: documentState.read(),
        lifetime: lifetime.state,
        packageCleanup: provider.cleanup,
        resourceOwners: registry.stats(),
        resourceErrors
    }),
    updateState: value => {
      if (closed) throw Object.assign(Error('Native host is closed'), { code: 'HOST_CLOSED' });
      return controller.active.updateState(value);
    },
    dispose(options = {}) { if (!disposal) { lifecycle.close(options.reason); disposal = runtime.dispose(options); } return disposal; }
  };
  return session;
}
