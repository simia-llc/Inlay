// Closing a window with unsaved edits: Close and Escape ask first (Loading screen, Menu item).
import { openAtTop } from './focus.mjs';

// Close, Escape included: closes at once when nothing is unsaved; otherwise asks first and closes only on Discard.
// One question at a time, however often Close or Escape is pressed while it is open.
export function closeGuard({ unsaved, ask, close }) {
  let asking = false;
  return async () => {
    if (asking) return false;
    if (!unsaved()) { close(); return true; }
    asking = true;
    try { if (await ask()) { close(); return true; } return false; } finally { asking = false; }
  };
}

// Leaving Applications (a Kinetic menu item, Home, Back, or closing it) while a window holds unsaved edits asks first,
// through Inlay's leave question: Discard all or Stay. Those edits are applied inside their own window (Save, or Review
// change then Apply), so the question offers no Save. watchUnsaved({ dialog, unsaved, summary }) counts the window
// until it closes; any input in it is a new change, so a later edit after Discard all asks again. It returns a function
// to call when an edit lands after its event.
export function createLeaveWatch(lifecycle) {
  const open = new Map();
  let generation = 0, discarded = -1, joined = false;
  const dirty = () => [...open].filter(([, window]) => { try { return window.unsaved(); } catch { return true; } });
  const join = () => {
    if (joined || typeof lifecycle?.participate !== 'function') return;
    try {
      lifecycle.participate({
        id: 'applications-windows',
        snapshot: () => {
          const windows = dirty();
          return { dirty: generation !== discarded && windows.length > 0, generation, summary: windows.map(([, window]) => window.summary).join(', ') };
        },
        discard: async ({ generation: asked }) => { if (asked === generation) discarded = asked; return { status: 'resolved', generation: asked }; }
      });
      joined = true;
    } catch { /* The host refused it: the window's own Close question still guards its edits. */ }
  };
  return function watchUnsaved({ dialog, unsaved, summary }) {
    join();
    const key = {};
    const changed = () => { generation++; };
    open.set(key, { unsaved, summary });
    generation++;
    for (const type of ['input', 'change', 'click']) dialog.addEventListener(type, changed, true);
    dialog.addEventListener('close', () => {
      open.delete(key); generation++;
      for (const type of ['input', 'change', 'click']) dialog.removeEventListener(type, changed, true);
    }, { once: true });
    // For an edit that lands later than the event that started it (a file read): call it when the edit lands.
    return changed;
  };
}
let shared;
export const watchUnsaved = window => (shared ??= createLeaveWatch(globalThis.inlay?.lifecycle))(window);

// "Discard unsaved changes?" inside the window `parent`. Resolves true to discard. It opens with Keep editing
// focused, so Enter alone keeps the edits; Escape keeps them too.
export const askDiscard = (parent, text) => new Promise(resolve => {
  const make = (tag, props) => Object.assign(parent.ownerDocument.createElement(tag), props);
  const question = make('dialog', { className: 'settings-dialog' });
  const finish = answer => { question.close(); question.remove(); resolve(answer); };
  const keep = make('button', { type: 'button', className: 'secondary', textContent: 'Keep editing', onclick: () => finish(false) });
  const discard = make('button', { type: 'button', textContent: 'Discard changes', onclick: () => finish(true) });
  const actions = make('div', { className: 'actions' }); actions.append(keep, discard);
  question.append(make('h3', { textContent: 'Discard unsaved changes?' }), make('p', { textContent: text }), actions);
  question.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
  parent.append(question); openAtTop(question, keep);
});
