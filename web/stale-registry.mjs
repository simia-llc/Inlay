// The server refuses a change made against an older view of the app list ("Registry changed. Refresh first." and
// its variants), because something else changed the list since this page last read it: another tab, another
// administrator, or a tool. Nothing was changed. Applications then reads the list again and says so.
export const STALE_REGISTRY_TEXT =
  'Something else changed the app list while this page was open, so nothing was done. The list is up to date now: check it and try again.';

export function isStaleRegistry(error) {
  return typeof error?.message === 'string' && /^Registry changed\b/.test(error.message);
}
