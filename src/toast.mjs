// inlay.toast: short, non-blocking notices inside an app (SDK.md, "Notices").
// - Four kinds: info, success, warning, error. A notice is shown at once; a text-only copy (the kind and the text,
//   not the buttons) is announced to screen readers: info and success politely, warning and error at once. The
//   copies go into hidden live regions, added when the service starts and registered before the first copy is
//   added, so the first notice is announced too, and each region announces only what was added, not the notices
//   before it.
// - Focus never moves to a notice. An optional action is a real button, reachable with Tab; Escape inside a
//   notice closes it.
// - Only success closes on its own by default: it confirms something the user just did, whose result the app also
//   shows. Info, warning, error and any notice with an action stay until closed, because a notice that may be the
//   only place a fact appears must not vanish before the user can read it (WCAG 2.2.1 Timing Adjustable). An app may
//   give info, warning or error a duration only when the same information stays on screen; a notice with an action
//   always stays. The timer waits while the pointer or focus is on the notice and while the page is hidden.
// - With reduced motion (the host theme's reducedMotion, or the browser setting) notices appear and leave
//   without movement.
// - Colours follow the host theme (light or dark) in the Kinetic style: a white or dark card, a coloured edge
//   and icon, and the text colour of the page.

export const TOAST_KINDS = Object.freeze(['info', 'success', 'warning', 'error']);
// A browser timer holds its delay in a signed 32-bit count of milliseconds; a longer one fires at once
// (same reason as MAX_REFRESH_SECONDS in tile-contract.mjs).
export const MAX_TOAST_DURATION_MS = 2147483647;

// How long an info or success notice stays when the app does not say: 3 seconds to notice it, then 80 ms a
// character, which is about 12 characters a second. Average adult silent reading is about 238 words a
// minute, roughly 20 characters a second (Brysbaert, Journal of Memory and Language, 2019); the slower pace
// leaves room for slower readers. Pausing on hover and focus, and duration, cover the rest.
export function readingTime(text) {
  return 3000 + 80 * [...String(text ?? '')].length;
}

const isText = value => typeof value === 'string' && value.trim() !== '';

// Checks one request and works out how it behaves. Pure, so it is tested on its own.
export function toastPlan(options) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw toastError('A notice needs an options object.');
  const { kind = 'info', title, message, action, duration } = options;
  const unknown = Object.keys(options).find(key => !['kind', 'title', 'message', 'action', 'duration'].includes(key));
  if (unknown) throw toastError(`Unknown notice option: ${unknown}.`);
  if (!TOAST_KINDS.includes(kind)) throw toastError(`A notice kind is one of ${TOAST_KINDS.join(', ')}.`);
  if (!isText(message)) throw toastError('A notice needs a message.');
  if (title !== undefined && !isText(title)) throw toastError('A notice title must be text.');
  if (action !== undefined) {
    if (!action || typeof action !== 'object' || !isText(action.label) || typeof action.run !== 'function')
      throw toastError('A notice action needs a label and a run function.');
    const extra = Object.keys(action).find(key => !['label', 'run'].includes(key));
    if (extra) throw toastError(`Unknown notice action option: ${extra}.`);
  }
  if (duration !== undefined && duration !== null
    && (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0 || duration > MAX_TOAST_DURATION_MS))
    throw toastError(`A notice duration is milliseconds from 0 to ${MAX_TOAST_DURATION_MS}, or null to keep it open until it is closed.`);
  if (action !== undefined && duration) throw toastError('A notice with an action stays until it is closed, so it takes no duration.');
  // 0 and null keep the notice open; so does leaving it out for anything but a success without an action.
  const stays = duration === null || duration === 0 || action !== undefined || (duration === undefined && kind !== 'success');
  return {
    kind, title: title ?? null, message, action: action ? { label: action.label, run: action.run } : null,
    urgent: kind === 'warning' || kind === 'error',
    duration: stays ? null : duration ?? readingTime((title ? title + ' ' : '') + message)
  };
}

function toastError(message) { return Object.assign(TypeError(message), { code: 'INVALID_TOAST' }); }

const STYLE = `
:host{all:initial}
.stack{position:fixed;inset-block-start:12px;inset-inline-end:12px;z-index:2147483000;display:flex;flex-direction:column;
  width:min(400px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;pointer-events:none;
  font:14px/1.4 "Segoe UI",system-ui,-apple-system,sans-serif}
.list{display:flex;flex-direction:column;gap:8px}
.all{pointer-events:auto;align-self:flex-end;margin:0 0 6px;padding:3px 10px;border:1px solid var(--line);border-radius:3px;
  background:var(--surface);color:var(--text);box-shadow:0 2px 8px #0002}
.all[hidden]{display:none}
.all[data-theme=light]{--surface:#ffffff;--text:#17202c;--line:#c9d0da;--focus:#004fc4;--hover:#f0f2f5}
.all[data-theme=dark]{--surface:#232831;--text:#f0f2f5;--line:#4a5361;--focus:#b8d5ff;--hover:#2c323c}
.all:hover{background:var(--hover)}
.live{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.toast{pointer-events:auto;display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:4px 10px;align-items:start;
  padding:10px 10px 10px 12px;border:1px solid var(--line);border-inline-start:4px solid var(--edge);border-radius:4px;
  background:var(--surface);color:var(--text);box-shadow:0 4px 14px #0003;transition:opacity .18s ease,transform .18s ease}
.toast.entering{opacity:0;transform:translateY(-6px)}
.toast.leaving{opacity:0}
.stack.still .toast{transition:none;transform:none}
.icon{width:20px;height:20px;border-radius:50%;background:var(--edge);color:var(--on-edge);display:grid;place-items:center;
  font-weight:700;font-size:13px;line-height:1;margin-top:1px}
.body{min-width:0;overflow-wrap:anywhere}
.title{font-weight:600;margin:0 0 2px}
.message{margin:0;white-space:pre-line}
.buttons{display:flex;gap:4px;align-items:center}
button{font:inherit;color:inherit;background:transparent;border:1px solid transparent;border-radius:3px;cursor:pointer;padding:3px 8px}
button.act{color:var(--accent);border-color:var(--accent);font-weight:600}
button.close{width:28px;height:28px;padding:0;font-size:18px;line-height:1;color:var(--muted)}
button:hover{background:var(--hover)}
button:focus-visible{outline:2px solid var(--focus);outline-offset:1px}
.toast[data-theme=light]{--surface:#ffffff;--text:#17202c;--muted:#526071;--line:#c9d0da;--accent:#175bba;--focus:#004fc4;--hover:#0000000f;--on-edge:#ffffff}
.toast[data-theme=dark]{--surface:#232831;--text:#f0f2f5;--muted:#b4bcc9;--line:#4a5361;--accent:#91bdff;--focus:#b8d5ff;--hover:#ffffff14;--on-edge:#10141a}
.toast[data-theme=light][data-kind=info]{--edge:#1b6ac9}.toast[data-theme=light][data-kind=success]{--edge:#2e7d32}
.toast[data-theme=light][data-kind=warning]{--edge:#a85d00}.toast[data-theme=light][data-kind=error]{--edge:#c62828}
.toast[data-theme=dark][data-kind=info]{--edge:#79aef7}.toast[data-theme=dark][data-kind=success]{--edge:#7fcf83}
.toast[data-theme=dark][data-kind=warning]{--edge:#f2b35b}.toast[data-theme=dark][data-kind=error]{--edge:#ff8f8f}
.hidden-text{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
`;
const ICONS = { info: 'i', success: '✓', warning: '!', error: '×' };
const KIND_WORDS = { info: 'Information', success: 'Done', warning: 'Warning', error: 'Error' };

// root: the element notices are placed in (the app's body). theme: the host theme API when the host has one
// (current() gives { resolved, reducedMotion }); without it the browser's colour scheme and motion settings decide.
export function createToaster({ root, theme, windowRef = root?.ownerDocument?.defaultView ?? globalThis.window, signal } = {}) {
  let host, stack, list, all, polite, assertive, sequence = 0, registered = false, waiting = [], returnTo = null, lastOutside = null;
  const open = new Map();
  const doc = () => root.ownerDocument;
  const look = () => {
    const current = theme?.current?.();
    const dark = current?.resolved ? current.resolved === 'dark' : windowRef?.matchMedia?.('(prefers-color-scheme: dark)')?.matches === true;
    const still = current ? current.reducedMotion === true : windowRef?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
    return { scheme: dark ? 'dark' : 'light', still };
  };
  const restyle = () => {
    if (!stack) return; const { scheme, still } = look();
    stack.classList.toggle('still', still);
    all.dataset.theme = scheme;
    for (const entry of open.values()) entry.element.dataset.theme = scheme;
  };
  // With two or more notices open, one button closes them all, so a user is never left closing a stack one by one.
  const showAll = () => {
    if (!all) return;
    const hide = open.size < 2;
    // A focused Close all that hides hands focus on: to the notice left, else to where focus was before the notices.
    if (hide && !all.hidden && focused() === all) {
      const rest = [...open.values()][0]?.element.querySelector?.('button.close');
      if (rest) rest.focus?.(); else if (returnTo?.isConnected) { returnTo.focus?.(); returnTo = null; } else all.blur?.();
    }
    all.hidden = hide;
  };
  // The focused element inside the notices (the shadow root's own, or the page's where there is no shadow root).
  const focused = () => host?.shadowRoot ? host.shadowRoot.activeElement : root?.ownerDocument?.activeElement;
  const unsubscribe = theme?.subscribe?.(restyle);
  // The visible notices and what a screen reader says are kept apart. A notice is shown at once in a plain list; a
  // text-only copy goes into a hidden live region, so the announcement is the kind and the text, not the buttons.
  // Content added to a live region in the same task that created it may not be announced: assistive technology
  // registers the region when the page is next drawn. So announcements wait, in order, until one frame and one task
  // have passed after the regions were added (only a task when the page is hidden, where frames do not run).
  const ensure = () => {
    if (host?.isConnected) return;
    const d = doc();
    host = d.createElement('div'); host.dataset.inlayToasts = '';
    const shadow = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    const style = d.createElement('style'); style.textContent = STYLE;
    stack = d.createElement('section'); stack.className = 'stack'; stack.setAttribute('aria-label', 'Notifications');
    list = d.createElement('div'); list.className = 'list';
    all = d.createElement('button'); all.type = 'button'; all.className = 'all'; all.textContent = 'Close all'; all.hidden = true;
    all.addEventListener('click', () => clear());
    // Where focus was before it entered the notices, so closing the last one from the keyboard can give it back. The
    // page's last focused element outside the notices is tracked from its composed path, because relatedTarget is
    // retargeted to a shadow host when focus comes from inside another component.
    stack.addEventListener('focusin', event => {
      const from = lastOutside ?? event.relatedTarget;
      if (from && !stack.contains(from) && from !== host) returnTo = from;
    });
    // status is atomic by default, which would read every open notice again each time one is added. The urgent region
    // is a plain assertive live region, not role alert: screen readers speak an alert both as live text and as an
    // alert event, so a warning or error was heard twice.
    const region = (live, role) => {
      const node = d.createElement('div'); node.className = 'live';
      if (role) node.setAttribute('role', role);
      node.setAttribute('aria-live', live);
      node.setAttribute('aria-atomic', 'false'); node.setAttribute('aria-relevant', 'additions');
      return node;
    };
    polite = region('polite', 'status'); assertive = region('assertive', null);
    stack.append(all, list, assertive, polite); shadow.append(style, stack); root.append(host);
    restyle();
    registered = false;
    const ready = () => { if (!host) return; registered = true; for (const run of waiting.splice(0)) run(); };
    if (d.visibilityState !== 'hidden' && windowRef?.requestAnimationFrame) windowRef.requestAnimationFrame(() => windowRef.setTimeout(ready, 0));
    else windowRef.setTimeout(ready, 0);
  };
  const announce = run => { if (registered) run(); else waiting.push(run); };
  const leaving = new Set();

  function show(options) {
    if (signal?.aborted) throw Object.assign(Error('The app is closed'), { code: 'HOST_CLOSED' });
    const plan = toastPlan(options);
    ensure();
    const d = doc(), id = 'inlay-toast-' + (++sequence);
    const element = d.createElement('div'); element.className = 'toast entering'; element.id = id;
    element.dataset.kind = plan.kind; element.dataset.theme = look().scheme;
    const icon = d.createElement('span'); icon.className = 'icon'; icon.setAttribute('aria-hidden', 'true'); icon.textContent = ICONS[plan.kind];
    const body = d.createElement('div'); body.className = 'body';
    // The kind is in words first, because colour and icon alone do not carry it (WCAG 1.4.1).
    const kindWord = d.createElement('span'); kindWord.className = 'hidden-text'; kindWord.textContent = KIND_WORDS[plan.kind] + ': ';
    body.append(kindWord);
    if (plan.title) { const title = d.createElement('p'); title.className = 'title'; title.textContent = plan.title; body.append(title); }
    const text = d.createElement('p'); text.className = 'message'; text.textContent = plan.message; body.append(text);
    const buttons = d.createElement('div'); buttons.className = 'buttons';
    let resolveClosed; const closed = new Promise(resolve => { resolveClosed = resolve; });
    let timer = null, remaining = plan.duration, startedAt = 0, holds = new Set(), done = false, spoken = null;
    const stopTimer = () => {
      if (timer === null) return;
      windowRef.clearTimeout(timer); timer = null; remaining = Math.max(0, remaining - (Date.now() - startedAt));
    };
    const startTimer = () => {
      if (done || plan.duration === null || timer !== null || holds.size) return;
      startedAt = Date.now(); timer = windowRef.setTimeout(() => { timer = null; finish('timeout'); }, remaining);
    };
    const hold = reason => { holds.add(reason); stopTimer(); };
    const release = reason => { holds.delete(reason); startTimer(); };
    function finish(reason) {
      if (done) return;
      // Closing a notice that holds keyboard focus moves focus to the next notice (or the one before), else back to
      // where it was before the notices, so a keyboard user does not land on the page body.
      const active = focused();
      const hadFocus = Boolean(active && element.contains?.(active));
      const shown = [...list.children], openNow = new Set([...open.values()].map(entry => entry.element));
      const others = shown.filter(other => other !== element && openNow.has(other));
      const after = others.find(other => shown.indexOf(other) > shown.indexOf(element)) ?? others.at(-1);
      done = true; stopTimer(); open.delete(id); showAll();
      if (hadFocus) {
        const target = after?.querySelector?.('button.close') ?? (returnTo?.isConnected ? returnTo : null);
        if (target) target.focus?.({ preventScroll: Boolean(after) }); else active.blur?.();
        if (!after) returnTo = null;
      }
      // A closed notice can no longer be reached while it fades out.
      element.inert = true;
      // closed settles now; only the fade-out waits. The live regions stay in the page for the next notice.
      resolveClosed(reason);
      spoken?.remove();
      const leave = () => { leaving.delete(element); element.remove(); };
      if (look().still || !windowRef?.requestAnimationFrame) leave();
      else { leaving.add(element); element.classList.add('leaving'); windowRef.setTimeout(leave, 180); }
    }
    if (plan.action) {
      const act = d.createElement('button'); act.type = 'button'; act.className = 'act'; act.textContent = plan.action.label;
      act.addEventListener('click', () => {
        if (done) return;
        let result;
        try { result = plan.action.run(); } catch (error) { report(error); }
        Promise.resolve(result).catch(report);
        finish('action');
      });
      buttons.append(act);
    }
    const close = d.createElement('button'); close.type = 'button'; close.className = 'close'; close.textContent = '×';
    // Named for its notice, so a keyboard user knows which one it closes.
    close.setAttribute('aria-label', 'Close notice: ' + (plan.title ?? plan.message)); close.addEventListener('click', () => finish('dismissed'));
    buttons.append(close);
    element.append(icon, body, buttons);
    element.addEventListener('pointerenter', () => hold('pointer'));
    element.addEventListener('pointerleave', () => release('pointer'));
    element.addEventListener('focusin', () => hold('focus'));
    element.addEventListener('focusout', event => { if (!element.contains?.(event.relatedTarget)) release('focus'); });
    element.addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation?.(); finish('dismissed'); } });
    open.set(id, { element, finish, hold, release });
    if (doc().visibilityState === 'hidden') hold('hidden');
    // The reading time starts only once this notice has been drawn and announced, so even a very short duration is
    // seen and heard. Each notice waits for its own frame, not only the first one.
    hold('drawn'); hold('spoken');
    list.append(element); showAll();
    // Newest last: when the stack is taller than the window, it scrolls so the newest notice is in view.
    if (stack.scrollHeight > stack.clientHeight) stack.scrollTop = stack.scrollHeight;
    const drawn = () => { element.classList.remove('entering'); release('drawn'); };
    if (look().still || !windowRef?.requestAnimationFrame) drawn();
    else windowRef.requestAnimationFrame(drawn);
    announce(() => {
      if (done) return;
      spoken = d.createElement('p');
      spoken.textContent = KIND_WORDS[plan.kind] + ': ' + (plan.title ? plan.title + '. ' : '') + plan.message;
      (plan.urgent ? assertive : polite).append(spoken);
      release('spoken');
    });
    return Object.freeze({ id, closed, dismiss: () => finish('dismissed') });
  }
  const report = error => { try { (windowRef?.reportError ?? globalThis.reportError ?? (e => globalThis.console?.error?.(e)))(error); } catch {} };
  const visibility = () => {
    const hidden = doc()?.visibilityState === 'hidden';
    for (const entry of open.values()) hidden ? entry.hold('hidden') : entry.release('hidden');
  };
  doc()?.addEventListener?.('visibilitychange', visibility);
  const track = event => {
    const target = event.composedPath?.()[0] ?? event.target;
    if (!target || target === host || host?.contains?.(target) || stack?.contains?.(target)) return;
    lastOutside = target;
  };
  doc()?.addEventListener?.('focusin', track, true);
  // Close all hides itself as the notices close; showAll and finish hand its focus back.
  const clear = () => { for (const entry of [...open.values()]) entry.finish('dismissed'); };
  const dispose = () => {
    clear(); unsubscribe?.(); doc()?.removeEventListener?.('visibilitychange', visibility);
    doc()?.removeEventListener?.('focusin', track, true); lastOutside = returnTo = null;
    // Fading notices go with the host at once; their closed promises have already settled.
    for (const element of leaving) element.remove();
    leaving.clear(); waiting = [];
    host?.remove(); host = null;
  };
  signal?.addEventListener?.('abort', dispose, { once: true });
  // The live regions are added when the notice service starts, not with the first notice: a screen reader registers
  // a region only some time after it appears, and the first notice on a page was not announced (NVDA, 2026-12-15).
  if (root?.ownerDocument && !signal?.aborted) ensure();
  const kindCall = kind => (message, options = {}) => show({ ...options, kind, message });
  return {
    api: Object.freeze({ show, clear, info: kindCall('info'), success: kindCall('success'), warning: kindCall('warning'), error: kindCall('error') }),
    dispose
  };
}
