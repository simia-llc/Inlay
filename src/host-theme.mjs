const themes = {
  dark: { surface: '#171b22', foreground: '#f0f2f5', muted: '#b4bcc9', border: '#5b6575', accent: '#91bdff', danger: '#ff9b9b', focus: '#b8d5ff' },
  light: { surface: '#ffffff', foreground: '#17202c', muted: '#526071', border: '#717e90', accent: '#175bba', danger: '#a51d28', focus: '#004fc4' }
};
export function createHostTheme({ root, lifecycle, container, windowRef = root.ownerDocument.defaultView }) {
  const listeners = new Set(),
    color = windowRef.matchMedia?.('(prefers-color-scheme: dark)'),
    motion = windowRef.matchMedia?.('(prefers-reduced-motion: reduce)');
  let override, lessMotion = false, closed = false, persistence;
  const legacy = () => { try { return windowRef.localStorage.getItem('inlay.theme') === 'light' ? 'light' : 'dark'; } catch { return 'dark'; } };
  const choice = () => override ?? container?.theme?.current?.().choice ?? legacy();
  const current = () => {
    const selected = choice(), resolved = selected === 'system' ? color?.matches ? 'dark' : 'light' : selected;
    return {
      contract: 'inlay/theme/1',
      choice: selected,
      resolved,
      inherited: override === undefined,
      reducedMotion: lessMotion || motion?.matches === true,
      tokens: { ...themes[resolved] }
    };
  };
  const apply = () => {
    if (closed) return; const value = current(); root.dataset.inlayTheme = value.resolved;
    root.dataset.inlayReducedMotion = String(value.reducedMotion);
    for (const [key, token] of Object.entries(value.tokens)) root.style.setProperty('--inlay-' + key, token);
    for (const listener of listeners) { try { listener(value); } catch { /* Presentation observers do not own the host. */ } }
  };
  const check = value => {
    lifecycle.api.signal.throwIfAborted();
    if (!['light','dark','system'].includes(value))
      throw Object.assign(Error('Invalid theme choice'), { code: 'INVALID_THEME' });
  };
  const storage = event => { if (event.key === 'inlay.theme' || event.key === null) apply(); };
  windowRef.addEventListener('storage', storage); windowRef.addEventListener('inlay:theme-default', apply);
  color?.addEventListener('change', apply); motion?.addEventListener('change', apply);
  const unsubscribe = container?.theme?.subscribe?.(apply);
  lifecycle.api.defer(
    () => {
      closed = true;
      windowRef.removeEventListener('storage', storage);
      windowRef.removeEventListener('inlay:theme-default', apply);
      color?.removeEventListener('change', apply);
      motion?.removeEventListener('change', apply);
      unsubscribe?.();
      listeners.clear();
    },
    { label: 'theme' }
  );
  apply();
  return Object.freeze({ current,
    subscribe(listener) { lifecycle.api.signal.throwIfAborted(); listeners.add(listener); return () => listeners.delete(listener); },
    async set(value) {
      check(value);
      if (persistence) await persistence.store.set(persistence.key, value);
      lifecycle.api.signal.throwIfAborted();
      override = value;
      apply();
      return current();
    },
    async inherit() {
      lifecycle.api.signal.throwIfAborted();
      if (persistence) await persistence.store.reset([persistence.key]);
      lifecycle.api.signal.throwIfAborted();
      override = undefined;
      apply();
      return current();
    },
    async persistWith(store, key) {
      lifecycle.api.signal.throwIfAborted();
      const saved = await store.get(key);
      lifecycle.api.signal.throwIfAborted();
      if (saved.value !== null) {
        check(saved.value);
        override = saved.value;
      }
      persistence = { store, key };
      apply();
    },
    reduceMotion(value) {
      lifecycle.api.signal.throwIfAborted();
      if (typeof value !== 'boolean') throw TypeError('Motion preference must be boolean');
      lessMotion = value;
      apply();
    },
    setSharedDefault(value) {
      check(value); const resolved = value === 'system' ? color?.matches ? 'dark' : 'light' : value;
      windowRef.localStorage.setItem('inlay.theme', resolved);
      windowRef.dispatchEvent(new windowRef.Event('inlay:theme-default')); return { choice: resolved, persistence: 'committed' };
    }
  });
}
