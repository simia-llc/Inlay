// Inlay refuses a package that names another Kinetic version (inlay.target). A package that names none cannot be
// checked; when it carries parts built for one Kinetic version (Function libraries, queries, reports, BPM
// directives), the upload message says so, so the administrator checks it is the right build.
const VERSION_SPECIFIC = ['backends', 'queries', 'reports', 'bpm'];

export const UNDECLARED_TARGET_TEXT =
  ' This package does not say which Kinetic version it was built for, so Inlay cannot check that: make sure it is the one built for this system.';

export function packageTargetNote(manifest) {
  const inlay = manifest?.inlay;
  if (!inlay || typeof inlay.target === 'string' && inlay.target) return '';
  return VERSION_SPECIFIC.some(key => Array.isArray(inlay[key]) && inlay[key].length > 0) ? UNDECLARED_TARGET_TEXT : '';
}
