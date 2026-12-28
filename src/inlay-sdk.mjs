import { queryPages } from './query-paging.mjs';
import { createInstalledFerryClient } from './installed-ferry-client.mjs';
import { createEpicorClient, whenConnected } from './epicor-client.mjs';
import { createConsoleCapture, exportConsoleRecords } from './console-capture.mjs';
import { createPackageBrowserResources } from './owned-browser-resources.mjs';
import { withFerryPreferences } from './transport-preferences.mjs';
import { DEFAULT_FERRY_CHUNK_BYTES } from './transport-policy.mjs';
import { createClientCapabilities } from './client-capabilities.mjs';
import { createLocalBridgeClient } from './local-bridge.mjs';
import { createLicenceClient } from './licence-client.mjs';
import { showAboutCard } from './about-card.mjs';
import { appAboutOptions, runtimeVersions } from './app-about.mjs';
import { createToaster } from './toast.mjs';

// Shared public API; the host supplies its transport and browser-resource owner.
export function createInlaySDK({
  host,
    config,
    windowRef = globalThis.window,
    registrar = windowRef?.parent?.inlayBrowserResources,
    clientProviders,
    lifecycle,
    navigation,
    focus,
    commands,
    preferences,
    drafts,
    theme,
    support,
    providers,
    extensions,
    exportSnapshot
}) {
  const epicor = createEpicorClient(host);
  const ferryClient = createInstalledFerryClient({
    whenReady: () => whenConnected(host),
    invoke: ({ library, function: functionId, parameters }, signal) => epicor.functions.call(library, functionId, parameters, { signal })
  });
  const clients = createClientCapabilities({ epicor, windowRef, providers, ...clientProviders });
  let chunkPreference;
  const packageResources = createPackageBrowserResources({
    files: host.files,
      sourceWindow: windowRef,
      registrar,
      instanceId: config.instanceId,
      generation: config.generation,
      supported: feature => host.connected && host.capabilities[feature] === 1
  });
  host.workers = packageResources.workers;
  host.files.blobURL = packageResources.blobURL;
  host.files.revokeBlobURL = packageResources.revokeBlobURL;
  const captures = new Set();
  const local = createLocalBridgeClient(host);
  const documentCall = (operation, payload) => host.capabilities?.nativeEditor?.stateVersion === 1
    ? host.services.call('app.document.' + operation, payload)
    : Promise.reject(Object.assign(Error('Native document state is unavailable in this host'), { code: 'UNSUPPORTED' }));
  host.onStatus(status => {
    if (status.type === 'disconnected') { chunkPreference = undefined; ferryClient.close(); for (const stop of [...captures]) stop(); }
  });
  async function captureConsole({ scope, onRecords, onError, limits = {} } = {}) {
    if (!['host-window', 'hosted-app'].includes(scope)) throw Error('Choose host-window or hosted-app capture scope');
    if (typeof onRecords !== 'function') throw Error('onRecords callback is required');
    let stop = () => {};
    if (scope === 'host-window') {
      const subscriptionId = crypto.randomUUID();
      const off = host.on('diagnostics.console', event => {
        if (event.subscriptionId === subscriptionId) onRecords({ ...event, scope });
      });
      const offError = host.on('diagnostics.console.error', event => {
        if (event.subscriptionId !== subscriptionId) return;
        stop(); onError?.(Error(event.message));
      });
      try {
        const result = await host.services.call('app.diagnostics.console.start', { subscriptionId, limits });
        let stopped = false;
        stop = () => { if (stopped) return; stopped = true; off(); offError(); captures.delete(stop);
          host.services.call('app.diagnostics.console.stop', { subscriptionId }).catch(() => {}); };
        captures.add(stop);
        return Object.freeze({ scope, attachedAt: result.attachedAt, stop });
      } catch (error) { off(); offError(); throw error; }
    }
    const handle = createConsoleCapture(windowRef).start(batch => onRecords({ ...batch, scope,
      records: batch.records.map(record => ({ ...record, scope })) }), onError, limits);
    stop = () => { handle.stop(); captures.delete(stop); };
    captures.add(stop);
    return Object.freeze({ scope, attachedAt: handle.attachedAt, stop });
  }
  // Notices (src/toast.mjs), made in the app's own document when the app starts (or on first use if it has no body
  // yet), so their live regions are registered before the first notice, and removed with the app.
  let toaster;
  const toasts = () => {
    if (!toaster) {
      const root = windowRef?.document?.body;
      if (!root) throw Object.assign(Error('This app has no document to show notices in'), { code: 'UNSUPPORTED' });
      toaster = createToaster({ root, theme, windowRef, signal: lifecycle?.signal });
    }
    return toaster.api;
  };
  if (windowRef?.document?.body && !lifecycle?.signal?.aborted) try { toasts(); } catch {}
  const toast = Object.freeze(Object.fromEntries(['show', 'info', 'success', 'warning', 'error', 'clear']
    .map(name => [name, (...args) => toasts()[name](...args)])));
  const versions = runtimeVersions(config.release);
  // The host theme's colours, in the names the About card reads (src/about-card.mjs ABOUT_THEME_KEYS).
  const aboutTheme = () => {
    const tokens = theme?.current?.().tokens;
    return tokens ? { surface: tokens.surface, text: tokens.foreground, muted: tokens.muted, line: tokens.border, accent: tokens.accent } : undefined;
  };
  const inlay = Object.freeze({
    ready: async () => { await whenConnected(host); await ferryClient.ready(); return epicor; },
    epicor,
    client: clients.api,
    local,
    ...(lifecycle ? { lifecycle } : {}),
    ...(navigation ? { navigation } : {}),
    ...(focus ? { focus, commands } : {}),
    ...(preferences ? { preferences, drafts, theme } : {}),
    ...(providers ? { providers } : {}),
    ...(extensions ? { extensions } : {}),
    // Apps ask at startup, often before the host handshake finishes; a request then is refused locally
    // ("Connection is not ready") and never reaches the server. Wait for the connection, as the Ferry client does.
    // The shared About card with the mascot (src/about-card.mjs). Every app may use it; the media is the
    // inlay-about package installed with Inlay. Without a connection or the package, the card shows no mascot.
    about: Object.freeze({ show: (options = {}) => showAboutCard({ ...options, documentRef: windowRef?.document ?? globalThis.document,
      openMedia: async () => { await whenConnected(host); return host.packages.open('inlay:about'); } }),
      // The app maker's own About card (src/app-about.mjs): no mascot and no Simia credit.
      app: details => showAboutCard({ ...appAboutOptions(details, { versions, app: { revision: config.revision, name: config.appName } }),
        theme: aboutTheme(), documentRef: windowRef?.document ?? globalThis.document }),
      versions: () => versions }),
    toast,
    // Opens another installed app in place of this one, optionally with parameters it reads through
    // inlay.application.launch(). Parameters are flat names with text, number or true/false values.
    open: (appId, parameters) => host.services.call('app.launch', { appId, ...(parameters === undefined ? {} : { configuration: parameters }) }),
    licence: createLicenceClient({ call: async () => { await whenConnected(host); return host.services.call('app.licence.status'); },
      callKeys: async () => { await whenConnected(host); return host.services.call('app.licence.keys'); }, appId: config.appId }),
    transport: Object.freeze({
      configure: async value => {
        const result = await host.services.call('app.transport.configure', value);
        chunkPreference = result.requestedChunkBytes;
        return result;
      }, get: () => host.services.call('app.transport.get')
    }),
    diagnostics: Object.freeze({ captureConsole, exportConsoleRecords,
      ...(support
        ? {
          snapshot: support.snapshot, register: support.register, prepareExport: support.prepareExport,
          extraSections: support.extras, exportSnapshot
        }
        : {}),
      responses: () => host.services.call('app.diagnostics.responses'),
      forgetResponse: responseId => host.services.call('app.diagnostics.response.forget', { responseId }),
      recoverResponse: (responseId, options) => host.services.call('app.diagnostics.response.recover', { responseId }, options)
    }),
    ferry: withFerryPreferences(ferryClient.ferry, () => chunkPreference ?? DEFAULT_FERRY_CHUNK_BYTES),
    ferryClient: Object.freeze({ info: ferryClient.info }),
    application: Object.freeze({
      queries: Object.freeze({
        read: (request, options) => host.services.call('app.query.read', request, options),
        pages: options => queryPages((request, transport) => host.services.call('app.query.read', request, transport), options)
      }),
      bindings: () => host.services.call('app.bindings'),
      configuration: () => host.services.call('app.configuration'),
      // { parameters, from }: what opened this app with parameters (another app, a tile or a link), or 'menu'.
      launch: () => host.services.call('app.launch.info'),
      data: Object.freeze({
        read: () => host.services.call('app.data.read'),
        update: change => host.services.call('app.data.update', {change})
      }),
      state: Object.freeze({
        read: () => documentCall('read'),
        write: state => documentCall('write', { state })
      }),
      region: () => host.services.call('app.region')
    })
  });

  let disposed = false;
  return { inlay, dispose() {
    if (disposed) return; disposed = true;
    const failures = [], release = action => { try { action(); } catch (error) { failures.push(error); } };
    for (const stop of [...captures]) release(stop);
    if (toaster) release(() => toaster.dispose());
    release(() => ferryClient.close()); release(() => clients.dispose()); release(() => packageResources.close()); release(() => host.dispose());
    if (failures.length) throw new AggregateError(failures, 'SDK resource cleanup failed');
  } };
}
