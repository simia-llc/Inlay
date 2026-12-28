// Interpret only error envelopes, never successful Function outputs.
export function nativeErrorBody(value) {
  if (typeof value !== 'string') return value;
  try { const parsed = JSON.parse(value); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : value; }
  catch { return value; }
}
