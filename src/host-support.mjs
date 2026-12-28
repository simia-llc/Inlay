import { copyJSON } from './native-document-state.mjs';
const secretKey = /password|passwd|secret|token|authorization|cookie|credential|api.?key/i;
function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).filter(([key]) => !secretKey.test(key)).map(([key,item]) =>
      [key,redact(item)]));
  if (typeof value !== 'string') return value;
  return value.replace(/\bBearer\s+[^\s]+/gi, 'Bearer [redacted]').replace(/https?:\/\/[^\s]+/g, source => {
    try {
      const url = new URL(source);
      url.username = '';
      url.password = '';
      url.search = '';
      url.hash = '';
      return url.href;
    } catch {
      return '[redacted URL]';
    }
  });
}
function freeze(value) { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
export function createHostSupport({ owner, lifecycle, readFramework }) {
  const sections = new Map();
  const snapshot = () => {
    const result = { contract: 'inlay/support/1', observedAt: new Date().toISOString(), owner: { instanceId: owner.instanceId, generation: owner.generation },
      app: { appId: owner.appId, revision: owner.revision },
        lifecycle: { phase: lifecycle.api.state().phase, pendingCleanup: lifecycle.api.state().pendingCleanup,
        cleanupFailures: lifecycle.api.state().cleanupFailures.map(item => ({ code: item.code })) }, framework: { state: 'unavailable' }, sections: {} };
    try {
      const value = readFramework();
      result.framework = {
        state: 'observed',
        resourceOwners: copyJSON(value.resourceOwners ?? {}),
        requests: Number.isSafeInteger(value.requests) && value.requests >= 0 ? value.requests : null,
        container: value.container ? {
          kind: value.container.kind,
          capabilities: Object.fromEntries(Object.entries(value.container.capabilities ?? {}).filter(([, supported]) =>
            typeof supported === 'boolean'))
        } : { kind: 'unavailable' },
        backend: value.backend === 'reload-required' ? 'reload-required' : 'current',
      providers: (value.providers ?? []).map(provider => Object.fromEntries([
        'alias','state','source','artifactDigest','profile','version','code','fallbackCode','pendingCleanup'
      ].filter(key=>provider[key]!==undefined).map(key=>[key,provider[key]]))) };
      }
    catch { result.framework = { state: 'partial', code: 'COLLECTOR_FAILED' }; }
    for (const [id, section] of sections) if (!section.extra) {
      try {
        const source = section.collect(), fields = {};
        if (source?.then) { Promise.resolve(source).catch(() => {}); result.sections[id] = { state: 'partial', code: 'ASYNC_METADATA_UNSUPPORTED' }; continue; }
        for (const [key, declaration] of Object.entries(section.fields)) {
          if (secretKey.test(key)) continue;
          const value = source[key];
          if (declaration === 'count' && Number.isSafeInteger(value) && value >= 0
            || declaration === 'boolean' && typeof value === 'boolean'
            || Array.isArray(declaration) && declaration.includes(value))
            fields[key] = value;
        }
        result.sections[id] = { state: 'observed', fields };
      } catch { result.sections[id] = { state: 'partial', code: 'COLLECTOR_FAILED' }; }
    }
    return freeze(copyJSON(result));
  };
  return Object.freeze({ snapshot,
    register({ id, description, fields, collect, extra = false }) {
      lifecycle.api.signal.throwIfAborted();
      if (!id || sections.has(id) || typeof collect !== 'function' || !extra && !fields)
        throw TypeError('A unique support section and declared fields are required');
      if (!extra
        && Object.values(fields).some(value => !['count','boolean'].includes(value)
          && !(Array.isArray(value) && value.every(item => typeof item === 'string'))))
        throw TypeError('Default metadata supports counts, booleans and declared enum values');
      const section = { description: String(description ?? id), fields: fields && copyJSON(fields), collect, extra };
      sections.set(id, section);
      return () => { if (sections.get(id) === section) sections.delete(id); };
    },
    extras: () => [...sections].filter(([,section]) => section.extra).map(([id,section]) => ({ id, description: section.description, selected: false })),
    prepareExport({ include = [], signal } = {}) {
      lifecycle.api.signal.throwIfAborted();
      const selected = [...new Set(include)];
      for (const id of selected) if (!sections.get(id)?.extra) throw TypeError('Unknown optional support section');
      const report = copyJSON(snapshot()), pending = [], listeners = new Set();
      const controller = new AbortController(), cancel = () => controller.abort();
      lifecycle.api.signal.addEventListener('abort', cancel, { once: true }); signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) cancel();
      const read = () => freeze(copyJSON(report));
      const notify = () => { for (const listener of listeners) { try { listener(read()); } catch {} } };
      const abortPromise = new Promise(resolve => {
        if (controller.signal.aborted) resolve();
        else controller.signal.addEventListener('abort', resolve, { once: true });
      });
      for (const id of selected) {
        const section = sections.get(id); if (!section?.extra) throw TypeError('Unknown optional support section');
        report.sections[id] = { state: 'pending' };
        const work = Promise.race([
          Promise.resolve().then(() => {
            controller.signal.throwIfAborted();
            return section.collect({ signal: controller.signal });
          }),
          abortPromise
        ]).then(value => {
          report.sections[id] = controller.signal.aborted ? { state: 'cancelled' } : { state: 'observed', content: redact(copyJSON(value)) };
        }).catch(() => { report.sections[id] = { state: 'partial', code: 'COLLECTOR_FAILED' }; }).finally(notify);
        pending.push(work);
      }
      const completion = Promise.all(pending).finally(() => {
        lifecycle.api.signal.removeEventListener('abort', cancel);
        signal?.removeEventListener('abort', cancel);
      });
      return Object.freeze({
        read, cancel, completion, subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        }, json: () => JSON.stringify(read(), null, 2)
      });
    }
  });
}
