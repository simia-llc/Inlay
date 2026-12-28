// Read-only watcher. The accepted identity never leaves this closure.
export function classifyReadError(error) {
  const code = error?.code ?? error?.details?.code;
  if (['UNAUTHORIZED', 'FORBIDDEN', 'AUTH_REQUIRED', 'AUTHORIZATION_DENIED'].includes(code)
    || /administrator access|required.*authoriz|access denied|unauthorized|forbidden/i.test(error?.message ?? ''))
    return 'authority';
  if (['NOT_FOUND', 'INVALID_JOB'].includes(code) || /no such job|invalid.*job/i.test(error?.message ?? '')) return 'invalid-job';
  if (['TIMEOUT', 'NETWORK_ERROR', 'SERVICE_UNAVAILABLE'].includes(code) || [408, 429, 502, 503, 504].includes(error?.status)) return 'retry';
  // Older native envelopes supply only a message. Unknown errors pause, and the
  // old ambiguous-parameter response cannot establish either success or failure.
  return /timed out|could not complete|limit reached|network|failed to fetch/i.test(error?.message ?? '') ? 'retry' : 'unknown';
}
// A native task can read COMPLETE a moment before the job's final journal write is
// visible (the journal can still read "running" briefly after the task's EndedOn).
// That alone is "settling", not a reason for recovery: the watcher reads again after
// its normal poll delay (below), and only a second consecutive reading of the same state
// is reported as review-needed. Interrupted, inconsistent, uncertain and failed-task
// states are still reported at once.
export function settlingAfterCompletion(job) {
  return job.recoveryAvailable === true && ['queued', 'running'].includes(job.status) &&
    job.nativeExecution?.state === 'terminal' && job.nativeExecution?.taskStatus === 'COMPLETE' && !job.snapshotUncertain;
}
export function watchOutcome(job, { settledBefore = false } = {}) {
  if (job.status === 'done') return 'done';
  if (job.status === 'failed') return 'failed';
  if (job.status === 'interrupted' || job.nativeExecution?.state === 'inconsistent' || job.snapshotUncertain) return 'review-needed';
  if (job.recoveryAvailable) return settlingAfterCompletion(job) && !settledBefore ? null : 'review-needed';
  return null;
}
// A status read takes on the order of a second. Waiting 2 s after each reply keeps
// the shown state a few seconds fresh and sends at most 0.5 requests/s per visible
// owner. It is a tunable operating cadence, not a bound on work duration. Retry uses
// that same load budget unless the server supplies retryAfterMs.
export const DEFAULT_WATCHER_DELAY_MS = 2000;
export function createWatcherTiming(settings = () => globalThis.inlayWatcherTiming) {
  const delay = (value, fallback) => Number.isFinite(value) && value >= 0 ? value : fallback;
  return {
    pollDelay: () => delay(settings()?.pollMs, DEFAULT_WATCHER_DELAY_MS),
    retryDelay: ({ error }) => delay(error?.retryAfterMs ?? error?.details?.retryAfterMs, delay(settings()?.retryMs, DEFAULT_WATCHER_DELAY_MS))
  };
}
export function createJobWatcher({ jobId, read, context, onSnapshot = () => {}, onHealth = () => {}, now = Date.now,
  pollDelay, retryDelay = pollDelay, schedule = setTimeout, unschedule = clearTimeout }) {
  if (!jobId || typeof pollDelay !== 'function') throw Error('An accepted job ID and observation timing policy are required.');
  const owner = context();
  const controller = new AbortController();
  let notifyStop; const halted = new Promise(resolve => { notifyStop = resolve; });
  let stopped = false, timer, wake, lastJob = null, lastObservedAt = null, failures = 0, stopReason = 'stopped', settledBefore = false;
  const valid = () => !stopped && context() === owner;
  const result = outcome => ({ outcome, jobId, job: lastJob, lastObservedAt });
  const sleep = ms => new Promise(resolve => { wake = resolve; timer = schedule(() => { timer = undefined; wake = undefined; resolve(); }, ms); });
  const stop = (reason = 'stopped') => {
    stopped = true;
    stopReason = reason;
    controller.abort();
    notifyStop();
    if (timer !== undefined) unschedule(timer);
    timer = undefined;
    wake?.();
    wake = undefined;
  };
  const run = async () => {
    try {
      while (valid()) {
        const requestedAt = now();
        let job;
        try { job = await Promise.race([read(jobId, controller.signal), halted]); }
        catch (error) {
          if (!valid()) break;
          const kind = classifyReadError(error);
          onHealth({ state: kind === 'retry' ? 'retrying' : 'paused', reason: kind, message: error.message, lastObservedAt, jobId });
          if (kind !== 'retry') return result('observation-paused');
          failures++; await sleep(retryDelay({ failures, error, latency: now() - requestedAt })); continue;
        }
        if (!valid()) break;
        if (!job || job.id !== jobId || !['queued', 'running', 'done', 'failed', 'interrupted'].includes(job.status)) {
          onHealth({ state: 'paused', reason: 'invalid-response', jobId, lastObservedAt }); return result('observation-paused');
        }
        lastJob = job; lastObservedAt = now(); failures = 0;
        onSnapshot(job, (requestedAt + lastObservedAt) / 2);
        onHealth({ state: 'observing', native: job.nativeExecution, lastObservedAt, jobId });
        const outcome = watchOutcome(job, { settledBefore }); if (outcome) return result(outcome);
        settledBefore = settlingAfterCompletion(job);
        await sleep(pollDelay({ latency: lastObservedAt - requestedAt, job }));
      }
      return result(stopped ? stopReason : 'observation-paused');
    } finally { stop(stopReason); }
  };
  return { run, stop };
}
