import { readZip } from '../runtime/src/providers/zip-reader.mjs';
import { safePath } from '../runtime/src/providers/package-integrity.mjs';

const invalid = message => { throw Object.assign(Error('Invalid ZIP: ' + message), { code: 'ZIP_INVALID' }); };
// This inspector classifies compatibility without broadening the copied reader.
// ZIP64 values must fit the browser's safe-integer representation. Unsupported
// formats still undergo the authoritative archive provider's full validation.
export function inspectZipProfile(bytes, { DecompressionStreamRef = globalThis.DecompressionStream } = {}) {
  if (!(bytes instanceof Uint8Array)) invalid('bytes are required');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), unsupported = new Set();
  const need = (p, n) => { if (!Number.isSafeInteger(p) || !Number.isSafeInteger(n) || p < 0 || n < 0 || p + n > bytes.length) invalid('truncated bounds'); };
  const u16 = p => { need(p, 2); return view.getUint16(p, true); }, u32 = p => { need(p, 4); return view.getUint32(p, true); };
  const u64 = p => {
    need(p, 8);
    const value = view.getBigUint64(p, true);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) invalid('unrepresentable ZIP64 field');
    return Number(value);
  };
  const nameAt = (p, n) => {
    need(p, n);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(p, p + n));
    } catch {
      invalid('filename encoding');
    }
  };
  function extras(p, n) {
    need(p, n);
    const end = p + n, result = new Map();
    while (p < end) {
      if (p + 4 > end) invalid('extra field framing');
      const id = u16(p), size = u16(p + 2);
      p += 4;
      if (p + size > end || result.has(id)) invalid('extra field bounds or duplicate');
      result.set(id, [p, size]);
      p += size;
    }
    return result;
  }
  if (bytes.length < 22) invalid('missing directory');
  let end = -1;
  // EOCD comments have an external unsigned 16-bit length.
  for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 65557); --p) if (u32(p) === 0x06054b50
    && p + 22 + u16(p + 20) === bytes.length) {
    end = p;
    break;
  }
  if (end < 0 || u16(end + 4) || u16(end + 6)) invalid('directory or multi-disk');
  let count = u16(end + 10), size = u32(end + 12), start = u32(end + 16), directoryEnd = end;
  if (end >= 20 && u32(end - 20) === 0x07064b50) {
    unsupported.add('zip64'); const locator = end - 20, z = u64(locator + 8);
    if (u32(locator + 4) || u32(locator + 16) !== 1 || u32(z) !== 0x06064b50 || u64(z + 4) < 44 || z + 12 + u64(
      z + 4
    ) !== locator || u32(z + 16) || u32(z + 20))
      invalid('ZIP64 directory');
    count = u64(z + 32); if (u64(z + 24) !== count) invalid('ZIP64 count'); size = u64(z + 40); start = u64(z + 48); directoryEnd = z;
  } else if (u16(end + 8) !== count || size === 0xffffffff || start === 0xffffffff) invalid('directory count or missing ZIP64 record');
  if (!count || start + size !== directoryEnd) invalid('directory bounds');
  need(start, size); const names = new Map(), ranges = []; let p = start, deflate = false;
  for (let i = 0; i < count; i++) {
    need(p, 46); if (u32(p) !== 0x02014b50) invalid('central signature');
    const flags = u16(p + 8), method = u16(p + 10), crc = u32(p + 16), nl = u16(p + 28), el = u16(p + 30),
      cl = u16(p + 32), disk = u16(p + 34), mode = u32(p + 38) >>> 16;
    if (disk || flags & 0x2041 || (mode & 0xf000) && ![0x4000, 0x8000].includes(mode & 0xf000)) invalid('encryption, disk or forbidden kind');
    if (flags & ~0x080e) invalid('unknown flags');
    if (flags & 8) unsupported.add('data-descriptor'); if (flags & 6) unsupported.add('compression-options');
    if (![0, 8].includes(method)) unsupported.add('compression-method'); if (method === 8) deflate = true;
    need(p + 46, nl + el + cl); const name = nameAt(p + 46, nl), directory = name.endsWith('/'), path = directory ? name.slice(0, -1) : name;
    if (!safePath(path)) invalid('unsafe path');
    const normalized = path.normalize('NFC').toLowerCase();
    if (names.has(normalized)) invalid('duplicate or colliding path');
    names.set(normalized, directory);
    if (directory) unsupported.add('directories');
    const extra = extras(p + 46 + nl, el); if (el) unsupported.add('extra-fields');
    let compressed = u32(p + 20), expanded = u32(p + 24), local = u32(p + 42);
    if ([compressed, expanded, local].includes(0xffffffff)) {
      unsupported.add('zip64'); const field = extra.get(1); if (!field) invalid('missing ZIP64 extra'); let at = field[0], finish = at + field[1];
      const next = () => { if (at + 8 > finish) invalid('ZIP64 extra length'); const value = u64(at); at += 8; return value; };
      if (expanded === 0xffffffff) expanded = next(); if (compressed === 0xffffffff) compressed = next(); if (local === 0xffffffff) local = next();
    }
    need(local, 30); if (u32(local) !== 0x04034b50 || u16(local + 6) !== flags || u16(local + 8) !== method) invalid('local/central mismatch');
    const ln = u16(local + 26), le = u16(local + 28); need(local + 30, ln + le);
    if (nameAt(local + 30, ln) !== name) invalid('local filename mismatch');
    const localExtra = extras(local + 30 + ln, le);
    if (le) unsupported.add('extra-fields');
    if (localExtra.has(1) || extra.has(1)) unsupported.add('zip64');
    let lc = u32(local + 18), lx = u32(local + 22);
    if (lc === 0xffffffff || lx === 0xffffffff) {
      const field = localExtra.get(1);
      if (!field || field[1] < (lc === 0xffffffff && lx === 0xffffffff ? 16 : 8)) invalid('local ZIP64 extra');
      let at = field[0];
      if (lx === 0xffffffff) {
        lx = u64(at);
        at += 8;
      }
      if (lc === 0xffffffff) lc = u64(at);
    }
    if (!(flags & 8)) {
      if (u32(local + 14) !== crc || lc !== compressed || lx !== expanded) invalid('local length or CRC mismatch');
    } else {
      if (u32(local + 14) !== 0 && u32(local + 14) !== crc || ![0, compressed].includes(lc) || ![0, expanded].includes(lx))
        invalid('descriptor local facts differ');
    }
    const offset = local + 30 + ln + le; let finish = offset + compressed;
    if (method === 0 && compressed !== expanded || directory && expanded !== 0) invalid('entry size');
    if (flags & 8) {
      if (u32(finish) === 0x08074b50) finish += 4;
      if (u32(finish) !== crc) invalid('descriptor CRC'); finish += 4;
      const wide = u32(p + 20) === 0xffffffff || u32(p + 24) === 0xffffffff || u32(local + 18) === 0xffffffff || u32(local + 22) === 0xffffffff;
      if ((wide ? u64(finish) : u32(finish)) !== compressed || (wide ? u64(finish + 8) : u32(finish + 4)) !== expanded)
        invalid('descriptor lengths');
      finish += wide ? 16 : 8;
    }
    if (finish > start || ranges.some(([a, b]) => local < b && finish > a)) invalid('overlapping entry'); ranges.push([local, finish]);
    p += 46 + nl + el + cl;
  }
  if (p !== directoryEnd) invalid('directory length');
  for (const name of names.keys()) {
    const parts = name.split('/');
    for (let i = 1; i < parts.length; i++)
      if (names.get(parts.slice(0, i).join('/')) === false) invalid('file/directory collision');
  }
  if (deflate) {
    try {
      if (typeof DecompressionStreamRef !== 'function') throw Error();
      new DecompressionStreamRef('deflate-raw');
    } catch {
      unsupported.add('browser-deflate-raw');
    }
  }
  return { status: unsupported.size ? 'unsupported' : 'supported', reasons: [...unsupported], entries: count, deflate };
}

export async function extractProfiledZip(bytes, { signal, ...options } = {}) {
  signal?.throwIfAborted(); const profile = inspectZipProfile(bytes, options);
  if (profile.status === 'unsupported') return { profile };
  try { const files = await readZip(bytes, undefined, signal); signal?.throwIfAborted(); return { profile, files }; }
  catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (error instanceof RangeError && /alloc|memory|array buffer|invalid typed array length/i.test(error.message))
      throw Object.assign(error, { code: 'ZIP_RESOURCE_UNAVAILABLE' });
    throw Object.assign(error, { code: 'ZIP_INVALID' });
  }
}
