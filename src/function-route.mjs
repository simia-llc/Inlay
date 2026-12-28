export function functionRoute(value = 'published') {
  if (!['published', 'staging'].includes(value)) throw Object.assign(Error('Function route must be published or staging'), { code: 'INVALID_FUNCTION_ROUTE' });
  return value;
}

// Identities are individual URL segments. Reject routing syntax, without an
// invented ASCII naming restriction. A literal percent is encoded once.
export function identitySegment(value) {
  if (typeof value !== 'string' || !value || value === '.' || value === '..' || /[\\/\u0000-\u001f\u007f?#:]/.test(value) || /%(?:2e|2f|5c|00)/i.test(value))
    throw Object.assign(Error('Invalid Function route identity'), { code: 'INVALID_FUNCTION_ROUTE' });
  return encodeURIComponent(value);
}

export function applicationBase(value) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('Invalid native server application base');
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}

export function buildFunctionRoute({ base, company, library, function: functionId, route }) {
  const selection = functionRoute(route);
  return new URL(`api/v2/efx/${selection === 'staging' ? 'staging/' : ''}${identitySegment(company)}/${identitySegment(library)}/${identitySegment(functionId)}`, applicationBase(base)).href;
}
