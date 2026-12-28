import { downloadChunkBytes, DEFAULT_FERRY_CHUNK_BYTES } from './transport-policy.mjs';
export function createTransportPreferences({ instanceId, generation, hostDefault = DEFAULT_FERRY_CHUNK_BYTES } = {}) {
  downloadChunkBytes(hostDefault);
  let preference, closed = false;
  const assertOpen = () => { if (closed) throw Error('Transport preference owner is closed'); };
  const get = () => {
    assertOpen();
    return {
      requestedChunkBytes: preference ?? null,
      hostDefault,
      scope: { instanceId, generation: typeof generation === 'function' ? generation() : generation },
      effectiveChunkBytes: null
    };
  };
  return Object.freeze({ get, configure(value) {
    assertOpen();
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key =>
      key !== 'requestedChunkBytes'))
      throw Error('Invalid transport preference');
    const next = downloadChunkBytes(value.requestedChunkBytes);
    if (value.requestedChunkBytes === undefined) throw Error('requestedChunkBytes is required');
    preference = next; return get();
  }, select(explicit) {
    assertOpen();
    return downloadChunkBytes(explicit ?? preference ?? hostDefault);
  }, close() {
    closed = true;
    preference = undefined;
  }
  });
}

export function withFerryPreferences(ferry, preference) {
  const fill = options => preference() == null || options?.requestedChunkBytes !== undefined ? options : { ...options, requestedChunkBytes: preference() };
  // Do not enumerate the SDK: it is independently acquired at runtime, and future
  // installed capabilities must remain visible without rebuilding this wrapper.
  const transfers = Object.freeze({ upload: options => ferry.upload(fill(options)), download: options => ferry.download(fill(options)) });
  return new Proxy(Object.create(null), { get: (_target, name) => Object.hasOwn(transfers, name) ? transfers[name] : ferry[name] });
}
