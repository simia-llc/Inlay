// Window-local diagnostic capture. No history is retained after the last consumer stops.
const managerKey = Symbol.for('inlay.console-capture-managers.v1');
const managers = globalThis[managerKey] ??= new WeakMap();
const METHODS = ['debug', 'log', 'info', 'warn', 'error', 'group', 'groupCollapsed', 'groupEnd', 'table', 'clear'];
// Capture budgets are chosen explicitly by a consumer. Full detail is the default.
function snapshot(value, limits = {}, state = { truncated: false }) {
  const seen = new WeakSet(), pending = [];
  const convert = (input, depth) => {
    if (typeof input === 'string') {
      if (limits.stringCharacters !== undefined && input.length > limits.stringCharacters) {
        state.truncated = true;
        return input.slice(0, limits.stringCharacters) + '[truncated]';
      }
      return input;
    }
    if (input === null || typeof input === 'number' || typeof input === 'boolean') return input;
    if (typeof input === 'undefined') return '[undefined]';
    if (typeof input === 'bigint') return `[bigint: ${input.toString()}]`;
    if (typeof input === 'symbol' || typeof input === 'function') return `[${typeof input}]`;
    if (limits.depth !== undefined && depth >= limits.depth) { state.truncated = true; return '[depth limit]'; }
    if (seen.has(input)) return '[circular or shared reference]';
    seen.add(input);
    if (input instanceof (globalThis.Node ?? class {})) return '[DOM node]';
    const output = Array.isArray(input) ? [] : {};
    pending.push({ input, output, depth }); return output;
  };
  const result = convert(value, 0);
  while (pending.length) {
    const { input, output, depth } = pending.pop();
    let keys;
    try { keys = Object.getOwnPropertyNames(input); } catch { state.truncated = true; continue; }
    if (limits.objectKeys !== undefined && keys.length > limits.objectKeys) { state.truncated = true; keys = keys.slice(0, limits.objectKeys); }
    for (const key of keys) {
      if (Array.isArray(output) && key === 'length') continue;
      try {
        const descriptor = Object.getOwnPropertyDescriptor(input, key);
        Object.defineProperty(output, key, { enumerable: true, configurable: true, writable: true,
          value: descriptor && 'value' in descriptor ? convert(descriptor.value, depth + 1) : '[accessor]' });
      } catch { state.truncated = true; }
    }
  }
  return result;
}
function validateLimits(limits) {
  const allowed = ['stringCharacters', 'depth', 'objectKeys', 'recordBytes', 'queueBytes'];
  if (!limits || typeof limits !== 'object' || Array.isArray(limits)) throw Error('Capture limits must be an object');
  for (const [key,value] of Object.entries(limits))
    if (!allowed.includes(key) || !Number.isSafeInteger(value) || value < 1)
      throw Error('Capture budgets must be positive integers with recognized names');
  return { ...limits };
}
export function exportConsoleRecords(records) {
  return new Blob([JSON.stringify(records, null, 2)], { type: 'application/json' });
}

export function createConsoleCapture(windowRef = globalThis.window) {
  if (managers.has(windowRef)) return managers.get(windowRef);
  const consoleRef = windowRef.console;
  const consumers = new Map(), originals = new Map(), wrappers = new Map();
  let timer, sequence = 0, depth = 0, active = false, flushing = false, installation = 0;
  const deliver = () => {
    timer = undefined;
    if (!active || flushing) return;
    flushing = true;
    for (const consumer of consumers.values()) {
      const batch = { records: consumer.queue.splice(0), dropped: consumer.dropped };
      consumer.bytes = 0; consumer.dropped = 0;
      if (!batch.records.length && !batch.dropped) continue;
      try { consumer.onRecords(batch); }
      catch (error) { try { consumer.onFailure?.(Error(error?.message ?? 'Capture delivery failed')); } catch { } }
    }
    flushing = false;
  };
  const record = (origin, method, args) => {
    if (!active || flushing) return;
    const seq = ++sequence;
    for (const consumer of consumers.values()) {
      try {
        const state = { truncated: false };
        const content = args.map(arg => snapshot(arg, consumer.limits, state));
        const output = { sequence: seq, timestamp: new Date().toISOString(), origin, method, args: content,
          groupDepth: depth, truncated: state.truncated };
        let size = new TextEncoder().encode(JSON.stringify(output)).length;
        if (consumer.limits.recordBytes !== undefined && size > consumer.limits.recordBytes) {
          output.args = ['[record exceeded explicitly configured capture budget]']; output.truncated = true;
          size = new TextEncoder().encode(JSON.stringify(output)).length;
        }
        if (consumer.limits.queueBytes !== undefined && consumer.bytes + size > consumer.limits.queueBytes) { consumer.dropped++; continue; }
        consumer.queue.push(output); consumer.bytes += size;
      } catch { consumer.dropped++; }
    }
    if (method === 'group' || method === 'groupCollapsed') depth++;
    if (method === 'groupEnd') depth = Math.max(0, depth - 1);
    if (!timer) timer = windowRef.setTimeout(deliver, 0);
  };
  const onError = event => record('window-error', 'error', [event.message ?? 'Window error']);
  const onRejection = event => record('unhandled-rejection', 'error', [event.reason]);
  const install = () => {
    active = true;
    const generation = ++installation;
    for (const method of METHODS) {
      const original = consoleRef[method];
      if (typeof original !== 'function') continue;
      originals.set(method, original);
      const wrapper = function (...args) {
        // A retained wrapper becomes a plain delegate after detachment.
        if (active && generation === installation) record('console', method, args);
        return Reflect.apply(original, consoleRef, args);
      };
      try { consoleRef[method] = wrapper; if (consoleRef[method] === wrapper) wrappers.set(method, wrapper); } catch { /* immutable console method */ }
    }
    windowRef.addEventListener?.('error', onError);
    windowRef.addEventListener?.('unhandledrejection', onRejection);
  };
  const uninstall = () => {
    active = false;
    windowRef.clearTimeout(timer); timer = undefined;
    windowRef.removeEventListener?.('error', onError);
    windowRef.removeEventListener?.('unhandledrejection', onRejection);
    for (const [method, wrapper] of wrappers) if (consoleRef[method] === wrapper) consoleRef[method] = originals.get(method);
    wrappers.clear(); originals.clear(); depth = 0;
  };
  const manager = Object.freeze({
    start(onRecords, onFailure, limits = {}) {
      limits = validateLimits(limits);
      if (typeof onRecords !== 'function') throw Error('onRecords is required');
      if (!consumers.size) install();
      const id = crypto.randomUUID(); consumers.set(id, { onRecords, onFailure, limits, queue: [], bytes: 0, dropped: 0 });
      let stopped = false;
      return Object.freeze({ attachedAt: new Date().toISOString(), stop() {
        if (stopped) return; stopped = true; deliver(); consumers.delete(id);
        if (!consumers.size) uninstall();
      } });
    },
    get consumerCount() { return consumers.size; }
  });
  managers.set(windowRef, manager);
  return manager;
}
