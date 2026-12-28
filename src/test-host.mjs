// Local test host for app UI tests. It mounts an app the way Inlay's native host does: an open shadow root on a
// <section> in the page, with the same document stand-in, listener routing and lifecycle (createNativeAppScope, the
// function the native host itself uses). Bugs that only show inside that mount, such as a window listener reading
// event.target or code reading document.activeElement, then fail in an app's own tests instead of on a server.
// It does not reproduce the Kinetic page around the host, the native editor or Inlay's server API: tests pass their
// own stand-ins for those through `globals` (for example `inlay`).
// `into` mounts the app's page directly in an element that is already inside Inlay's shadow root, with nothing added
// around it. The starter kit's live development uses it with the development build's body: the app's elements then
// belong to the build itself.
import { createNativeAppScope } from './native-editor-controller.mjs';
import { scopeStyleRules } from './style-scope.mjs';

export function mountInlayApp({ html = '', styles = [], scripts = [], globals = {}, into, documentRef = globalThis.document } = {}) {
  if (!documentRef?.createElement) throw TypeError('mountInlayApp needs a browser document');
  const host = into ?? documentRef.createElement('section');
  if (!into) {
    host.setAttribute('data-inlay-test-host', '');
    documentRef.body.append(host);
  }
  const shadowRoot = into ? undefined : host.attachShadow({ mode: 'open' });
  // `into` is the caller's element and stays; only the app's page leaves it.
  const remove = () => { if (into) app?.document.documentElement.remove(); else host.remove(); };
  let app;
  try {
    app = createNativeAppScope({ documentRef, root: shadowRoot ?? host });
    for (const [name, value] of Object.entries(globals)) app.scope[name] = value;
    for (const css of styles) {
      const style = documentRef.createElement('style');
      style.textContent = css;
      app.head.append(style);
      // As the native host does: :root in the app's styles means the app's own document (src/style-scope.mjs).
      if (style.sheet) scopeStyleRules(style.sheet.cssRules);
    }
    app.body.innerHTML = html;
    for (const source of scripts) app.execute(source);
  } catch (error) {
    try { app?.close(); } finally { remove(); }
    throw error;
  }
  let closed = false;
  return {
    host, shadowRoot,
    document: app.document, window: app.scope, head: app.head, body: app.body,
    execute: source => app.execute(source),
    // Counts of what the app still holds (timers, listeners, observers); all zero after close().
    stats: () => app.stats(),
    close() {
      if (closed) return;
      closed = true;
      try { app.close(); } finally { remove(); }
    }
  };
}
