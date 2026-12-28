// Start independent native regions together. Wait for every result so a late
// success cannot escape cleanup when a sibling fails or the route closes.
export async function startNativeRegions({ regions, load, signal }) {
  signal?.throwIfAborted();
  const results = await Promise.allSettled(regions.map(region => Promise.resolve().then(() => {
    signal?.throwIfAborted();
    return load(region);
  })));
  const failure = results.find(result => result.status === 'rejected');
  const launchers = results.filter(result => result.status === 'fulfilled').map(result => result.value.launcher);
  if (failure || signal?.aborted) {
    const cleanup = await Promise.allSettled(launchers.map(launcher => launcher.dispose({ restoreDocument: false })));
    const cleanupErrors = cleanup.filter(result => result.status === 'rejected').map(result => result.reason);
    const reason = failure?.reason ?? signal.reason;
    if (cleanupErrors.length) throw new AggregateError([reason, ...cleanupErrors], 'Native region startup and cleanup failed');
    throw reason;
  }
  return launchers;
}
