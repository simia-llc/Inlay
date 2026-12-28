// One date style across Applications: the browser's own medium date (for example "Nov 16, 2027" in
// English), with a short time for moments. Licence dates are calendar days (yyyy-mm-dd, UTC), so they
// are shown as that day whatever the browser's time zone. Pure functions.
export function dayText(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
  if (!match) return String(value ?? '');
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
}
export function dateTimeText(value) {
  const at = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(at)) return '';
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
