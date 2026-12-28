// Starts a private headless Edge or Chrome for browser tests, such as checks that mount an app with
// inlay-test-host.mjs, and removes it afterwards. Node only, no dependencies; import it from the Inlay source.
//
//   const browser = await launchHeadlessBrowser();
//   try { /* drive browser.cdp (a DevTools HTTP endpoint): /json/new, then the tab's WebSocket */ }
//   finally { await browser.close(); }
//
// The browser is `executable`, else INLAY_BROWSER, else the first installed Edge or Chrome. Finding none throws, so
// a test that needs a browser fails instead of passing without one. Each launch uses a new throwaway profile in
// `profileRoot` (default: the system temp folder) and close() deletes it.
import { mkdtemp, readFile, rm, access } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sleep = ms => new Promise(r => setTimeout(r, ms));

export const BROWSER_CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
];

export async function findBrowser(executable = process.env.INLAY_BROWSER) {
  for (const path of [executable, ...BROWSER_CANDIDATES].filter(Boolean)) if (await access(path).then(() => true, () => false)) return path;
  throw Error('No Edge or Chrome found for the browser test. Pass its path, or set INLAY_BROWSER.');
}

export async function launchHeadlessBrowser({ executable, profileRoot = tmpdir() } = {}) {
  const path = await findBrowser(executable);
  const profile = await mkdtemp(join(profileRoot, 'inlay-headless-'));
  const child = spawn(path, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', 'about:blank'], { stdio: 'ignore', windowsHide: true });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    if (child.exitCode === null) {
      const exited = new Promise(r => child.once('exit', r));
      child.kill();
      await Promise.race([exited, sleep(5000)]);
    }
    // The profile folder can stay locked for a moment after the browser exits.
    for (let i = 0; i < 20; i++) { try { await rm(profile, { recursive: true, force: true }); return; } catch { await sleep(250); } }
  };
  // The browser writes its chosen port to DevToolsActivePort in the profile once it listens. Browsers usually
  // write it within a few seconds; the 30-second bound only stops waiting for one that never starts.
  for (let i = 0; i < 300; i++) {
    const port = Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0]);
    if (port > 0) return { cdp: `http://127.0.0.1:${port}`, executable: path, profile, close };
    if (child.exitCode !== null) break;
    await sleep(100);
  }
  await close();
  throw Error(`The browser at ${path} did not open a DevTools port.`);
}
