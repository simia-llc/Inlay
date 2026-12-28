// The browser tab icon for a full-page Inlay app. An app declares its icon as a package file, manifest.inlay.icon (a relative path to an SVG,
// PNG or ICO). While the app's host is live, the page's icon links point at
// that file; when the host closes (route change, app switch, page hide), the
// icon links Kinetic had are put back exactly. No icon declared: nothing
// changes. Embedded regions keep their containing screen's icon.
const TYPES = { svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon' };

export function applyAppIcon({ files, documentRef, lifecycle }) {
  let path;
  try { path = files.readJSON('manifest.json')?.inlay?.icon; } catch { return false; }
  if (typeof path !== 'string' || !path) return false;
  const type = TYPES[path.split('.').pop()?.toLowerCase()];
  if (!type || !documentRef?.head) return false;
  let bytes;
  try { bytes = files.readBytes(path); } catch { return false; }
  const view = documentRef.defaultView ?? globalThis;
  const url = view.URL.createObjectURL(new view.Blob([bytes], { type }));
  const before = [...documentRef.head.querySelectorAll('link[rel~="icon"]')].map(link => ({
    link, href: link.getAttribute('href'), type: link.getAttribute('type')
  }));
  let added = null;
  if (before.length) for (const { link } of before) { link.setAttribute('href', url); link.setAttribute('type', type); }
  else { added = documentRef.createElement('link'); added.rel = 'icon'; added.type = type; added.href = url; documentRef.head.append(added); }
  lifecycle.defer(() => {
    for (const { link, href, type: oldType } of before) {
      if (href === null) link.removeAttribute('href'); else link.setAttribute('href', href);
      if (oldType === null) link.removeAttribute('type'); else link.setAttribute('type', oldType);
    }
    added?.remove();
    view.URL.revokeObjectURL(url);
  }, { label: 'app-icon' });
  return true;
}
