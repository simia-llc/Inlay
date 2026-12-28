// Packaged scripts execute in the host realm. Keep ECMAScript values in that
// realm for the existing SDK, while DOM interfaces must match the editor DOM.
// This is compatibility scope, not a security sandbox or a separate JS realm.
const ECMASCRIPT = new Set(['Object','Function','Array','Number','Boolean','String','Symbol','BigInt','Date','RegExp',
  'Error','AggregateError','EvalError','RangeError','ReferenceError','SyntaxError','TypeError','URIError',
  'Promise','Proxy','Reflect','Map','Set','WeakMap','WeakSet','WeakRef','FinalizationRegistry','ArrayBuffer',
  'SharedArrayBuffer','DataView','Atomics','JSON','Math','Intl','Iterator','Temporal','WebAssembly']);

export function nativeAppGlobals(windowRef, hostRef = globalThis) {
  const names = new Set([...Object.getOwnPropertyNames(hostRef), ...Object.getOwnPropertyNames(windowRef)]);
  const values = Object.create(null);
  for (const name of names) {
    if (!/^[A-Z][A-Za-z0-9_$]*$/.test(name)) continue;
    let frame, host;
    // Window accessors can throw because of browser policy. One unavailable
    // interface must not prevent an otherwise valid app from opening.
    try { frame = windowRef[name]; } catch { continue; }
    try { host = hostRef[name]; } catch { /* An absent host built-in stays absent. */ }
    const typedArray = /Array$/.test(name) && (typeof host?.BYTES_PER_ELEMENT === 'number' || typeof frame?.BYTES_PER_ELEMENT === 'number');
    if (ECMASCRIPT.has(name) || typedArray) values[name] = host;
    else if (typeof frame === 'function' && frame.prototype) values[name] = frame;
  }
  return values;
}
