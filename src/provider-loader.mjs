import { sha256, safePath } from '../runtime/src/providers/package-integrity.mjs';
import { sha256Sync } from '../runtime/src/providers/sha256-sync.mjs';
import { copyJSON } from './native-document-state.mjs';
const fault = code => Object.assign(Error(code), { code });
const canonical = value => JSON.stringify(value, function(_, item) {
  return item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key,item[key]]))
    : item;
});
export async function providerArtifact(files, root = '/') {
  const base = files.resolve(root), path = name => {
    if (!safePath(name)) throw fault('PROVIDER_PATH');
    const full = files.resolve(name, base); if (!full.startsWith(base === '/' ? '/' : base + '/')) throw fault('PROVIDER_PATH'); return full;
  };
  const descriptor = files.readJSON(path('provider.json'));
  if (descriptor.contract !== 'inlay/provider/1'
    || descriptor.initialization?.kind !== 'scoped-factory'
    || !descriptor.id
    || !descriptor.version
    || !descriptor.profile
    || !descriptor.apiContract
    || !descriptor.inventory)
    throw fault('PROVIDER_CONTRACT');
  const required = [descriptor.initialization.entry, ...(descriptor.styles ?? []), ...Object.values(descriptor.workers ?? {}), ...(descriptor.licenses ?? [])];
  for (const name of required)
    if (!Object.hasOwn(descriptor.inventory,name)) throw fault('PROVIDER_INVENTORY');
  // A file marked "verify": "on-read" is checked here for presence and size only, and hashed on its first read
  // (verifiedRead). The entry, styles, workers and licences may not be marked: they are always hashed here.
  const onRead = new Set();
  for (const [name, info] of Object.entries(descriptor.inventory)) {
    if (name === 'provider.json') throw fault('PROVIDER_INVENTORY');
    if (info.verify !== undefined && info.verify !== 'on-read') throw fault('PROVIDER_CONTRACT');
    if (info.verify === 'on-read' && required.includes(name)) throw fault('PROVIDER_INVENTORY');
    const bytes = files.readBytes(path(name));
    if (bytes.length !== info.bytes) throw fault('PROVIDER_INTEGRITY');
    if (info.verify === 'on-read') onRead.add(name);
    else if (await sha256(bytes) !== info.sha256) throw fault('PROVIDER_INTEGRITY');
  }
  const digest = await sha256(new TextEncoder().encode(canonical(descriptor)));
  // The bytes of an inventory file for a provider's readText/readBytes. An on-read file is hashed on its first read;
  // no byte is returned before the hash matches, and a mismatch fails this read and every later one. Later reads
  // return a copy of the bytes that matched, never a fresh read.
  const checked = new Map();
  const verifiedRead = name => {
    if (!onRead.has(name)) return files.readBytes(path(name));
    if (!checked.has(name)) {
      const bytes = Uint8Array.from(files.readBytes(path(name)));
      checked.set(name, bytes.length === descriptor.inventory[name].bytes && sha256Sync(bytes) === descriptor.inventory[name].sha256 ? bytes : null);
    }
    const verified = checked.get(name);
    if (!verified) throw fault('PROVIDER_INTEGRITY');
    return verified.slice();
  };
  return { descriptor, digest, path, verifiedRead, onRead };
}
export function createProviderLoader({ declarations = {}, files, openShared, evaluate, environment, lifecycle }) {
  const selections = copyJSON(declarations), acquisitions = new Map(), runtimes = new Map(), states = new Map();
  for (const [alias, declaration] of Object.entries(selections)) states.set(alias, { alias, state: 'present-uninitialized', source: declaration.source });
  let closed = false;
  const current = () => { lifecycle.api.signal.throwIfAborted(); if (closed) throw fault('HOST_CLOSED'); };
  const closeRuntime = runtime => {
    if (runtime.closed) return runtime.cleanup; runtime.closed = true; runtimes.delete(runtime.digest);
    const failures = [], pending = [];
    for (const dispose of runtime.disposers.reverse()) try {
      const value=dispose();
      if(value?.then)
        pending.push(Promise.resolve(value).catch(error=>failures.push(error.code??'PROVIDER_CLEANUP_FAILED')));
    } catch (error) {
      failures.push(error.code ?? 'PROVIDER_CLEANUP_FAILED');
    }
    for (const state of runtime.states) { state.state = 'closed'; state.cleanupFailures = failures; }
    for (const state of runtime.states) state.pendingCleanup = pending.length;
    runtime.cleanup = Promise.all(pending).then(()=>{for (const state of runtime.states) state.pendingCleanup=0;}); return runtime.cleanup;
  };
  const load = async (alias, signal) => {
    current(); const declaration = selections[alias]; if (!declaration) throw fault('PROVIDER_UNDECLARED');
    if (!['shared','bundled'].includes(declaration.source) || !declaration.artifactDigest && declaration.selection !== 'active')
      throw fault('PROVIDER_SELECTION');
    const state = { alias, state: 'acquiring', source: declaration.source }; states.set(alias,state);
    let selectedFiles = files, root = declaration.root ?? '/', source = declaration.source, sourceDescriptor, fallbackCode;
    if (source === 'shared') {
      try {
        const resource = await openShared(declaration.alias, { signal });
        if (resource.cleanupPending) throw fault('PROVIDER_RECOVERY_REQUIRED');
        selectedFiles = resource.files;
        sourceDescriptor = resource.descriptor;
      }
      catch (error) {
        // PACKAGE_NOT_AVAILABLE is intentionally ineligible: it conflates
        // missing, disabled and recovery states on older backends.
        if (!declaration.fallback
          || !['RESOURCE_MISSING','RESOURCE_TRANSPORT_UNAVAILABLE'].includes(error.code)
          || error.cleanupPending
          || error.details?.cleanupPending
          || error.recovery)
          throw error;
        if (!declaration.artifactDigest
          || declaration.fallback.artifactDigest !== declaration.artifactDigest
          || declaration.fallback.source !== 'bundled')
          throw fault('PROVIDER_FALLBACK_MISMATCH');
        selectedFiles = files; root = declaration.fallback.root; source = 'bundled'; fallbackCode = error.code;
      }
    }
    current(); signal.throwIfAborted();
    const artifact = await providerArtifact(selectedFiles, root), descriptor = artifact.descriptor;
    current(); signal.throwIfAborted();
    if (declaration.artifactDigest && artifact.digest !== declaration.artifactDigest
      || declaration.id && descriptor.id !== declaration.id
      || declaration.profile && descriptor.profile !== declaration.profile
      || declaration.contract && descriptor.apiContract !== declaration.contract)
      throw fault('PROVIDER_ARTIFACT_MISMATCH');
    state.artifactDigest = artifact.digest;
    state.source = source;
    state.profile = descriptor.profile;
    state.version = descriptor.version;
    if (fallbackCode) state.fallbackCode = fallbackCode;
    let runtime = runtimes.get(artifact.digest);
    if (!runtime) {
      runtime = { digest: artifact.digest, refs: 0, disposers: [], closed: false, states: new Set([state]) };
      runtimes.set(artifact.digest, runtime);
      state.state = 'initializing';
      runtime.promise = Promise.resolve().then(async () => {
        const own = dispose => { if (runtime.closed) { dispose(); throw fault('HOST_CLOSED'); } runtime.disposers.push(dispose); return dispose; };
        const env = { ...environment, descriptor: copyJSON(descriptor), artifactDigest: artifact.digest, signal: lifecycle.api.signal,
          readText: name => {
            if (!Object.hasOwn(descriptor.inventory,name)) throw fault('PROVIDER_INVENTORY');
            if (!artifact.onRead.has(name)) return selectedFiles.readText(artifact.path(name));
            return new TextDecoder().decode(artifact.verifiedRead(name));
          },
          readBytes: name => {
            if (!Object.hasOwn(descriptor.inventory,name)) throw fault('PROVIDER_INVENTORY');
            return artifact.verifiedRead(name);
          }, own };
        const factory = evaluate('return (' + selectedFiles.readText(artifact.path(descriptor.initialization.entry)) + ');');
        if (typeof factory !== 'function') throw fault('PROVIDER_FACTORY');
        const result = await factory(env);
        if (!result?.api) throw fault('PROVIDER_FACTORY');
        if (result.dispose) own(result.dispose);
        current(); if (runtime.closed) throw fault('HOST_CLOSED'); runtime.api = result.api; state.state = 'usable'; return runtime;
      }).catch(error => {
        closeRuntime(runtime);
        state.state = 'failed';
        state.code = error.code ?? 'PROVIDER_INITIALIZATION_FAILED';
        throw Object.assign(fault(state.code), { cause: error });
      });
    }
    // An acquisition holds a reservation until its independent callers have
    // either received a lease or cancelled. This prevents a cancelled alias
    // from disposing a sibling alias between initialization and lease delivery.
    runtime.states.add(state); runtime.refs++;
    try { await runtime.promise; current(); signal.throwIfAborted(); if (runtime.closed) throw fault('HOST_CLOSED'); state.state = 'usable'; }
    catch (error) { runtime.refs--; if (!runtime.refs) closeRuntime(runtime); throw error; }
    return {
      runtime,
      descriptor: {
        ...copyJSON(descriptor),
        artifactDigest: artifact.digest,
        source,
        ...(sourceDescriptor ? { package: copyJSON(sourceDescriptor) } : {}),
        ...(fallbackCode ? { fallbackCode } : {})
      }
    };
  };
  const acquire = (alias, { contract, signal } = {}) => {
    try { current(); signal?.throwIfAborted(); } catch (error) { return Promise.reject(error); }
    let group = acquisitions.get(alias);
    if (!group) {
      group = { controller: new AbortController(), demand: new Set(), result: null, holdReleased: false };
      group.releaseHold = () => {
        if (group.result && !group.demand.size && !group.holdReleased) {
          group.holdReleased = true;
          const runtime = group.result.runtime;
          runtime.refs--;
          if (!runtime.refs) closeRuntime(runtime);
        }
      };
      acquisitions.set(alias,group);
      group.promise = load(alias,group.controller.signal).then(result => {
        group.result = result;
        group.releaseHold();
        return result;
      })
        .catch(error => {
          const state = states.get(alias) ?? {alias};
          state.state='failed';
          state.code=error.code ?? 'PROVIDER_ACQUISITION_FAILED';
          states.set(alias,state);
          throw error;
        })
        .finally(() => acquisitions.delete(alias));
    }
    const demand = {}; group.demand.add(demand);
    return new Promise((resolve,reject) => {
      let settled = false;
      const finishDemand = () => {
        group.demand.delete(demand);
        signal?.removeEventListener('abort',cancel);
        lifecycle.api.signal.removeEventListener('abort',cancel);
        if (!group.demand.size && !group.result) group.controller.abort(fault('PROVIDER_CANCELLED')); group.releaseHold(); };
      const cancel = () => { if (settled) return; settled=true;finishDemand();reject(signal?.reason ?? fault('HOST_CLOSED')); };
      signal?.addEventListener('abort',cancel,{once:true}); lifecycle.api.signal.addEventListener('abort',cancel,{once:true});
      group.promise.then(({runtime,descriptor}) => {
        if (settled) { group.releaseHold(); return; }
        settled=true;
        if (contract && descriptor.apiContract !== contract) { finishDemand(); reject(fault('PROVIDER_CONTRACT')); return; }
        runtime.refs++; finishDemand(); let released=false;
        resolve(Object.freeze({
          descriptor:Object.freeze(descriptor),api:runtime.api, release() {
            if(released)return;
            released=true;
            runtime.refs--;
            if(!runtime.refs&&!group.demand.size)closeRuntime(runtime);
          }
        }));
      },error=>{if(!settled){settled=true;finishDemand();reject(error);}});
    });
  };
  lifecycle.api.defer(
    () => {
      closed=true;
      for(const group of acquisitions.values())group.controller.abort(fault('HOST_CLOSED'));
      return Promise.all([...runtimes.values()].map(closeRuntime));
    },
    {label:'providers'}
  );
  return Object.freeze({ acquire, status: () => [...states.values()].map(value=>copyJSON(value)) });
}
