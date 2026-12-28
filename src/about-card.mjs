// The shared About card (inlay.about.show and Inlay's own About). One layout for every app: the mascot with its
// sound, the product, a byline, fact rows, an optional extra section, then notices and sound credits.
// Behaviour:
// - sound starts on open only where the browser allows it; otherwise a click or Enter on the mascot starts it;
// - with reduced motion, nothing plays until the user asks;
// - sound stops when the card closes, the tab is hidden or the page is left;
// - if the media cannot load, the card still works and says so.
// Media: the shared resource package inlay-about (about-animation.json, the frame atlas and the audio).
import { TRADEMARK_ATTRIBUTION } from './about.mjs';

export const ABOUT_CREATOR = 'Simia LLC';
const SOUND_CREDITS = [
  ['Chimpanzee recording by ', 'Radio_fragola_gorizia', 'https://freesound.org/people/Radio_fragola_gorizia/sounds/400085/'],
  ['; donkey recording by ', 'Joseph Sardin / BigSoundBank', 'https://bigsoundbank.com/donkey-braying-1-s1549.html']
];
const STYLE_ID = 'inlay-about-card-style';
const STYLE = `
.inlay-about-dialog{width:min(760px,94vw);max-height:92vh;padding:0;border:1px solid var(--line,#8886);border-radius:14px;background:var(--surface,Canvas);color:var(--text,CanvasText);font-family:var(--inlay-about-font,"Segoe UI",system-ui,-apple-system,sans-serif);font-synthesis:none}
.inlay-about-dialog button,.inlay-about-dialog summary{font:inherit}
.inlay-about-dialog::backdrop{background:#0008}
.inlay-about-card{display:grid;gap:16px;padding:22px 24px}
.inlay-about-content{display:grid;grid-template-columns:minmax(0,280px) minmax(0,1fr);gap:22px;align-items:start}
.inlay-about-content.no-media{grid-template-columns:1fr}
@media (max-width:640px){.inlay-about-content{grid-template-columns:1fr}.inlay-about-portrait{justify-self:center}}
.inlay-about-portrait{margin:0;width:100%;max-width:280px}
.inlay-about-portrait canvas{display:block;width:100%;aspect-ratio:1;border-radius:12px;background:var(--surface-2,#8881);cursor:pointer}
.inlay-about-portrait canvas:focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:3px}
.inlay-about-status{margin:6px 0 0;font-size:12px;color:var(--muted,GrayText)}
.inlay-about-status:not(.error){position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.inlay-about-eyebrow{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted,GrayText)}
.inlay-about-copy h2{margin:4px 0 6px;font-size:26px}
.inlay-about-lead{margin:0 0 12px}
.inlay-about-byline{margin:0;font-size:12px;color:var(--muted,GrayText)}
.inlay-about-name{margin:0 0 12px;font-weight:600}
.inlay-about-facts{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 14px;margin:0;font-size:14px}
.inlay-about-facts dt{color:var(--muted,GrayText)}.inlay-about-facts dd{margin:0;overflow-wrap:anywhere}
.inlay-about-facts a,.inlay-about-footer a,.inlay-about-byline a{color:var(--accent,LinkText)}
.inlay-about-extra{margin-top:12px}
.inlay-about-footer{display:grid;gap:8px;font-size:12px;color:var(--muted,GrayText)}
.inlay-about-footer pre{white-space:pre-wrap;max-height:200px;overflow:auto;font-size:11px}
.inlay-about-actions{display:flex;justify-content:flex-end}
`;

export const frameAt = (seconds, fps, count) => Math.min(count - 1, Math.max(0, Math.floor(seconds * fps)));

// Checks the media descriptor the card relies on; a mismatch is treated as a load failure.
export function validAnimation(animation) {
  return !!animation && Number.isInteger(animation.frameCount) && animation.frameCount > 0 && animation.fps > 0
    && Number.isInteger(animation.columns) && animation.columns > 0 && animation.frameWidth > 0 && animation.frameHeight > 0
    && typeof animation.atlas?.file === 'string' && typeof animation.audio?.file === 'string';
}

// Rows: [label, value] or { label, value, href }. Values are text, never HTML.
function factList(doc, rows) {
  const list = doc.createElement('dl'); list.className = 'inlay-about-facts';
  for (const row of rows ?? []) {
    const { label, value, href } = Array.isArray(row) ? { label: row[0], value: row[1] } : row;
    if (value == null || value === '') continue;
    const term = doc.createElement('dt'); term.textContent = label;
    const detail = doc.createElement('dd');
    if (href && /^(?:https:\/\/|mailto:)/.test(href)) {
      const link = doc.createElement('a');
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = value;
      detail.append(link);
    }
    else detail.textContent = String(value);
    list.append(term, detail);
  }
  return list;
}

// One media load per page, shared by every card the page opens. openMedia() resolves PackageFiles for inlay-about.
const mediaCache = new WeakMap();
// The shared load keeps the audio as bytes and makes no AudioContext. An open card decodes them with its own
// context the first time it plays (decodedAudio), and the decoded buffer is kept here for later cards: a decoded
// AudioBuffer plays in any context. So a card that closes mid-load never causes a context to be created.
function decodedAudio(media, context) {
  if (!media.audioPending) {
    const bytes = media.audioBytes;
    media.audioPending = context.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    media.audioPending.catch(() => { media.audioPending = null; }); // a failed decode is tried again
  }
  return media.audioPending;
}
function loadMedia(win, openMedia) {
  let pending = mediaCache.get(win);
  if (!pending) {
    pending = (async () => {
      // host.packages.open() answers { files, timing, … }; accept PackageFiles directly too.
      const opened = await openMedia(), files = opened?.files ?? opened;
      const animation = files.readJSON('about-animation.json');
      if (!validAnimation(animation)) throw Error('The About animation description is not usable.');
      const atlasBlob = new (win.Blob ?? globalThis.Blob)([files.readBytes(animation.atlas.file)], { type: 'image/webp' });
      // Called as a method of the real page window: an app scope's window proxy may not bind it ("Illegal invocation").
      const image = await (typeof win.createImageBitmap === 'function' ? win.createImageBitmap(atlasBlob) : globalThis.createImageBitmap(atlasBlob));
      const audioBytes = files.readBytes(animation.audio.file);
      return { ...animation, image, audioBytes, audioPending: null };
    })();
    mediaCache.set(win, pending);
    pending.catch(() => mediaCache.delete(win)); // a failed load is tried again next time
  }
  return pending;
}

// The card's colours come from five CSS variables: --surface (background), --text, --muted, --line (borders)
// and --accent (links, focus). An app whose tokens use other names passes theme: { surface, text, muted, line,
// accent } with CSS colour values; they are set on the card itself and win over the page's variables.
// The card sets its own font (system UI sans, as Applications uses), so it never inherits a host default such as
// a serif inside an unstyled shadow root. theme.font (a CSS font-family list) replaces it for one card.
export const ABOUT_THEME_KEYS = Object.freeze(['surface', 'text', 'muted', 'line', 'accent']);
export const ABOUT_FONT_STACK = '"Segoe UI",system-ui,-apple-system,sans-serif';

// options: { product, tagline, lead, creator, rows, notices, extra, trademark, theme, openMedia, documentRef }
//   creator: the name under "Created by"; Simia LLC unless the caller names its own (inlay.about.app).
//   extra: a Node, or a function(container) that adds its own content, shown after the facts.
//   notices: plain text shown under "Third-party notices".
//   theme: optional colours, see ABOUT_THEME_KEYS, and optional font (a CSS font-family list).
//   openMedia: async () => PackageFiles for inlay-about; without it the card shows no mascot and no sound credits.
export function showAboutCard({
  product, tagline = '', lead = '', creator = ABOUT_CREATOR, rows = [], notices, extra, trademark, theme, openMedia,
  documentRef = globalThis.document
} = {}) {
  const doc = documentRef;
  if (!doc.getElementById(STYLE_ID)) {
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STYLE;
    (doc.head ?? doc.documentElement).append(style);
  }
  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const name = String(product || 'Inlay');

  const dialog = el('dialog', 'inlay-about-dialog'); dialog.setAttribute('aria-label', `About ${name}`);
  // The real page document and window, taken from an element the card created. An app scope may hand over a
  // proxy document (or a shadow root) whose own window and visibility are not the page's.
  const page = dialog.ownerDocument ?? doc, win = page.defaultView ?? globalThis.window ?? globalThis;
  for (const key of ABOUT_THEME_KEYS) if (typeof theme?.[key] === 'string' && theme[key]) dialog.style.setProperty('--' + key, theme[key]);
  if (typeof theme?.font === 'string' && theme.font.trim()) dialog.style.setProperty('--inlay-about-font', theme.font);
  const card = el('article', 'inlay-about-card'), content = el('div', 'inlay-about-content');
  const figure = el('figure', 'inlay-about-portrait'), canvas = el('canvas'), status = el('p', 'inlay-about-status', 'Loading the mascot…');
  canvas.width = 280; canvas.height = 280; canvas.tabIndex = 0; canvas.setAttribute('role', 'button');
  canvas.setAttribute('aria-label', `Play or replay the ${name} mascot with sound`); canvas.title = 'Click to replay';
  status.setAttribute('role', 'status'); figure.append(canvas, status);
  const copy = el('section', 'inlay-about-copy'); copy.setAttribute('aria-label', 'About the product');
  if (tagline) copy.append(el('div', 'inlay-about-eyebrow', tagline));
  copy.append(el('h2', '', name));
  if (lead) copy.append(el('p', 'inlay-about-lead', lead));
  if (creator) copy.append(el('p', 'inlay-about-byline', 'Created by'), el('p', 'inlay-about-name', String(creator)));
  copy.append(factList(doc, rows));
  if (extra) { const holder = el('div', 'inlay-about-extra'); if (typeof extra === 'function') extra(holder); else holder.append(extra); copy.append(holder); }
  content.append(figure, copy);
  // Without the mascot the text takes the whole width, not the portrait's column.
  if (!openMedia) content.className += ' no-media';

  const footer = el('footer', 'inlay-about-footer');
  footer.append(el('p', '', trademark ?? TRADEMARK_ATTRIBUTION));
  if (notices) {
    const details = el('details');
    details.append(el('summary', '', 'Third-party notices'), el('pre', '', String(notices)));
    footer.append(details);
  }
  const credits = el('details'), creditText = el('p');
  credits.append(el('summary', '', 'Sound credits'), creditText);
  for (const [before, label, href] of SOUND_CREDITS) {
    creditText.append(before);
    const link = el('a', '', label);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    creditText.append(link);
  }
  creditText.append('. Both recordings are CC0; excerpts were trimmed and level-adjusted. Return chime: original synthesized three-note arpeggio.');
  // The sound credits belong to the mascot; a card without it has none to credit.
  if (openMedia) footer.append(credits);
  const actions = el('div', 'inlay-about-actions'), close = el('button', 'secondary', 'Close'); close.type = 'button';
  actions.append(close); card.append(content, footer, actions); dialog.append(card);

  // Playback. Every handle is released on close, hide or page exit.
  let active = true, asset = null, context = null, source = null, gain = null, raf = 0, started = 0, epoch = 0;
  const paint = canvas.getContext('2d');
  // The card's playback context. Never created after close: dispose() closes the one it made, and a late
  // play, tick or click must not leave a new, unclosed context behind.
  const audioContext = () => {
    if (!active) throw Object.assign(Error('The About card is closed'), { code: 'ABOUT_CLOSED' });
    if (!context || context.state === 'closed') context = new (win.AudioContext || win.webkitAudioContext)();
    return context;
  };
  const report = (text, error = false) => { if (active) { status.textContent = text; status.classList.toggle('error', error); } };
  const draw = frame => {
    if (!asset || !paint) return;
    const x = frame % asset.columns * asset.frameWidth, y = Math.floor(frame / asset.columns) * asset.frameHeight;
    paint.clearRect(0, 0, canvas.width, canvas.height);
    paint.drawImage(asset.image, x, y, asset.frameWidth, asset.frameHeight, 0, 0, canvas.width, canvas.height);
    canvas.dataset.frame = String(frame);
  };
  const stop = () => {
    epoch++;
    win.cancelAnimationFrame(raf);
    if (source) {
      source.onended = null;
      try { source.stop(); } catch {}
      source.disconnect();
      source = null;
    }
    if (gain) {
      gain.disconnect();
      gain = null;
    }
    canvas.dataset.playing = 'false';
  };
  const tick = () => {
    if (!active || !source) return;
    draw(frameAt(audioContext().currentTime - started, asset.fps, asset.frameCount));
    raf = win.requestAnimationFrame(tick);
  };
  async function play() {
    stop(); const mine = epoch;
    try {
      const ctx = audioContext();
      const audio = await decodedAudio(asset, ctx);
      if (!active || mine !== epoch) return;
      if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((_, reject) => win.setTimeout(() => reject(Error('blocked')), 1500))]);
      if (!active || mine !== epoch || ctx.state !== 'running') return;
      source = ctx.createBufferSource(); source.buffer = audio; gain = ctx.createGain(); gain.gain.value = 0.75;
      source.connect(gain); gain.connect(ctx.destination); started = ctx.currentTime + 0.04;
      source.onended = () => {
        if (active) {
          win.cancelAnimationFrame(raf);
          draw(asset.frameCount - 1);
          canvas.dataset.playing = 'false';
          report('Select the mascot to replay.');
        }
        source?.disconnect();
        source = null;
        gain?.disconnect();
        gain = null;
      };
      source.start(started); canvas.dataset.playing = 'true'; report('Mascot playing with sound.'); tick();
    } catch { report('Select the mascot to start sound.'); }
  }
  const load = async (manual = false) => {
    if (!openMedia) { figure.hidden = true; return; }
    try {
      const loaded = await loadMedia(win, openMedia);
      if (!active) return; // the shared media stays cached for the next card
      asset = loaded; draw(0);
      if (manual || !win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) await play(); else report('Select the mascot to play with sound.');
    } catch (error) {
      if (!active) return; // closed while loading: nothing to report
      // The card stays usable. A short error description is kept on the dialog for diagnosis.
      dialog.dataset.mediaError = `${error?.code ?? error?.name ?? 'error'}: ${String(error?.message ?? '').slice(0, 200)}`;
      globalThis.console?.warn?.('Inlay About media did not load', error);
      report('The mascot could not load. Select it to try again.', true);
    }
  };
  canvas.onclick = () => { if (!active) return; try { audioContext().resume().catch(() => {}); } catch {} asset ? play() : load(true); };
  canvas.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); canvas.click(); } };
  // Visibility is the real page's: a scoped document may route listeners to a shadow root that never hides.
  const onHidden = () => { if (page.hidden) stop(); };
  // Every close path ends in finish(): Close, Esc, the returned close(), page exit, and a host that closes the
  // dialog without a close event (for example by removing its open attribute, or by stopping the event).
  let watcher = null;
  const dispose = () => {
    if (!active) return; active = false; stop();
    page.removeEventListener('visibilitychange', onHidden); win.removeEventListener('pagehide', closeCard);
    watcher?.disconnect(); watcher = null;
    try { context?.close(); } catch {} context = null;
    // The decoded media is shared by every card on this page (mediaCache), so it is released with the page, never
    // here: closing the image would detach it for the next card ("The image source is detached").
    asset = null;
  };
  const finish = () => { dispose(); dialog.remove(); };
  const closeCard = () => { if (dialog.open) { try { dialog.close(); } catch {} } finish(); };
  close.onclick = closeCard;
  dialog.addEventListener('cancel', event => { event.preventDefault(); closeCard(); });
  dialog.addEventListener('close', finish);
  if (win.MutationObserver) {
    watcher = new win.MutationObserver(() => { if (!dialog.open) finish(); });
    watcher.observe(dialog, { attributes: true, attributeFilter: ['open'] });
  }
  page.addEventListener('visibilitychange', onHidden); win.addEventListener('pagehide', closeCard);
  // Close takes the focus (Enter or Esc closes the card), but the card opens at its top: Close sits at the bottom,
  // and a plain focus() scrolls a card taller than the window down to it, cutting off the heading and the mascot.
  (doc.body ?? page.body).append(dialog); dialog.showModal(); close.focus({ preventScroll: true }); dialog.scrollTop = 0;
  try { audioContext().resume().catch(() => {}); } catch {}
  load();
  return Object.freeze({ dialog, close: closeCard });
}
