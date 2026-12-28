import { sha256 } from '../runtime/src/providers/package-integrity.mjs';

const failure = (code, message, cause) => Object.assign(Error(message, cause ? { cause } : undefined), { code });

// The source and digest arrive together from the authenticated installed library.
// The digest checks that response's integrity; it is never a consumer version pin.
export async function readInstalledFerryClient(invoke, { signal, evaluate = source => new Function('"use strict"; return (' + source + '\n);')() } = {}) {
  const result = await invoke({ library: 'FerryClient', function: 'Get', parameters: {} }, signal);
  let descriptor;
  try { descriptor = JSON.parse(result?.oDescriptor); }
  catch (error) { throw failure('FERRY_CLIENT_DESCRIPTOR', 'Installed Ferry client returned an invalid descriptor', error); }
  if (descriptor?.contract !== 'ferry/browser-client/1')
    throw failure('FERRY_CLIENT_CONTRACT', 'Installed Ferry client does not support ferry/browser-client/1');
  const source = result?.oSource;
  if (typeof source !== 'string' || !Number.isSafeInteger(descriptor.bytes) || descriptor.bytes < 1 ||
      !/^[a-f0-9]{64}$/.test(descriptor.sha256 ?? '') || !Array.isArray(descriptor.exports) ||
      !['createFerry', 'createEpicorCall', 'createBlobSource'].every(name => descriptor.exports.includes(name)))
    throw failure('FERRY_CLIENT_DESCRIPTOR', 'Installed Ferry client lacks the required factories or content facts');
  const bytes = new TextEncoder().encode(source);
  if (bytes.length !== descriptor.bytes || await sha256(bytes) !== descriptor.sha256)
    throw failure('FERRY_CLIENT_INTEGRITY', 'Installed Ferry client source does not match its descriptor');
  signal?.throwIfAborted();
  let factories;
  try { factories = evaluate(source); }
  catch (error) { throw failure('FERRY_CLIENT_INITIALIZATION', 'Installed Ferry client could not initialize under this browser policy', error); }
  if (!['createFerry', 'createEpicorCall', 'createBlobSource'].every(name => typeof factories?.[name] === 'function'))
    throw failure('FERRY_CLIENT_CONTRACT', 'Installed Ferry client factory exports do not match the descriptor');
  return { factories, descriptor: Object.freeze({ ...descriptor, exports: Object.freeze([...descriptor.exports]) }) };
}

// Acquisition belongs to one authenticated host/app lifetime. A newly opened
// lifetime reads the installed client again; no origin-wide or persistent cache.
export function createInstalledFerryClient({ invoke, whenReady = async () => {}, read = readInstalledFerryClient }) {
  let pending, installed, closed = false;
  const lifetime = new AbortController();
  const assertOpen = () => { if (closed) throw failure('HOST_CLOSED', 'Ferry client owner is closed'); };
  const guardedInvoke = async (request, signal) => { assertOpen(); return invoke(request, signal); };
  const ready = () => {
    assertOpen();
    return pending ??= (async () => {
      await whenReady(); assertOpen();
      const { factories, descriptor } = await read(guardedInvoke, { signal: lifetime.signal });
      assertOpen();
      const call = factories.createEpicorCall({ invoke: guardedInvoke });
      const ferry = factories.createFerry({ call });
      installed = { factories, descriptor, call, ferry };
      return installed;
    })();
  };
  const find = (sdk, path) => {
    let value = sdk, owner;
    for (const key of path) { owner = value; value = value?.[key]; }
    return { value, owner };
  };
  const deferred = path => new Proxy(() => {}, {
    get(_target, key) {
      if (key === 'then') return undefined;
      if (typeof key === 'symbol') return undefined;
      assertOpen();
      if (installed) {
        const { value, owner } = find(installed.ferry, [...path, key]);
        return typeof value === 'function' ? (...args) => { assertOpen(); return value.apply(owner, args); } : value;
      }
      return deferred([...path, key]);
    },
    apply(_target, _receiver, args) {
      const result = ready().then(({ ferry }) => {
        assertOpen(); const { value, owner } = find(ferry, path);
        if (typeof value !== 'function') throw failure('FERRY_CLIENT_CAPABILITY', 'Installed Ferry client does not provide ' + path.join('.'));
        return value.apply(owner, args);
      });
      // Preserve for-await calls issued before acquisition finishes. Once ready,
      // callers receive the installed SDK's actual methods and result objects.
      result[Symbol.asyncIterator] = async function* () { yield* await result; };
      return result;
    }
  });
  return Object.freeze({
    ferry: deferred([]), ready,
    call: async (...args) => { const client = await ready(); assertOpen(); return client.call(...args); },
    blobSource: async (blob, options) => (await ready()).factories.createBlobSource(blob, options),
    info: () => installed?.descriptor ?? null,
    close() { if (closed) return; closed = true; lifetime.abort(failure('HOST_CLOSED', 'Ferry client owner is closed')); installed = undefined; }
  });
}
