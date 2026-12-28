export const PROTOCOL = 'application-host';
export const VERSION = 1;

export const KINDS = new Set([
  'hello', 'welcome', 'ready', 'request', 'response', 'event', 'disconnect', 'cancel'
]);

export const ERROR_CODES = Object.freeze({
  UNSUPPORTED: 'UNSUPPORTED',
  NOT_CONNECTED: 'NOT_CONNECTED',
  TIMEOUT: 'TIMEOUT',
  CANCELLED: 'CANCELLED',
  BUSY: 'BUSY',
  INVALID_REQUEST: 'INVALID_REQUEST',
  ACCESS_DENIED: 'ACCESS_DENIED',
  PACKAGE_NOT_AVAILABLE: 'PACKAGE_NOT_AVAILABLE',
  PACKAGE_INCOMPATIBLE: 'PACKAGE_INCOMPATIBLE',
  INVALID_PACKAGE_DECLARATION: 'INVALID_PACKAGE_DECLARATION',
  PACKAGE_INTEGRITY_FAILURE: 'PACKAGE_INTEGRITY_FAILURE',
  PACKAGE_DEPENDENCY_CONFLICT: 'PACKAGE_DEPENDENCY_CONFLICT',
  RESOURCE_MISSING: 'RESOURCE_MISSING',
  RESOURCE_DISABLED: 'RESOURCE_DISABLED',
  RESOURCE_RECOVERY_REQUIRED: 'RESOURCE_RECOVERY_REQUIRED',
  RESOURCE_TRANSPORT_UNAVAILABLE: 'RESOURCE_TRANSPORT_UNAVAILABLE',
  CONTEXT_CHANGED: 'CONTEXT_CHANGED',
  HOST_CLOSED: 'HOST_CLOSED',
  NATIVE_ERROR: 'NATIVE_ERROR',
  NATIVE_OBJECT_UNAVAILABLE: 'NATIVE_OBJECT_UNAVAILABLE',
  NATIVE_MEMBER_UNAVAILABLE: 'NATIVE_MEMBER_UNAVAILABLE',
  FUNCTION_HTTP_ERROR: 'FUNCTION_HTTP_ERROR',
  FUNCTION_CALL_FAILED: 'FUNCTION_CALL_FAILED',
  FUNCTION_NO_RESPONSE: 'FUNCTION_NO_RESPONSE',
  FUNCTION_ROUTE_UNSUPPORTED: 'FUNCTION_ROUTE_UNSUPPORTED',
  BACKEND_RELOAD_REQUIRED: 'BACKEND_RELOAD_REQUIRED',
  INVALID_HTTP_REQUEST: 'INVALID_HTTP_REQUEST',
  INVALID_PACKAGE_DELIVERY: 'INVALID_PACKAGE_DELIVERY',
  UNSUPPORTED_PACKAGE_DELIVERY: 'UNSUPPORTED_PACKAGE_DELIVERY',
  NATIVE_HTTP_UNSUPPORTED: 'NATIVE_HTTP_UNSUPPORTED',
  NATIVE_HTTP_RESPONSE_MISSING: 'NATIVE_HTTP_RESPONSE_MISSING',
  HTTP_RESPONSE_TRANSFER_FAILED: 'HTTP_RESPONSE_TRANSFER_FAILED',
  HTTP_TRANSPORT_FAILED: 'HTTP_TRANSPORT_FAILED',
  INVALID_RESULT_TRANSFER: 'INVALID_RESULT_TRANSFER',
  RESULT_TRANSFER_FAILED: 'RESULT_TRANSFER_FAILED',
  OUTCOME_UNKNOWN: 'OUTCOME_UNKNOWN',
  STALE_CONNECTION: 'STALE_CONNECTION',
  INVALID_ENVELOPE: 'INVALID_ENVELOPE',
  // app.launch (inlay.open) refusals the SDK documents: bad parameters, and a destination that cannot carry them.
  INVALID_CONFIGURATION: 'INVALID_CONFIGURATION',
  UNSUPPORTED_PRESENTATION: 'UNSUPPORTED_PRESENTATION'
});

export function structuredError(code, message, details = undefined) {
  const error = { code, message: String(message || code) };
  if (details !== undefined) error.details = details;
  return error;
}

export function makeEnvelope(kind, fields = {}) {
  if (!KINDS.has(kind)) throw new TypeError(`Unknown envelope kind: ${kind}`);
  return { protocol: PROTOCOL, version: VERSION, kind, ...fields };
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function validPayload(value, maxBytes, binary = false) {
  if (value === undefined) return true;
  try {
    if (binary && value?.encoding === 'uint8array') {
      if (!value.entries || typeof value.entries !== 'object' || Array.isArray(value.entries) || Object.values(value.entries).some(bytes => !(bytes instanceof Uint8Array))) return false;
      const bytes = Object.values(value.entries).reduce((sum, bytes) => sum + bytes.byteLength, 0);
      const metadata = new TextEncoder().encode(JSON.stringify({ ...value, entries: Object.keys(value.entries) })).byteLength;
      return Number.isSafeInteger(bytes + metadata) && (maxBytes === null || bytes + metadata <= maxBytes);
    }
    const json = JSON.stringify(value);
    const bytes = typeof TextEncoder === 'function'
      ? new TextEncoder().encode(json).byteLength
      : (typeof Buffer !== 'undefined' ? Buffer.byteLength(json, 'utf8') : json.length);
    return maxBytes === null || bytes <= maxBytes;
  } catch {
    return false;
  }
}

export function validateEnvelope(message, {
  instanceId,
  generation,
  maxBytes = null,
  allowOtherInstance = false
} = {}) {
  const errors = [];
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return { ok: false, errors: ['message must be an object'] };
  }
  if (message.protocol !== PROTOCOL) errors.push('protocol mismatch');
  if (message.version !== VERSION) errors.push('version mismatch');
  if (!KINDS.has(message.kind)) errors.push('unknown kind');
  if (!isNonEmptyString(message.instanceId)) errors.push('instanceId is required');
  if (!isNonEmptyString(message.generation)) errors.push('generation is required');
  if (!allowOtherInstance && instanceId && message.instanceId !== instanceId) {
    errors.push('instance mismatch');
  }
  if (generation && message.generation !== generation) errors.push('generation mismatch');
  if (!validPayload(message.payload, maxBytes, message.kind === 'response')) errors.push('payload exceeds limit or is not serializable');

  if (message.kind === 'request') {
    if (!isNonEmptyString(message.id)) errors.push('request id is required');
    if (!isNonEmptyString(message.operation)) errors.push('request operation is required');
  }
  if (message.kind === 'response' && !isNonEmptyString(message.replyTo)) {
    errors.push('response replyTo is required');
  }
  if (message.kind === 'cancel' && !isNonEmptyString(message.replyTo)) errors.push('cancel replyTo is required');
  if (message.kind === 'event' && !isNonEmptyString(message.event)) {
    errors.push('event name is required');
  }
  if (message.kind === 'disconnect' && message.error && typeof message.error !== 'object') {
    errors.push('disconnect error must be structured');
  }
  return { ok: errors.length === 0, errors };
}
