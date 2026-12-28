import { copyJSON } from './native-document-state.mjs';
// IndexedDB owns serialization across documents. Request success is not a
// durability acknowledgement: only the transaction's complete event is one.
export function openOwnerStore({ indexedDB = globalThis.indexedDB, keyRange = globalThis.IDBKeyRange, name = 'inlay-host-services-v1', partition }) {
  if (!indexedDB || !keyRange) return Promise.reject(Object.assign(Error('Browser persistence unavailable'), { code: 'STORAGE_UNAVAILABLE' }));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('records')) request.result.createObjectStore('records'); };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Object.assign(Error('Browser storage upgrade is blocked'), { code: 'STORAGE_BLOCKED' }));
    let settled = false;
    request.onsuccess = () => {
      const db = request.result; let closed = false;
      const transaction = (mode, work) => new Promise((done, fail) => {
        if (closed) { fail(Object.assign(Error('Store is closed'), { code: 'HOST_CLOSED' })); return; }
        let tx, result, failure;
        try {
          tx = db.transaction('records', mode);
          tx.oncomplete = () => done(copyJSON(result));
          tx.onabort = () => fail(failure ?? tx.error ?? Object.assign(Error('Browser transaction aborted'), { code: 'STORAGE_ABORTED' }));
          tx.onerror = () => { /* onabort is the authoritative failed commit. */ };
          work(tx.objectStore('records'), value => { result = value; }, error => { failure = error; tx.abort(); });
        } catch (error) { if (tx) { failure = error; try { tx.abort(); } catch { fail(error); } } else fail(error); }
      });
      const store = Object.freeze({
        read: key => transaction('readonly', (store, result) => { const get = store.get([partition, key]); get.onsuccess = () => result(get.result ?? null); }),
        list: () => transaction('readonly', (store, result) => {
          const get = store.getAll(keyRange.bound([partition], [partition, []]));
          get.onsuccess = () => result(get.result);
        }),
        update: (key, change) => transaction('readwrite', (store, result, abort) => {
          const get = store.get([partition, key]);
          get.onsuccess = () => {
            try {
              const next = change(copyJSON(get.result ?? null));
              if (next?.then) throw TypeError('Storage transaction transforms must be synchronous');
              const value = copyJSON(next); store.put(value, [partition, key]); result(value);
            } catch (error) { abort(error); }
          };
        }),
        close() { if (!closed) { closed = true; db.close(); } }
      });
      db.onversionchange = () => store.close();
      if (settled) store.close(); else { settled = true; resolve(store); }
    };
    const fail = request.onerror; request.onerror = event => { settled = true; fail(event); };
    const blocked = request.onblocked; request.onblocked = event => { settled = true; blocked(event); };
  });
}

export function persistenceIdentity(owner, scope, namespace) {
  if (scope === 'instance') return JSON.stringify([scope, owner.instanceId, owner.generation, namespace]);
  if (!owner.environmentKey || !owner.user || !owner.appId || scope.includes('company') && !owner.company)
    throw Object.assign(Error('Authenticated persistence identity is unavailable'), { code: 'IDENTITY_UNAVAILABLE' });
  return JSON.stringify([scope, owner.environmentKey, owner.user, ...(scope.includes('company') ? [owner.company] : []), owner.appId, namespace]);
}
