// Applications > Loading screen (administrator guide, "Loading screen"): the site's optional loading screen brand. Administrators
// upload a mark, choose its motion, colours and tagline, and see the real loading screen update as they edit.
// Saving writes the brand with the catalog's registry hash (brand.site.put), so a changed registry refuses the write.
import { BRAND_MOTIONS, BRAND_PALETTE_KEYS, DEFAULT_PALETTE, brandRefusals, checkBrand, composeBrand } from '../src/loading-brand.mjs';
import { createStartupRenderer } from '../src/startup-progress.mjs';
import { askDiscard, closeGuard, watchUnsaved } from './unsaved.mjs';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null));
  return node;
};
const MOTION_LABELS = {
  breathe: 'Breathe (gentle pulse)',
  spin: 'Spin (round marks)',
  sweep: 'Sweep (light band)',
  draw: 'Draw (outlines draw on)',
  weave: 'Weave (parts drift and return)',
  fill: 'Fill (fills with download progress)',
  still: 'Still',
  own: 'Own animation (the SVG animates itself)'
};
const COLOUR_LABELS = { background: 'Background', text: 'Text', muted: 'Muted text', accent: 'Accent', track: 'Progress track' };
// The preview's example app mark: a plain rounded square, so the company's slots are easy to see next to it.
const EXAMPLE_APP = {
  mark: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="6" y="6" width="52" height="52" rx="14" fill="#7c8da3"/><path d="M20 40l10-16 8 11 6-7 6 12z" fill="#ffffff"/></svg>',
  motion: 'breathe'
};

// A brand as the form holds it, with every field in a fixed order and its default filled in, so a saved brand and
// the same brand re-read from the form compare equal.
export function brandFormKey(brand) {
  const value = brand ?? {};
  // Colour fields answer long, lower-case hex ("#aabbcc"); a saved "#ABC" is the same colour.
  const colour = text => typeof text !== 'string'
    ? null
    : (/^#[0-9a-f]{3}$/i.test(text) ? '#' + text.slice(1).split('').map(c => c + c).join('') : text).toLowerCase();
  const palette = ['light', 'dark'].map(theme => BRAND_PALETTE_KEYS.map(key => colour(value.palette?.[theme]?.[key])));
  return JSON.stringify([value.mark ?? null, value.motion ?? 'breathe', value.markOnEveryApp === true, String(value.tagline ?? '').trim(), palette]);
}

// Close and Escape ask before discarding unsaved edits (closeGuard and askDiscard in web/unsaved.mjs, shared with the
// menu item window).
const DISCARD_TEXT = 'Your changes to the loading screen have not been saved. Discard them, or keep editing and select Save.';

const pickSvg = () => new Promise(resolve => {
  const input = el('input', { type: 'file', accept: '.svg,image/svg+xml' });
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return resolve(null);
    file.text().then(text => resolve({ name: file.name, text }), () => resolve(null));
  };
  input.oncancel = () => resolve(null);
  input.click();
});

export function showLoadingBrand({ host, getCatalog, refresh }) {
  const saved = getCatalog()?.loadingBrand ?? null;
  const draft = structuredClone(saved ?? {});
  let savedKey = brandFormKey(saved);
  const unsaved = () => brandFormKey(draft) !== savedKey;
  let markName = draft.mark ? 'Current mark' : '';
  const dialog = el('dialog', { className: 'settings-dialog loading-brand-dialog' }); dialog.setAttribute('aria-labelledby', 'loading-brand-title');
  dialog.style.cssText = 'width:min(920px,96vw)';
  const status = el('p', { className: 'status', role: 'status' });
  const problems = el('ul', { className: 'loading-brand-problems' });
  const say = (text, error = false) => { status.textContent = text; status.classList.toggle('error', error); };

  // --- Preview: the real renderer, embedded in a box -----------------------------------------------------------------
  const preview = el('div', { className: 'loading-brand-preview' });
  preview.style.cssText =
    'position:relative;height:440px;border-radius:12px;overflow:hidden;border:1px solid var(--line,#8886)';
  preview.setAttribute('data-theme', document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
  const renderer = createStartupRenderer({ documentRef: document, embedded: true, fadeMs: 0 });
  renderer.attach(preview);
  let withAppMark = false, phase = 'resolving', percent = 0, ticker;
  const stopTicker = () => { clearInterval(ticker); ticker = undefined; };
  const showPhase = () => {
    const appName = withAppMark ? 'Example app' : 'An app without its own brand';
    if (phase === 'download')
      renderer.update({
        phase: 'download', appName, label: 'Downloading package files', progressKind: 'download', percent,
          bytes: percent, totalBytes: 100, representation: 'example package', details: []
      });
    // The failed screen's Details shows what the app's own failure reports; the preview gives it example lines.
    else if (phase === 'failed')
      renderer.update({
        phase: 'failed',
          appName,
          label: 'Unable to open application',
          error: 'Example: the connection was refused.',
          progressKind: 'indeterminate',
          details: ['Example: checking access and version', 'Example: the connection was refused.']
      });
    else renderer.update({ phase: 'resolving', appName, label: 'Checking access and version', progressKind: 'indeterminate', details: [] });
  };
  const choice = (label, action, pressed) => {
    const b = el('button', { type: 'button', className: 'secondary', textContent: label, onclick: () => {
      action();
      controls.querySelectorAll('button[data-group="' + b.dataset.group + '"]').forEach(x => x.setAttribute(
        'aria-pressed', String(x === b)
      ));
    } });
    return b;
  };
  const controls = el('div', { className: 'actions' });
  const group = (name, buttons) => { buttons.forEach((b, n) => { b.dataset.group = name; b.setAttribute('aria-pressed', String(n === 0)); }); return buttons; };
  controls.append(
    ...group('phase', [
      choice('Loading', () => {
        stopTicker();
        phase = 'resolving';
        showPhase();
      }),
      choice('Downloading', () => {
        stopTicker();
        phase = 'download';
        percent = 0;
        ticker = setInterval(
          () => {
            percent = (percent + 4) % 104;
            showPhase();
          },
          120
        );
        showPhase();
      }),
      choice('Failed', () => {
        stopTicker();
        phase = 'failed';
        showPhase();
      })
    ]),
    ...group('app', [
      choice('App without a brand', () => {
        withAppMark = false;
        applyDraft();
      }),
      choice('App with its own mark', () => {
        withAppMark = true;
        applyDraft();
      })
    ]),
    ...group('theme', [
      choice(preview.getAttribute('data-theme') === 'light' ? 'Light' : 'Dark', () => {}),
      choice(preview.getAttribute('data-theme') === 'light' ? 'Dark' : 'Light', () => {})
    ])
  );
  // The theme pair flips the preview's data-theme; the renderer follows it.
  const themeButtons = controls.querySelectorAll('button[data-group="theme"]');
  themeButtons.forEach(b => {
    b.onclick = () => {
      preview.setAttribute('data-theme', b.textContent.toLowerCase());
      themeButtons.forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    };
  });

  // --- Editing ---------------------------------------------------------------------------------------------------------
  const markLabel = el('span', { textContent: markName || 'No mark (Inlay tiles)' });
  const motion = el('select', {}, ...BRAND_MOTIONS.map(value => el('option', { value, textContent: MOTION_LABELS[value] })));
  motion.value = draft.motion ?? 'breathe';
  const everywhere = el('input', { type: 'checkbox', checked: draft.markOnEveryApp === true });
  everywhere.style.cssText = 'width:auto;display:inline-block;margin:0;flex:none';
  const tagline = el('input', { type: 'text', value: draft.tagline ?? '', placeholder: 'Optional line under the app name' }); tagline.style.width = '100%';
  const colourTable = el('table', { className: 'loading-brand-colours' });
  colourTable.append(el('tr', {}, el('th', { textContent: '' }), el('th', { textContent: 'Light' }), el('th', { textContent: 'Dark' })));
  const colourInputs = {};
  for (const key of BRAND_PALETTE_KEYS) {
    const row = el('tr', {}, el('th', { textContent: COLOUR_LABELS[key], scope: 'row' }));
    for (const theme of ['light', 'dark']) {
      const set = el('input', { type: 'checkbox', checked: !!draft.palette?.[theme]?.[key], title: 'Use this color' });
      const pick = el('input', { type: 'color', value: expand(draft.palette?.[theme]?.[key] ?? DEFAULT_PALETTE[theme][key]) });
      pick.oninput = () => { set.checked = true; readForm(); }; set.onchange = readForm;
      colourInputs[theme + '.' + key] = { set, pick };
      row.append(el('td', {}, set, ' ', pick));
    }
    colourTable.append(row);
  }
  function expand(hex) { return hex.length === 4 ? '#' + hex.slice(1).split('').map(c => c + c).join('') : hex; }

  function readForm() {
    draft.motion = motion.value; draft.markOnEveryApp = everywhere.checked;
    if (tagline.value.trim()) draft.tagline = tagline.value.trim(); else delete draft.tagline;
    const palette = {};
    for (const [id, { set, pick }] of Object.entries(colourInputs)) {
      if (!set.checked) continue;
      const [theme, key] = id.split('.');
      (palette[theme] ??= {})[key] = pick.value;
    }
    if (Object.keys(palette).length) draft.palette = palette; else delete draft.palette;
    applyDraft();
  }
  let checked = { brand: null, problems: [] };
  function applyDraft() {
    const candidate = { ...draft }; if (!candidate.mark) delete candidate.mark; if (candidate.markOnEveryApp === false) delete candidate.markOnEveryApp;
    checked = checkBrand(candidate, { site: true });
    problems.replaceChildren(...checked.problems.map(text => el('li', { textContent: text })));
    renderer.setBrand(composeBrand({ app: withAppMark ? EXAMPLE_APP : null, site: checked.brand }));
    showPhase();
  }
  motion.onchange = readForm; everywhere.onchange = readForm; tagline.oninput = readForm;

  const upload = el('button', { type: 'button', className: 'secondary', textContent: 'Upload SVG mark', onclick: async () => {
    const file = await pickSvg(); if (!file) return;
    const test = checkBrand({ mark: file.text }, { site: true });
    if (test.problems.length) { say(test.problems.join(' '), true); return; }
    draft.mark = file.text; markLabel.textContent = file.name; say(''); readForm(); markChanged();
  } });
  const clearMark = el('button', {
    type: 'button',
    className: 'secondary',
    textContent: 'No mark',
    onclick: () => {
      delete draft.mark;
      markLabel.textContent = 'No mark (Inlay tiles)';
      readForm();
    }
  });

  const save = el('button', { type: 'button', textContent: 'Save', onclick: async () => {
    readForm();
    const refusals = brandRefusals(checked.problems);
    if (refusals.length) { say('Fix the problems listed before saving.', true); return; }
    await write(checked.brand, 'Loading screen saved. Apps show it on their next launch.');
  } });
  const remove = el('button', {
    type: 'button',
    className: 'secondary',
    textContent: 'Use Inlay default',
    onclick: () => write(null, 'Loading screen brand removed. Apps show Inlay\'s default.')
  });
  // Close and Escape ask before discarding edits that were not saved (unsaved compares the form with what was
  // last saved or read). The question opens with Keep editing focused.
  const close = el('button', { type: 'button', className: 'secondary', textContent: 'Close', onclick: () => requestClose() });
  const requestClose = closeGuard({ unsaved: () => { readForm(); return unsaved(); }, ask: () => askDiscard(dialog, DISCARD_TEXT), close: () => dialog.close() });
  dialog.addEventListener('cancel', event => { event.preventDefault(); requestClose(); });
  // Leaving Applications with these edits not saved asks first too.
  // The uploaded mark lands after the click that picked it, so it counts as a change when it lands.
  const markChanged = watchUnsaved({ dialog, unsaved: () => { readForm(); return unsaved(); }, summary: 'Loading screen changes not saved' });
  // After a write the editor shows what was saved (after "Use Inlay default", an empty brand), so a later Save never
  // writes back a brand the administrator just removed.
  function loadForm(value) {
    for (const key of Object.keys(draft)) delete draft[key];
    Object.assign(draft, structuredClone(value ?? {}));
    if (!draft.mark) markLabel.textContent = 'No mark (Inlay tiles)'; else if (!value) markLabel.textContent = 'Current mark';
    motion.value = draft.motion ?? 'breathe'; everywhere.checked = draft.markOnEveryApp === true; tagline.value = draft.tagline ?? '';
    for (const [id, { set, pick }] of Object.entries(colourInputs)) {
      const [theme, key] = id.split('.');
      const colour = draft.palette?.[theme]?.[key];
      set.checked = !!colour;
      pick.value = expand(colour ?? DEFAULT_PALETTE[theme][key]);
    }
    applyDraft();
    savedKey = brandFormKey(draft);
  }
  async function write(brand, done) {
    for (const b of [save, remove]) b.disabled = true;
    try {
      await host.services.call('app.brand.site.put', { brand, expectedHash: getCatalog()?.hash });
      await refresh();
      loadForm(getCatalog()?.loadingBrand ?? brand);
      say(done);
    }
    catch (error) { say(error.message, true); }
    finally { for (const b of [save, remove]) b.disabled = false; }
  }

  const field = (label, ...control) => el('div', { className: 'field' }, el('label', { textContent: label }), ...control);
  const form = el('div', { className: 'loading-brand-form' },
    field('Mark', markLabel, ' ', upload, ' ', clearMark),
    field('Motion', motion),
    Object.assign(
      el('label', {}, everywhere, el('span', { textContent: 'Show the company mark on every app (apps\' own marks become a small badge)' })),
      { style: 'display:flex;align-items:center;gap:8px;font-weight:normal' }
    ),
    field('Tagline', tagline),
    el('details', {}, el('summary', { textContent: 'Colors' }), colourTable));
  // Each part of the form on its own row, spaced as the panel's parts are, so no heading touches the field above it.
  form.style.cssText = 'display:grid;gap:12px';
  const layout = el('div', {}, preview, controls, form, problems); layout.style.cssText = 'display:grid;gap:12px';
  // The window opens at its top with the title focused: the browser would otherwise focus the first control,
  // further down, and scroll the title out of view.
  const heading = el('h2', { id: 'loading-brand-title', textContent: 'Loading screen', tabIndex: -1 });
  dialog.append(heading,
    el('p', {
      textContent: 'An optional company look for the screen apps show while they open. Each app keeps its own mark unless you show yours on every app; your colors apply to all apps.'
    }),
    layout, status, el('div', { className: 'actions' }, save, remove, close));
  dialog.onclose = () => { stopTicker(); renderer.dispose(); dialog.remove(); };
  document.body.append(dialog); dialog.showModal();
  heading.focus?.({ preventScroll: true }); dialog.scrollTop = 0;
  applyDraft();
  return dialog;
}
