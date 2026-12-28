export function initializeTheme() {
  let theme = 'dark';
  try { if (localStorage.getItem('inlay.theme') === 'light') theme = 'light'; } catch {}
  document.documentElement.dataset.theme = theme;
  return theme;
}
export const themeInitSource = '(' + initializeTheme.toString() + ')();';
// The switch is an icon button showing the theme it switches to: a sun in dark mode, a moon in light
// mode. Glyphs are the Browser app's (24 px grid, drawn in currentColor, so both themes colour them).
const glyphs = {
  sun: [['circle', { cx: '12', cy: '12', r: '4' }], ['path', { d: 'M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4' }]],
  moon: [['path', { d: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z' }]]
};
export const themeSwitchFor = theme => theme === 'dark' ? { icon: 'sun', label: 'Switch to light theme' } : { icon: 'moon', label: 'Switch to dark theme' };
function glyph(doc, name) {
  const ns = 'http://www.w3.org/2000/svg', svg = doc.createElementNS(ns, 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', width: '20', height: '20', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(key, value);
  for (const [tag, attributes] of glyphs[name]) { const part = doc.createElementNS(ns, tag); for (const [key, value] of Object.entries(attributes)) part.setAttribute(key, value); svg.append(part); }
  return svg;
}
export function attachThemeSwitch(button) {
  const render = theme => {
    document.documentElement.dataset.theme = theme;
    const { icon, label } = themeSwitchFor(theme);
    // No visible text: the name comes from aria-label, and title shows it on hover.
    if (typeof document.createElementNS === 'function' && typeof button.replaceChildren === 'function') button.replaceChildren(glyph(document, icon));
    else button.textContent = '';
    if (button.dataset) button.dataset.icon = icon;
    button.setAttribute('aria-label', label);
    button.title = label;
  };
  render(initializeTheme());
  button.onclick = () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    try {
      if (globalThis.inlay?.theme) globalThis.inlay.theme.setSharedDefault(theme);
      else { localStorage.setItem('inlay.theme', theme); globalThis.dispatchEvent(new Event('inlay:theme-default')); }
    } catch {}
    render(theme);
  };
  const sync = event => { if (event.key === 'inlay.theme' || event.key === null) render(initializeTheme()); };
  addEventListener('storage', sync);
  const shared = () => render(initializeTheme());
  addEventListener('inlay:theme-default', shared);
  addEventListener('pagehide', () => { removeEventListener('storage', sync); removeEventListener('inlay:theme-default', shared); }, { once: true });
}
