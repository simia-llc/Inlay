// Narrow lease for native actions that write shared actionResult/searchResult rows.
// Ordinary bridge calls never enter this queue.
export function createNativeResultSlots({ timeoutMs = null } = {}) {
  const waiting = []; let active, closed = false;
  const grant = entry => {
    if (entry.done) return;
    entry.done = true; clearTimeout(entry.timer); entry.signal?.removeEventListener('abort', entry.abort);
    active = { owner: entry.owner, token: entry.token };
    entry.resolve(active.token);
  };
  const next = () => { while (!active && waiting.length) { const entry = waiting.shift(); if (!entry.done) { grant(entry); break; } } };
  const rejectEntry = (entry, error) => {
    if (entry.done) return; entry.done = true; clearTimeout(entry.timer);
    entry.signal?.removeEventListener('abort', entry.abort); entry.reject(error);
  };
  return Object.freeze({
    acquire(owner, signal, token = crypto.randomUUID()) {
      if (closed) return Promise.reject(Error('Native result slots are closed'));
      if (typeof token !== 'string' || !/^[a-zA-Z0-9-]+$/.test(token)) return Promise.reject(Error('Invalid native result-slot token'));
      if (active?.token === token || waiting.some(entry => !entry.done && entry.token === token))
        return Promise.reject(Error('Duplicate native result-slot token'));
      if (signal?.aborted) return Promise.reject(Error('Native result-slot wait canceled'));
      return new Promise((resolve, reject) => {
        const entry = { owner, signal, token, resolve, reject, done: false };
        entry.abort = () => rejectEntry(entry, Error('Native result-slot wait canceled'));
        entry.timer = timeoutMs === null ? null : setTimeout(() => rejectEntry(entry, Error('Native result-slot wait timed out')), timeoutMs);
        signal?.addEventListener('abort', entry.abort, { once: true });
        if (!active && !waiting.length) grant(entry); else waiting.push(entry);
      });
    },
    release(token, owner) {
      // The caller knows its token before requesting the lease. It can cancel a
      // queued request or release a grant even when the response was lost.
      const matches = entry => entry?.token === token && (owner === undefined || entry.owner === owner);
      const queued = waiting.find(entry => !entry.done && matches(entry));
      if (queued) { rejectEntry(queued, Error('Native result-slot acquisition released')); next(); return true; }
      if (!active || !matches(active)) return false;
      active = undefined; next(); return true;
    },
    releaseOwner(owner) {
      for (const entry of waiting) if (entry.owner === owner) rejectEntry(entry, Error('Region closed during native result-slot wait'));
      if (active?.owner === owner) { active = undefined; next(); }
    },
    close() {
      closed = true;
      for (const entry of waiting) rejectEntry(entry, Error('Dashboard closed during native result-slot wait'));
      waiting.length = 0; active = undefined;
    },
    get state() { return { active: Boolean(active), waiting: waiting.filter(entry => !entry.done).length }; }
  });
}

// Native result rows belong to a transaction, including when independently
// bundled browser/native hosts share it. A departing host releases only its leases.
export function acquireTransactionResultSlots(trans, owner) {
  const key = Symbol.for('inlay.transaction-result-slots.v1');
  const stores = globalThis[key] ??= new WeakMap();
  let entry = stores.get(trans);
  if (!entry) { entry = { slots: createNativeResultSlots(), owners: new Set() }; stores.set(trans, entry); }
  if (entry.owners.has(owner)) throw Error('Native result-slot owner is already registered');
  entry.owners.add(owner);
  let closed = false;
  const leaseOwners = new Set([owner]);
  return Object.freeze({
    acquire: (leaseOwner, ...args) => {
      if (closed) return Promise.reject(Error('Native result-slot owner is closed'));
      leaseOwners.add(leaseOwner);
      return entry.slots.acquire(leaseOwner, ...args);
    },
    release: (...args) => entry.slots.release(...args),
    releaseOwner: value => entry.slots.releaseOwner(value),
    get state() { return entry.slots.state; },
    close() {
      if (closed) return; closed = true; for (const value of leaseOwners) entry.slots.releaseOwner(value); entry.owners.delete(owner);
      if (!entry.owners.size) { entry.slots.close(); stores.delete(trans); }
    }
  });
}
