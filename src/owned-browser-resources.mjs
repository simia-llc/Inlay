// Host-owned registry survives an unresponsive child. Only the actual current
// same-origin iframe document can register resources for its exact generation.
export function createResourceRegistry() {
  const owners = new Map();
  const key = (instanceId, generation) => JSON.stringify([instanceId, generation]);
  const get = (source, instanceId, generation) => {
    const owner = owners.get(key(instanceId, generation));
    if (!owner || owner.closed || !owner.isCurrent(source)) throw Error('Browser resource owner is absent, stale or foreign');
    return owner;
  };
  return Object.freeze({
    open({ instanceId, generation, isCurrent }) {
      const id = key(instanceId, generation);
      if (owners.has(id)) throw Error('Browser resource owner already exists');
      const owner = { isCurrent, resources: new Map(), closed: false, errors: [] }; owners.set(id, owner);
      return Object.freeze({
        dispose() {
          if (owner.closed) return [...owner.errors]; owner.closed = true;
          const errors = [];
          for (const [token, release] of [...owner.resources]) {
            try {
              release();
              owner.resources.delete(token);
            } catch (error) {
              errors.push({ token, message: error.message });
            }
          }
          // Retain failed cleanup evidence; independent releases always continue.
          if (!errors.length) owners.delete(id);
          owner.errors = errors;
          return errors;
        }, stats: () => ({ instanceId, generation, closed: owner.closed, resources: owner.resources.size })
      });
    },
    register(source, instanceId, generation, release) {
      if (typeof release !== 'function') throw Error('Resource disposer is required');
      const owner = get(source, instanceId, generation);
      const token = crypto.randomUUID();
      owner.resources.set(token, release);
      return token;
    },
    release(source, instanceId, generation, token) {
      const owner = get(source, instanceId, generation);
      const release = owner.resources.get(token);
      if (!release) return false;
      release();
      owner.resources.delete(token);
      return true;
    },
    stats: () => [...owners.values()].map(owner => ({ closed: owner.closed, resources: owner.resources.size }))
  });
}

export function createPackageBrowserResources({
  files, sourceWindow = globalThis.window, registrar, instanceId, generation, supported, URLRef = globalThis.URL,
    BlobRef = globalThis.Blob, WorkerRef = globalThis.Worker
}) {
  const urls = new Map(), workers = new Set(), ownerTag = '#inlay-owner-' + crypto.randomUUID(); let closed = false;
  const assertOpen = feature => {
    if (closed || !supported(feature))
      throw Object.assign(Error('Host browser resource capability is unavailable'), { code: 'BROWSER_RESOURCE_UNSUPPORTED' });
  };
  const register = release => registrar.register(sourceWindow, instanceId, generation, release);
  function blobURL(path, mime = 'application/octet-stream') {
    assertOpen('blobUrls');
    if (!/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i.test(mime)) throw Error('Invalid MIME type');
    const bytes = files.readBytes(path), rawUrl = URLRef.createObjectURL(new BlobRef([bytes], { type: mime })), url = rawUrl + ownerTag;
    try { const token = register(() => { URLRef.revokeObjectURL(rawUrl); urls.delete(url); }); urls.set(url, token); return url; }
    catch (error) { URLRef.revokeObjectURL(rawUrl); throw error; }
  }
  function revokeBlobURL(url) {
    assertOpen('blobUrls');
    // The opaque owner fragment permits harmless repeated revocation without a
    // growing tombstone set. Foreign URLs never release a native resource.
    if (!urls.has(url) && typeof url === 'string' && url.endsWith(ownerTag)) return false;
    if (!urls.has(url)) throw Error('Blob URL is not owned by this app generation');
    return registrar.release(sourceWindow, instanceId, generation, urls.get(url));
  }
  function createWorker(path, options = {}) {
    assertOpen('workers');
    if (options.type !== undefined && !['classic', 'module'].includes(options.type)) throw Error('Unsupported standard Worker type');
    // No source rewriting, module graph bundling or package module resolver.
    const url = blobURL(path, 'text/javascript'); let worker;
    try { worker = new WorkerRef(url, options); }
    catch (error) { revokeBlobURL(url); throw error; }
    const original = worker.terminate.bind(worker); let ended = false, token;
    const terminate = () => {
      if (ended) return;
      original(); ended = true; workers.delete(worker);
      if (urls.has(url)) registrar.release(sourceWindow, instanceId, generation, urls.get(url));
    };
    try {
      token = register(terminate);
      Object.defineProperty(worker, 'terminate', {
        configurable: true,
        value: () => ended ? undefined : registrar.release(sourceWindow, instanceId, generation, token)
      });
      workers.add(worker); return worker;
    } catch (error) { if (token) registrar.release(sourceWindow, instanceId, generation, token); else terminate(); throw error; }
  }
  return Object.freeze({
    blobURL, revokeBlobURL, workers: Object.freeze({ create: createWorker }), close() {
      if (closed) return;
      for (const worker of [...workers]) worker.terminate();
      for (const url of [...urls.keys()]) revokeBlobURL(url);
      closed = true;
    }
  });
}
