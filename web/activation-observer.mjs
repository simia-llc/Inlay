import { createWatcherTiming, classifyReadError } from './job-watcher.mjs';
export function classifyActivation(expected, observed) {
  if (!expected?.id || !expected.revision || !expected.sha256) return 'unsupported';
  if (observed?.activation?.predecessors?.includes(expected.id)) return 'superseded';
  if (observed?.activation?.id !== expected.id) return 'pending';
  if (observed.recoveryRequired || observed.backendMaintenance) return 'review-needed';
  if (!observed.enabled
    || observed.active !== expected.revision
    || observed.activation.revision !== expected.revision
    || observed.activation.sha256 !== expected.sha256)
    return 'review-needed';
  if (expected.kind !== 'resources') {
    if (observed.resolved?.activation?.predecessors?.includes(expected.id)) return 'superseded';
    if (!observed.resolved || observed.resolved.activation?.id !== expected.id) return 'pending';
    if (observed.resolved.descriptor?.revision !== expected.revision || observed.resolved.descriptor?.sha256 !== expected.sha256) return 'review-needed';
  }
  const canonical = value => JSON.stringify(value, function(_, item) {
    return item && !Array.isArray(item) && typeof item === 'object'
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key,item[key]]))
      : item;
  });
  return canonical(expected.entries) === canonical(observed.activation.entries) ? 'ready' : 'review-needed';
}
export function createActivationObserver({
  jobId, appId, expected, read, context, onState = () => {}, timing = createWatcherTiming(), schedule = setTimeout,
    unschedule = clearTimeout
}) {
  const identity = context(), controller = new AbortController(); let stopped = false, timer, wake, halt;
  const halted = new Promise(resolve => { halt = resolve; });
  const stop = () => { stopped = true; controller.abort(); if (timer !== undefined) unschedule(timer); wake?.(); halt(); };
  const wait = delay => new Promise(resolve => { wake = resolve; timer = schedule(resolve, delay); });
  return { stop, async run() {
    try {
      while (!stopped && context() === identity) {
        let value;
        try { value = await Promise.race([read(appId, controller.signal), halted]); }
        catch (error) {
          if (stopped) break;
          if (classifyReadError(error) !== 'retry') {
            onState({ state: 'observation-paused', jobId });
            return { state: 'observation-paused', jobId };
          }
          onState({ state: 'retrying', jobId });
          await wait(timing.retryDelay({ error }));
          continue;
        }
        if (stopped || context() !== identity) break;
        const state = classifyActivation(expected, value); onState({ state, jobId });
        if (state !== 'pending') return { state, jobId, selection: value };
        await wait(timing.pollDelay());
      }
      return { state: 'observation-paused', jobId };
    } finally { stop(); }
  } };
}
