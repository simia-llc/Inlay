// Edit Home (docs/HOME-TILES.md "Edit Home"). Runs in the frame of the hidden row the Home Tiles directive adds for a
// user who may open Home Tiles, in the Home page's origin. It hides its own box and starts the button script in the Home
// page itself, once per page; later copies only put the button back. The build joins these lines into one address
// (scripts/home-tile-scripts.mjs): end statements with semicolons and use no percent signs and no double slashes.
(() => {
  const page = parent, box = frameElement && frameElement.closest('khp-tile');
  if (box) box.style.display = 'none';
  if (page.inlayEditHome) { page.inlayEditHome.place(); return; }
  // Runs in the Home page. It holds no token: the sheet joins Home's app channel from a frame of its own when opened.
  const start = () => {
    const doc = document, restoreKey = 'inlay.editHome.restore', anchorSelector = '#khp-home .ep-view-activity';
    const state = { button: null, sheet: null, watched: null, observer: null, told: false };
    window.inlayEditHome = state;
    // Kinetic reads the Home page once per page load and draws it from memory when the person comes back to Home inside
    // Kinetic, often without drawing it again. Home Tiles writes the time of each save that changes Home under savedKey;
    // a page loaded before that reloads once, when Home is shown again (drawn again, or its route comes back) or when
    // another window saves while Home is shown, unless the Edit Home sheet is open. It never reloads while another
    // screen is shown. Each saved time causes one reload at most (seenKey), so a clock set back cannot make Home reload
    // again and again. The page's start time counts as its read: a save while it loaded reloads it once more at most.
    // A reload the person cancelled (another screen asking before it is left) leaves this page in place: the same save
    // asks again only after the person has left Home and come back, never twice in one visit.
    // Nor while the browser tab is in the background: Kinetic draws Home narrow or empty when it loads in a hidden tab, so
    // the reload waits until the tab is shown (the timer below, or the page's visibilitychange).
    const savedKey = 'inlay.home.saved', seenKey = 'inlay.home.seen', loadedAt = Math.floor((typeof performance === 'object' && performance.timeOrigin) || Date.now());
    const atHome = () => { const route = location.hash; return !route || route === '#' || route.indexOf('#/home') === 0; };
    let asked = 0, leftSince = false;
    state.fresh = () => {
      let at = 0, seen = 0;
      try { at = Number(localStorage.getItem(savedKey)) || 0; seen = Number(sessionStorage.getItem(seenKey)) || 0; } catch (error) { return false; }
      if (at <= loadedAt || state.sheet || doc.visibilityState === 'hidden' || !atHome() || !doc.querySelector('#khp-home')) return false;
      if (at <= seen && !(at === asked && leftSince)) return false;
      try { sessionStorage.setItem(seenKey, String(at)); } catch (error) { return false; }
      asked = at; leftSince = false;
      location.reload();
      return true;
    };
    addEventListener('storage', event => { if (event.key === savedKey) state.fresh(); });
    doc.addEventListener('visibilitychange', () => { if (atHome()) state.fresh(); });
    // The Kinetic Home button changes the route with pushState, which fires no event (seen on 2025.2), so the route is
    // looked at once a second: while Home is shown the check above runs (it only reads two stored values), and a route
    // elsewhere notes that the person left Home.
    setInterval(() => { if (atHome()) state.fresh(); else leftSince = true; }, 1000);
    const theme = () => { try { return localStorage.getItem('inlay.theme') === 'light' ? 'light' : 'dark'; } catch (error) { return 'dark'; } };
    const svg = (paths, size) => {
      const ns = 'http' + ':' + '/' + '/www.w3.org/2000/svg', icon = doc.createElementNS(ns, 'svg');
      for (const [name, value] of [['viewBox', '0 0 24 24'], ['width', size], ['height', size], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '1.8'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true'], ['focusable', 'false']]) icon.setAttribute(name, value);
      for (const d of paths) { const path = doc.createElementNS(ns, 'path'); path.setAttribute('d', d); icon.append(path); }
      return icon;
    };
    const style = doc.createElement('style');
    style.dataset.inlayEditHome = '';
    style.textContent = [
      '.inlay-edit-home{display:inline-flex;align-items:center;gap:6px;height:30px;margin:0 8px 0 0;padding:0 12px;border:1px solid #0b7a8c;border-radius:4px;background:transparent;color:#0b7a8c;font-family:inherit;font-size:13px;font-weight:600;line-height:1;cursor:pointer;white-space:nowrap}',
      '.inlay-edit-home:hover{background:#0b7a8c14}.inlay-edit-home:focus-visible{outline:2px solid #0b7a8c;outline-offset:2px}',
      '.inlay-edit-home:disabled{opacity:.45;cursor:default}',
      '@media (max-width:759px){.inlay-edit-home{padding:0 7px}.inlay-edit-home span{display:none}}',
      '.inlay-edit-sheet{position:fixed;inset:0;z-index:2147483000;display:flex;justify-content:flex-end}',
      '.inlay-edit-sheet[data-theme=light]{--ink:#17202c;--muted:#526071;--line:#d5dbe3;--surface:#ffffff;--wash:#f4f6f9;--mark:#0b7a8c;--scrim:#10141a66}',
      '.inlay-edit-sheet[data-theme=dark]{--ink:#f0f2f5;--muted:#b4bcc9;--line:#3a424f;--surface:#1b1f26;--wash:#232831;--mark:#5cc4d3;--scrim:#00000099}',
      '.inlay-edit-scrim{position:absolute;inset:0;background:var(--scrim)}',
      '.inlay-edit-panel{position:relative;display:flex;flex-direction:column;width:min(1100px,calc(100vw - 56px));height:100vh;height:100dvh;background:var(--surface);color:var(--ink);box-shadow:-8px 0 28px #0000003d;font-family:inherit;font-size:14px;line-height:1.4}',
      '@media (max-width:759px){.inlay-edit-panel{width:100vw}}',
      '.inlay-edit-head{display:flex;align-items:center;gap:8px;min-height:64px;padding:0 16px 0 28px;border-bottom:1px solid var(--line);background:var(--surface)}',
      '.inlay-edit-head h2{flex:1;margin:0;font-family:inherit;font-size:24px;font-weight:400;line-height:1.25;color:var(--ink)}',
      '.inlay-edit-note{max-width:40ch;color:var(--muted);font-size:13px;line-height:1.3}',
      '.inlay-edit-close{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border:0;border-radius:4px;background:transparent;color:var(--ink);cursor:pointer}',
      '.inlay-edit-close:hover{background:var(--line)}.inlay-edit-close:focus-visible{outline:2px solid var(--mark);outline-offset:1px}',
      '.inlay-edit-body{position:relative;flex:1;min-height:0;overflow:auto;isolation:isolate}',
      '.inlay-edit-say{margin:0;padding:24px 20px;color:var(--muted);font-size:14px}',
      '.inlay-edit-say button,.inlay-edit-ask button{margin:12px 8px 0 0;padding:7px 14px;border:1px solid var(--line);border-radius:4px;background:var(--surface);color:var(--ink);font:inherit;cursor:pointer}',
      '.inlay-edit-say button.primary,.inlay-edit-ask button.primary{border-color:var(--mark);background:var(--mark);color:var(--surface)}',
      '.inlay-edit-ask{position:absolute;inset:0;z-index:2;display:flex;align-items:center;justify-content:center;background:var(--scrim)}',
      '.inlay-edit-ask>div{width:min(440px,calc(100vw - 32px));margin:16px;padding:22px 24px 20px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);font-size:14px;line-height:1.5;box-shadow:0 12px 40px #00000052}',
      '.inlay-edit-ask h3{margin:0 0 8px;font-family:inherit;font-size:18px;font-weight:600;line-height:1.3;color:var(--ink)}.inlay-edit-ask p{margin:0;color:var(--muted)}',
      '.inlay-edit-row{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:20px}.inlay-edit-row button{margin:0}',
      '.inlay-edit-say button:focus-visible,.inlay-edit-ask button:focus-visible{outline:2px solid var(--mark);outline-offset:2px}',
      '.inlay-edit-scrim{opacity:0;transition:opacity .2s ease}.inlay-edit-panel{transform:translateX(24px);opacity:0;transition:transform .22s cubic-bezier(.2,.7,.2,1),opacity .18s ease}',
      '.inlay-edit-sheet[data-shown] .inlay-edit-scrim{opacity:1}.inlay-edit-sheet[data-shown] .inlay-edit-panel{transform:none;opacity:1}',
      '@media (prefers-reduced-motion:reduce){.inlay-edit-scrim,.inlay-edit-panel{transition:none}.inlay-edit-panel{transform:none}.inlay-edit-spin{animation:none}}',
      '.inlay-edit-note{display:inline-flex;align-items:center;gap:6px}.inlay-edit-note[data-saved]{color:var(--mark);font-weight:600}',
      '.inlay-edit-wait{display:flex;align-items:center;gap:12px;padding:28px 20px;color:var(--muted)}',
      '.inlay-edit-spin{width:18px;height:18px;border:2px solid var(--line);border-top-color:var(--mark);border-radius:9px;animation:inlay-edit-spin .8s linear infinite}',
      '@keyframes inlay-edit-spin{to{transform:rotate(1turn)}}',
      '.inlay-edit-say h3{margin:0 0 6px;font-family:inherit;font-size:15px;font-weight:600;line-height:1.3;color:var(--ink)}.inlay-edit-say p{margin:0;max-width:60ch}'
    ].join('\n');
    const keep = () => { if (!style.isConnected) doc.head.append(style); };
    // The button goes just left of the Kinetic menu in the Home header. Without that place Home is left as it is.
    state.place = () => {
      if (state.fresh()) return;
      const anchor = doc.querySelector(anchorSelector);
      if (!anchor) {
        if (!state.told) { state.told = true; console.info('Inlay Edit Home: ' + anchorSelector + ' was not found on this Home page, so no Edit Home button was added.'); }
        return;
      }
      keep();
      if (!state.button) {
        const button = doc.createElement('button'), label = doc.createElement('span');
        button.type = 'button';
        button.className = 'inlay-edit-home';
        button.title = 'Edit Home';
        button.setAttribute('aria-label', 'Edit Home');
        label.textContent = 'Edit Home';
        button.append(svg(['M4 20h4L18.5 9.5a2.1 2.1 0 0 0-4-4L4 16v4z', 'M13.5 6.5l4 4'], '16'), label);
        button.onclick = () => state.open();
        state.button = button;
      }
      if (!state.button.isConnected || state.button.parentElement !== anchor) anchor.prepend(state.button);
      // Angular can draw the header again; put the button back when it does, while this Home view lasts.
      const view = doc.querySelector('#khp-home');
      if (view && state.watched !== view) {
        if (state.observer) state.observer.disconnect();
        state.watched = view;
        state.observer = new MutationObserver(() => {
          if (!view.isConnected) { state.observer.disconnect(); state.observer = null; state.watched = null; return; }
          if (!state.button.isConnected || state.button.parentElement !== doc.querySelector(anchorSelector)) state.place();
        });
        state.observer.observe(view, { childList: true, subtree: true });
      }
    };
    // Home scrolls inside the panel of the tab shown, not the page.
    const scroller = () => [...doc.querySelectorAll('#khp-home .k-tabstrip-content')].find(one => one.clientHeight > 0) || doc.querySelector('#khp-home .ep-view-content') || doc.scrollingElement;
    // After a save the page reloads; this puts the person back on the tab and at the place they were.
    const restore = () => {
      let saved = null;
      try { saved = JSON.parse(sessionStorage.getItem(restoreKey) || 'null'); sessionStorage.removeItem(restoreKey); } catch (error) { saved = null; }
      if (!saved || Date.now() - saved.at > 120000) return;
      let tries = 0, stopped = false;
      // The person's own move (a click, a key, the wheel or a touch) ends the restore, so it never pulls them back.
      const stop = () => { stopped = true; for (const name of moves) removeEventListener(name, stop, true); };
      const moves = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
      for (const name of moves) addEventListener(name, stop, true);
      setTimeout(stop, 12000);
      const shown = () => { const tab = doc.querySelector('#khp-home-tabstrip [role=tab][aria-selected=true]'); return tab ? tab.textContent.trim() : null; };
      const again = () => {
        if (stopped) return;
        const tabs = [...doc.querySelectorAll('#khp-home-tabstrip [role=tab]')];
        const tab = tabs.find(one => one.textContent.trim() === saved.tab);
        if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click();
        if (tab || ++tries > 40) { scrollBack(0); return; }
        setTimeout(again, 250);
      };
      // The tiles draw after the page, so the place may not exist yet: try again until it is reached or 10 s pass. Only
      // the saved tab is scrolled, once Kinetic shows it.
      const scrollBack = attempt => {
        if (stopped) return;
        const box = scroller(), want = saved.scroll || 0, ready = !saved.tab || shown() === saved.tab;
        if (box && ready) box.scrollTop = want;
        if (want && (!ready || !box || Math.abs(box.scrollTop - want) > 2) && attempt < 40) setTimeout(() => scrollBack(attempt + 1), 250);
        else stop();
      };
      again();
    };
    const remember = () => {
      const tab = doc.querySelector('#khp-home-tabstrip [role=tab][aria-selected=true]'), box = scroller();
      try { sessionStorage.setItem(restoreKey, JSON.stringify({ at: Date.now(), tab: tab ? tab.textContent.trim() : null, scroll: box ? box.scrollTop : 0 })); } catch (error) { return; }
    };
    // The sheet's own connection to Home: a frame of the sheet joins Home's app channel, as a tile's loader does, so
    // Home hands it the signed-in token and context. It runs inside that frame (connect is written into it).
    const connect = () => {
      const page = parent, origin = page.location.origin, channel = crypto.randomUUID(), waiters = new Set();
      const home = { token: null, context: null, ready: null };
      const send = (action, args) => page.postMessage(args ? { action, source: channel, args } : { action, source: channel }, origin);
      const take = token => { home.token = token; waiters.forEach(wake => wake()); };
      const renewed = failed => new Promise(done => {
        const finish = result => { clearTimeout(timer); waiters.delete(wake); done(result); };
        const wake = () => { if (home.token && home.token.accessToken !== failed) finish(true); };
        const timer = setTimeout(() => finish(false), 5000);
        waiters.add(wake);
        wake();
        send('channel.readyForComms');
      });
      const ended = () => Object.assign(Error('Your Kinetic session has ended. Reload Home to sign in again.'), { status: 401 });
      const moved = () => Object.assign(Error('The company, site or session changed. Close this and open Edit Home again.'), { code: 'CONTEXT_CHANGED' });
      const where = context => JSON.stringify(['company', 'site', 'sessionId'].map(name => context[name]));
      // The editor works in the company, site and session it opened in, against the server Home named then. A later
      // change of context stops it; a changed server address is never followed, and the token is never redirected.
      let pinned = null, server = null;
      const request = (path, body, token) => fetch(server + path, {
        method: 'POST', cache: 'no-store', redirect: 'error', body: JSON.stringify(body || {}),
        headers: { Authorization: token.tokenType + ' ' + token.accessToken, SessionInfo: JSON.stringify({ SessionID: home.context.sessionId }), Accept: 'application/json', 'Content-Type': 'application/json' }
      });
      home.call = async (path, body) => {
        if (where(home.context) !== pinned) throw moved();
        const token = home.token;
        let response = await request(path, body, token);
        if (response.status === 401) {
          if (!await renewed(token.accessToken)) throw ended();
          if (where(home.context) !== pinned) throw moved();
          response = await request(path, body, home.token);
          if (response.status === 401) throw ended();
        }
        if (where(home.context) !== pinned) throw moved();
        const text = await response.text();
        let value = null;
        try { value = text ? JSON.parse(text) : null; } catch (error) { value = null; }
        if (!response.ok) throw Object.assign(Error(value && (value.ErrorMessage || value.error && value.error.message) || 'The server answered with status ' + response.status + '.'), { status: response.status, error: value });
        return value;
      };
      home.ready = new Promise((resolve, reject) => {
        const failed = setTimeout(() => reject(Error('Edit Home could not connect to this Home page.')), 15000);
        addEventListener('message', event => {
          if (event.source !== page || event.origin !== origin) return;
          const { action, args } = event.data || {};
          if (action === 'context.initialContextAndToken' && !pinned) {
            clearTimeout(failed);
            let address = null;
            try { address = new URL(String(args.context.appServer)); } catch (error) { address = null; }
            if (!address || address.protocol !== 'https:') { reject(Error('Home named no secure server address for Edit Home.')); return; }
            server = address.href.replace(/[/]+$/, '');
            take(args.token);
            home.context = Object.assign({}, args.context);
            pinned = where(home.context);
            resolve(home);
          }
          if (action === 'token.tokenRenewed' && args && args.accessToken) take(args);
          if (action === 'context.contextChanged' && args && home.context) {
            home.context = Object.assign({}, home.context, args);
            if (where(home.context) !== pinned && home.onMoved) home.onMoved();
          }
        });
      });
      home.send = send;
      window.inlayHome = home;
      page.postMessage({ action: 'appcommunicator.createChannel', args: { channelId: channel } }, origin);
      send('channel.readyForComms');
    };
    const inlayCall = async (home, operation, payload) => {
      const bytes = new TextEncoder().encode(JSON.stringify({ id: crypto.randomUUID(), generation: 'home-edit', operation, payload }));
      let binary = '';
      for (let at = 0; at < bytes.length; at += 16384) binary += String.fromCharCode(...bytes.subarray(at, at + 16384));
      const answer = await home.call('/api/v2/efx/' + encodeURIComponent(home.context.company) + '/Inlay/Execute', { iRequest: btoa(binary) });
      const value = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(answer.oResponse), character => character.charCodeAt(0))));
      if (value.error) throw Error(value.error.message);
      return value.result;
    };
    state.open = async () => {
      if (state.sheet) return;
      const sheet = doc.createElement('div'), scrim = doc.createElement('div'), panel = doc.createElement('section');
      const head = doc.createElement('header'), title = doc.createElement('h2'), note = doc.createElement('span'), close = doc.createElement('button');
      const body = doc.createElement('div'), link = doc.createElement('iframe');
      sheet.className = 'inlay-edit-sheet';
      sheet.dataset.theme = theme();
      scrim.className = 'inlay-edit-scrim';
      panel.className = 'inlay-edit-panel';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.setAttribute('aria-labelledby', 'inlay-edit-title');
      head.className = 'inlay-edit-head';
      title.id = 'inlay-edit-title';
      title.textContent = 'Edit Home';
      note.className = 'inlay-edit-note';
      close.type = 'button';
      close.className = 'inlay-edit-close';
      close.title = 'Close';
      close.setAttribute('aria-label', 'Close');
      close.append(svg(['M6 6l12 12', 'M18 6L6 18'], '20'));
      // The theme switch appears once the editor is open; it presses the editor's own switch and follows its theme.
      const shade = doc.createElement('button');
      shade.type = 'button';
      shade.className = 'inlay-edit-close';
      shade.hidden = true;
      const moon = ['M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z'], sun = ['M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z', 'M12 2v2', 'M12 20v2', 'M4.9 4.9l1.4 1.4', 'M17.7 17.7l1.4 1.4', 'M2 12h2', 'M20 12h2', 'M4.9 19.1l1.4-1.4', 'M17.7 6.3l1.4-1.4'];
      const showTheme = value => {
        sheet.dataset.theme = value;
        const next = value === 'light' ? 'dark' : 'light';
        shade.title = 'Switch to ' + next + ' theme';
        shade.setAttribute('aria-label', shade.title);
        shade.replaceChildren(svg(value === 'light' ? moon : sun, '18'));
      };
      body.className = 'inlay-edit-body';
      link.hidden = true;
      link.title = 'Edit Home connection';
      head.append(title, note, shade, close);
      panel.append(head, body, link);
      sheet.append(scrim, panel);
      keep();
      doc.body.append(sheet);
      state.sheet = sheet;
      const returnFocus = doc.activeElement;
      const wait = text => {
        const box = doc.createElement('div'), spin = doc.createElement('span'), words = doc.createElement('span');
        box.className = 'inlay-edit-wait';
        box.setAttribute('role', 'status');
        spin.className = 'inlay-edit-spin';
        words.textContent = text;
        box.append(spin, words);
        body.replaceChildren(box);
      };
      const say = (heading, text, actions) => {
        const box = doc.createElement('div'), top = doc.createElement('h3'), words = doc.createElement('p');
        box.className = 'inlay-edit-say';
        box.setAttribute('role', 'alert');
        top.textContent = heading;
        words.textContent = text;
        box.append(top, words);
        for (const [label, run, primary] of actions || []) { const button = doc.createElement('button'); button.type = 'button'; button.textContent = label; if (primary) button.className = 'primary'; button.onclick = run; box.append(button); }
        body.replaceChildren(box);
        const first = box.querySelector('button');
        if (first) first.focus();
      };
      const ask = (heading, text, leave) => new Promise(done => {
        const cover = doc.createElement('div'), box = doc.createElement('div'), top = doc.createElement('h3'), words = doc.createElement('p'), row = doc.createElement('div'), stay = doc.createElement('button'), go = doc.createElement('button');
        cover.className = 'inlay-edit-ask';
        cover.setAttribute('role', 'alertdialog');
        cover.setAttribute('aria-modal', 'true');
        cover.setAttribute('aria-labelledby', 'inlay-edit-ask-title');
        cover.setAttribute('aria-describedby', 'inlay-edit-ask-text');
        top.id = 'inlay-edit-ask-title';
        words.id = 'inlay-edit-ask-text';
        top.textContent = heading;
        words.textContent = text;
        row.className = 'inlay-edit-row';
        stay.type = go.type = 'button';
        stay.textContent = 'Keep editing';
        stay.className = 'primary';
        go.textContent = leave;
        const finish = value => { cover.remove(); done(value); };
        stay.onclick = () => finish(false);
        go.onclick = () => finish(true);
        // Escape answers Keep editing.
        cover.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); finish(false); } });
        row.append(go, stay);
        box.append(top, words, row);
        cover.append(box);
        panel.append(cover);
        stay.focus();
      });
      let mounted = null, saved = false, closing = false, gone = false, opening = 0;
      // Set while Close waits for work still running; a second Close or Escape stops waiting and returns to the editor.
      let stopWaiting = null;
      const shut = async () => {
        if (stopWaiting) { stopWaiting(); return; }
        if (closing || gone) return;
        closing = true;
        try {
          if (mounted) {
            // Where focus was (inside the editor's shadow root too), to give it back if the person keeps editing.
            let was = doc.activeElement;
            while (was && was.shadowRoot && was.shadowRoot.activeElement) was = was.shadowRoot.activeElement;
            // A save still running finishes first; meanwhile the editor takes no input, so no new save starts. A request
            // that never answers would wait for ever, so a second Close or Escape stops waiting (the request itself
            // runs on, and its answer is still shown) and the editor stays open.
            const settling = mounted.settle().then(() => true);
            const stopped = new Promise(done => { stopWaiting = () => done(false); });
            body.inert = true;
            // Focus stays in the sheet, so a second Escape reaches it.
            close.focus();
            if (mounted.busy()) note.textContent = 'Waiting for the save to finish. Close again to go back to the editor.';
            let settled;
            try { settled = await Promise.race([settling, stopped]); } finally { body.inert = false; stopWaiting = null; }
            if (!settled) { note.textContent = ''; if (was && was.isConnected && typeof was.focus === 'function') was.focus(); else close.focus(); return; }
            // Ask until the changes discarded are the ones shown: an edit made meanwhile is asked about again. While
            // the question is open everything else in the sheet is inert, so Tab and Escape stay with the question.
            for (;;) {
              const dirty = mounted.unsaved();
              if (!dirty.length) break;
              body.inert = head.inert = true;
              const leave = await ask('Close without saving?', 'The changes you made to your Home page are not saved yet. If you close now, they are lost.', 'Close without saving');
              body.inert = head.inert = false;
              if (!leave) { if (was && was.isConnected && typeof was.focus === 'function') was.focus(); else close.focus(); return; }
              if (await mounted.discard(dirty)) break;
            }
            mounted.close();
            mounted = null;
          }
          gone = true;
          opening++;
          removeEventListener('beforeunload', guard);
          release();
          // The sheet slides out, then goes; with reduced motion it goes at once.
          const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
          delete sheet.dataset.shown;
          await new Promise(done => setTimeout(done, still ? 0 : 200));
          sheet.remove();
          state.sheet = null;
          // After a save Home reads its page again. Everything is put away first, so a reload another page cancels
          // leaves Home as it was, with the button working.
          if (saved) { remember(); location.reload(); return; }
          // Another window may have saved while the sheet was open; Home did not reload under it, so it does now.
          if (state.fresh()) return;
          if (returnFocus && returnFocus.isConnected && returnFocus !== doc.body) returnFocus.focus(); else if (state.button) state.button.focus();
        } finally { closing = false; }
      };
      const guard = event => { if (mounted && mounted.unsaved().length) { event.preventDefault(); event.returnValue = ''; } };
      // Keys typed in the sheet stay in the sheet once the editor has seen them, so Home's own shortcuts never act behind
      // it. Escape closes the sheet, unless the editor used it (an open dialog of its own closes first).
      const keys = event => {
        if (event.key === 'Escape' && !event.defaultPrevented && !panel.querySelector('.inlay-edit-ask') && !(mounted && mounted.dialogOpen())) { event.preventDefault(); shut(); }
        event.stopPropagation();
      };
      // The page behind the sheet takes no focus or clicks while it is open, so Tab stays in the sheet.
      const behind = [...doc.body.children].filter(one => one !== sheet && !one.inert);
      for (const one of behind) one.inert = true;
      const release = () => { for (const one of behind) one.inert = false; };
      close.onclick = shut;
      scrim.onclick = shut;
      addEventListener('beforeunload', guard);
      sheet.addEventListener('keydown', keys);
      note.setAttribute('role', 'status');
      requestAnimationFrame(() => requestAnimationFrame(() => { sheet.dataset.shown = ''; }));
      close.focus();
      let home = null;
      const load = async () => {
        const run = ++opening, current = () => !gone && run === opening;
        wait('Opening the Home Tiles editor...');
        try {
          if (!home) {
            link.srcdoc = '<!DOCTYPE html><script>(' + connect + ')();<' + '/script>';
            await new Promise(done => { link.onload = done; });
            const ready = link.contentWindow.inlayHome.ready;
            delete link.contentWindow.inlayHome;
            home = await ready;
            home.onMoved = () => { note.textContent = 'The company, site or session changed. Close this and open Edit Home again.'; };
          }
          if (!current()) return;
          const opened = await inlayCall(home, 'tiles.edit', { runtime: window.inlayEditRuntimeHash || '' });
          if (!current()) return;
          if (opened.runtime.text) { window.inlayEditRuntimeText = opened.runtime.text; window.inlayEditRuntimeHash = opened.runtime.sha256; }
          // The host runs as the server sent it: a new host after an upgrade replaces the one this page ran before.
          if (!window.inlayEditHost || window.inlayEditHostHash !== window.inlayEditRuntimeHash) {
            const script = doc.createElement('script');
            script.textContent = window.inlayEditRuntimeText;
            doc.head.append(script);
            script.remove();
            window.inlayEditHostHash = window.inlayEditRuntimeHash;
          }
          // The spinner stays until the editor is in place; the editor then shows its own progress.
          const made = await window.inlayEditHost.mount({
            container: body, appId: opened.appId, theme: sheet.dataset.theme, alive: current,
            call: (path, value) => home.call(path, value), inlay: (operation, payload) => inlayCall(home, operation, payload),
            company: () => home.context.company,
            onSaved: () => {
              saved = true;
              note.dataset.saved = '';
              note.replaceChildren(svg(['M5 12.5l4.5 4.5L19 7.5'], '16'), 'Saved. Home reloads when you close this.');
            }
          });
          if (!current()) { made.close(); return; }
          for (const left of [...body.children]) if (!made.contains(left)) left.remove();
          mounted = made;
          shade.onclick = () => made.toggleTheme();
          made.onTheme(showTheme);
          shade.hidden = false;
        } catch (error) {
          mounted = null;
          if (!current()) return;
          say('The editor could not open', error.message, [['Try again', load, true]]);
        }
      };
      load();
    };
    restore();
    state.place();
  };
  const script = page.document.createElement('script');
  script.textContent = '(' + start + ')();';
  page.document.head.append(script);
  script.remove();
})();
