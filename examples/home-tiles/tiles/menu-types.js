// A custom tile view: how many menu items each option type has. It is a classic script, not a module, because the Home
// page's content security policy blocks module addresses. docs/HOME-TILES.md describes mount and its api.
InlayTiles.register({
  mount(element, api) {
    const list = element.appendChild(document.createElement('div'));
    return {
      update(rows) {
        const counts = new Map();
        for (const row of rows) counts.set(row.Menu_OptionType || '(blank)', (counts.get(row.Menu_OptionType || '(blank)') || 0) + 1);
        const most = Math.max(...counts.values());
        list.replaceChildren(...[...counts].sort((a, b) => b[1] - a[1]).map(([type, count]) => {
          const line = document.createElement('div'), bar = document.createElement('span');
          line.style.cssText = 'display:grid;grid-template-columns:4em 1fr 4em;gap:8px;align-items:center;margin:4px 0';
          bar.style.cssText = `height:10px;border-radius:0 4px 4px 0;background:var(--mark);width:${100 * count / most}%`;
          line.append(type, bar, api.format(count, 'integer'));
          return line;
        }));
        if (!rows.length) list.textContent = 'No data.';
      },
      destroy() { list.remove(); }
    };
  }
});
