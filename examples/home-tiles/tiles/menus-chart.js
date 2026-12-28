// A custom tile view drawn by the shared charts provider the app declares (manifest providers.charts). The tile gets its
// own instance as api.providers.charts; docs/HOME-TILES.md describes mount and its api.
InlayTiles.register({
  mount(element, api) {
    const box = element.appendChild(document.createElement('div'));
    box.style.cssText = 'width:100%;height:100%';
    let chart = null;
    return {
      update(rows) {
        const counts = new Map();
        for (const row of rows) counts.set(row.Menu_Module || '(blank)', (counts.get(row.Menu_Module || '(blank)') || 0) + 1);
        const data = [...counts].sort((a, b) => b[1] - a[1]).map(([module, count]) => ({ module, count }));
        const spec = { kind: 'bar', title: api.tile.title, data, x: { field: 'module' }, series: [{ field: 'count', label: 'Menu items' }], legend: false };
        if (chart) chart.update(spec);
        else chart = api.providers.charts.create(box, spec);
      },
      destroy() { if (chart) chart.dispose(); box.remove(); }
    };
  }
});
