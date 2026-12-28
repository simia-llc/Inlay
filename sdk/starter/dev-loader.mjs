// The script inside an app's development build. When `inlay-app dev` is running, it asks the development host,
// through Inlay's local bridge (inlay.local, contract inlay/local-bridge/1), for the app's page as a release package
// would assemble it from the files on disk. It mounts that page the way Inlay's native host mounts a package (head,
// attributes, body, then the page's scripts in order), with Inlay's own app mount (createNativeAppScope, through the
// SDK's sdk/inlay-test-host.mjs bundle) in the development build's body, in the same shadow root: Inlay's SDK and
// providers work only on elements of the build's own body, and a provider's styles go into the build's head. A saved
// stylesheet is swapped in place; any other saved change closes that mount (the app's inlay:close handlers run) and mounts the new files, without
// reloading Kinetic. Without the development host it says how to start it.
import { readFileSync } from 'node:fs';

export const DEV_SLOT = 'HOST_INLAY_DEV';
export const DEV_LOADER_PATH = 'inlay-dev/loader.js';
export const DEV_OPERATIONS = Object.freeze({ app: 'x-inlay-dev.app', changes: 'x-inlay-dev.changes', log: 'x-inlay-dev.log' });

// Runs inside the development build's scope: window, document, inlay and inlayHost are the build's own (see
// createNativeAppScope). testHost is the SDK test host bundle, whose mountInlayApp is the native host's mount.
export function devLoaderMain(config, testHost) {
  const OPS = config.operations;
  const message = error => (error && error.message ? error.message : String(error));
  const sentence = text => (/[.!?]$/.test(text) ? text : text + '.');
  // A message page uses the page's own colors, as the app template does: the theme's text on the theme's surface.
  const MESSAGE_PAGE = [['margin', '0'], ['min-height', '100vh'], ['box-sizing', 'border-box'], ['padding', '24px'],
    ['background', 'var(--inlay-surface, Canvas)'], ['color', 'var(--inlay-foreground, CanvasText)']];
  // The build's own html and body surround the app's html and body in one shadow root. The app's rules for html, body,
  // :root or * match them too, and must count only once, on the app's own page. As frames they take no such rule: an
  // important inline "all" wins over any stylesheet (scopeRules does the same for custom properties), and inherited
  // values still pass through to the app. The app gets a
  // new html and body at each mount, so a handler it put on them ends with it. What remains different from a release: a
  // selector that counts on what is above the app's html or body, such as "body *", also matches those two.
  const FRAME = 'data-inlay-dev-frame';
  const frame = element => {
    element.setAttribute(FRAME, '');
    for (const [property, value] of [['all', 'unset'], ['display', 'block'], ['height', '100%']]) element.style.setProperty(property, value, 'important');
  };
  const show = text => {
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.style.cssText = 'font:14px/1.5 system-ui,sans-serif;max-width:640px;overflow-wrap:anywhere';
    box.textContent = text;
    document.body.removeAttribute(FRAME);
    document.body.style.cssText = MESSAGE_PAGE.map(([property, value]) => property + ':' + value).join(';');
    document.body.replaceChildren(box);
  };
  const report = (level, text, stack) => {
    try { inlay.local.call(OPS.log, { level, message: String(text), stack: stack ? String(stack) : '' }, { major: 1 }).catch(() => {}); }
    catch { /* The development host is gone; the browser console still has the error. */ }
  };
  // The same rewrite the host applies to packaged styles (src/style-scope.mjs): :root means the app's document.
  const scopeRules = rules => {
    for (const rule of rules) {
      if (typeof rule.selectorText === 'string') {
        let output = '', quote;
        const source = rule.selectorText;
        for (let index = 0; index < source.length; index++) {
          const character = source[index];
          if (character === '\\') { output += character + (source[++index] ?? ''); continue; }
          if (quote) { output += character; if (character === quote) quote = undefined; continue; }
          if (character === '"' || character === "'") { quote = character; output += character; continue; }
          if (source.slice(index, index + 5) === ':root' && !/[\w-]/.test(source[index + 5] ?? '')) { output += '[data-inlay-document]'; index += 4; }
          else output += character;
        }
        rule.selectorText = output;
      }
      // "all" does not cover custom properties: one the app sets on its html or body must not reach the frames, where
      // the app's html would inherit it. The host's own --inlay- colors stay on the build's html, for mirrorTheme.
      for (const property of rule.style ?? []) {
        if (!property.startsWith('--')) continue;
        document.body.style.setProperty(property, 'initial', 'important');
        if (!property.startsWith('--inlay-')) outerRoot.style.setProperty(property, 'initial', 'important');
      }
      if (rule.cssRules) scopeRules(rule.cssRules);
    }
  };
  const realDocument = document.body.ownerDocument;
  const outerRoot = document.documentElement;
  let current = null, closed = false;
  frame(outerRoot);
  const frameStyle = document.createElement('style');
  frameStyle.textContent = '[' + FRAME + ']::before,[' + FRAME + ']::after{content:none!important}';
  document.head.append(frameStyle);
  // The host sets the theme (data-inlay-theme and similar, and the --inlay- colors as inline styles) on the build's
  // root. The app's own root gets both, so they win over the app's stylesheet as they do in a release.
  const mirrorTheme = () => {
    if (!current) return;
    const root = current.app.document.documentElement;
    for (const attribute of outerRoot.attributes)
      if (attribute.name.startsWith('data-inlay-') && !['data-inlay-document', FRAME].includes(attribute.name)) root.setAttribute(attribute.name, attribute.value);
    for (const property of outerRoot.style)
      if (property.startsWith('--inlay-')) root.style.setProperty(property, outerRoot.style.getPropertyValue(property));
  };
  new MutationObserver(mirrorTheme).observe(outerRoot, { attributes: true });
  const scopeStyle = element => { if (element.sheet) scopeRules(element.sheet.cssRules); };
  const unmount = () => {
    const previous = current;
    current = null;
    if (previous) {
      try { previous.app.close(); }
      catch (error) { report('error', 'Closing the previous version: ' + message(error), error && error.stack); }
    }
  };
  const mount = html => {
    unmount();
    document.body.replaceChildren();
    document.body.style.cssText = '';
    frame(document.body);
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const scripts = [];
    for (const script of [...parsed.querySelectorAll('script')]) {
      const name = script.getAttribute('data-inlay-dev') || 'index.html';
      // As the native host does (NATIVE_SCRIPT_FORMAT), such a script stops the whole start.
      if (script.src || (script.type && !['text/javascript', 'application/javascript'].includes(script.type)))
        throw Error(name + ': Inlay runs only classic scripts in the page; a <script src> or a module script stops the app from starting.');
      scripts.push({ name, text: script.textContent });
      script.remove();
    }
    const app = testHost.mountInlayApp({ html: '', into: document.body, documentRef: realDocument, globals: { inlay, inlayHost } });
    current = { app };
    app.head.innerHTML = '<style>html,body{margin:0;padding:0}</style>' + parsed.head.innerHTML;
    for (const style of app.head.querySelectorAll('style')) scopeStyle(style);
    for (const attribute of parsed.documentElement.attributes) app.document.documentElement.setAttribute(attribute.name, attribute.value);
    mirrorTheme();
    for (const attribute of parsed.body.attributes) app.body.setAttribute(attribute.name, attribute.value);
    app.body.innerHTML = parsed.body.innerHTML;
    for (const script of scripts) {
      // One file keeps its name; several files run joined, as in a release, under the slot's name.
      try { app.execute(script.text + '\n//# sourceURL=inlay-dev:///' + encodeURI(script.name.includes(', ') ? 'scripts' : script.name)); }
      catch (error) {
        // As the native host does, a failed start closes the mount; load() shows the error.
        report('error', script.name + ': ' + message(error), error && error.stack);
        console.error(error);
        throw Object.assign(Error(script.name + ': ' + message(error)), { reported: true });
      }
    }
  };
  const swapStyles = styles => {
    if (!current) return;
    for (const style of styles) {
      for (const element of current.app.head.parentNode.querySelectorAll('style[data-inlay-dev]')) {
        if (element.getAttribute('data-inlay-dev') !== style.name) continue;
        element.textContent = style.text;
        scopeStyle(element);
      }
    }
  };
  // A development host that was stopped without Ctrl+C (its window closed, its process ended) leaves its part in the
  // page, and a request then has no one to answer it. The request keeps waiting (a host under load still answers);
  // after a few seconds the page says what to do, so the developer never looks at an empty screen.
  const waiting = config.name + ': waiting for "npm run dev". If it is no longer running, run "npm run dev" again in the app folder, then open the app again.';
  const load = async () => {
    const slow = setTimeout(() => { if (!closed && !current) show(waiting); }, 4000);
    try {
      const source = await inlay.local.call(OPS.app, {}, { major: 1 });
      clearTimeout(slow);
      if (closed) return;
      // The installed development build is older than the files need: say which build to install.
      if (source && typeof source.reinstall === 'string') { unmount(); return show(config.name + ': ' + source.reinstall); }
      mount(source.html);
    } catch (error) {
      clearTimeout(slow);
      if (closed) return;
      unmount();
      show(sentence(config.name + ': ' + message(error)) + ' Save a file to try again.');
      if (!(error && error.reported)) report('error', message(error));
    }
  };
  const notRunning = config.name + ': this is a development build. Run "npm run dev" in the app folder, then open the app again. To install the app for users, run "npm run package" and install that package instead.';
  addEventListener('inlay:close', () => { closed = true; unmount(); }, { once: true });
  (async () => {
    try {
      await inlay.ready();
      if (!inlay.local || !(await inlay.local.supports(OPS.app, 1))) return show(notRunning);
    } catch (error) {
      return show(config.name + ': the development build could not reach "npm run dev" through Inlay in this page. ' + message(error));
    }
    // Listen first, so a save that fixes a broken start still reaches this app. Style swaps and remounts share one
    // queue, so a style saved while a remount is loading is applied after it.
    let queue = Promise.resolve();
    const onChange = change => {
      if (closed || !change) return;
      if (change.type === 'styles') queue = queue.then(() => swapStyles(change.styles));
      else if (change.type === 'reload') queue = queue.then(load);
    };
    // When the development host stops, the app stops too and the page says how to start it again.
    const onEnd = () => {
      if (closed) return;
      closed = true;
      queue = queue.then(() => { unmount(); show(notRunning); });
    };
    try { await inlay.local.subscribe(OPS.changes, {}, onChange, { major: 1, onEnd }); }
    catch (error) { report('warn', 'Live updates are off: ' + message(error)); }
    queue = queue.then(load);
  })();
}

const testHostBundle = () => {
  const text = readFileSync(new URL('../inlay-test-host.mjs', import.meta.url), 'utf8');
  const exportLine = /\nexport const \{ mountInlayApp \} = inlayTestHost;\s*$/;
  if (!exportLine.test(text)) throw Error('sdk/inlay-test-host.mjs changed shape; update the development loader.');
  return text.replace(exportLine, '\n');
};

export function devLoaderSource({ appId, name }) {
  const config = { appId, name, operations: DEV_OPERATIONS };
  return `(() => {\n${testHostBundle()}\n(${devLoaderMain.toString()})(${JSON.stringify(config)}, inlayTestHost);\n})();\n`;
}
