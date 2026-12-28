const keyPattern = /^[A-Za-z][A-Za-z0-9_-]*$/;
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export function validateSeedData(value = {}) {
  if (!plain(value)) throw Error('Seed data must be an object of collections');
  for (const [name, rows] of Object.entries(value)) {
    if (!keyPattern.test(name) || !Array.isArray(rows)) throw Error('Invalid seed collection');
    const ids = new Set();
    for (const row of rows) {
      if (!plain(row) || typeof row.id !== 'string' || !keyPattern.test(row.id) || ids.has(row.id.toLowerCase()))
        throw Error('Invalid or duplicate seed record identity');
      ids.add(row.id.toLowerCase());
      for (const [key, v] of Object.entries(row))
        if (!keyPattern.test(key) || !['string','boolean','number'].includes(typeof v) || typeof v === 'number' && !Number.isFinite(v))
          throw Error('Seed records require finite scalar fields');
    }
  }
  return structuredClone(value);
}
