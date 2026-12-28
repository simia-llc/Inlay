// Runs in a Home tile's own empty frame, in the Home page's origin (docs/HOME-TILES.md). It joins the Home page's app
// channel, which hands over the signed-in token and context, asks Inlay for the tile and starts the shared runtime.
// Home sends and expects {action, source: channel ID, args}. The build joins these lines into one address
// (scripts/home-tile-scripts.mjs): end statements with semicolons and use no percent signs.
(() => {
  const tile = JSON.parse(atob('__ARGS__')), page = parent, origin = page.location.origin, channel = crypto.randomUUID();
  const home = { tile, token: null, context: null, changed: null };
  let started = false, opening = false, waiting;
  home.send = (action, args) => page.postMessage(args ? { action, source: channel, args } : { action, source: channel }, origin);
  const waiters = new Set();
  const take = token => { home.token = token; waiters.forEach(wake => wake()); };
  // A token can expire while the computer sleeps, before Home renews it. Home answers channel.readyForComms again with
  // its current token at any time, and it ignores token.forceRenewToken. Home answered within 8 ms in every measured
  // run, so a token that is not different after 5 seconds means Home has none: its own session has ended.
  const renewed = failed => new Promise(done => {
    const finish = result => { clearTimeout(timer); waiters.delete(wake); done(result); };
    const wake = () => { if (home.token && home.token.accessToken !== failed) finish(true); };
    const timer = setTimeout(() => finish(false), 5000);
    waiters.add(wake);
    wake();
    home.send('channel.readyForComms');
  });
  const ended = () => Object.assign(Error('Your Kinetic session has ended. Reload Home to sign in again.'), { status: 401 });
  // The server address is taken once, from Home's first context, and only over https. A later message never sends the
  // token to another address, and no request follows a redirect.
  let server = null;
  const pin = address => {
    let url = null;
    try { url = new URL(String(address)); } catch (error) { url = null; }
    if (!url || url.protocol !== 'https:') return false;
    server = url.origin + url.pathname.replace(/[/]+$/, '');
    return true;
  };
  // The Kinetic REST API takes Home's own token when the session is named as well.
  const request = (path, body, token) => fetch(server + path, {
    method: body ? 'POST' : 'GET', cache: 'no-store', redirect: 'error', body: body ? JSON.stringify(body) : undefined,
    headers: { Authorization: token.tokenType + ' ' + token.accessToken, SessionInfo: JSON.stringify({ SessionID: home.context.sessionId }), Accept: 'application/json', 'Content-Type': 'application/json' }
  });
  home.call = async (path, body) => {
    const token = home.token, asked = where();
    let response = await request(path, body, token);
    if (response.status === 401) {
      if (!await renewed(token.accessToken)) throw ended();
      // A path names its company, so a call is never retried in another company, site or session; the change reloads the tile.
      if (asked !== where()) throw Error('The company, site or session changed.');
      response = await request(path, body, home.token);
      if (response.status === 401) throw ended();
    }
    const text = await response.text();
    let value = null;
    try { value = text ? JSON.parse(text) : null; } catch (error) { value = null; }
    if (!response.ok) throw Object.assign(Error(value && (value.ErrorMessage || value.error && value.error.message) || 'The server answered with status ' + response.status + '.'), { status: response.status });
    return value;
  };
  home.inlay = async (operation, payload) => {
    const bytes = new TextEncoder().encode(JSON.stringify({ id: crypto.randomUUID(), generation: 'home-tile', operation, payload }));
    const answer = await home.call('/api/v2/efx/' + encodeURIComponent(home.context.company) + '/Inlay/Execute', { iRequest: btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')) })
      .catch(error => { throw error.status === 404 ? Error('This tile is not available in this company.') : error; });
    const value = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(answer.oResponse), character => character.charCodeAt(0))));
    if (value.error) throw Error(value.error.message);
    if (!value.result) throw Error('This tile returned more data than it can show. Narrow its query.');
    return value.result;
  };
  home.say = (message, retry) => {
    const text = document.createElement('p'), again = document.createElement('button');
    text.textContent = message;
    again.textContent = 'Try again';
    again.onclick = retry;
    document.body.style.cssText = 'margin:0;padding:12px;font:14px system-ui,sans-serif;color:#5b6470';
    document.body.replaceChildren(text, again);
  };
  // The page keeps the runtime text, so only the first tile downloads it.
  home.open = async () => {
    const opened = await home.inlay('tiles.open', { appId: tile.app, tileId: tile.tile, runtime: page.inlayTileRuntimeHash || '' });
    if (opened.runtime.text) { page.inlayTileRuntimeText = opened.runtime.text; page.inlayTileRuntimeHash = opened.runtime.sha256; }
    return opened;
  };
  const where = () => JSON.stringify(['company', 'site', 'sessionId'].map(name => home.context[name]));
  // An answer counts only for the company, site and session it was asked in.
  const start = async () => {
    if (started || opening) return;
    opening = true;
    let asked, opened, failure;
    do {
      asked = where();
      failure = null;
      try { opened = await home.open(); } catch (error) { failure = error; }
    } while (asked !== where());
    opening = false;
    if (failure) return home.say(failure.message, start);
    try {
      const script = document.createElement('script');
      script.textContent = opened.runtime.text || page.inlayTileRuntimeText;
      document.head.append(script);
      window.inlayTile(home, opened);
      started = true;
    } catch (error) { home.say(error.message, start); }
  };
  home.changed = start;
  // Home sends many copies of one change, so only a different company, site or session counts.
  const move = context => {
    const before = home.context && where();
    home.context = Object.assign({}, home.context, context, { appServer: server });
    if (before !== where()) home.changed();
  };
  addEventListener('message', event => {
    if (event.source !== page || event.origin !== origin) return;
    const { action, args } = event.data || {};
    if (action === 'context.initialContextAndToken' && args) {
      clearTimeout(waiting);
      if (!server && !pin(args.context && args.context.appServer)) return home.say('Home named no secure server address for this tile.', join);
      take(args.token); move(args.context);
    }
    if (action === 'token.tokenRenewed' && args && args.accessToken) take(args);
    if (action === 'context.contextChanged' && args && home.context) move(args);
  });
  // Home answered within 8 ms in every measured run; 15 seconds without an answer means it will not.
  const join = () => {
    page.postMessage({ action: 'appcommunicator.createChannel', args: { channelId: channel } }, origin);
    home.send('channel.readyForComms');
    waiting = setTimeout(() => home.say('This tile could not connect to the Home page.', join), 15000);
  };
  join();
})();
