// `inlay-app create`: writes a new app folder that builds, runs live and packages with no further setup.
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { checkAppId, readTargets, INLAY_ROOT, CONFIG_FILE } from './project.mjs';

const fail = message => { throw Object.assign(Error(message), { code: 'INLAY_APP_CREATE' }); };

// Latin letters that do not decompose into a base letter and an accent.
const FOLD = { æ: 'ae', ø: 'o', œ: 'oe', ß: 'ss', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ı: 'i' };
// Accented letters keep their base letter (café becomes cafe, Ærø becomes aero); other characters become "-".
export function appIdFrom(text) {
  return String(text).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[æøœßđðłþı]/g, letter => FOLD[letter])
    .replace(/[^a-z0-9.-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[^a-z0-9]+|[-.]+$/g, '');
}
// A display name from a folder name or app ID: separators become spaces, words split at capitals (MyApp becomes
// My App), and each word starts with a capital. Letters outside A-Z are kept as they are.
export function nameFrom(text) {
  return String(text).replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2').split(/[\s._-]+/u).filter(Boolean)
    .map(word => word[0].toUpperCase() + word.slice(1)).join(' ');
}
export function libraryFrom(appId) {
  const words = appId.split(/[^a-z0-9]+/).filter(Boolean).map(word => word[0].toUpperCase() + word.slice(1));
  let id = words.join('');
  if (!/^[A-Za-z]/.test(id)) id = 'App' + id;
  return id;
}

const html = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function templateFiles({ appId, name, library, target, inlayCommand }) {
  const config = {
    appId, name, revision: '0.1.0', target,
    page: 'index.html',
    styles: ['app.css'],
    scripts: ['app.js'],
    assets: [],
    server: {
      library,
      description: `${name} server code`,
      functions: [{
        id: 'Hello', description: 'Builds a greeting on the server', code: 'server/Hello.cs', usings: 'using System;',
        inputs: { Greeting: 'System.String', Name: 'System.String' }, outputs: { Message: 'System.String' }
      }]
    },
    charts: true,
    inlay: {
      accessMenu: 'INLAY',
      menu: { title: name.slice(0, 40).trimEnd() },
      configuration: { greeting: 'Hello' }
    }
  };
  const pkg = {
    name: appId, version: '0.1.0', private: true, type: 'module',
    scripts: { dev: `${inlayCommand} dev`, package: `${inlayCommand} package` }
  };
  return {
    [CONFIG_FILE]: JSON.stringify(config, null, 2) + '\n',
    'package.json': JSON.stringify(pkg, null, 2) + '\n',
    '.gitignore': 'dist/\nnode_modules/\n',
    'index.html': `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${html(name)}</title>
  <!--HOST_CSS-->
  <!--PACKAGE_DATA-->
</head>
<body>
  <main>
    <header>
      <h1>${html(name)}</h1>
      <button id="about" type="button">About</button>
    </header>
    <p id="status" role="status" aria-live="polite">Connecting…</p>

    <section aria-labelledby="server-heading">
      <h2 id="server-heading">Call your server Function</h2>
      <label for="name">Your name</label>
      <div class="row">
        <input id="name" type="text" value="World">
        <button id="greet" class="primary" type="button" disabled>Say hello</button>
      </div>
      <p id="greeting" role="status" aria-live="polite"></p>
    </section>

    <section aria-labelledby="chart-heading">
      <h2 id="chart-heading">A chart</h2>
      <div id="chart" class="chart"></div>
    </section>
  </main>
  <!--HOST_APP-->
</body>
</html>
`,
    'app.css': `/* Colors come from Inlay's theme tokens, so the app follows the user's light or dark choice. */
:root { color-scheme: light dark; font-family: system-ui, sans-serif; }
[data-inlay-theme="light"] { color-scheme: light; }
[data-inlay-theme="dark"] { color-scheme: dark; }
body {
  margin: 0;
  min-height: 100vh;
  box-sizing: border-box;
  padding: 24px;
  background: var(--inlay-surface, Canvas);
  color: var(--inlay-foreground, CanvasText);
}
main { max-width: 760px; display: grid; gap: 20px; }
header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
h1 { margin: 0; font-size: 1.5rem; }
h2 { margin: 0 0 8px; font-size: 1.1rem; }
section { border: 1px solid var(--inlay-border, #8886); border-radius: 8px; padding: 16px; }
.row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
input, button {
  font: inherit;
  padding: 6px 12px;
  border: 1px solid var(--inlay-border, #8886);
  border-radius: 6px;
  background: var(--inlay-surface, Field);
  color: inherit;
}
input { flex: 1 1 12rem; min-width: 0; }
button { cursor: pointer; }
/* The page color on the accent color reads well in both themes. */
button.primary { background: var(--inlay-accent, AccentColor); border-color: transparent; color: var(--inlay-surface, AccentColorText); }
button:disabled { cursor: default; opacity: 0.6; }
:focus-visible { outline: 2px solid var(--inlay-focus, Highlight); outline-offset: 2px; }
#status { color: var(--inlay-muted, GrayText); margin: 0; }
#status.error { color: var(--inlay-danger, #c00); }
.chart { height: 280px; }
`,
    'app.js': `// ${name.replace(/\s+/g, ' ')}. Inlay supplies \`inlay\` when it opens this page inside Kinetic.
// Server calls: https://github.com/simia-llc/Inlay/blob/main/docs/DEVELOPER-GUIDE.md#calling-native-services-from-the-app
(async () => {
  const status = document.getElementById('status');
  const greetButton = document.getElementById('greet');
  const nameInput = document.getElementById('name');
  const greeting = document.getElementById('greeting');
  if (!globalThis.inlay) {
    status.textContent = 'Open this app through Inlay in Kinetic.';
    return;
  }

  // Closing the app: stop work and release what the app holds.
  let closed = false, chart, charts;
  addEventListener('inlay:close', () => {
    closed = true;
    chart?.dispose();
    charts?.release();
  }, { once: true });

  // A problem the user should see: an Inlay notice, or the status line where notices are not available.
  function showError(message) {
    if (typeof inlay.toast?.error === 'function') return void inlay.toast.error(message);
    status.textContent = message;
    status.classList.add('error');
  }

  // Your app's About card. Fill in your own details.
  const about = document.getElementById('about');
  if (typeof inlay.about?.app === 'function') {
    about.addEventListener('click', () => inlay.about.app({
      publisher: 'Your company',
      description: ${JSON.stringify(`${name} runs inside Kinetic with Inlay.`)}
    }));
  } else about.hidden = true;

  let epicor;
  try {
    epicor = await inlay.ready();
    const company = await epicor.dataViews.get('Constant').call('get', 'CurrentCompany');
    status.textContent = \`Connected to company \${company}.\`;
  } catch (error) {
    status.textContent = error.message || 'Unable to connect to Inlay.';
    return;
  }

  // The server Function. Inlay installs the library under a name it chooses; find it in the app's bindings.
  const settings = await inlay.application.configuration();
  const bindings = await inlay.application.bindings();
  const hello = bindings.find(binding => binding.kind === 'function' && binding.library === '${library}' && binding.function === 'Hello');
  if (!hello) {
    status.textContent = 'The Hello Function is not installed. Activate this version in Applications.';
  } else {
    greetButton.disabled = false;
    greetButton.addEventListener('click', async () => {
      greetButton.disabled = true;
      try {
        // The greeting is an app setting (inlay-app.json, "configuration"), which administrators can change.
        const answer = await epicor.functions.call(hello.installedLibrary, 'Hello', {
          Greeting: settings.greeting ?? 'Hello',
          Name: nameInput.value
        });
        if (closed) return;
        greeting.textContent = answer.Message;
      } catch (error) {
        if (!closed) showError(error.message || 'The server did not answer. Try again.');
      } finally {
        if (!closed) greetButton.disabled = false;
      }
    });
  }

  // A chart from Inlay's shared charts provider (Apache ECharts). Replace the rows with your own data.
  try {
    charts = await inlay.client.charts.acquire({ provider: 'charts' });
    if (closed) return charts.release();
    const stopTheme = inlay.theme?.subscribe?.(() => charts.refreshThemes?.());
    if (stopTheme) addEventListener('inlay:close', () => stopTheme(), { once: true });
    chart = charts.create(document.getElementById('chart'), {
      kind: 'bar',
      title: 'Orders by month (sample data)',
      data: [
        { Month: 'Jan', Orders: 12 }, { Month: 'Feb', Orders: 19 }, { Month: 'Mar', Orders: 15 },
        { Month: 'Apr', Orders: 24 }, { Month: 'May', Orders: 21 }, { Month: 'Jun', Orders: 28 }
      ],
      x: { field: 'Month' },
      series: ['Orders']
    });
  } catch (error) {
    document.getElementById('chart').textContent = 'Charts are not available here: ' + (error.message || error.code);
  }
})();
`,
    'server/Hello.cs': `// The body of the Hello Function. Inputs and outputs are declared in inlay-app.json.
var who = string.IsNullOrWhiteSpace(Name) ? "there" : Name.Trim();
Message = (string.IsNullOrWhiteSpace(Greeting) ? "Hello" : Greeting.Trim()) + ", " + who + "! The server answered at " + DateTime.Now.ToString("T") + ".";
`,
    'README.md': `# ${name}

An app for Inlay, made with the Inlay starter kit.

| Command | What it does |
|---|---|
| \`npm run dev -- --url <Kinetic address>\` | Runs the app live inside Kinetic from these files. Saving a file updates the app. |
| \`npm run package\` | Builds \`dist/${appId}-<version>-kinetic-<release>.zip\`, the package you install through Applications. |

Each step is explained in Inlay's getting-started guide: https://github.com/simia-llc/Inlay/blob/main/docs/GETTING-STARTED.md

| File | Purpose |
|---|---|
| \`inlay-app.json\` | The app's ID, version, files, server Function and Inlay settings. |
| \`index.html\`, \`app.css\`, \`app.js\` | The page, its styles and its script. |
| \`server/Hello.cs\` | The server Function's C# body. |
`
  };
}

export async function createApp({ folder, appId, name, target, library, cwd = process.cwd() }) {
  if (!folder) fail('Name the new app folder, for example: inlay-app create my-app');
  const appDir = resolve(cwd, folder);
  const existing = await readdir(appDir).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  if (existing.length) fail(`${appDir} is not empty. Choose a new folder.`);
  const given = appId !== undefined;
  appId = given ? appId : appIdFrom(basename(appDir));
  if (!appId) fail(`Cannot make an app ID from the folder name "${basename(appDir)}". Pass one with --id, for example --id my-app.`);
  checkAppId(appId);
  // The new app has a server Function, whose contract starts with the app ID and must start with a letter.
  if (!/^[a-z]/.test(appId)) fail(`The new app's server Function needs an app ID that starts with a letter (its contract name starts with the app ID), and "${appId}" does not. Pass another with --id, for example --id app-${appId}.`);
  name = (name ?? nameFrom(given ? appId : basename(appDir))).trim();
  if (!name) fail('The app needs a name.');
  library ??= libraryFrom(appId);
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(library)) fail(`The library ID "${library}" must start with a letter and hold only letters and digits.`);
  if (library.toLowerCase() === 'inlay') fail('The library cannot be called "Inlay": that is Inlay\'s own library. Choose another with --library.');
  const targets = await readTargets();
  target ??= 'epicor-12.2-efcore';
  if (!Object.hasOwn(targets, target)) fail(`Unknown target "${target}". Use one of: ${Object.keys(targets).join(', ')}.`);
  // package.json runs the kit from this Inlay source, by a path relative to the app so the folder can move with it.
  // On another drive there is no relative path, and the absolute one is kept.
  const cliPath = resolve(INLAY_ROOT, 'sdk/inlay-app.mjs');
  const rel = relative(appDir, cliPath);
  let cli = (isAbsolute(rel) ? cliPath : rel).split(sep).join('/');
  if (!isAbsolute(rel) && !cli.startsWith('.')) cli = './' + cli;
  const inlayCommand = `node "${cli}"`;
  const files = templateFiles({ appId, name, library, target, inlayCommand });
  for (const [path, text] of Object.entries(files)) {
    const full = resolve(appDir, path);
    await mkdir(resolve(full, '..'), { recursive: true });
    await writeFile(full, text);
  }
  return { appDir, appId, name, library, target, files: Object.keys(files) };
}
