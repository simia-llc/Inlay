import { createEpicorBridge } from './epicor-bridge.mjs';
import { createInstalledFerryClient } from './installed-ferry-client.mjs';
import { createResultClient } from './result-transfer.mjs';
import { createPackageRecoveryStore } from './package-recovery.mjs';

// Shared by browser and native hosts: one backend/authorization/transfer contract.
export function createManagementSession(assets, trans, context, onRecovery = () => {}) {
  const management = createEpicorBridge({ trans, emit: () => {} });
  const client = createInstalledFerryClient({ invoke: (request, signal) => management.post(request, { signal }) });
  const ferryCall = client.call, ferry = client.ferry;
  const packageRecoveryStores = new Map();
  const packageRecoveryStore = () => {
    const scope = JSON.stringify([context().company, context().user, assets.library]);
    if (!packageRecoveryStores.has(scope)) packageRecoveryStores.set(scope, createPackageRecoveryStore({ scope }));
    return packageRecoveryStores.get(scope);
  };
  let recoveryStorage;
  try { recoveryStorage = globalThis.window?.sessionStorage; } catch { /* In-memory recovery remains available. */ }
  const results = createResultClient({ post: (parameters, options) => management.post({ library: assets.library, function: 'Execute', parameters }, options),
    ferry,
      chunkBytes: assets.transport?.ferryChunkBytes,
      storage: recoveryStorage,
      acquisitionStore: packageRecoveryStore(),
      scope: JSON.stringify([context().company, context().user, assets.library]),
      onRecovery });
  const operations = { invoke: (operation, payload = {}, options = {}) => results.invoke(operation, payload, options) };
  return { ferry, ferryCall, packageRecoveryStore, results, operations, close: () => { client.close(); management.close(); } };
}
