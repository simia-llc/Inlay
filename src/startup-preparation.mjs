// Only concurrent launches in one native transaction share preparation. Entries
// disappear on settlement: this is not an authorization cache for later opens.
export async function shareStartupPreparation(pending, key, prepare) {
  if (!pending) return prepare();
  let task = pending.get(key);
  if (!task) {
    task = Promise.resolve().then(prepare);
    pending.set(key, task);
    task.finally(() => { if (pending.get(key) === task) pending.delete(key); }).catch(() => {});
  }
  // Each region owns its mutable Map and bytes. Disposing one must never clear
// or modify a sibling's package.
  return structuredClone(await task);
}
