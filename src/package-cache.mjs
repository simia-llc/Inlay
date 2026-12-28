import { verifyExtractedPackage } from './cache-integrity.mjs';

const requestValue = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const transactionDone = transaction => new Promise((resolve, reject) => {
  transaction.oncomplete = () => resolve();
  transaction.onabort = () => reject(transaction.error ?? Error('Browser cache transaction aborted'));
  transaction.onerror = () => {};
});
const packageKey = (base, integrity, descriptor) => JSON.stringify([
  base, integrity.scope, descriptor.kind ?? 'app', descriptor.appId, descriptor.revision, descriptor.sha256,
  integrity.manifestSha256, 1
]);
const referenceKey = ({ base, company, principal, appId, selector }) => JSON.stringify([base, company, principal, appId, selector ?? 'active']);
const sameScope = (a, b) => a.base === b.base && a.company === b.company && a.principal === b.principal;

export function createPackageCache({ indexedDB = globalThis.indexedDB, storage = globalThis.localStorage, base, company, principal, onDiagnostic = () => {} }) {
  const scope = { base, company, principal }; let closed = false, database, opening, serial = Promise.resolve(), epoch = 0;
  const hints = new Map(), activeTransactions = new Set();
  const enabled = () => { try { return !closed && storage?.getItem('inlay.packageCache') !== 'off'; } catch { return false; } };
  const report = (phase, value) => { try { onDiagnostic({ phase, ...value }); } catch { /* Diagnostics cannot replay a package request. */ } };
  async function open() {
    if (closed || !indexedDB) throw Error('Browser package cache unavailable');
    if (database) return database;
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      let abandoned = false;
      const request = indexedDB.open('inlay-package-cache', 1);
      request.onupgradeneeded = () => {
        for (const name of ['packages', 'references', 'meta'])
          if (!request.result.objectStoreNames.contains(name))
            request.result.createObjectStore(name, { keyPath: 'id' });
      };
      request.onblocked = () => {
        abandoned = true;
        report('blocked', { message: 'Another browser tab prevents opening the package cache' });
        reject(Error('Browser package cache open is blocked'));
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (closed || abandoned) { db.close(); reject(Error('Browser package cache owner closed or blocked')); return; }
        database = db; db.onversionchange = () => { db.close(); database = undefined; hints.clear(); report('versionchange', {}); }; resolve(db);
      };
    }).finally(() => { opening = undefined; });
    return opening;
  }
  function tx(db, mode, signal) {
    signal?.throwIfAborted(); if (closed) throw Error('Browser package cache owner closed');
    const transaction = db.transaction(['packages', 'references', 'meta'], mode), done = transactionDone(transaction);
    activeTransactions.add(transaction);
    const cancel = () => { try { transaction.abort(); } catch { /* Already committed. */ } };
    signal?.addEventListener('abort', cancel, { once: true });
    done.finally(() => { activeTransactions.delete(transaction); signal?.removeEventListener('abort', cancel); }).catch(() => {});
    return {
      transaction,
      done,
      packages: transaction.objectStore('packages'),
      references: transaction.objectStore('references'),
      meta: transaction.objectStore('meta')
    };
  }
  async function collect(store) { return requestValue(store.getAll()); }
  function prune(packages, references, keep) { for (const pkg of packages) if (!keep.some(ref => ref.packageId === pkg.id)) references.delete(pkg.id); }
  async function clear(appId, signal) {
    ++epoch; hints.clear();
    const db = await open(), stores = tx(db, 'readwrite', signal);
    const [refs, packages] = await Promise.all([collect(stores.references), collect(stores.packages)]);
    const keep = refs.filter(ref => !(sameScope(ref, scope) && (!appId || ref.appId === appId)));
    for (const ref of refs) if (!keep.includes(ref)) stores.references.delete(ref.id);
    prune(packages, stores.packages, keep);
    const old = await requestValue(stores.meta.get(base)); stores.meta.put({ id: base, epoch: (old?.epoch ?? 0) + 1 }); await stores.done;
    return { cleared: true, appId: appId ?? null, scope: { ...scope } };
  }
  async function evictOne() {
    const db = await open(), stores = tx(db, 'readwrite');
    const [refs, packages] = await Promise.all([collect(stores.references), collect(stores.packages)]);
    const candidates = refs.filter(ref => sameScope(ref, scope) && !ref.pinned).sort((a, b) => a.lastUsed - b.lastUsed);
    let freed = 0;
    for (const victim of candidates) {
      stores.references.delete(victim.id); refs.splice(refs.indexOf(victim), 1); hints.delete(referenceKey(victim));
      const pkg = packages.find(pkg => pkg.id === victim.packageId);
      if (pkg && !refs.some(ref => ref.packageId === pkg.id)) { stores.packages.delete(pkg.id); freed += pkg.extractedBytes; break; }
    }
    await stores.done; return freed;
  }
  async function read(resolved, { appId, selector, signal } = {}) {
    if (!enabled() || !resolved.cacheIntegrity) return null;
    const started = performance.now(), db = await open(), stores = tx(db, 'readonly', signal);
    const value = await requestValue(stores.packages.get(packageKey(base, resolved.cacheIntegrity, resolved.descriptor))); await stores.done;
    if (!value || value.schema !== 1) return null;
    const files = new Map(value.files.map(([path, bytes]) => [path, new Uint8Array(bytes)]));
    const readMs = performance.now() - started, verifyStarted = performance.now();
    const verified = await verifyExtractedPackage(files, resolved.descriptor, resolved.cacheIntegrity); signal?.throwIfAborted();
    verified.timing = { cacheReadMs: readMs, cacheVerifyMs: performance.now() - verifyStarted };
    report('hit', { appId, selector, extractedBytes: verified.extractedBytes, ...verified.timing }); return verified;
  }
  async function lease() {
    const localEpoch = epoch, db = await open(), stores = tx(db, 'readonly');
    const value = await requestValue(stores.meta.get(base)); await stores.done;
    return { localEpoch, dbEpoch: value?.epoch ?? 0 };
  }
  async function persist(resolved, result, { appId, selector, signal, launchLease } = {}) {
    if (!enabled() || !resolved.cacheIntegrity) return { persisted: false, reason: 'off-or-missing-integrity' };
    // Snapshot before the provider clears its Map and before a queued write waits.
    const started = performance.now(),
      files = [...result.files].map(([path, bytes]) => [path, new Uint8Array(bytes)]),
      integrity = structuredClone(resolved.cacheIntegrity),
      descriptor = structuredClone(resolved.descriptor);
    const captured = await (launchLease ?? lease());
    if (!captured) return { persisted: false, reason: 'lease-unavailable' };
    const capturedEpoch = captured.localEpoch, dbEpoch = captured.dbEpoch, db = await open();
    const run = async () => {
      const verified = await verifyExtractedPackage(new Map(files), descriptor, integrity);
      const id = packageKey(base, integrity, descriptor),
        reference = {
          ...scope,
          appId,
          selector,
          id: referenceKey({ ...scope, appId, selector }),
          packageId: id,
          sha256: descriptor.sha256,
          lastUsed: Date.now()
        };
      while (enabled() && capturedEpoch === epoch) {
        signal?.throwIfAborted();
        const stores = tx(db, 'readwrite', signal);
        try {
          const meta = await requestValue(stores.meta.get(base));
          if ((meta?.epoch ?? 0) !== dbEpoch || capturedEpoch !== epoch) {
            stores.transaction.abort();
            await stores.done.catch(() => {});
            return { persisted: false, reason: 'cleared' };
          }
          const [refs, packages] = await Promise.all([collect(stores.references), collect(stores.packages)]);
          stores.packages.put({ id, schema: 1, files, extractedBytes: verified.extractedBytes, integrity, descriptor }); stores.references.put(reference);
          const keep = refs.filter(ref => ref.id !== reference.id); keep.push(reference);
          prune(packages.filter(pkg => pkg.id !== id), stores.packages, keep);
          await stores.done;
          hints.set(reference.id, descriptor.sha256);
          report('persisted', { appId, extractedBytes: verified.extractedBytes, persistMs: performance.now() - started });
          return { persisted: true };
        } catch (error) {
          await stores.done.catch(() => {});
          if (error?.name !== 'QuotaExceededError' || await evictOne() <= 0) throw error;
        }
      }
      return { persisted: false, reason: 'off-or-cleared' };
    };
    const task = serial.catch(() => {}).then(run); serial = task; return task;
  }
  const ready = (async () => {
    if (!enabled()) return;
    try {
      const db = await open(), stores = tx(db, 'readonly');
      const refs = await collect(stores.references);
      await stores.done;
      if (!closed) for (const ref of refs) if (sameScope(ref, scope)) hints.set(ref.id, ref.sha256);
    }
    catch (error) { report('unavailable', { message: error.message }); }
  })();
  return Object.freeze({
    ready, enabled, lease, hint: (appId, selector) => enabled() ? hints.get(
      referenceKey({ ...scope, appId, selector })
    ) : undefined, read, persist, clear,
    configure(value) {
      if (typeof value !== 'boolean') throw Error('Cache enabled must be boolean');
      storage.setItem('inlay.packageCache', value ? 'on' : 'off');
      return { enabled: enabled() };
    },
    async stats(appId) {
      const db = await open(), stores = tx(db, 'readonly');
      const [refs, packages] = await Promise.all([collect(stores.references), collect(stores.packages)]);
      await stores.done;
      const visible = refs.filter(ref => sameScope(ref, scope) && (!appId || ref.appId === appId));
      const ids = new Set(visible.map(ref => ref.packageId));
      const selected = packages.filter(pkg => ids.has(pkg.id));
      return {
        enabled: enabled(),
        physicalUniqueBytes: selected.reduce((n, pkg) => n + pkg.extractedBytes, 0),
        attributedBytes: visible.reduce((n, ref) => n + (selected.find(pkg => pkg.id === ref.packageId)?.extractedBytes ?? 0), 0),
        sharedBytes: selected.filter(pkg => refs.some(ref => ref.packageId === pkg.id && !visible.includes(ref))).reduce(
          (n, pkg) => n + pkg.extractedBytes, 0
        ),
        references: visible.length
      };
    },
    close() {
      closed = true;
      ++epoch;
      hints.clear();
      for (const transaction of activeTransactions) { try { transaction.abort(); } catch { /* Already completed. */ } }
      database?.close();
      database = undefined;
    }
    });
}

export async function resolveWithCache({ cache, appId, revision, resolve, initial, signal, launchLease: preparedLease, onProgress = () => {} }) {
  const hash = cache.hint(appId, revision);
  const hint = hash ? { mode: 'if-missing', cacheVersion: 1, cachedSha256: hash } : undefined;
  const launchLease = preparedLease ?? (cache.enabled?.() ? cache.lease().catch(() => null) : undefined);
  let resolved = initial ?? await resolve(appId, revision, hint), verified;
  if (resolved.packageDelivery?.omitted === true) {
    try { onProgress({ phase: 'cache' }); verified = await cache.read(resolved, { appId, selector: revision, signal }); }
    catch (error) { onProgress({ phase: 'verifying', detail: 'Browser cache rejected: ' + error.message }); }
    if (!verified) {
      signal?.throwIfAborted();
      resolved = await resolve(appId, revision);
      if (resolved.packageDelivery?.omitted) throw Error('Server omitted package without a cache hint');
    }
  }
  return {
    resolved,
    verified,
    launchLease,
    delivery: verified ? 'browser-cache' : resolved.packageFiles ? 'inline' : 'ferry-archive',
    avoidedPackageBytes: Boolean(verified && resolved.packageDelivery?.omitted)
  };
}
