// One dialog per coordinator operation, placed in the owning surface. Content
// uses textContent: participant summaries are application data, never markup.
// The heading names the dialog; one plain sentence (its accessible description) says which app has unsaved
// work and what the choice is. appName is the app's display name; a participant may carry its own.
export function departureSentence(participants, appName) {
  const names = [...new Set(participants.map(p => p.appName || appName || 'This application'))];
  const who = names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' and ' + names.at(-1);
  const canSave = participants.every(p => p.actions.includes('save'));
  return `${who} ${names.length === 1 ? 'has' : 'have'} unsaved changes. ${canSave ? 'Save them before leaving?' : 'Leaving discards them.'}`;
}
// unknown: the app's unsaved state could not be read; the choice is Leave anyway or Stay.
export function unknownSentence(appName) {
  return `Inlay could not tell whether ${appName || 'this application'} has unsaved changes. Leaving now may lose them.`;
}
export function createDepartureDialog({ root, signal, appName }) {
  return ({ participants, unknown = false }) => new Promise(resolve => {
    if (signal?.aborted || !root?.isConnected) { resolve({ decision: 'cancel' }); return; }
    const doc = root.ownerDocument, previous = root.activeElement ?? doc.activeElement, id = 'inlay-departure-' + crypto.randomUUID();
    const dialog = doc.createElement('dialog');
    const heading = doc.createElement('h2'); heading.textContent = 'Unsaved changes';
    heading.id = id; dialog.setAttribute('aria-labelledby', heading.id); dialog.append(heading);
    const sentence = doc.createElement('p'); sentence.id = id + '-description';
    sentence.textContent = unknown ? unknownSentence(appName) : departureSentence(participants, appName);
    dialog.setAttribute('aria-describedby', sentence.id); dialog.append(sentence);
    const list = doc.createElement('ul');
    for (const p of participants) { if (!p.summary) continue; const item = doc.createElement('li'); item.textContent = p.summary; list.append(item); }
    if (list.children.length) dialog.append(list);
    let done = false;
    const finish = decision => {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', cancel);
      dialog.close?.();
      dialog.remove();
      if (previous?.isConnected) previous.focus?.({ preventScroll: true });
      resolve({ decision });
    };
    const cancel = () => finish('cancel');
    // The safe choices come first and the choice that loses work last: Save all, Stay, Discard all; or Stay and Leave anyway.
    const choices = (unknown ? [['cancel', 'Stay'], ['leave', 'Leave anyway']] : [['save', 'Save all'], ['cancel', 'Stay'], ['discard', 'Discard all']])
      .filter(([decision]) => decision !== 'save' || participants.every(p => p.actions.includes('save')));
    // A choice that loses work is never the primary button: Save all is primary when offered, otherwise Stay.
    // Discard all and Leave anyway use the danger style. Focus starts on Stay either way.
    const saving = choices.some(([decision]) => decision === 'save');
    const role = decision => decision === 'save' ? 'primary' : decision === 'cancel' ? (saving ? 'secondary' : 'primary') : 'danger';
    // The dialog sits inside the app's own page, so it carries its button styles, scoped to its id, over the app's.
    // The secondary and danger buttons follow the dialog's own surface: light buttons on a light dialog, dark ones on a
    // dark dialog (data-surface, set once the dialog is shown and its colours are known).
    const style = doc.createElement('style');
    style.textContent = `#${id}-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}` +
      `#${id}-actions button{font:inherit;font-weight:600;cursor:pointer;border-radius:6px;padding:8px 14px;border:1px solid}` +
      `#${id}-actions button[data-role=primary]{background:#1d5bbf;color:#fff;border-color:#1d5bbf}` +
      `#${id}-actions button[data-role=secondary]{background:#fff;color:#1b1b1b;border-color:#767676}` +
      `#${id}-actions button[data-role=danger]{background:#fff;color:#b3261e;border-color:#b3261e}` +
      `#${id}-actions[data-surface=dark] button[data-role=secondary]{background:#2b2b2b;color:#f2f2f2;border-color:#8a8a8a}` +
      `#${id}-actions[data-surface=dark] button[data-role=danger]{background:#2b2b2b;color:#ff9b93;border-color:#ff9b93}` +
      `#${id}-actions button:focus-visible{outline:2px solid #1d5bbf;outline-offset:2px}` +
      `#${id}-actions[data-surface=dark] button:focus-visible{outline-color:#8ab4f8}`;
    dialog.append(style);
    const actions = doc.createElement('div'); actions.id = id + '-actions';
    for (const [decision, text] of choices) {
      const button = doc.createElement('button'); button.type = 'button'; button.textContent = text;
      button.setAttribute('data-role', role(decision));
      button.addEventListener('click', () => finish(decision)); if (decision === 'cancel') button.autofocus = true; actions.append(button);
    }
    dialog.append(actions);
    dialog.addEventListener('cancel', event => { event.preventDefault(); cancel(); });
    // showModal makes only the app's own document inert, not the Kinetic page around it, so Tab from the last
    // button left the dialog and Escape then reached nothing (NVDA, 2026-12-15). Tab and Shift+Tab wrap between the
    // dialog's buttons, and Escape inside the dialog answers it as Stay.
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation?.(); cancel(); return; }
      if (event.key !== 'Tab') return;
      const buttons = [...actions.children];
      if (!buttons.length) return;
      // Inside a shadow root the document reports the shadow host as focused; the root node knows the button.
      const active = dialog.getRootNode?.()?.activeElement ?? doc.activeElement, at = buttons.indexOf(active);
      const next = event.shiftKey ? (at <= 0 ? buttons.at(-1) : null) : (at === -1 || at === buttons.length - 1 ? buttons[0] : null);
      if (next) { event.preventDefault(); next.focus(); }
    });
    signal?.addEventListener('abort', cancel, { once: true }); root.append(dialog);
    try { dialog.showModal(); } catch { cancel(); return; }
    try { actions.dataset.surface = surfaceOf(doc.defaultView?.getComputedStyle?.(dialog)?.color); } catch {}
  });
}
// The dialog's surface from its text colour: light text means a dark dialog. Anything unreadable counts as light.
export function surfaceOf(color) {
  const parts = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(String(color ?? '').trim());
  if (!parts) return 'light';
  const [r, g, b] = parts.slice(1, 4).map(Number);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 140 ? 'dark' : 'light';
}
