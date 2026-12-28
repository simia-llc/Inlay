const contract = 'inlay/native-document/1';
const invalid = message => Object.assign(Error(message), { code: 'INVALID_REQUEST' });
export function copyJSON(value) {
  const pending = [value], seen = new Set();
  while (pending.length) {
    const item = pending.pop();
    if (item === null || ['string','boolean'].includes(typeof item)) continue;
    if (typeof item === 'number' && Number.isFinite(item) && (!Number.isInteger(item) || Number.isSafeInteger(item))) continue;
    if (!item || typeof item !== 'object' || !Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype)
      throw invalid('Native document state requires finite JSON values; exact large integers must be strings');
    if (seen.has(item)) continue;
    seen.add(item);
    for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(item))) {
      if (!Object.hasOwn(descriptor, 'value')) throw invalid('Native document state cannot contain accessors');
      pending.push(descriptor.value);
    }
  }
  try { return JSON.parse(JSON.stringify(value)); }
  catch (error) { throw invalid('Native document state is not JSON-serializable: ' + error.message); }
}
export function createNativeDocumentState({ appId, revision, regionId, initial, apply = () => {} }) {
  const identity = { contract, appId, revision, regionId };
  if (initial && Object.entries(identity).some(([key, value]) => initial[key] !== value))
    throw Object.assign(Error('Saved native document identity differs from the resolved app/revision/region'), { code: 'PACKAGE_INCOMPATIBLE' });
  let record = { ...identity, state: copyJSON(initial ? initial.state : {}) };
  return Object.freeze({
    read: () => structuredClone(record),
    write(value) { const next = { ...identity, state: copyJSON(value) }; apply(next); record = next; return structuredClone(record); }
  });
}
