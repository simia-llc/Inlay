// Pure Inlay path and digest checks shared by hosted and offline acquisition.
export function safePath(name) {
  return typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name)
    && !name.split('/').some(part => !part || part === '.' || part === '..') && !name.includes('\\');
}
export async function sha256(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
}
