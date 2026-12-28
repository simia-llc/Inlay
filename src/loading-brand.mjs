// Loading screen branding (developer guide, "Loading screen and About card"): one module for checking a brand, composing the app and site
// brands into the screen's slots, building the mark element, and the per-browser cache.
// It is bundled into the host entry template, so it stays self-contained: no imports, no network, no timers.
//
// Safety rules (the server applies the same ones at install and on the site setting):
// - A mark renders as an <img> of an SVG data URL. Browsers run no script and load nothing external from an SVG
//   used as an image, but still play its CSS and SVG animations.
// - Only the draw and weave motions need the shapes inline. Those rebuild the SVG element by element from an
//   allowlist of shapes and presentation attributes; anything else keeps the image form with breathe.

export const BRAND_MOTIONS = Object.freeze(['breathe', 'spin', 'sweep', 'draw', 'weave', 'fill', 'still', 'own']);
export const BRAND_PALETTE_KEYS = Object.freeze(['background', 'text', 'muted', 'accent', 'track']);
const BRAND_KEYS = ['mark', 'motion', 'palette', 'tagline'];
const SITE_KEYS = [...BRAND_KEYS, 'markOnEveryApp'];
const COLOUR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const INLINE_MOTIONS = new Set(['draw', 'weave']);

// --- SVG reading -------------------------------------------------------------------------------------------------
// A small, strict XML reader for marks: elements, attributes, text, comments and an XML declaration. It refuses
// DOCTYPE, CDATA, processing instructions other than the declaration, and unknown entities, so its result never
// depends on a parser's external-entity behaviour. Used in the browser and in Node with the same answers.
// It follows XML 1.0 with namespaces where the server's XmlReader does (server/loading-brand.cs), so the brand check
// and the server accept the same marks: XML whitespace and characters only, the declaration only at the start,
// well-formed comments, declared prefixes, and ASCII names (the server checks names the same way). Both sides
// are checked against shared test vectors.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const NOT_XML_CHAR = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/u;
const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace', XMLNS_NAMESPACE = 'http://www.w3.org/2000/xmlns/';
const NAME = '[A-Za-z_][\\w.-]*(?::[A-Za-z_][\\w.-]*)?';
const DECLARATION = /<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(?:"1\.0"|'1\.0')(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(?:"[A-Za-z][\w.-]*"|'[A-Za-z][\w.-]*'))?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(?:"(?:yes|no)"|'(?:yes|no)'))?[ \t\r\n]*\?>/y;
const OPEN_TAG = new RegExp(`<(${NAME})`, 'y'), CLOSE_TAG = new RegExp(`</(${NAME})[ \\t\\r\\n]*>`, 'y'), XML_SPACE = /[ \t\r\n]*/y;
const ATTRIBUTE = new RegExp(`(${NAME})[ \\t\\r\\n]*=[ \\t\\r\\n]*(?:"([^"<]*)"|'([^'<]*)')`, 'y');
function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z_][\w.-]*)?;?/g, (whole, name) => {
    if (!name || !whole.endsWith(';')) throw Error('a bare & (write &amp;)');
    if (name[0] === '#') {
      const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      const character = Number.isSafeInteger(code) && code >= 1 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
      if (!character || NOT_XML_CHAR.test(character)) throw Error('an invalid character reference');
      return character;
    }
    if (!Object.hasOwn(ENTITIES, name)) throw Error(`an unknown entity &${name};`);
    return ENTITIES[name];
  });
}

// A leading byte order mark is dropped (the server drops it too).
const withoutByteOrderMark = text => text.startsWith('﻿') ? text.slice(1) : text;

export function parseSvg(input) {
  if (typeof input !== 'string') throw Error('the mark is empty');
  const text = withoutByteOrderMark(input);
  if (!/[^ \t\r\n]/.test(text)) throw Error('the mark is empty');
  const fail = message => { throw Error(message); };
  if (NOT_XML_CHAR.test(text)) fail('a character XML does not allow');
  const match = (pattern, at) => { pattern.lastIndex = at; return pattern.exec(text); };
  let i = 0; const root = { children: [] }, stack = [root], scopes = [new Map([['xml', XML_NAMESPACE]])];
  if (/^<\?xml[ \t\r\n]/.test(text)) { const declaration = match(DECLARATION, 0); if (!declaration) fail('a malformed XML declaration (use version="1.0")'); i = declaration[0].length; }
  while (i < text.length) {
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4); if (end < 0) fail('an unterminated comment');
      const body = text.slice(i + 4, end); if (body.includes('--') || body.endsWith('-')) fail('a comment containing --');
      i = end + 3; continue;
    }
    if (text.startsWith('<?', i)) fail('a processing instruction');
    if (text.startsWith('<!', i)) fail('a DOCTYPE or CDATA section (not allowed in a mark)');
    if (text.startsWith('</', i)) {
      const closing = match(CLOSE_TAG, i); if (!closing) fail('a malformed closing tag');
      const open = stack.pop(); scopes.pop(); if (!open?.name || open.name !== closing[1]) fail(`a closing </${closing[1]}> without its opening tag`);
      i += closing[0].length; continue;
    }
    if (text[i] === '<') {
      const opening = match(OPEN_TAG, i); if (!opening) fail('a malformed tag');
      const node = { name: opening[1], attributes: [], children: [] }; i += opening[0].length;
      let selfClosing;
      for (;;) {
        const space = match(XML_SPACE, i)[0]; i += space.length;
        if (text.startsWith('/>', i)) { i += 2; selfClosing = true; break; }
        if (text[i] === '>') { i += 1; selfClosing = false; break; }
        if (!space) fail(`a malformed <${node.name}> tag`);
        const attribute = match(ATTRIBUTE, i); if (!attribute) fail(`a malformed attribute in <${node.name}>`);
        if (node.attributes.some(a => a.name === attribute[1])) fail(`a repeated attribute ${attribute[1]}`);
        node.attributes.push({ name: attribute[1], value: decodeEntities(attribute[2] ?? attribute[3]) }); i += attribute[0].length;
      }
      // Namespaces: declarations on this element apply to it and its children; every prefix must be declared.
      const scope = new Map(scopes.at(-1));
      for (const { name, value } of node.attributes) {
        if (name === 'xmlns') { if (value === XML_NAMESPACE || value === XMLNS_NAMESPACE) fail('a reserved namespace as the default'); continue; }
        if (!name.startsWith('xmlns:')) continue;
        const prefix = name.slice(6);
        if (prefix === 'xmlns' || !value || (prefix === 'xml') !== (value === XML_NAMESPACE) || value === XMLNS_NAMESPACE) fail(`a namespace declaration ${name} XML does not allow`);
        scope.set(prefix, value);
      }
      const namespaceOf = qualified => {
        const colon = qualified.indexOf(':'); if (colon < 0) return '';
        const prefix = qualified.slice(0, colon); if (prefix === 'xmlns' || !scope.has(prefix)) fail(`an undeclared prefix ${prefix}:`);
        return scope.get(prefix);
      };
      namespaceOf(node.name);
      const expanded = new Set();
      for (const { name, value } of node.attributes) {
        if (name === 'xmlns' || name.startsWith('xmlns:')) continue;
        const namespace = namespaceOf(name);
        if (namespace) { const key = namespace + ' ' + name.slice(name.indexOf(':') + 1); if (expanded.has(key)) fail(`a repeated attribute ${name}`); expanded.add(key); }
        if (name === 'xml:space' && value !== 'default' && value !== 'preserve') fail('an xml:space value other than default or preserve');
      }
      stack.at(-1).children.push(node);
      if (!selfClosing) { stack.push(node); scopes.push(scope); }
      continue;
    }
    const next = text.indexOf('<', i), raw = text.slice(i, next < 0 ? text.length : next);
    if (raw.includes(']]>')) fail('the text ]]> outside a CDATA section');
    const meaningful = /[^ \t\r\n]/.test(raw);
    if (stack.length === 1 && meaningful) fail('text outside the svg element');
    if (stack.length > 1 && meaningful) stack.at(-1).children.push({ text: decodeEntities(raw) });
    else if (raw.includes('&')) decodeEntities(raw);
    i = next < 0 ? text.length : next;
  }
  if (stack.length !== 1) fail(`an unclosed <${stack.at(-1).name}>`);
  const elements = root.children.filter(child => child.name);
  if (elements.length !== 1 || elements[0].name !== 'svg') fail('the mark must be one <svg> element');
  return elements[0];
}

// Writes a parsed tree back as SVG text (iteratively, so any depth works). Comments are not kept.
const escapeXml = (value, attribute) => { const text = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); return attribute ? text.replace(/"/g, '&quot;') : text; };
function writeSvg(tree) {
  const out = [], work = [tree];
  while (work.length) {
    const item = work.pop();
    if (typeof item === 'string') { out.push(item); continue; }
    if (item.text !== undefined) { out.push(escapeXml(item.text, false)); continue; }
    out.push(`<${item.name}${item.attributes.map(({ name, value }) => ` ${name}="${escapeXml(value, true)}"`).join('')}>`);
    work.push(`</${item.name}>`); for (let n = item.children.length - 1; n >= 0; n--) work.push(item.children[n]);
  }
  return out.join('');
}
// A still copy of a mark: its own SMIL animations removed and its CSS animations and transitions switched off.
// Used for the company logo and badge, and for the centre mark when the launch has failed or reduced motion is set,
// because a page cannot pause animations inside an SVG shown as an image. Returns the original when it cannot parse.
const ANIMATION_ELEMENTS = new Set(['animate', 'animateTransform', 'animateMotion', 'animateColor', 'set', 'discard']);
export function stillSvg(svgText) {
  let tree; try { tree = parseSvg(svgText); } catch { return svgText; }
  const work = [tree];
  while (work.length) { const node = work.pop(); if (!node.children) continue; node.children = node.children.filter(child => !ANIMATION_ELEMENTS.has(child.name?.slice(child.name.indexOf(':') + 1))); for (const child of node.children) work.push(child); }
  tree.children.unshift({ name: 'style', attributes: [], children: [{ text: '*{animation:none!important;transition:none!important}' }] });
  return writeSvg(tree);
}

// Shapes and presentation attributes the inline (draw, weave) form may rebuild. Values may not reference anything.
const INLINE_ELEMENTS = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon']);
const INLINE_ATTRIBUTES = new Set(['viewBox', 'width', 'height', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'fill-rule', 'clip-rule', 'fill-opacity', 'stroke-opacity', 'opacity', 'transform', 'xmlns', 'preserveAspectRatio']);
const SAFE_VALUE = /^[\w\s#.,%()+\-/]*$/;

// Returns the shape tree for inline rendering, or the reason it cannot be inlined.
export function inlineShapes(svgText) {
  let root; try { root = parseSvg(svgText); } catch (error) { return { reason: `the mark is not a valid SVG: ${error.message}` }; }
  const reasons = [];
  // One node's rebuilt form, without children; null when it cannot be inlined.
  const convert = node => {
    if (node.text !== undefined) { reasons.push('text content'); return null; }
    if (!INLINE_ELEMENTS.has(node.name)) { reasons.push(`<${node.name}>`); return null; }
    const attributes = [];
    for (const { name, value } of node.attributes) {
      if (name === 'xmlns') continue; // the namespace comes from createElementNS
      if (!INLINE_ATTRIBUTES.has(name)) { if (!/^(id|class|data-[\w-]+|version|xml:space)$/.test(name)) reasons.push(`the ${name} attribute`); continue; }
      if (!SAFE_VALUE.test(value) || /url\s*\(|javascript|expression/i.test(value)) { reasons.push(`the ${name} value`); continue; }
      attributes.push({ name, value });
    }
    return { name: node.name, attributes, children: [] };
  };
  // Iterative, so a deeply nested mark is checked rather than overflowing the stack.
  const tree = convert(root), work = [[root, tree]];
  while (work.length) {
    const [node, rebuilt] = work.pop();
    for (const child of node.children) { const converted = convert(child); if (converted) { rebuilt.children.push(converted); work.push([child, converted]); } }
  }
  return reasons.length ? { reason: `draw and weave need plain shapes; this mark uses ${[...new Set(reasons)].slice(0, 4).join(', ')}` } : { tree };
}

// --- Checking ----------------------------------------------------------------------------------------------------
// checkBrand(input, { site, markFromPath }) -> { brand, problems }. brand keeps only valid parts; problems are plain
// sentences. markFromPath(path) returns the SVG text for a package path (manifest form) or throws.
export function checkBrand(input, { site = false, markFromPath } = {}) {
  const problems = [], brand = {};
  if (input === undefined || input === null) return { brand: null, problems };
  if (typeof input !== 'object' || Array.isArray(input)) return { brand: null, problems: ['The brand must be an object.'] };
  for (const key of Object.keys(input)) if (!(site ? SITE_KEYS : BRAND_KEYS).includes(key)) problems.push(`Unknown brand field "${key}".`);
  if (input.mark !== undefined) {
    let text = input.mark;
    if (typeof text !== 'string' || !text.trim()) problems.push('mark must be SVG text or a package path to an .svg file.');
    else {
      if (markFromPath) {
        if (!/^[\w./-]+\.svg$/i.test(text) || text.split('/').some(part => part === '..' || part === '')) { problems.push(`mark "${text}" must be a relative path to an .svg file in the package.`); text = undefined; }
        else { try { text = markFromPath(text); } catch (error) { problems.push(`mark "${input.mark}" could not be read: ${error.message}`); text = undefined; } }
      }
      if (text !== undefined) { try { text = withoutByteOrderMark(String(text)); parseSvg(text); brand.mark = text; } catch (error) { problems.push(`The mark is not a valid SVG: ${error.message}.`); } }
    }
  }
  if (input.motion !== undefined) { if (BRAND_MOTIONS.includes(input.motion)) brand.motion = input.motion; else problems.push(`motion must be one of ${BRAND_MOTIONS.join(', ')}.`); }
  if (brand.mark && INLINE_MOTIONS.has(brand.motion)) { const inline = inlineShapes(brand.mark); if (inline.reason) problems.push(`The ${brand.motion} motion will show as breathe: ${inline.reason}.`); }
  if (input.palette !== undefined) {
    if (!input.palette || typeof input.palette !== 'object' || Array.isArray(input.palette)) problems.push('palette must be an object with light and dark colors.');
    else {
      for (const theme of Object.keys(input.palette)) if (!['light', 'dark'].includes(theme)) problems.push(`Unknown palette theme "${theme}"; use light and dark.`);
      for (const theme of ['light', 'dark']) {
        const colours = input.palette[theme]; if (colours === undefined) continue;
        if (!colours || typeof colours !== 'object' || Array.isArray(colours)) { problems.push(`palette.${theme} must be an object.`); continue; }
        const kept = {};
        for (const [key, value] of Object.entries(colours)) {
          if (!BRAND_PALETTE_KEYS.includes(key)) problems.push(`Unknown color palette.${theme}.${key}.`);
          else if (typeof value !== 'string' || !COLOUR.test(value)) problems.push(`palette.${theme}.${key} must be #rgb or #rrggbb.`);
          else kept[key] = value.toLowerCase();
        }
        if (Object.keys(kept).length) (brand.palette ??= {})[theme] = kept;
      }
    }
  }
  if (input.tagline !== undefined) { if (typeof input.tagline === 'string' && input.tagline.trim() && !/[\u0000-\u001f]/.test(input.tagline)) brand.tagline = input.tagline.trim(); else problems.push('tagline must be one line of text.'); }
  if (site && input.markOnEveryApp !== undefined) { if (typeof input.markOnEveryApp === 'boolean') brand.markOnEveryApp = input.markOnEveryApp; else problems.push('markOnEveryApp must be true or false.'); }
  return { brand: Object.keys(brand).length ? brand : null, problems };
}

// Hard refusals (the server refuses the same): anything except the "will show as breathe" notice.
export const brandRefusals = problems => problems.filter(problem => !/ will show as breathe: /.test(problem));

// --- Contrast (author-time advice only) --------------------------------------------------------------------------
const luminance = hex => {
  const value = hex.length === 4 ? hex.slice(1).split('').map(c => c + c).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map(n => parseInt(value.slice(n, n + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
export const DEFAULT_PALETTE = Object.freeze({
  dark: Object.freeze({ background: '#101620', text: '#e9f0fa', muted: '#9aaac0', accent: '#83bfff', track: '#293547' }),
  light: Object.freeze({ background: '#f4f7fb', text: '#203047', muted: '#52647b', accent: '#246bbc', track: '#dce5ef' })
});
// Advice for the brand check: a mark that animates itself should stop for reduced motion, as Inlay's motions do.
export function motionAdvice(brand) {
  if (brand?.motion !== 'own' || !brand.mark) return [];
  if (!/@keyframes|<animate/i.test(brand.mark)) return ['motion is own, but the mark has no animation of its own; it will stand still.'];
  return /prefers-reduced-motion/.test(brand.mark) ? [] : ['The mark animates itself but does not stop for reduced motion; add a @media (prefers-reduced-motion: reduce) rule that stops it.'];
}
// Advice for the brand check: the mark's explicit fill and stroke colours against each background.
export function contrastAdvice(svgText, palette = {}) {
  const advice = [];
  let colours = [];
  try { const work = [parseSvg(svgText)]; while (work.length) { const node = work.pop(); for (const { name, value } of node.attributes ?? []) if ((name === 'fill' || name === 'stroke') && COLOUR.test(value)) colours.push(value); for (const child of node.children ?? []) work.push(child); } } catch { return advice; }
  colours = [...new Set(colours.map(c => c.toLowerCase()))];
  if (!colours.length) return advice;
  for (const theme of ['light', 'dark']) {
    const background = palette[theme]?.background ?? DEFAULT_PALETTE[theme].background;
    const best = Math.max(...colours.map(c => contrast(c, background)));
    if (best < 2) advice.push(`On the ${theme} background (${background}) the mark's strongest color reaches only ${best.toFixed(2)}:1 contrast; it may be hard to see.`);
  }
  return advice;
}

// --- Composition -------------------------------------------------------------------------------------------------
// composeBrand({ app, site }) -> null (Inlay default) or { centre, badge, companyLogo, palette, tagline }.
export function composeBrand({ app, site } = {}) {
  if (!app && !site) return null;
  const appMark = app?.mark ? { mark: app.mark, motion: app.motion ?? 'breathe' } : null;
  const siteMark = site?.mark ? { mark: site.mark, motion: site.motion ?? 'breathe' } : null;
  const everywhere = site?.markOnEveryApp === true && !!siteMark;
  const centre = everywhere ? siteMark : appMark ?? siteMark;
  const badge = everywhere && appMark ? appMark.mark : null;
  const companyLogo = siteMark && centre !== siteMark ? siteMark.mark : null;
  const palette = {};
  for (const theme of ['light', 'dark']) { const merged = { ...(app?.palette?.[theme] ?? {}), ...(site?.palette?.[theme] ?? {}) }; if (Object.keys(merged).length) palette[theme] = merged; }
  const composed = { centre, badge, companyLogo, palette, tagline: app?.tagline ?? site?.tagline ?? null };
  return composed.centre || composed.companyLogo || composed.tagline || Object.keys(palette).length ? composed : null;
}

// --- Rendering ---------------------------------------------------------------------------------------------------
const SVG_NS = 'http://www.w3.org/2000/svg';
export function svgDataUrl(svgText) {
  const bytes = new TextEncoder().encode(svgText); let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return 'data:image/svg+xml;base64,' + btoa(binary);
}
function image(documentRef, svgText, className) {
  const img = documentRef.createElement('img'); img.className = className; img.alt = ''; img.decoding = 'sync'; img.draggable = false; img.src = svgDataUrl(svgText); return img;
}
function inline(documentRef, tree) {
  let index = 0;
  // A shape keeps its own stroke; a shape without one gets a thin outline in its own fill colour (the accent colour,
  // currentColor, when its fill is not a plain colour), so the draw motion has a line to draw. The width is 2% of the viewBox.
  const box = (tree.attributes.find(a => a.name === 'viewBox')?.value ?? '').split(/[\s,]+/).map(Number);
  const outline = String(Math.max(0.5, (Number.isFinite(box[2]) && box[2] > 0 ? Math.max(box[2], box[3] || 0) : 100) * 0.02));
  const build = node => {
    const element = documentRef.createElementNS(SVG_NS, node.name);
    for (const { name, value } of node.attributes) if (name !== 'xmlns') element.setAttribute(name, value);
    if (node.name !== 'svg' && node.name !== 'g') {
      element.setAttribute('pathLength', '1'); element.setAttribute('class', 'inlay-brand-part'); element.style.setProperty('--part', String(index++));
      if (!node.attributes.some(a => a.name === 'stroke')) {
        const fill = node.attributes.find(a => a.name === 'fill')?.value;
        element.setAttribute('stroke', fill && COLOUR.test(fill) ? fill : 'currentColor'); element.setAttribute('stroke-width', outline); element.setAttribute('class', 'inlay-brand-part inlay-brand-outline');
      }
    }
    return element;
  };
  // Iterative, in document order (parts number in the order they appear).
  const svg = build(tree), work = [];
  for (let n = tree.children.length - 1; n >= 0; n--) work.push([tree.children[n], svg]);
  while (work.length) {
    const [node, parent] = work.pop(), element = build(node); parent.append(element);
    for (let n = node.children.length - 1; n >= 0; n--) work.push([node.children[n], element]);
  }
  svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'inlay-brand-svg'); svg.style.setProperty('--parts', String(Math.max(1, index))); return svg;
}

// The centre mark: a wrapper whose class names the motion; the renderer's style sheet animates it.
// still: the launch failed or reduced motion is set, so the mark's own animations are removed too (stillSvg).
// A mark that cannot be rebuilt inline (or fails to) shows in the image form with breathe.
export function createMarkElement(documentRef, { mark, motion = 'breathe' }, { still = false } = {}) {
  const wrapper = documentRef.createElement('div'); wrapper.setAttribute('aria-hidden', 'true');
  let used = motion;
  if (INLINE_MOTIONS.has(motion)) {
    try { const shapes = inlineShapes(mark); if (shapes.tree && documentRef.createElementNS) wrapper.append(inline(documentRef, shapes.tree)); else used = 'breathe'; }
    catch { wrapper.replaceChildren?.(); used = 'breathe'; }
  }
  if (!wrapper.children?.length && !wrapper.firstChild) {
    const shown = still ? stillSvg(mark) : mark;
    if (used === 'fill') { wrapper.append(image(documentRef, shown, 'inlay-brand-img inlay-brand-fill-base'), image(documentRef, shown, 'inlay-brand-img inlay-brand-fill-top')); }
    else wrapper.append(image(documentRef, shown, 'inlay-brand-img'));
    if (used === 'sweep') { const band = documentRef.createElement('span'); band.className = 'inlay-brand-band'; const url = `url("${svgDataUrl(shown)}")`; band.style.setProperty('-webkit-mask-image', url); band.style.setProperty('mask-image', url); wrapper.append(band); }
  }
  wrapper.className = `inlay-brand-mark inlay-motion-${used}`;
  return wrapper;
}
// The company logo and the badge never animate: they show the still copy of the mark.
export const createLogoElement = (documentRef, svgText, className) => image(documentRef, stillSvg(svgText), className);

// Style rules for brand slots and motions; the renderer appends them to its own sheet.
// draw and fill (without measured progress) start mid-cycle with the mark complete: most launches are over in well
// under a second (about 0.4 s is typical), and a cycle starting from nothing would show
// an almost empty mark.
export const BRAND_STYLE = `
.inlay-status [hidden]{display:none!important}
.inlay-status .inlay-brand-mark{position:relative;width:96px;height:96px;margin:0 auto 28px}
.inlay-status .inlay-brand-pending{height:96px;margin:0 auto 28px}
.inlay-status .inlay-brand-img,.inlay-status .inlay-brand-svg{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block}
.inlay-status .inlay-motion-breathe .inlay-brand-img{animation:inlay-brand-breathe 2.4s ease-in-out infinite alternate}
@keyframes inlay-brand-breathe{from{transform:scale(.92);opacity:.72}to{transform:scale(1.04);opacity:1}}
.inlay-status .inlay-motion-spin .inlay-brand-img{animation:inlay-brand-spin 1.6s linear infinite}
@keyframes inlay-brand-spin{to{transform:rotate(360deg)}}
.inlay-status .inlay-brand-band{position:absolute;inset:0;-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center;background:linear-gradient(105deg,transparent 30%,rgba(255,255,255,.75) 50%,transparent 70%) 0 0/250% 100% no-repeat;animation:inlay-brand-sweep 1.8s ease-in-out infinite}
@keyframes inlay-brand-sweep{from{background-position:130% 0}to{background-position:-30% 0}}
.inlay-status .inlay-motion-draw{color:var(--inlay-start-accent)}
.inlay-status .inlay-motion-draw .inlay-brand-part{stroke-dasharray:1;stroke-dashoffset:1;fill-opacity:0;animation:inlay-brand-draw 2.8s cubic-bezier(.4,0,.2,1) infinite;animation-delay:calc(var(--part) * .08s - 1.9s)}
.inlay-status .inlay-motion-draw .inlay-brand-outline{stroke-opacity:1}
@keyframes inlay-brand-draw{0%{stroke-dashoffset:1;fill-opacity:0}45%{stroke-dashoffset:0;fill-opacity:0}65%,85%{stroke-dashoffset:0;fill-opacity:1}100%{stroke-dashoffset:0;fill-opacity:0}}
.inlay-status .inlay-motion-weave .inlay-brand-part{transform-box:fill-box;transform-origin:center;animation:inlay-brand-weave 2.6s cubic-bezier(.4,0,.2,1) infinite;animation-delay:calc(var(--part) * -.14s)}
@keyframes inlay-brand-weave{0%,12%,88%,100%{transform:none;opacity:1}45%,55%{transform:translate(calc((var(--part) - var(--parts) / 2) * 1.5px),-4px) rotate(8deg) scale(.86);opacity:.55}}
.inlay-status .inlay-brand-fill-base{opacity:.22}
.inlay-status .inlay-brand-fill-top{clip-path:inset(calc(100% - var(--inlay-progress-percent,0%)) 0 0 0);transition:clip-path .25s linear}
.inlay-status:not([data-progress]) .inlay-brand-fill-top{animation:inlay-brand-fill 2.2s ease-in-out infinite;animation-delay:-1.6s}
@keyframes inlay-brand-fill{0%{clip-path:inset(100% 0 0 0)}70%,100%{clip-path:inset(0 0 0 0)}}
.inlay-status .inlay-brand-title{display:inline-flex;align-items:center;gap:8px}
.inlay-status .inlay-brand-badge{width:20px;height:20px;object-fit:contain}
.inlay-status .inlay-brand-tagline{margin:4px 0 0;color:var(--inlay-start-muted);font-size:13px}
.inlay-status .inlay-brand-company{display:block;height:22px;max-width:160px;margin:18px auto 0;object-fit:contain;opacity:.85}
.inlay-status[data-phase="failed"] .inlay-brand-mark,.inlay-status[data-phase="disconnected"] .inlay-brand-mark{opacity:.45}
.inlay-status[data-phase="failed"] .inlay-brand-mark *,.inlay-status[data-phase="disconnected"] .inlay-brand-mark *{animation-play-state:paused}
@media(prefers-reduced-motion:reduce){.inlay-status .inlay-brand-mark *{animation:none!important}.inlay-status .inlay-brand-band{display:none}.inlay-status .inlay-motion-draw .inlay-brand-part{stroke-dashoffset:0;fill-opacity:1}.inlay-status .inlay-brand-fill-top{clip-path:none}}
`;

// Palette rules for a composed brand, scoped to one loading screen (its data-inlay-brand value, so two screens in one
// document keep their own colours) and by theme. Colours are validated (#rgb/#rrggbb), so they are safe in CSS.
export const brandScope = () => 'b' + Math.random().toString(36).slice(2, 12);
export function paletteStyle(palette = {}, scope) {
  if (!/^[a-z0-9]+$/.test(scope ?? '')) return '';
  const variables = { background: '--inlay-start-bg', text: '--inlay-start-fg', muted: '--inlay-start-muted', accent: '--inlay-start-accent', track: '--inlay-start-track' };
  let css = '';
  for (const theme of ['dark', 'light']) {
    const colours = palette[theme]; if (!colours) continue;
    const rules = Object.entries(colours).filter(([key, value]) => variables[key] && COLOUR.test(value)).map(([key, value]) => `${variables[key]}:${value}`);
    if (COLOUR.test(colours.accent ?? '') && colours.accent.length === 7) rules.push(`--inlay-start-glow:${colours.accent}20`);
    if (rules.length) css += `.inlay-status[data-inlay-brand="${scope}"][data-theme="${theme}"]{${rules.join(';')}}\n`;
  }
  return css;
}

// --- Per-browser cache -------------------------------------------------------------------------------------------
// Stores the composed brand per company and app so the next launch paints it in the first frame. A record is only
// read back for the same company, and only in the exact composed shape (anything else is ignored, never rendered).
// Storage failures are ignored. Only inlay.brand.v2 records are read.
const cacheKey = (company, appId) => `inlay.brand.v2:${company}:${appId}`;
const isLine = value => typeof value === 'string' && !!value.trim() && !/[\u0000-\u001f]/.test(value);
// The composed brand rebuilt from known parts only, or undefined when the value is not one.
export function composedFromStorage(value) {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const mark = slot => slot === null || slot === undefined ? null : typeof slot === 'string' ? slot : undefined;
  let centre = null;
  if (value.centre !== null && value.centre !== undefined) {
    if (!value.centre || typeof value.centre !== 'object' || typeof value.centre.mark !== 'string' || !BRAND_MOTIONS.includes(value.centre.motion)) return undefined;
    centre = { mark: value.centre.mark, motion: value.centre.motion };
  }
  const badge = mark(value.badge), companyLogo = mark(value.companyLogo);
  if (badge === undefined || companyLogo === undefined) return undefined;
  const tagline = value.tagline === null || value.tagline === undefined ? null : isLine(value.tagline) ? value.tagline : undefined;
  if (tagline === undefined) return undefined;
  const palette = {};
  if (value.palette !== undefined) {
    if (!value.palette || typeof value.palette !== 'object' || Array.isArray(value.palette)) return undefined;
    for (const theme of ['light', 'dark']) {
      const colours = value.palette[theme]; if (colours === undefined) continue;
      if (!colours || typeof colours !== 'object' || Array.isArray(colours)) return undefined;
      const kept = {};
      for (const key of BRAND_PALETTE_KEYS) if (colours[key] !== undefined) { if (typeof colours[key] !== 'string' || !COLOUR.test(colours[key])) return undefined; kept[key] = colours[key]; }
      if (Object.keys(kept).length) palette[theme] = kept;
    }
  }
  return { centre, badge, companyLogo, palette, tagline };
}
export function readBrandCache(windowRef, appId, company) {
  if (!appId || !company) return undefined;
  try {
    const raw = windowRef?.localStorage?.getItem(cacheKey(company, appId)); if (!raw) return undefined;
    const record = JSON.parse(raw); if (!record || record.v !== 2 || record.company !== company || !Object.hasOwn(record, 'brand')) return undefined;
    const brand = composedFromStorage(record.brand); if (brand === undefined) return undefined;
    return { brand, company, name: isLine(record.name) ? record.name : null };
  } catch { return undefined; }
}
export function writeBrandCache(windowRef, appId, company, brand, name) {
  if (!appId || !company) return;
  try { windowRef?.localStorage?.setItem(cacheKey(company, appId), JSON.stringify({ v: 2, company, name: name ?? null, brand: brand ?? null })); } catch {}
}
