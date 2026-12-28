// Text for the "Also remove this app's saved data" part of Delete app (server/execute.cs dataRemovalPlan). No DOM here,
// so it is testable. Values come from the server's plan; each is shown as plain one-line text.
const plain = value => String(value ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim();
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// The words typed to confirm deleting the app together with its saved data.
export const removeDataConfirmText = appId => `${appId} and its data`;

// What will be removed, and what is only named. { removed: [line], references: [line], note }
export function dataRemovalLines(removal) {
  if (!removal) return { removed: [], references: [], note: '' };
  const files = Array.isArray(removal.files) ? removal.files.length : 0;
  const states = Array.isArray(removal.userStates) ? removal.userStates.length : 0;
  const users = Number(removal.users) || 0;
  const removed = [
    files ? `Saved settings and records: ${count(files, 'saved version', 'saved versions')}` : 'Saved settings and records: none stored',
    states ? `Saved user state: ${count(states, 'entry', 'entries')} for ${count(users, 'user', 'users')}` : 'Saved user state: none stored',
    // The app's settings in their own protected record (data.cs), when it has one.
    ...(removal.settings ? ['App settings: the protected settings record'] : [])
  ];
  const references = (Array.isArray(removal.references) ? removal.references : []).map(ref => {
    const where = (Array.isArray(ref?.where) ? ref.where : []).map(plain).filter(Boolean);
    return `${plain(ref?.name || ref?.appId)} (${plain(ref?.appId)}) has saved records that name this app${where.length ? ` in ${where.join(', ')}` : ''}. They are not changed.`;
  });
  return { removed, references, note: plain(removal.browserNote) };
}

// The completion line after a delete that removed saved data (job result dataRemoved), or ''.
export function dataRemovedText(result) {
  const done = result?.dataRemoved;
  if (!done) return '';
  return ` Its saved data was removed (${count(Number(done.dataRevisions) || 0, 'saved version', 'saved versions')}, ${count(Number(done.userStates) || 0, 'user state entry', 'user state entries')}${done.settings ? ', its settings record' : ''}), and a fresh read found none left.`;
}
