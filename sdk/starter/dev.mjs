// `inlay-app dev`: runs an app live inside Kinetic from the developer's disk.
//
// 1. Builds the app's development build into dist/. It is installed once through Applications, like any package,
//    and again only when inlay-app.json, server code or assets change (its version changes then).
// 2. Opens a browser with its own profile (or attaches to one given by --cdp) and adds the development host's page
//    script to the tabs of the given Kinetic instance. The developer signs in to Kinetic in that browser
//    themselves; nothing here sees or stores a password or token.
// 3. Answers the development build's local bridge calls with the files on disk, and on every save tells the open
//    app to swap its styles in place or to remount from the saved files. Kinetic itself is not reloaded.
import { watch } from 'node:fs';
import { stat, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve, relative, sep } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { findBrowser } from '../headless-browser.mjs';
import { Cdp, browserWebSocketUrl } from './cdp.mjs';
import { readProject, readSources, buildPackage, writePackage, assemblePage, writeOutput, checkScripts, CONFIG_FILE } from './project.mjs';
import { devPageSource, bindingName, pageCall } from './dev-page.mjs';
import { DEV_OPERATIONS } from './dev-loader.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const VERSION = '1.0.0';

// What the development build mounts: the page assembled from the files on disk as a release package would start it.
export async function appSource(project) {
  const sources = await readSources(project);
  checkScripts(sources);
  return { html: assemblePage(sources) };
}

// What a saved file means for the running app.
export function classifyChange(project, path) {
  const same = file => resolve(project.appDir, file) === resolve(project.appDir, path);
  const { config } = project;
  if (same(CONFIG_FILE)) return 'rebuild';
  if ((config.styles ?? []).some(same)) return 'styles';
  if ((config.scripts ?? []).some(same) || same(config.page ?? 'index.html')) return 'reload';
  const serverFiles = (config.server?.functions ?? []).map(fn => fn.code ?? `server/${fn.id}.cs`);
  if ([...serverFiles, ...(config.assets ?? [])].some(same)) return 'rebuild';
  return null;
}

// The Kinetic instance the developer named: its origin and path, up to "/apps/" when the address has it (the Kinetic
// pages sit under <instance>/apps/), else the whole path as the instance. Only tabs inside it are touched.
export function instanceScope(address) {
  const url = new URL(address);
  if (url.username || url.password) throw Error('Give the Kinetic address without a user name or password.');
  if (!/^https?:$/.test(url.protocol)) throw Error('The Kinetic address must start with https:// or http://.');
  const at = url.pathname.toLowerCase().indexOf('/apps/');
  const path = at >= 0 ? url.pathname.slice(0, at + 1) : url.pathname.replace(/\/?$/, '/');
  return { origin: url.origin, path, url: url.origin + url.pathname, contains(value) {
    try {
      const other = new URL(value), lower = other.pathname.toLowerCase(), base = path.toLowerCase();
      return other.origin === url.origin && (lower.startsWith(base) || lower === base.slice(0, -1));
    }
    catch { return false; }
  } };
}
const shown = value => { try { const url = new URL(value); return url.origin + url.pathname; } catch { return '(unknown address)'; } };

async function reachable(endpoint) {
  try { await browserWebSocketUrl(endpoint); return true; } catch { return false; }
}

// Opens the development browser: its own profile (kept between runs, so one sign-in lasts), with a DevTools port
// on this computer only. A browser already running on that profile is reused.
export async function openBrowser({ url, profile, executable, log }) {
  if (executable && !await stat(executable).then(info => info.isFile(), () => false)) throw Error(`No browser at ${executable}. Give the path of the Chrome or Edge program with --browser.`);
  await mkdir(profile, { recursive: true });
  const portFile = join(profile, 'DevToolsActivePort');
  const current = Number((await readFile(portFile, 'utf8').catch(() => '')).split('\n')[0]);
  if (current > 0 && await reachable(`http://127.0.0.1:${current}`)) return { endpoint: `http://127.0.0.1:${current}`, reused: true };
  await rm(portFile, { force: true });
  const path = await findBrowser(executable);
  log(`Opening ${path} with the development profile ${profile}.`);
  const child = spawn(path, ['--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', url],
    { stdio: 'ignore', detached: true });
  let failed;
  child.once('error', error => { failed = error; });
  child.unref();
  // The browser writes its port once it listens; 30 seconds only bounds waiting for one that never starts (a
  // program that is not Chrome or Edge, for example), and a note after 5 seconds says what is being waited for.
  for (let i = 0; i < 300; i++) {
    const port = Number((await readFile(portFile, 'utf8').catch(() => '')).split('\n')[0]);
    if (port > 0) return { endpoint: `http://127.0.0.1:${port}`, reused: false };
    if (failed) throw Error(`Could not start ${path}: ${failed.message}. Give the path of the Chrome or Edge program with --browser.`);
    if (child.exitCode !== null && child.exitCode !== 0) break;
    if (i === 50) log('Waiting for the browser to open its DevTools port...');
    await sleep(100);
  }
  throw Error(`The browser at ${path} did not open a DevTools port. Check that it is Chrome or Edge, close other windows that use ${profile}, and try again.`);
}

export async function startDevHost({ appDir, url, cdp: endpoint, profile = join(homedir(), '.inlay-dev', 'browser'), browser, targetName,
  watchFiles = true, log = message => console.log(message), onAttached }) {
  let project = await readProject(appDir);
  const appId = project.config.appId;
  const scope = instanceScope(url);
  const session = randomUUID(), secret = randomBytes(24).toString('hex'), receiver = randomBytes(16).toString('hex');
  const run = { session, receiver };
  const binding = bindingName(session);
  const source = devPageSource({ appId, version: VERSION, session, secret, receiver });

  const buildDev = async (from = project) => {
    const built = await buildPackage(from, { dev: true, targetName });
    for (const warning of built.warnings) log(`Warning: ${warning}`);
    const output = await writePackage(from, built);
    return { version: built.manifest.revision, output, access: built.access, needs: built.needs };
  };
  let devBuild = await buildDev();
  const describe = build => { for (const line of [build.access, ...build.needs]) log(line); };
  log(`Development build ${devBuild.version}: ${devBuild.output}`);
  describe(devBuild);
  log('If this version is not installed yet, install it in Applications (Validate and upload, then Activate this version). Reinstall only when the version changes.');

  let opened = { reused: true, endpoint };
  if (!endpoint) opened = await openBrowser({ url: scope.url, profile, executable: browser, log });
  const cdp = await Cdp.connect(await browserWebSocketUrl(opened.endpoint));
  // targetId -> { sessionId, scriptId, url, open: Set, contexts: Map(contextId -> frameId) }
  const pages = new Map();
  const attaching = new Map();
  const moved = new Set();
  const seenTargets = new Map(); // targetId -> address and title last seen
  const runningBuilds = new Set(); // development builds an open app reported running (so they are installed)

  let stopping;

  const evaluate = (sessionId, expression, contextId) =>
    cdp.send('Runtime.evaluate', contextId ? { expression, contextId } : { expression }, sessionId).catch(() => undefined);

  // A page counts as attached only once everything is in place (ready); a failed attach is undone completely.
  function attach(targetId, targetUrl) {
    if (pages.has(targetId)) return Promise.resolve();
    // An event for a tab that is still being attached may mean it moved meanwhile: look again when that ends.
    if (attaching.has(targetId)) { moved.add(targetId); return attaching.get(targetId); }
    let page;
    const work = (async () => {
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      page = { targetId, sessionId, scriptId: null, url: targetUrl, ready: false, early: [], open: new Set(), contexts: new Map() };
      pages.set(targetId, page);
      await cdp.send('Runtime.enable', {}, sessionId);
      await cdp.send('Page.enable', {}, sessionId);
      await cdp.send('Runtime.addBinding', { name: binding }, sessionId);
      page.scriptId = (await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source }, sessionId)).identifier;
      // The tab may have moved while this attached: check where it is now.
      const { targetInfo } = await cdp.send('Target.getTargetInfo', { targetId });
      if (pages.get(targetId) !== page) return; // released meanwhile
      page.url = targetInfo.url;
      if (!scope.contains(page.url)) { await release(page); return; }
      // A page that failed to load keeps the address it was given but shows the browser's own error page. A page
      // that has moved on (a sign-in page elsewhere, for example) is left alone; it is attached when it comes back.
      const shownPage = String((await cdp.send('Runtime.evaluate', { expression: 'location.href', returnByValue: true }, sessionId)).result?.value ?? '');
      if (!scope.contains(shownPage)) {
        if (shownPage.startsWith('chrome-error:')) log(`${shown(page.url)} did not load. Check the address and that this computer can reach that system, then reload the tab.`);
        await release(page);
        return;
      }
      const injected = await cdp.send('Runtime.evaluate', { expression: source, returnByValue: true }, sessionId);
      if (injected.exceptionDetails) throw Error(injected.exceptionDetails.exception?.description ?? injected.exceptionDetails.text);
      if (injected.result?.value !== true) throw Error('another script in the page already uses the name the kit needs. Reload the tab and try again');
      page.ready = true;
      log(`Attached to ${shown(page.url)}. Open the app there (from its menu item or from Applications).`);
      // The caller learns the address of each page that opened; it says when it has what it needs.
      if (onAttached && onAttached(shownPage)) onAttached = undefined;
      // Requests the page made while this attached are taken now, in order and before any later one (the loop does
      // not wait, so "opened" and "closed" keep their order; answers follow as they are ready).
      for (const params of page.early.splice(0)) handleBinding(page, params).catch(error => log(`A request from the page failed: ${error.message}`));
    })().catch(async error => {
      log(`Could not attach to ${shown(targetUrl)}: ${error.message}`);
      if (page) await release(page);
    }).finally(async () => {
      attaching.delete(targetId);
      // A tab that came back into the instance while this was letting it go (from a sign-in page, for example)
      // had its event answered by this attach: look once more. Only an event for a tab whose address or title
      // changed asks again, so a page that did not load is looked at again only once it loads something new.
      if (!moved.delete(targetId) || stopping || pages.has(targetId)) return;
      const now = await cdp.send('Target.getTargetInfo', { targetId }).then(answer => answer.targetInfo.url, () => undefined);
      if (!stopping && now !== undefined && scope.contains(now)) attach(targetId, now);
    });
    attaching.set(targetId, work);
    return work;
  }

  // A tab that leaves the instance keeps nothing of the development host.
  async function release(page, { detach = true } = {}) {
    if (pages.get(page.targetId) === page) pages.delete(page.targetId);
    page.ready = false;
    page.early = [];
    await evaluate(page.sessionId, pageCall(run, 'retire', session));
    if (page.scriptId) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: page.scriptId }, page.sessionId).catch(() => {});
    await cdp.send('Runtime.removeBinding', { name: binding }, page.sessionId).catch(() => {});
    if (detach) await cdp.send('Target.detachFromTarget', { sessionId: page.sessionId }).catch(() => {});
  }

  const reply = (page, contextId, message) => evaluate(page.sessionId, pageCall(run, 'reply', secret, message), contextId);

  async function handleBinding(page, params) {
    if (!page.ready) { page.early.push(params); return; }
    // Only the top document of a tab inside the instance may ask; a frame or a page elsewhere gets nothing. The
    // address is the top document's own, updated when it navigates (Page.frameNavigated), before its new context.
    if (page.contexts.get(params.executionContextId) !== page.targetId || !scope.contains(page.url)) return;
    let message;
    try { message = JSON.parse(params.payload); } catch { return; }
    if (!message || typeof message !== 'object' || typeof message.op !== 'string') return;
    if (message.app && message.app.appId !== appId) return;
    const answer = async work => {
      if (!Number.isSafeInteger(message.id)) return;
      try { await reply(page, params.executionContextId, { id: message.id, ok: true, value: await work() }); }
      catch (error) { await reply(page, params.executionContextId, { id: message.id, ok: false, error: { code: error.code ?? 'HOST_ERROR', message: error.message } }); }
    };
    const args = message.args && typeof message.args === 'object' ? message.args : {};
    switch (message.op) {
      case DEV_OPERATIONS.app:
        if (typeof message.app?.revision === 'string') runningBuilds.add(message.app.revision);
        return answer(() => {
          // An older installed build would run these files against its own server code: ask for the new one.
          if (message.app?.revision !== devBuild.version) {
            const text = `This is development build ${message.app?.revision}, and your files now need ${devBuild.version}. Install ${devBuild.output} in Applications, then open the app again.`;
            // html too, so a loader from an earlier kit shows the same words.
            return { reinstall: text, html: `<p role="status">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>` };
          }
          return appSource(project);
        });
      case DEV_OPERATIONS.log:
        log(`[app ${String(args.level ?? 'log')}] ${String(args.message ?? '')}${args.stack ? `\n${String(args.stack)}` : ''}`);
        return answer(() => null);
      case 'log':
        return log(`[page] ${String(args.message ?? '')}`);
      case 'opened':
        page.open.add(message.id);
        return log(`${appId} is running from your files.`);
      case 'closed':
        page.open.delete(message.id);
        return undefined;
      default:
        return answer(() => { throw Object.assign(Error(`Unknown operation ${message.op}`), { code: 'UNSUPPORTED_OPERATION' }); });
    }
  }

  const bySession = sessionId => [...pages.values()].find(entry => entry.sessionId === sessionId);
  const stopListening = cdp.on(({ method, params, sessionId }) => {
    try {
      if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
        const info = params.targetInfo;
        const page = pages.get(info.targetId);
        // Only a tab whose address or title changed counts as having moved; attaching or letting a tab go changes
        // its target info too, and must not start another attach (a page that did not load would loop).
        const shape = `${info.url}\n${info.title}`, changed = method === 'Target.targetCreated' || seenTargets.get(info.targetId) !== shape;
        seenTargets.set(info.targetId, shape);
        if (page) {
          page.url = info.url;
          if (!scope.contains(info.url)) release(page);
        } else if (changed && info.type === 'page' && scope.contains(info.url)) attach(info.targetId, info.url);
      } else if (method === 'Target.targetDestroyed') {
        pages.delete(params.targetId);
        seenTargets.delete(params.targetId);
      } else if (method === 'Target.detachedFromTarget') {
        const page = bySession(params.sessionId);
        if (page) pages.delete(page.targetId);
      } else if (method === 'Page.frameNavigated' && !params.frame.parentId) {
        const page = bySession(sessionId);
        if (page) {
          page.url = params.frame.url + (params.frame.urlFragment ?? '');
          if (!scope.contains(page.url)) release(page);
        }
      } else if (method === 'Runtime.executionContextCreated') {
        const page = bySession(sessionId), aux = params.context.auxData ?? {};
        if (page && aux.isDefault) page.contexts.set(params.context.id, aux.frameId);
      } else if (method === 'Runtime.executionContextDestroyed') {
        bySession(sessionId)?.contexts.delete(params.executionContextId);
      } else if (method === 'Runtime.executionContextsCleared') {
        const page = bySession(sessionId);
        if (page) { page.contexts.clear(); page.open.clear(); }
      } else if (method === 'Runtime.bindingCalled' && params.name === binding) {
        const page = bySession(sessionId);
        if (page) handleBinding(page, params).catch(error => log(`A request from the page failed: ${error.message}`));
      } else if (method === 'Inlay.closed' && !stopping) {
        log('The browser closed. Stopping.');
        stop().catch(() => {});
      }
    } catch (error) { log(`Ignored a browser event that could not be handled: ${error.message}`); }
  });
  await cdp.send('Target.setDiscoverTargets', { discover: true });
  const { targetInfos } = await cdp.send('Target.getTargets');
  await Promise.all(targetInfos.filter(info => info.type === 'page' && scope.contains(info.url)).map(info => attach(info.targetId, info.url)));
  await Promise.all([...attaching.values()]);
  if (!pages.size) {
    if (opened.reused) await cdp.send('Target.createTarget', { url: scope.url });
    log(`Waiting for a tab on ${scope.origin}${scope.path}. Sign in to Kinetic there if it asks.`);
  }

  // File changes, gathered briefly so one save that touches several files acts once.
  let timer, changes = new Set(), watcher, acting = Promise.resolve(), watched = project;
  const ignored = name => /^(dist|node_modules|\.git)(\/|$)/.test(name);
  const send = async change => {
    const open = [...pages.values()].filter(page => page.open.size);
    for (const page of open) await evaluate(page.sessionId, pageCall(run, 'event', secret, change));
    return open.length;
  };
  async function act() {
    const saved = [...changes];
    changes = new Set();
    try {
      // While a newer inlay-app.json has failed to build, a save of any file it lists tries that build again (the
      // running app keeps the last good build until one succeeds). A save checked against a list the kit cannot use
      // also tries the build, so a corrected inlay-app.json saved together with other files is built at once.
      const pending = watched !== project;
      const retry = name => { try { return classifyChange(watched, name) ? 'rebuild' : null; } catch { return 'rebuild'; } };
      const kinds = new Set(saved.flatMap(name => [classifyChange(project, name), pending ? retry(name) : null]).filter(Boolean));
      if (!kinds.size) return;
      if (kinds.has('rebuild')) {
        const next = await readProject(appDir);
        watched = next;
        if (next.config.appId !== appId) {
          log(`The app ID changed from ${appId} to ${next.config.appId}. Stopping; run "npm run dev" again.`);
          await stop();
          return;
        }
        // The new files count only once their build succeeds; until then the installed build keeps the old ones.
        const built = await buildDev(next);
        project = next;
        if (built.version !== devBuild.version) {
          devBuild = built;
          // The installed build no longer matches the files (server code, assets or the manifest changed). The open
          // app reloads and is told to install the new build; it does not run the new files on the old one.
          // A build an open app reported running earlier (the files went back to it) is said so; it may since have
          // been removed in Applications, so the install line stays.
          if (runningBuilds.has(built.version)) log(`The development build is ${built.version} again, which an open app ran earlier in this run. If it is still installed, activate it in Applications; otherwise install ${built.output}. Then reopen the app.`);
          else log(`The development build changed (${built.version}). Install ${built.output} in Applications, then reopen the app.`);
          describe(built);
        }
        kinds.add('reload');
      }
      if (kinds.has('reload')) { if (await send({ type: 'reload' })) log('Reloaded the app.'); }
      else if (kinds.has('styles')) { if (await send({ type: 'styles', styles: (await readSources(project)).styles })) log('Styles updated.'); }
    } catch (error) { log(`Could not update the app: ${error.message}`); }
  }
  if (watchFiles) {
    watcher = watch(project.appDir, { recursive: true }, (event, name) => {
      if (!name) return;
      const path = relative(project.appDir, resolve(project.appDir, name)).split(sep).join('/');
      if (ignored(path)) return;
      changes.add(path);
      clearTimeout(timer);
      timer = setTimeout(() => { acting = acting.then(act).catch(error => log(error.message)); }, 150);
    });
  }

  async function stop() {
    if (stopping) return stopping;
    stopping = (async () => {
      watcher?.close(); clearTimeout(timer);
      await Promise.all([...attaching.values()]);
      if (!cdp.closed) for (const page of [...pages.values()]) await release(page);
      stopListening();
      cdp.close();
      pages.clear();
    })();
    return stopping;
  }
  return { stop, pages, get devBuild() { return devBuild; } };
}

// Remembers the Kinetic address per app, in dist/ (not committed), so `npm run dev` needs it only once. Only the
// origin and path are kept: never a user name, password, query or fragment.
export async function rememberedUrl(appDir, url) {
  const file = resolve(appDir, 'dist', 'dev-settings.json');
  if (url) {
    const kept = instanceScope(url).url;
    await writeOutput(appDir, 'dev-settings.json', JSON.stringify({ url: kept }, null, 2) + '\n');
    return kept;
  }
  try { return JSON.parse(await readFile(file, 'utf8')).url; } catch { return undefined; }
}
