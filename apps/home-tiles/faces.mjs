// What a tile looks like in the editor's grid (docs/HOME-TILES.md, "How tiles look in the editor"): the tile as
// Kinetic Home draws it, at Home's own size, scaled to the grid. The editor's buttons lie on top and take every click
// and key; a face takes none.
//
// The rules copy the Kinetic Home client (2024.2, 2025.2 and 2026.100 draw tiles the same way): a link tile is its colour,
// its title at the top and the icon of the menu item's form type in the middle; an image fills the tile; a text label is
// its text; a website or app tile is a frame under a caption bar. Icons and fonts are the ones Kinetic loads, read from the page at
// run time: Home Tiles ships none of them, and draws a plain icon of its own where the page has none.

import { COLORS, DEFAULT_COLOR, typeOf } from './kinetic.mjs';

// Home leaves this much room inside each grid cell around a tile, in Home's pixels (measured on 2025.2 and 2026.100: a
// 6 by 4 tile is 602 by 399 pixels in a 614 by 409 box).
export const GUTTER = { x: 6, y: 5 };
// Home's caption bar over a website or app tile, in Home's pixels.
export const CAPTION = 38;
// The form types Kinetic knows and their icons (khp-formlink-tile getIcon). A type it does not know gets the general icon.
const FORM_ICONS = { MAINT: 'ehp-icon-maintenance', PROCESS: 'ehp-icon-process', REPORT: 'ehp-icon-report', TRACKER: 'ehp-icon-tracker', URL: 'khp-icon-url' };
export const iconClassOf = row => FORM_ICONS[row.MenuFormType || row.WebProperties?.menuformtype || ''] ?? 'ehp-icon-general';
// Kinetic sizes a link tile's icon from the tile's height (khp-tile-icon getFontSize).
export const iconSize = height => Math.max(28, height / 2 - 20);
// Icons for faces that are not link tiles, from the Material Design Icons font Kinetic loads.
const WIDGET_ICONS = { B: 'mdi mdi-table', U: 'mdi mdi-table-edit', Y: 'mdi mdi-chart-bar', O: 'mdi mdi-card-text-outline', D: 'mdi mdi-view-dashboard-outline',
  W: 'mdi mdi-access-point', I: 'mdi mdi-access-point', Q: 'mdi mdi-gauge', C: 'mdi mdi-application-outline', N: 'mdi mdi-message-text-outline', G: 'mdi mdi-chart-line' };
const colorOf = row => COLORS.find(one => one.id === row.Color) ?? COLORS.find(one => one.id === DEFAULT_COLOR);
const https = text => { try { const url = new URL(String(text)); return url.protocol === 'https:' ? url : null; } catch { return null; } };
const isBlankId = id => !id || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(id);

// What the face of one tile shows. item: a placed tile; kinetic marks a Kinetic row (item.row). Pure: tested without a page.
export function faceOf(item, kinetic) {
  if (!kinetic) return { kind: 'app', title: item.title ?? '', app: item.app, tile: item.tile, refresh: item.refresh ?? null };
  const row = item.row, type = typeOf(row), title = row.Title || type?.name || 'Tile', color = colorOf(row);
  const key = `${row.Type}/${row.LinkType ?? ''}`;
  if (key === 'K/F' || key === 'K/P') return { kind: 'link', title, color, icon: key === 'K/P' ? 'ehp-icon-general' : iconClassOf(row) };
  if (key === 'K/U') {
    if (row.DisplayType !== 'D') return { kind: 'link', title, color, icon: 'khp-icon-url' };
    const url = https(row.Path);
    return url ? { kind: 'website', title, url: url.href } : { kind: 'widget', title, icon: 'mdi mdi-web', note: 'Website', detail: row.Path || '' };
  }
  if (key === 'K/I') {
    if (row.ImageBlob) return { kind: 'image', title, blob: row.ImageBlob };
    return isBlankId(row.ImageRowID) ? { kind: 'missing', title, icon: 'mdi mdi-image-off-outline', reason: 'No image chosen' } : { kind: 'image', title, imageId: row.ImageRowID };
  }
  if (row.Type === 'L') {
    const [across = 'left', down = 'bottom'] = String(row.DisplayPath || 'left~bottom').split('~');
    return { kind: 'label', title: row.Title ?? '', size: Math.min(48, Math.max(8, parseInt(row.Path, 10) || 18)), across, down };
  }
  if (!type) return { kind: 'widget', title, icon: 'mdi mdi-help-circle-outline', note: `Kinetic tile (${row.Type})`, detail: '' };
  return { kind: 'widget', title, icon: WIDGET_ICONS[row.Type] ?? 'mdi mdi-view-grid-outline', note: type.name, detail: row.BaqId || (row.Type === 'C' ? row.Path : '') || '' };
}

// The address template of Inlay's Home tile loader (web/home-tiles/loader.js), from the address of a frame Home drew,
// with __ARGS__ in place of its tile; null for any other address. Only an address that carries the parts of that loader
// is taken, so another javascript: frame on Home is never run again by the editor. Such a frame already runs in the Home
// page with the user's own rights: this keeps the editor from repeating someone else's script, not from a privilege.
const LOADER_MARKS = ["JSON.parse(atob('", "'appcommunicator.createChannel'", "'channel.readyForComms'", "'/Inlay/Execute'", "'tiles.open'", 'window.inlayTile(home, opened)'];
export function loaderTemplate(src) {
  if (typeof src !== 'string' || !src.startsWith('javascript:') || !LOADER_MARKS.every(mark => src.includes(mark))) return null;
  const found = src.match(/JSON\.parse\(atob\('[A-Za-z0-9+/=]*'\)\)/g);
  return found?.length === 1 ? src.replace(found[0], () => "JSON.parse(atob('__ARGS__'))") : null;
}

// The template as an Inlay library's listing sends it: the library's own loader, a constant built into it, trusted as
// the server's. This is a shape check only (a javascript: address with the loader's parts and exactly one tile argument
// left out), so a listing from a library without it, or a malformed one, gives null; it does not prove the script is
// unchanged.
export function listedLoader(address) {
  if (typeof address !== 'string' || !address.startsWith('javascript:') || !LOADER_MARKS.every(mark => address.includes(mark))) return null;
  return address.split("JSON.parse(atob('__ARGS__'))").length === 2 && address.split("atob('").length === 2 ? address : null;
}

// One glyph of a Kinetic icon font, read from the page's own style rules: { text, font } or null when the page has none.
// The element is made in the document, where the page's rules apply; the editor's shadow root does not see them.
export function readGlyph(doc, className) {
  const probe = doc.createElement('i');
  probe.className = className;
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden';
  (doc.body ?? doc.documentElement).append(probe);
  try {
    const style = doc.defaultView.getComputedStyle(probe, '::before'), content = style.content;
    if (!content || content === 'none' || content === 'normal') return null;
    const text = content.replace(/^"|"$/g, '').replace(/\\"/g, '"');
    return text ? { text, font: style.fontFamily } : null;
  } catch { return null; } finally { probe.remove(); }
}

// Plain icons where the page has no Kinetic icon font (Home Tiles' own, 24 by 24).
const PLAIN = {
  'ehp-icon-tracker': ['M4 5h10M4 9h10M4 13h6', 'M15 15a3 3 0 1 0 0.01 0z', 'M17.5 17.5L21 21'],
  'ehp-icon-report': ['M7 8V3h10v5', 'M5 8h14a2 2 0 0 1 2 2v6h-4v4H7v-4H3v-6a2 2 0 0 1 2-2z', 'M9 15h6v5H9z'],
  'ehp-icon-process': ['M12 8a4 4 0 1 0 0.01 0z', 'M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2'],
  'ehp-icon-maintenance': ['M4 4h16v16H4z', 'M4 9h16M9 9v11'],
  'ehp-icon-general': ['M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'],
  'khp-icon-url': ['M12 3a9 9 0 1 0 0.01 0z', 'M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18'],
  default: ['M4 4h16v16H4z', 'M4 9h16']
};

const SVG = 'http://www.w3.org/2000/svg';
const plainIcon = (doc, className, size) => {
  const icon = doc.createElementNS(SVG, 'svg');
  for (const [name, value] of [['viewBox', '0 0 24 24'], ['width', size], ['height', size], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '1.6'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) icon.setAttribute(name, value);
  for (const d of PLAIN[className] ?? PLAIN.default) { const path = doc.createElementNS(SVG, 'path'); path.setAttribute('d', d); icon.append(path); }
  return icon;
};

// The faces layer of one grid. host: the element the faces go in (under the grid's buttons). make: the editor's element
// helper. glyphs: the document whose style rules hold the Kinetic icons. homeCell: Home's grid cell in pixels on this
// screen. loader(face): the address of a Home tile frame for an app tile, or null with a reason ({ reason }).
// readImage(id): a tile image's base64 PNG.
export function createFaces({ host, make, glyphs, homeCell, loader, readImage }) {
  const doc = host.ownerDocument, faces = new Map(), glyphCache = new Map(), images = new Map();
  const glyph = className => { if (!glyphCache.has(className)) glyphCache.set(className, glyphs ? readGlyph(glyphs, className) : null); return glyphCache.get(className); };
  const icon = (className, size) => {
    const found = glyph(className);
    if (!found) return plainIcon(doc, className, Math.round(size));
    const node = make('i', { textContent: found.text, className: 'face-glyph' });
    node.setAttribute('aria-hidden', 'true');
    Object.assign(node.style, { fontFamily: found.font, fontSize: `${size}px` });
    return node;
  };
  // A frame is made only when its tile first comes into view, and kept while the tile is anywhere on the page, so moving,
  // sizing, Undo and switching tabs never load it again.
  const seen = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) { seen.unobserve(entry.target); entry.target.inlayStart?.(); }
  });
  const caption = (title, withRefresh) => make('div', { className: 'face-caption' }, make('span', { textContent: title }), ...(withRefresh ? [icon('mdi mdi-refresh', 18)] : []));
  const reasonBody = (face, reason) => make('div', { className: 'face-reason' }, icon(face.icon ?? 'mdi mdi-view-grid-outline', 36), make('strong', { textContent: face.title }), make('span', { textContent: reason }));

  function content(face, size, appAddress) {
    const tile = make('div', { className: `face-tile face-${face.kind}` });
    if (face.kind === 'link') {
      Object.assign(tile.style, { background: face.color.background, color: face.color.text });
      tile.append(make('div', { className: 'face-link-title', textContent: face.title }), make('div', { className: 'face-icon' }, icon(face.icon, iconSize(size.height))));
    } else if (face.kind === 'image') {
      const img = make('img', { className: 'face-image', alt: '' });
      const show = blob => { img.src = `data:image/png;base64,${blob}`; };
      if (face.blob) show(face.blob);
      else {
        if (!images.has(face.imageId)) images.set(face.imageId, Promise.resolve().then(() => readImage(face.imageId)));
        images.get(face.imageId).then(blob => { if (typeof blob === 'string' && blob) show(blob); else throw Error('none'); })
          .catch(() => { images.delete(face.imageId); tile.className = 'face-tile face-missing'; tile.replaceChildren(reasonBody({ ...face, icon: 'mdi mdi-image-off-outline' }, 'The image could not be read')); });
      }
      tile.append(img);
    } else if (face.kind === 'label') {
      tile.classList.add(`across-${face.across}`, `down-${face.down}`);
      const text = make('div', { className: 'face-label-text', textContent: face.title });
      text.style.fontSize = `${face.size}px`;
      tile.append(text);
    } else if (face.kind === 'website' || face.kind === 'app') {
      const body = make('div', { className: 'face-body' });
      tile.append(caption(face.title, true), body);
      const address = face.kind === 'website' ? (face.live === false ? { reason: face.reason } : { url: face.url }) : appAddress;
      if (address.url) {
        body.append(make('div', { className: 'face-wait', textContent: 'Loading…' }));
        tile.inlayStart = () => {
          const frame = make('iframe', { className: 'face-frame', title: `${face.title} preview`, tabIndex: -1 });
          frame.setAttribute('aria-hidden', 'true');
          if (face.kind === 'website') { frame.referrerPolicy = 'no-referrer'; frame.setAttribute('sandbox', 'allow-scripts allow-same-origin'); }
          frame.src = address.url;
          body.replaceChildren(frame);
        };
      } else body.append(reasonBody({ ...face, icon: face.icon ?? 'mdi mdi-view-dashboard-outline' }, address.reason));
    } else if (face.kind === 'widget') {
      tile.append(caption(face.title, false), make('div', { className: 'face-body' }, make('div', { className: 'face-reason' }, icon(face.icon, 40), make('strong', { textContent: face.note }), make('span', { textContent: face.detail || 'Shows its data on Home' }))));
    } else {
      tile.append(reasonBody(face, face.reason));
    }
    return tile;
  }

  const stageSize = (one, box) => Object.assign(one.stage.style, { width: `${box.w * homeCell}px`, height: `${box.h * homeCell}px` });
  // The face for key: made, or remade when what it shows changed. An app tile's frame stays while it shows the same tile.
  // A face that could not show its frame (no loader yet) is tried again at every redraw.
  function ensure(key, face, box) {
    const size = { width: box.w * homeCell - 2 * GUTTER.x, height: box.h * homeCell - 2 * GUTTER.y };
    const address = face.kind === 'app' ? loader(face) : null;
    const sign = JSON.stringify([face, face.kind === 'link' || face.kind === 'label' ? [box.w, box.h] : null, address?.url ? 'live' : address?.reason ?? null]);
    let one = faces.get(key);
    if (!one) {
      one = { node: make('div', { className: 'face' }), stage: make('div', { className: 'face-stage' }), sign: null };
      one.node.append(one.stage);
      one.node.dataset.key = key;
      host.append(one.node);
      faces.set(key, one);
    }
    if (one.sign !== sign) {
      // A frame not started yet belongs to what is replaced: it is never started.
      seen.unobserve(one.node);
      delete one.node.inlayStart;
      const tile = content(face, size, address);
      one.stage.replaceChildren(tile);
      one.sign = sign;
      if (tile.inlayStart) { one.node.inlayStart = tile.inlayStart; seen.observe(one.node); }
    }
    stageSize(one, box);
    // A redraw ends any drag: a drag that never saw its pointer released (Undo pressed while dragging) leaves no offset.
    Object.assign(one.node.style, { transform: '', zIndex: '', opacity: '' });
    one.node.hidden = false;
    return one.node;
  }
  return {
    ensure,
    // Where a face is: the same box as its button (a CSS length per side), and the drag offset while it is dragged.
    // box: the tile's size in cells while it is resized, so the picture is drawn at that size; its frame is kept.
    place(key, style, box) {
      const one = faces.get(key);
      if (!one) return;
      Object.assign(one.node.style, style);
      if (box) stageSize(one, box);
    },
    // After a redraw: faces shown now stay; faces of tiles elsewhere on the page are hidden, so their frames keep running;
    // faces of tiles that are gone are removed.
    keep(shown, everywhere) {
      for (const [key, one] of faces) {
        if (!everywhere.has(key)) { seen.unobserve(one.node); one.node.remove(); faces.delete(key); }
        else if (!shown.has(key)) one.node.hidden = true;
      }
    },
    clear() { seen.disconnect(); for (const one of faces.values()) one.node.remove(); faces.clear(); }
  };
}
