// The host connection as Applications uses it: every failed service call is given to record(message, name, error) and
// still fails for its caller. The real connection is unchanged; everything else is read from it.
// packages and extensions are read on the real connection itself: they use its private methods, which refuse any other
// receiver, an object inheriting from it included ("Receiver must be an instance of class ChildHostConnection").
export function recordingHost(real, record) {
  if (!real?.services?.call) return real;
  const call = (name, payload, options) => {
    const note = error => { record(error?.message ?? String(error), name, error); throw error; };
    try { return Promise.resolve(real.services.call(name, payload, options)).catch(note); } catch (error) { note(error); }
  };
  return Object.create(real, {
    services: { value: Object.create(real.services, { call: { value: call } }) },
    packages: { get: () => real.packages },
    extensions: { get: () => real.extensions }
  });
}
