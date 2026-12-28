import { EpicorShellController } from '../runtime/src/shell/epicor-shell.mjs';

// Full native route presentation. Shared shell claims compose with other owners;
// editor/view styles are restored only if they still contain our written value.
export async function presentNativeWorkspace({ element, owner, onChange = () => {}, shellFactory = options => new EpicorShellController(options) }) {
  const view = element.closest('ep-view'), documentRef = element.ownerDocument;
  if (!view || view.querySelectorAll('erp-rich-text-editor').length !== 1) throw Error('Full workspace requires its own single-editor native view');
  const shell = shellFactory({ root: view, owner, documentRef }), token = shell.claim(owner, 'workspace');
  const changes = []; let closed = false;
  const write = (box, property, value) => {
    if (!box) return;
    changes.push({ box, property, value: box.style.getPropertyValue(property), priority: box.style.getPropertyPriority(property), written: value });
    box.style.setProperty(property, value, 'important');
  };
  const snapshot = () => ({ closed, styles: closed ? 0 : changes.length, shell: shell.getState() });
  const dispose = () => {
    if (closed) return; closed = true;
    for (const change of changes.toReversed()) {
      const { box, property, written, value, priority } = change;
      if (box.style.getPropertyValue(property) !== written || box.style.getPropertyPriority(property) !== 'important') continue;
      if (value) box.style.setProperty(property, value, priority); else box.style.removeProperty(property);
    }
    shell.release(token); onChange(snapshot());
  };
  try {
    await shell.configure(token, { titleBar: { visible: false }, overflowMenu: { visible: false }, environmentInfo: { visible: false }, navigationRail: { mode: 'auto-hide' } });
    // The native splitter otherwise scrolls a few extra pixels on the last row,
    // reserving a scrollbar gutter around an app that already scrolls internally.
    write(view, 'overflow', 'hidden');
    // The native .header-width view has a fixed max-width, even when its owned
    // splitter pane is wider. Fill that pane, including after browser
    // zoom/resize; restore these claims on workspace disposal.
    write(view, 'max-width', 'none');
    write(view, 'width', '100%');
    // These native wrappers/insets come from the Kinetic view layout. Scope
    // selectors to the owned editor's ancestor chain, not every native control.
    for (let parent = element.parentElement; parent && parent !== view; parent = parent.parentElement) {
      if (parent.matches('.ep-view-content,.ep-view-container,.col-container')) write(parent, 'padding', '0px');
      if (parent.matches('.row-container')) write(parent, 'margin', '0px');
    }
    const editor = element.querySelector('kendo-editor');
    if (!editor) throw Error('Owned workspace editor is absent');
    write(editor, 'border-width', '0px');
    const body = editor.querySelector('iframe.k-iframe')?.contentDocument?.body;
    if (!body) throw Error('Owned workspace editor document is unavailable');
    write(body, 'margin', '0px'); write(body, 'padding', '0px');
    write(body, 'min-height', '100vh');
    // The app's scoped html root owns its background. Fill the renderer's
    // viewport even when Applications contains fewer rows than the screen.
    const appDocument = body.querySelector('section[data-inlay-v2-application]')?.shadowRoot?.querySelector('[data-inlay-document]');
    write(appDocument, 'min-height', '100%');
    onChange(snapshot()); return { dispose, snapshot };
  } catch (error) { dispose(); throw error; }
}

// Native route sizing only. The caller supplies its GUID-owned element.
export function fitNativeWorkspace({ element, windowRef = element.ownerDocument.defaultView, isCurrent = () => element.isConnected, onChange = () => {} }) {
  const editors = [...element.querySelectorAll('kendo-editor')];
  if (editors.length !== 1) throw Error('Owned native workspace editor is absent or ambiguous');
  // The native rich-text component sets both inline heights. Its iframe already
  // fills the Kendo content container.
  const boxes = [...element.querySelectorAll('kendo-editor,.ep-rich-text-editor')];
  const previous = boxes.map(box => ({ box, height: box.style.height, written: undefined }));
  let closed = false, observer, measurement;
  const snapshot = () => ({ closed, observer: !!observer, ...measurement });
  const resize = () => {
    if (closed) return;
    if (!isCurrent()) { dispose(); return; }
    // Bottom padding, borders and margins below the sized boxes take space too. That covers the wrappers between
    // the outer sized box and the owned element (the Kinetic .rte-margin wrapper adds a 10 px bottom margin there on
    // 12.1 and 11.3), the element itself, and its ancestors. Without them the view overflows and focus() or
    // scrollIntoView inside the app scrolls the overflow-hidden Kinetic view, cutting off the top of the app. Inline
    // wrappers are skipped: their vertical margins and padding take no space.
    let bottomInsets = 0;
    const add = box => {
      const style = windowRef.getComputedStyle(box);
      if (style.display === 'inline') return;
      for (const key of ['paddingBottom', 'borderBottomWidth', 'marginBottom']) bottomInsets += Number.parseFloat(style[key]) || 0;
    };
    let between = boxes[0].parentElement;
    while (between && between !== element) between = between.parentElement;
    if (between === element) { for (let box = boxes[0].parentElement; box !== element; box = box.parentElement) add(box); add(element); }
    for (let parent = element.parentElement; parent; parent = parent.parentElement) add(parent);
    const top = element.getBoundingClientRect().top;
    // Zero is the physical nonnegative CSS height boundary, not a content cap.
    const height = Math.max(0, windowRef.innerHeight - top - bottomInsets);
    for (const entry of previous) { const value = height + 'px'; if (entry.box.style.height !== value) entry.box.style.height = value; entry.written = value; }
    measurement = { top, bottomInsets, height, viewportHeight: windowRef.innerHeight };
    onChange(snapshot());
  };
  const dispose = () => {
    if (closed) return; closed = true; observer?.disconnect(); observer = undefined;
    windowRef.removeEventListener('resize', resize);
    for (const entry of previous) if (entry.written !== undefined && entry.box.style.height === entry.written) entry.box.style.height = entry.height;
  };
  windowRef.addEventListener('resize', resize);
  try {
    if (typeof windowRef.ResizeObserver === 'function' && element.parentElement) { observer = new windowRef.ResizeObserver(resize); observer.observe(element.parentElement); }
    resize(); return { dispose, snapshot };
  } catch (error) { dispose(); throw error; }
}
