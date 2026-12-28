// The read-only line about Inlay's protected records, shown to administrators in Inspect (catalog.storage from
// server/execute.cs). No DOM here, so it is testable. Simia Setup runs the step that protects them.
export function storageStatusText(storage) {
  if (!storage || typeof storage.secured !== 'boolean') return '';
  const code = String(storage.code ?? '').replace(/[^\w.-]/g, '');
  return storage.secured
    ? `Inlay's records are protected: they are on security code ${code}, which only security managers can change.`
    : `Inlay's records are not protected yet. Simia Setup protects them when it installs or upgrades Inlay.`;
}
