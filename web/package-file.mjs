// The browser-side check of a chosen application file, before anything is sent to the server.
// A ZIP archive always ends with an end-of-central-directory record (signature "PK\x05\x06", 22 bytes),
// followed only by an archive comment of at most 65,535 bytes (PKWARE APPNOTE.TXT, section 4.3.16;
// ZIP64 archives keep this record too). So the record lies within the last 22 + 65,535 bytes, and only
// that tail is read.
export const ZIP_TAIL_BYTES = 22 + 65535;
export const NOT_A_ZIP = 'This is not an application ZIP. Choose the app\'s .zip file.';

export async function looksLikeZip(blob) {
  if (!blob || blob.size < 22) return false;
  const tail = new Uint8Array(await blob.slice(Math.max(0, blob.size - ZIP_TAIL_BYTES)).arrayBuffer());
  for (let at = tail.length - 22; at >= 0; at--) {
    if (tail[at] === 0x50 && tail[at + 1] === 0x4b && tail[at + 2] === 0x05 && tail[at + 3] === 0x06) return true;
  }
  return false;
}

// "inlay-reference-1.4.22.zip · 1.2 MB": the whole name, which the browser's own file field shortens.
export function chosenFileText(file) {
  if (!file) return '';
  const size = file.size < 1048576 ? `${(file.size / 1024).toFixed(1)} KB` : `${(file.size / 1048576).toFixed(1)} MB`;
  return `${file.name} · ${size}`;
}
