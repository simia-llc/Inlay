// A small client for the browser's DevTools protocol, over the WebSocket that Node 22 and later provide.
// One connection to the browser; page sessions are attached in flat mode and addressed by sessionId.
export async function browserWebSocketUrl(endpoint) {
  const url = new URL('/json/version', endpoint);
  let response;
  try { response = await fetch(url); }
  catch (error) { throw Object.assign(Error(`No browser answers at ${endpoint}: ${error.cause?.message ?? error.message}`), { code: 'BROWSER_UNAVAILABLE' }); }
  if (!response.ok) throw Object.assign(Error(`The browser at ${endpoint} answered ${response.status}.`), { code: 'BROWSER_UNAVAILABLE' });
  const info = await response.json();
  if (!info.webSocketDebuggerUrl) throw Object.assign(Error(`The browser at ${endpoint} gave no DevTools address.`), { code: 'BROWSER_UNAVAILABLE' });
  return info.webSocketDebuggerUrl;
}

export class Cdp {
  #socket; #next = 0; #pending = new Map(); #listeners = new Set(); #closed = false;

  static async connect(webSocketUrl) {
    if (typeof WebSocket !== 'function') throw Error('This needs Node.js 22 or later (global WebSocket).');
    const cdp = new Cdp();
    const socket = new WebSocket(webSocketUrl);
    cdp.#socket = socket;
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(Error(`Could not connect to ${webSocketUrl}`)), { once: true });
    });
    socket.addEventListener('message', event => cdp.#receive(JSON.parse(String(event.data))));
    socket.addEventListener('close', () => cdp.#close(Error('The browser connection closed.')));
    return cdp;
  }

  get closed() { return this.#closed; }

  send(method, params = {}, sessionId) {
    if (this.#closed) return Promise.reject(Error('The browser connection is closed.'));
    const id = ++this.#next;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject, method });
      this.#socket.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    });
  }

  // listener({ method, params, sessionId }); returns a function that removes it.
  on(listener) { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }

  close() { try { this.#socket.close(); } catch { /* already closed */ } this.#close(Error('The browser connection closed.')); }

  #receive(message) {
    if (message.id !== undefined) {
      const entry = this.#pending.get(message.id);
      if (!entry) return;
      this.#pending.delete(message.id);
      if (message.error) entry.reject(Object.assign(Error(`${entry.method}: ${message.error.message}`), { code: 'CDP_ERROR' }));
      else entry.resolve(message.result ?? {});
      return;
    }
    for (const listener of [...this.#listeners]) {
      try { listener(message); } catch (error) { console.error(error); }
    }
  }

  #close(error) {
    if (this.#closed) return;
    this.#closed = true;
    for (const entry of this.#pending.values()) entry.reject(error);
    this.#pending.clear();
    for (const listener of [...this.#listeners]) { try { listener({ method: 'Inlay.closed', params: {} }); } catch { /* ignore */ } }
  }
}
