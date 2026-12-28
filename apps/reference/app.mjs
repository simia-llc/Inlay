import { attachThemeSwitch } from '../../web/theme.mjs';
import { workflows } from './workflows.mjs';
import { examples } from './examples.mjs';
import { transferDemo } from './transfer.mjs';
import { attachLicencePanel } from './licence.mjs';
attachThemeSwitch(document.getElementById('theme-toggle'));
attachLicencePanel(globalThis.inlay, document.getElementById('examples'))?.catch(() => {});
let epicor, busy = false, connected = false;
const cards = [], results = new Map();
const downloads = new Map();
addEventListener('pagehide', () => downloads.forEach(url => URL.revokeObjectURL(url)));
const controls = () => document.querySelectorAll('button[data-run]').forEach(button => button.disabled = !connected || busy);
const navigation = document.getElementById('groups');
for (const group of ['All', ...new Set(examples.map(example => example.group))]) {
  const button = document.createElement('button'); button.textContent = group; button.className = 'tab'; button.setAttribute('aria-pressed', String(group === 'All'));
  button.onclick = () => {
    for (const item of cards) item.card.hidden = group !== 'All' && item.group !== group;
    navigation.querySelectorAll('button').forEach(tab => tab.setAttribute('aria-pressed', String(tab === button)));
  };
  navigation.append(button);
}
for (const example of examples) {
  const { id, title, description, group, fields = [] } = example;
  const card = document.createElement('article'); card.id = id; cards.push({ card, group });
  const category = document.createElement('p'); category.className = 'eyebrow'; category.textContent = group;
  const heading = document.createElement('h2'); heading.textContent = title;
  const intro = document.createElement('p'); intro.textContent = description;
  card.append(category, heading, intro);
  const inputs = {};
  for (const field of fields) {
    const label = document.createElement('label'); label.textContent = field.label;
    const input = document.createElement(field.multiline ? 'textarea' : 'input'); input.value = field.value; input.required = true;
    if (field.multiline) { input.rows = 3; input.spellcheck = false; }
    label.append(input); card.append(label); inputs[field.key] = input;
  }
  const button = document.createElement('button'); button.textContent = 'Try it'; button.disabled = true; button.dataset.run = id; button.setAttribute('aria-label', title);
  const cancel = document.createElement('button'); cancel.textContent = 'Stop transfer'; cancel.className = 'secondary'; cancel.hidden = true;
  const progress = document.createElement('progress'); progress.hidden = true; progress.max = 1; progress.setAttribute('aria-label', 'File transfer progress');
  const result = document.createElement('output'); result.setAttribute('aria-live', 'polite');
  const download = document.createElement('a'); download.hidden = true; download.textContent = 'Download demo PDF'; download.download = 'inlay-reference.pdf';
  const write = value => { result.textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2); };
  button.onclick = async () => {
    if (busy || !connected || Object.values(inputs).some(input => !input.reportValidity())) return;
    busy = true; controls(); result.dataset.state = 'pending'; write('Waiting for Epicor…');
    const controller = new AbortController();
    cancel.onclick = () => { controller.abort(); cancel.disabled = true; write('Stopping locally; resolving the transfer and cleanup…'); };
    try {
      const args = Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value.trim()]));
      let value;
      if (id === 'transfer') {
        cancel.hidden = false; cancel.disabled = false; progress.hidden = false; progress.value = 0;
        value = await transferDemo({ signal: controller.signal, onProgress: event => {
          const done = event.verifiedBytes ?? event.acceptedBytes ?? 0;
          progress.value = event.totalBytes ? done / event.totalBytes : 0;
          write(`${event.direction}: ${event.phase} · ${done.toLocaleString()} / ${event.totalBytes.toLocaleString()} bytes`);
        } });
      } else value = await workflows[id](epicor, args);
      if (id === 'renderReport') {
        if (downloads.has(id)) URL.revokeObjectURL(downloads.get(id));
        const bytes = Uint8Array.from(atob(value.base64), character => character.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })); downloads.set(id, url);
        download.href = url; download.hidden = false;
        const { base64, ...metadata } = value; value = metadata;
      }
      results.set(id, { state: 'complete', value }); write(value === undefined ? 'Completed.' : value); result.dataset.state = 'complete';
    } catch (error) {
      const value = { message: error.message, ...(error.details ? { details: error.details } : {}) };
      results.set(id, { state: 'error', ...value }); write(value); result.dataset.state = 'error';
    } finally { busy = false; cancel.hidden = true; progress.hidden = true; controls(); }
  };
  const details = document.createElement('details'), summary = document.createElement('summary'), code = document.createElement('pre');
  summary.textContent = 'Show the call'; code.textContent = (id === 'transfer' ? transferDemo : workflows[id]).toString(); details.append(summary, code);
  card.append(button, cancel, progress, result, download, details); document.getElementById('examples').append(card);
}
document.getElementById('export').onclick = () => {
  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), results: Object.fromEntries(results) }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = 'inlay-reference-results.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
};
document.getElementById('home').onclick = async () => {
  if (busy) return;
  try { await inlayHost.services.call('app.launch', { appId: '' }); }
  catch (error) { document.getElementById('connection').textContent = error.message; }
};
const fullPage = () => globalThis.inlayHost.shell?.configure({ titleBar: { visible: false }, overflowMenu: { visible: false }, environmentInfo: { visible: false } }).catch(() => {});
globalThis.inlayHost.onStatus(status => { if (status.type === 'connected') fullPage(); if (status.type === 'disconnected') { connected = false; controls(); document.getElementById('connection').textContent = 'Disconnected — reopen the app'; } });
if (globalThis.inlayHost.connected) fullPage();
globalThis.inlay.ready().then(value => { epicor = value; connected = true; controls(); document.getElementById('connection').textContent = 'Connected to Epicor'; })
  .catch(error => { document.getElementById('connection').textContent = error.message; });

const diagnosticSessions = new Map(['host-window', 'hosted-app'].map(scope => [scope,
  { scope, records: [], bytes: 0, dropped: 0, attachedAt: null, handle: null, error: null }]));
const scopeControl = document.getElementById('capture-scope');
const activeDiagnostics = () => diagnosticSessions.get(scopeControl.value);
function renderDiagnostics() {
  const session = activeDiagnostics(), filter = document.getElementById('capture-filter').value.toLowerCase();
  document.getElementById('capture-start').disabled = Boolean(session.handle);
  document.getElementById('capture-stop').disabled = !session.handle;
  document.getElementById('capture-status').textContent = `${session.handle ? 'Running' : 'Stopped'} · ${session.scope} · ${session.records.length} retained · ${session.dropped} dropped · ${session.records.filter(record => record.truncated).length} truncated${session.error ? ' · ' + session.error : ''}`;
  document.getElementById('capture-records').textContent = session.records.filter(record =>
    !filter || `${record.method} ${JSON.stringify(record.args)}`.toLowerCase().includes(filter))
    .map(record => `${record.timestamp} [${record.scope}/${record.origin}] ${record.method} ${JSON.stringify(record.args)}`).join('\n');
}
scopeControl.onchange = renderDiagnostics;
document.getElementById('capture-filter').oninput = renderDiagnostics;
document.getElementById('capture-start').onclick = async () => {
  const session = activeDiagnostics(); if (session.handle) return;
  try {
    session.error = null;
    session.handle = await inlay.diagnostics.captureConsole({ scope: session.scope, onError: error => {
      session.error = error.message; session.handle = null; renderDiagnostics();
    }, onRecords: batch => {
      session.dropped += batch.dropped;
      for (const record of batch.records) {
        const size = JSON.stringify(record).length * 2;
        session.records.push(record); session.bytes += size;
      }
      renderDiagnostics();
    } });
    session.attachedAt = session.handle.attachedAt;
    console.info('Inlay reference capture started', session.scope);
  } catch (error) { session.error = error.message; }
  renderDiagnostics();
};
document.getElementById('capture-stop').onclick = () => {
  const session = activeDiagnostics(); session.handle?.stop(); session.handle = null; renderDiagnostics();
};
document.getElementById('capture-clear').onclick = () => {
  const session = activeDiagnostics(); session.records = []; session.bytes = 0; session.dropped = 0; renderDiagnostics();
};
document.getElementById('capture-export').onclick = () => {
  const session = activeDiagnostics();
  const blob = new Blob([JSON.stringify({ scope: session.scope, attachedAt: session.attachedAt,
    exportedAt: new Date().toISOString(), dropped: session.dropped, records: session.records }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url;
  link.download = `inlay-console-${session.scope}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
};
renderDiagnostics();
