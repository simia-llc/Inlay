const error = code => Object.assign(Error(code), { code });
const control = node => node?.matches?.(
  'input,textarea,select,button,a[href],[contenteditable]:not([contenteditable="false"]),[role="button"],[role="textbox"],[role="menu"],[role="dialog"],[tabindex]:not([tabindex="-1"])'
);
const editable = node => node?.matches?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])');
function activeElement(doc) { let value = doc.activeElement; while (value?.shadowRoot?.activeElement) value = value.shadowRoot.activeElement; return value; }
function within(boundary, node) {
  for (let current = node; current?.nodeType; current = current.parentNode ?? current.host) if (current === boundary) return true;
  return false;
}
const normalize = value => {
  const tokens = String(value).toLowerCase().split('+').map(v => v.trim());
  const key = tokens.pop();
  if (!key || tokens.some(t => !['ctrl','alt','shift','meta'].includes(t)) || new Set(tokens).size !== tokens.length) throw error('INVALID_SHORTCUT');
  return [...tokens.sort(), key].join('+');
};
const signature = event => [...['alt','ctrl','meta','shift'].filter(key => event[key + 'Key']), String(event.key).toLowerCase()].join('+');

export function createHostFocus({ root, carrier, lifecycle, shellFallback }) {
  const doc = root.ownerDocument, windowRef = doc.defaultView, regions = new Map(), modals = [], commands = new Map(), releases = [];
  const consumed = new WeakSet(), frames = new Set(); let pointer, composed = false, closed = false;
  const assertOpen = () => { if (closed) throw error('HOST_CLOSED'); };
  const contains = node => within(root, node);
  const boundary = () => modals.at(-1)?.element ?? root;
  const eligible = node => within(boundary(), node);
  const listen = (target, name, handler, capture = false) => {
    target.addEventListener(name, handler, capture);
    releases.push(() => target.removeEventListener(name, handler, capture));
  };
  const focusRoot = () => {
    const element = modals.at(-1)?.fallback ?? root;
    if (element.isConnected) {
      if (!element.hasAttribute('tabindex')) element.setAttribute('tabindex', '-1');
      element.focus({ preventScroll: true });
    }
  };
  listen(root, 'compositionstart', () => { composed = true; }, true);
  listen(root, 'compositionend', () => { composed = false; }, true);
  listen(root, 'pointerdown', event => {
    const path = event.composedPath();
    pointer = event.button === 0
      && event.isPrimary !== false
      && !composed
      && eligible(path[0])
      && !path.some(node => node !== root && contains(node) && control(node))
      ? { id: event.pointerId, x: event.clientX, y: event.clientY, selection: doc.getSelection()?.toString() } : null;
  }, true);
  listen(root, 'pointermove', event => { if (pointer && (event.clientX !== pointer.x || event.clientY !== pointer.y)) pointer = null; }, true);
  for (const type of ['pointercancel', 'dragstart']) listen(root, type, () => { pointer = null; }, true);
  listen(root, 'click', event => {
    const interaction = pointer; pointer = null;
    if (!interaction || event.defaultPrevented || event.button !== 0) return;
    const frame = windowRef.requestAnimationFrame(() => {
      frames.delete(frame);
      if (closed || composed || !root.isConnected || doc.getSelection()?.toString() !== interaction.selection) return;
      const active = activeElement(doc);
      if (contains(active)) return;
      // Only repair escape into this native carrier; never steal sibling focus.
      if (active === carrier || active === doc.body || active === doc.documentElement) focusRoot();
    });
    frames.add(frame);
  });
  const dispatch = event => {
    if (closed || event.defaultPrevented || consumed.has(event) || composed || event.isComposing || event.getModifierState?.('AltGraph')) return false;
    const active = activeElement(doc), path = event.composedPath?.() ?? [];
    // Kinetic can leave focus on this app's own native editor element, which
    // hosts the app but sits outside its root. Treat that as focus on the app
    // as a whole: app-scoped commands run, region commands do not (otherwise
    // Escape never reaches the app while .ProseMirror has focus).
    // The carrier is editable, so allowInEditable still applies there.
    const atCarrier = !modals.length && carrier != null && active === carrier;
    if (!atCarrier && (!contains(active) || !eligible(active))) return false;
    const binding = signature(event), matches = [...commands.values()].filter(c => c.binding === binding &&
      (c.scope === 'app' || (!atCarrier && within(regions.get(c.scope), active))) && (!modals.length || c.scope === modals.at(-1).id) &&
      (c.allowInEditable || (!atCarrier && !path.some(node => contains(node) && editable(node)))) && (!c.when || c.when()));
    if (matches.length > 1) return { status: 'conflict', commands: matches.map(c => c.id) };
    if (matches.length) {
      consumed.add(event); event.preventDefault();
      Promise.resolve().then(() => { if (!closed) return matches[0].execute({ event, signal: lifecycle.api.signal }); }).catch(() => {});
      return true;
    }
    return shellFallback?.(event) ?? false;
  };
  // The native editor that hosts the app keeps an undo history of its own, and
  // its first step is the document before the app was put in. With focus on the
  // editor itself (a focused control was redrawn or disabled), or on nothing in
  // this frame, Ctrl+Z would undo the app away, leaving the editor's template
  // text. Undo and redo keys there are kept from the editor, focus moves into
  // the app, and the key is passed to the app, as if it had been pressed there.
  // Keys from inside the app never reach the editor's history (its node view
  // stops them), so they are left alone.
  const historyCombo = event => !event.altKey && (event.ctrlKey || event.metaKey)
    && (String(event.key).toLowerCase() === 'z' || (String(event.key).toLowerCase() === 'y' && !event.shiftKey));
  const strayFocus = () => { const active = activeElement(doc); return active == null || active === carrier || active === doc.body || active === doc.documentElement; };
  const fromEditor = event => {
    const path = event.composedPath?.() ?? [];
    return carrier != null && !path.some(node => contains(node)) && (path.includes(carrier) || strayFocus());
  };
  const guardHistory = event => {
    if (closed || event.isComposing || !historyCombo(event) || !fromEditor(event)) return false;
    event.preventDefault(); event.stopImmediatePropagation();
    focusRoot();
    const target = modals.at(-1)?.fallback ?? root, KeyboardEvent = windowRef.KeyboardEvent;
    if (target.isConnected && typeof KeyboardEvent === 'function') target.dispatchEvent(new KeyboardEvent('keydown', {
      key: event.key, code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey,
      bubbles: true, cancelable: true, composed: true }));
    return true;
  };
  // The browser's own undo (the Edit menu, or a key the editor did not take) arrives as beforeinput.
  const guardNativeHistory = event => {
    if (closed || !/^history(Undo|Redo)$/.test(event.inputType ?? '') || !fromEditor(event)) return false;
    event.preventDefault(); event.stopImmediatePropagation();
    return true;
  };
  // Capture on the window runs before the editor's own listeners on its element.
  listen(windowRef, 'keydown', guardHistory, true);
  listen(windowRef, 'beforeinput', guardNativeHistory, true);
  // Scope registration moves this bubble listener behind app listeners, even
  // when they are added later. Cancellation stays inside synchronous dispatch.
  const onKey = event => dispatch(event);
  const connect = () => { if (!closed) { windowRef.removeEventListener('keydown', onKey); windowRef.addEventListener('keydown', onKey); } };
  releases.push(() => windowRef.removeEventListener('keydown', onKey));
  const focus = Object.freeze({
    registerRegion({ id, element }) {
      assertOpen();
      if (!id || !contains(element)) throw error('FOREIGN_FOCUS_REGION');
      if (regions.has(id)) throw error('FOCUS_REGION_CONFLICT');
      regions.set(id, element);
      return () => regions.delete(id);
    },
    modal({ id, element, fallback = element }) {
      assertOpen(); if (!regions.has(id) || regions.get(id) !== element || !within(element, fallback)) throw error('FOREIGN_FOCUS_REGION');
      const entry = { id, element, fallback, previous: activeElement(doc) }; modals.push(entry); focusRoot();
      return () => {
        const index = modals.indexOf(entry);
        if (index < 0) return;
        const top = index === modals.length - 1;
        modals.splice(index, 1);
        if (top && !closed) {
          if (entry.previous?.isConnected && eligible(entry.previous)) entry.previous.focus({ preventScroll: true });
          else focusRoot();
        }
      };
    }
  });
  const api = Object.freeze({ register(command) {
    assertOpen(); if (!command?.id || typeof command.execute !== 'function' || commands.has(command.id)) throw error('INVALID_COMMAND');
    const scope = command.scope ?? 'app', binding = normalize(command.shortcut);
    if (scope !== 'app' && !regions.has(scope)) throw error('UNKNOWN_FOCUS_REGION');
    const conflict = [...commands.values()].filter(c => c.scope === scope && c.binding === binding);
    if (conflict.length) return { status: 'conflict', commands: conflict.map(c => c.id), shortcut: binding };
    const entry = { ...command, scope, binding }; commands.set(entry.id, entry);
    return Object.freeze({ status: 'registered', dispose: () => { if (commands.get(entry.id) === entry) commands.delete(entry.id); } });
  } });
  const close = () => {
    if (closed) return;
    closed = true;
    releases.splice(0).forEach(release => release());
    for (const frame of frames) windowRef.cancelAnimationFrame(frame);
    frames.clear();
    regions.clear();
    modals.length = 0;
    commands.clear();
    pointer = null;
  };
  lifecycle.api.defer(close, { label: 'focus-and-commands' });
  return Object.freeze({ focus, commands: api, dispatch, close, connect, guardHistory, guardNativeHistory });
}
