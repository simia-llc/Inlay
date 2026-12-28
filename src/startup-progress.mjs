import { BRAND_STYLE, brandScope, createMarkElement, createLogoElement, paletteStyle } from './loading-brand.mjs';

// While a full-page loading screen is up, the Kinetic busy overlay (z-index 99999, grey) would sit over it whenever
// Kinetic has requests in flight. Hiding that overlay, rather than stacking the screen above it, leaves Kinetic
// dialogs raised during startup where they always were.
export const KINETIC_BUSY_QUIET = '.ngx-spinner-overlay{visibility:hidden!important}';

const labels = { resolving: 'Checking access and version', opening: 'Opening package', inventory: 'Checking package files', download: 'Downloading package files', verifying: 'Verifying package files', cache: 'Reading verified browser cache', assembling: 'Preparing application', mounting: 'Opening application', handshaking: 'Connecting application', ready: 'Ready', failed: 'Unable to open application', disconnected: 'Connection interrupted' };

export function createStartupProgress({ instanceId, onChange = () => {} }) {
  let current, entries = new Map(), completed = new Map(), closed = false;
  const emit = () => { const value = snapshot(); onChange(value); return value; };
  function snapshot() {
    if (!current) return null;
    const total = [...entries.values()].reduce((a, b) => a + b, 0);
    const bytes = [...completed.values()].reduce((a, b) => a + b, 0);
    const measured = current.phase === 'download' && entries.size > 0 && Number.isSafeInteger(total) && total > 0 && Number.isSafeInteger(bytes) && bytes <= total;
    return { ...current, instanceId, label: current.label ?? labels[current.phase] ?? current.phase, progressKind: measured ? 'download' : 'indeterminate', ...(measured ? { bytes, totalBytes: total, percent: 100 * bytes / total } : {}) };
  }
  const valid = generation => !closed && current?.generation === generation;
  return Object.freeze({ snapshot, begin(generation, appName) { if (closed) return; entries = new Map(); completed = new Map(); current = { generation, appName, phase: 'resolving', details: [], notices: [] }; return emit(); },
    update(generation, event) {
      if (!valid(generation)) return false;
      if (event.appName) current.appName = event.appName;
      if (event.phase === 'download-plan') {
        entries = new Map(Object.entries(event.entries));
        if ([...entries.values()].some(size => !Number.isSafeInteger(size) || size < 0)) entries.clear();
        current.phase = 'download'; current.representation = event.representation ?? 'extracted package files';
      } else if (event.phase === 'entry') {
        const size = entries.get(event.path);
        const bytes = event.bytesTransferred;
        if (Number.isSafeInteger(bytes) && bytes >= 0 && size !== undefined && bytes <= size) completed.set(event.path, Math.max(completed.get(event.path) ?? 0, bytes));
        current.phase = 'download'; current.currentFile = event.path;
      } else if (event.notice) {
        if (!current.notices.includes(event.notice)) current.notices.push(event.notice);
      } else { current.phase = event.phase ?? current.phase; current.label = event.label; if (event.error) current.error = event.error; }
      if (event.detail && current.details.at(-1) !== event.detail) current.details.push(event.detail);
      return emit();
    }, close() { closed = true; entries.clear(); completed.clear(); } });
}

// One renderer per native region. Progress changes coalesce; phase changes render
// immediately. The native details element supplies keyboard behavior.
// brand: undefined = Inlay's default; 'pending' = not known yet (the centre stays empty rather
// than flashing Inlay's tiles); null = no brand; otherwise a composed brand from loading-brand.mjs composeBrand.
export function createStartupRenderer({ documentRef = globalThis.document, requestFrame = globalThis.requestAnimationFrame, cancelFrame = globalThis.cancelAnimationFrame, embedded = false, fullPage = !embedded, retry, theme, brand, fadeMs = 200 } = {}) {
  let widget, cover, panel, title, activity, bar, detail, notices, latest, scheduled, fallback, closed = false, themeObserver, themeWindow, originalPosition;
  let symbol, brandSlot, titleRow, badge, tagline, companyLogo, brandSheet, busyQuiet, appliedBrand, appliedStill, brandBroken, fading;
  const scope = brandScope();
  const syncTheme = () => {
    let selected = typeof theme === 'function' ? theme() : theme;
    if (!selected) for (let node = widget; node; node = node.parentElement) { const value = node.getAttribute?.('data-theme'); if (['dark', 'light'].includes(value)) { selected = value; break; } }
    if (!selected) selected = documentRef?.documentElement?.getAttribute?.('data-theme');
    if (!['dark', 'light'].includes(selected)) { try { selected = themeWindow?.localStorage?.getItem('inlay.theme'); } catch {} }
    // Match Inlay's established dark default when no preference is available.
    cover?.setAttribute('data-theme', selected === 'light' ? 'light' : 'dark');
  };
  const storageChanged = event => { if (event.key === 'inlay.theme' || event.key === null) syncTheme(); };
  function remove() {
    clearTimeout(fading); fading = undefined;
    themeObserver?.disconnect(); themeObserver = undefined; themeWindow?.removeEventListener?.('storage', storageChanged); themeWindow = undefined;
    cover?.remove(); cover = undefined; appliedBrand = undefined; appliedStill = undefined; brandBroken = false;
    if (originalPosition !== undefined && widget?.style.position === 'relative') widget.style.position = originalPosition;
    originalPosition = undefined;
  }
  const reducedMotion = () => { try { return !!themeWindow?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches; } catch { return false; } };
  // Ready: the cover stops taking input at once and fades out over fadeMs; the app is never held back.
  function finish() {
    if (!cover || !fadeMs || reducedMotion() || !themeWindow?.setTimeout) { remove(); return; }
    if (fading) return;
    cover.style.pointerEvents = 'none'; cover.style.transition = `opacity ${fadeMs}ms ease`; cover.style.opacity = '0';
    fading = themeWindow.setTimeout(remove, fadeMs);
  }
  // Brand slots: the centre mark (or Inlay's tiles), a badge beside the title, the tagline and the company logo.
  // Rebuilt only when the brand changes, or when the mark must stop (failure, reduced motion). A brand that fails to
  // render falls back to Inlay's default look; it never removes the cover or reaches the launch.
  const clearBrand = () => {
    brandSlot.replaceChildren(); brandSlot.className = '';
    badge?.remove(); badge = undefined; companyLogo?.remove(); companyLogo = undefined;
    tagline.textContent = ''; tagline.hidden = true; brandSheet.textContent = '';
    cover.removeAttribute('data-branded'); cover.removeAttribute('data-inlay-brand');
  };
  function applyBrand(still) {
    if (!cover || (appliedBrand === brand && appliedStill === still)) return;
    const centreOnly = appliedBrand === brand; appliedBrand = brand; appliedStill = still;
    const composed = brand && brand !== 'pending' && typeof brand === 'object' ? brand : null;
    try {
      if (centreOnly && !brandBroken) { if (composed?.centre) brandSlot.replaceChildren(createMarkElement(documentRef, composed.centre, { still })); return; }
      clearBrand(); brandBroken = false;
      if (brand === 'pending') brandSlot.className = 'inlay-brand-pending';
      else if (composed?.centre) brandSlot.append(createMarkElement(documentRef, composed.centre, { still }));
      if (composed?.badge) { badge = createLogoElement(documentRef, composed.badge, 'inlay-brand-badge'); if (titleRow.prepend) titleRow.prepend(badge); else titleRow.append(badge); }
      tagline.textContent = composed?.tagline ?? ''; tagline.hidden = !composed?.tagline;
      if (composed?.companyLogo) { companyLogo = createLogoElement(documentRef, composed.companyLogo, 'inlay-brand-company'); if (notices.before) notices.before(companyLogo); else panel.append(companyLogo); }
      brandSheet.textContent = composed ? paletteStyle(composed.palette, scope) : '';
      if (composed) { cover.setAttribute('data-branded', ''); cover.setAttribute('data-inlay-brand', scope); }
    } catch { brandBroken = true; try { clearBrand(); } catch {} }
  }
  function render() {
    if (scheduled !== undefined) cancelFrame?.(scheduled); scheduled = undefined; clearTimeout(fallback); fallback = undefined;
    if (closed || !widget || !latest) return;
    if (latest.phase === 'ready' && !latest.notices?.length) { finish(); return; }
    if (fading) { clearTimeout(fading); fading = undefined; cover.style.opacity = ''; cover.style.transition = ''; cover.style.pointerEvents = ''; }
    if (!cover) {
      cover = documentRef.createElement('div'); cover.className = 'inlay-status';
      cover.style.cssText = `position:${fullPage ? 'fixed' : 'absolute'};inset:0;z-index:${fullPage ? '10000' : '5'};display:flex;align-items:center;justify-content:center;box-sizing:border-box;padding:${embedded ? '12px' : '24px'};background:var(--inlay-start-bg);color:var(--inlay-start-fg);font:14px Segoe UI,system-ui,sans-serif;overflow:auto`;
      const style = documentRef.createElement('style'); style.textContent = `
.inlay-status{--inlay-start-bg:#101620;--inlay-start-fg:#e9f0fa;--inlay-start-muted:#9aaac0;--inlay-start-accent:#83bfff;--inlay-start-track:#293547;--inlay-start-glow:#83bfff20;color-scheme:dark}
.inlay-status[data-theme="light"]{--inlay-start-bg:#f4f7fb;--inlay-start-fg:#203047;--inlay-start-muted:#52647b;--inlay-start-accent:#246bbc;--inlay-start-track:#dce5ef;--inlay-start-glow:#246bbc15;color-scheme:light}
.inlay-status .inlay-start-symbol{position:relative;display:grid;grid-template-columns:repeat(3,22px);gap:5px;width:max-content;margin:0 auto 32px;transform:rotate(-12deg)}
.inlay-status .inlay-start-symbol:before{content:"";position:absolute;inset:-55px;border-radius:50%;background:radial-gradient(circle,var(--inlay-start-glow),transparent 68%);pointer-events:none}
.inlay-status .inlay-start-tile{width:22px;height:22px;border-radius:5px;background:var(--inlay-start-accent);animation:inlay-start-weave 2.6s cubic-bezier(.4,0,.2,1) infinite;animation-delay:var(--delay);will-change:transform,opacity}
@keyframes inlay-start-weave{0%,12%,88%,100%{transform:translate(0,0) rotate(0);opacity:.95}45%,55%{transform:translate(var(--dx),var(--dy)) rotate(90deg) scale(.7);opacity:.38}}
.inlay-status .inlay-loading-motion{animation:inlay-loading 1.3s linear infinite;transform-origin:left}
@keyframes inlay-loading{0%{transform:translateX(-100%)}100%{transform:translateX(350%)}}
.inlay-status[data-phase="failed"] .inlay-start-tile,.inlay-status[data-phase="disconnected"] .inlay-start-tile,.inlay-status[data-phase="ready"] .inlay-start-tile{animation:none;will-change:auto}
.inlay-status{--inlay-start-error:#ff9a8f}.inlay-status[data-theme="light"]{--inlay-start-error:#b3261e}
.inlay-status[data-phase="failed"] .inlay-start-track,.inlay-status[data-phase="disconnected"] .inlay-start-track{display:none}
.inlay-status[data-phase="failed"] .inlay-start-activity,.inlay-status[data-phase="disconnected"] .inlay-start-activity{color:var(--inlay-start-error);font-weight:600}
.inlay-status[data-phase="failed"] .inlay-start-tile,.inlay-status[data-phase="disconnected"] .inlay-start-tile{opacity:.4}
.inlay-status .inlay-start-details summary{color:var(--inlay-start-fg);text-decoration:underline;text-underline-offset:2px}
@media(prefers-reduced-motion:reduce){.inlay-status .inlay-start-tile,.inlay-status .inlay-loading-motion{animation:none;will-change:auto}}
${BRAND_STYLE}`;
      brandSheet = documentRef.createElement('style'); busyQuiet = documentRef.createElement('style');
      panel =documentRef.createElement('div'); panel.style.cssText = 'width:min(100%,340px);box-sizing:border-box;padding:16px;overflow-wrap:anywhere;text-align:center';
      symbol = documentRef.createElement('div'); symbol.className = 'inlay-start-symbol'; symbol.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 9; i++) { const tile = documentRef.createElement('span'); tile.className = 'inlay-start-tile'; tile.style.cssText = `--dx:${(i % 3 - 1) * 17}px;--dy:${(Math.floor(i / 3) - 1) * 17}px;--delay:${-(i % 3 + Math.floor(i / 3)) * .12}s`; symbol.append(tile); }
      brandSlot = documentRef.createElement('div'); brandSlot.hidden = true;
      titleRow = documentRef.createElement('div'); titleRow.className = 'inlay-brand-title';
      tagline = documentRef.createElement('p'); tagline.className = 'inlay-brand-tagline'; tagline.hidden = true;
      title = documentRef.createElement('strong'); titleRow.append(title); activity = documentRef.createElement('p'); activity.className = 'inlay-start-activity'; activity.setAttribute('aria-live', 'polite');
      activity.style.cssText = 'color:var(--inlay-start-muted);margin:10px 0 20px';
      const track = documentRef.createElement('div'); track.className = 'inlay-start-track'; track.setAttribute('role', 'progressbar'); track.setAttribute('aria-label', 'Application startup'); track.style.cssText = 'height:3px;overflow:hidden;background:var(--inlay-start-track);border-radius:4px';
      bar = documentRef.createElement('div'); bar.style.cssText = 'height:100%;background:var(--inlay-start-accent)'; track.append(bar);
      const details = documentRef.createElement('details'); const summary = documentRef.createElement('summary'); summary.textContent = 'Details'; summary.style.cssText = 'cursor:pointer;margin-top:12px'; detail = documentRef.createElement('pre'); detail.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;font:12px system-ui'; details.append(summary, detail);
      details.className = 'inlay-start-details'; details.style.cssText = 'color:var(--inlay-start-muted);text-align:left';
      notices = documentRef.createElement('div'); notices.setAttribute('role', 'status'); panel.append(symbol, brandSlot, titleRow, tagline, activity, track, notices, details); cover.append(style, brandSheet, busyQuiet, panel);
      themeWindow = documentRef.defaultView ?? globalThis.window;
      if (!fullPage && themeWindow?.getComputedStyle?.(widget)?.position === 'static') { originalPosition = widget.style.position; widget.style.position = 'relative'; }
      // A page cover must escape the native editor/view's initial dimensions
      // and overflow clipping. The same owner removes this portal on readiness.
      (fullPage ? documentRef.body ?? widget : widget).append(cover); syncTheme(); themeWindow?.addEventListener?.('storage', storageChanged);
      if (themeWindow?.MutationObserver) { themeObserver = new themeWindow.MutationObserver(syncTheme); const nodes = new Set([documentRef.documentElement]); for (let node = widget; node; node = node.parentElement) nodes.add(node); for (const node of nodes) if (node) themeObserver.observe(node, { attributes: true, attributeFilter: ['data-theme'] }); }
    }
    const stopped = ['failed', 'disconnected'].includes(latest.phase);
    applyBrand(stopped || reducedMotion());
    cover.setAttribute('data-phase', latest.phase);
    // The rule lives in the cover, so it goes with it; a ready notice in the corner leaves the overlay alone.
    busyQuiet.textContent = fullPage && latest.phase !== 'ready' ? KINETIC_BUSY_QUIET : '';
    title.textContent = latest.appName || 'Inlay application';
    activity.textContent = latest.error ?? latest.label;
    const track = bar.parentElement, measured = latest.progressKind === 'download';
    track.setAttribute('aria-label', measured ? 'Download progress' : latest.label);
    if (measured) { track.setAttribute('aria-valuemin', '0'); track.setAttribute('aria-valuemax', '100'); track.setAttribute('aria-valuenow', String(latest.percent)); bar.style.width = `${latest.percent}%`; bar.className = ''; cover.setAttribute('data-progress', ''); cover.style.setProperty?.('--inlay-progress-percent', `${latest.percent}%`); }
    else { for (const name of ['aria-valuenow', 'aria-valuemin', 'aria-valuemax']) track.removeAttribute(name); bar.style.width = '30%'; bar.className = ['failed', 'disconnected', 'ready'].includes(latest.phase) ? '' : 'inlay-loading-motion'; cover.removeAttribute('data-progress'); }
    detail.textContent = [latest.currentFile, ...(latest.details ?? []), ...(measured ? [`Download (${latest.representation}): ${latest.bytes} / ${latest.totalBytes} bytes (${latest.percent.toFixed(1)}%)`] : [])].filter(Boolean).join('\n');
    notices.replaceChildren(); for (const message of latest.notices ?? []) { const p = documentRef.createElement('p'); p.textContent = message; notices.append(p); }
    panel.querySelector('button')?.remove();
    if (['failed', 'disconnected'].includes(latest.phase) && retry) { const button = documentRef.createElement('button'); button.textContent = 'Retry connection'; button.onclick = retry; panel.append(button); }
    // A launch that fails before its brand is known shows Inlay's (stopped) tiles rather than an empty centre.
    const centre = brandBroken ? 'tiles' : brand === 'pending' ? (stopped ? 'tiles' : 'pending') : brand?.centre ? 'brand' : 'tiles', showCentre = latest.phase !== 'ready';
    symbol.hidden = !showCentre || centre !== 'tiles'; brandSlot.hidden = !showCentre || centre === 'tiles';
    if (latest.phase === 'ready') { cover.style.inset = 'auto 12px 12px'; cover.style.padding = '0'; cover.style.background = 'var(--inlay-start-bg)'; panel.querySelector('[role="progressbar"]').hidden = true; }
    else { cover.style.inset = '0'; cover.style.background = 'var(--inlay-start-bg)'; panel.querySelector('[role="progressbar"]').hidden = false; }
  }
  // Two composed brands are the same when their JSON is; a value that cannot be compared counts as a change.
  const sameBrand = (a, b) => { if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false; try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; } };
  // Presentation is best-effort and never a prerequisite for application startup.
  function safeRender() { try { render(); } catch { remove(); } }
  return Object.freeze({ setRetry(value) { retry = value; }, setBrand(value) { if (closed || value === brand || sameBrand(value, brand)) return; brand = value; if (cover) safeRender(); }, get brand() { return brand; }, attach(value) { if (closed) return; if (widget !== value) remove(); widget = value; safeRender(); }, update(value) { if (closed || !value) return; const phaseChanged = latest?.phase !== value.phase; latest = value; if (phaseChanged || !requestFrame || value.phase === 'ready') safeRender(); else if (scheduled === undefined) {
    scheduled = requestFrame(safeRender);
    // A busy or background browser tab can stop animation frames while its
    // request callbacks still run. A task-turn fallback keeps facts current;
    // it adds no display delay, guessed percentage or startup wait.
    fallback = setTimeout(safeRender, 0);
  } }, dispose() { closed = true; if (scheduled !== undefined) cancelFrame?.(scheduled); clearTimeout(fallback); remove(); widget = undefined; } });
}
