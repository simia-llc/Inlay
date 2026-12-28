// Applications > Licences (administrator guide, "Licences"). Administrators see this database's site identity and
// site keys and set seats; every user sees and manages their own Partner keys. Every write names the token of the
// list it read (licenceHash: the site list for site writes, the user's own list for Partner writes); a changed list
// refuses the write and the panel reads again.
import { openAtTop } from './focus.mjs';
import { ACCEPTED_BY_NOTE, autoRenewLines, expiryWarning, identityFileText, keyRows, outcomeMessage, parseSeatList, readLicenceFile, readPastedLicence, removeQuestion, renewalMessage, renewUrl, restoreSummary, trialLinks } from './licence-view.mjs';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null));
  return node;
};

function factList(rows) {
  const list = el('dl', { className: 'about-facts' });
  for (const [label, value] of rows) list.append(el('dt', { textContent: label }), el('dd', { textContent: value ?? '' }));
  return list;
}

// Reads a file the user picks; resolves its text, or null when they cancel.
const pickFile = () => new Promise(resolve => {
  const input = el('input', { type: 'file', accept: '.json,application/json' });
  input.onchange = () => input.files?.[0] ? input.files[0].text().then(resolve, () => resolve(null)) : resolve(null);
  input.oncancel = () => resolve(null);
  input.click();
});

function saveText(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = el('a', { href: url, download: name }); document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

// A question shown inside the page, for text that comes from a stored record: each line is plain text in a box that
// scrolls, so nothing in it can push the rest out of view or pass for the buttons. Resolves true or false.
// Cancel has the focus, so Enter alone never confirms. `typed`: the answer stays disabled until exactly that text is
// typed, as Applications asks for an app ID before other destructive changes. `danger` marks the answer as one.
// Applications uses it too: a question never goes to the browser's own confirm box, which inside the Kinetic frame can
// stay open with nothing shown and block the page.
export const ask = (parent, lines, yes, { typed, danger } = {}) => new Promise(resolve => {
  const box = el('div', { className: 'licence-review' }, ...lines.map(line => el('p', { textContent: line })));
  box.style.cssText = 'max-height:50vh;overflow:auto;overflow-wrap:anywhere;';
  const question = el('dialog', { className: 'settings-dialog' }, box);
  const finish = answer => { question.close(); question.remove(); resolve(answer); };
  const go = el('button', { textContent: yes, className: danger ? 'danger' : '', onclick: () => {
    if (typed && input?.value !== typed) return;
    finish(true);
  } });
  const cancel = el('button', { className: 'secondary', textContent: 'Cancel', onclick: () => finish(false) });
  let input = null;
  if (typed) {
    input = el('input', { autocomplete: 'off', oninput: () => { go.disabled = input.value !== typed; },
      // Enter in the field answers yes only once the typed text matches, as Applications does.
      onkeydown: event => { if (event.key === 'Enter' && !event.isComposing && input.value === typed) { event.preventDefault(); finish(true); } } });
    input.setAttribute('aria-label', `Type ${typed} to confirm`);
    question.append(el('label', { textContent: `Type ${typed} to confirm` }, input));
    go.disabled = true;
  }
  question.append(el('div', { className: 'actions' }, cancel, go));
  question.oncancel = event => { event.preventDefault(); finish(false); };
  parent.append(question); openAtTop(question, cancel);
});

// One Licences window at a time: opening it again brings the open one forward, so no second copy can show a list
// that the first has already changed.
let openDialog = null;

// confirm(lines, yes) resolves true or false; by default it asks inside this window (ask), never with the browser's
// own confirm box.
export function showLicences({ host, admin, confirm }) {
  if (openDialog?.isConnected && openDialog.open) {
    // A pending review prompt is modal inside the window, so focus goes to it rather than to the window behind it.
    const pending = [...openDialog.querySelectorAll('dialog')].find(d => d.open);
    [...(pending ?? openDialog).querySelectorAll('button')].find(b => !b.disabled)?.focus();
    return openDialog;
  }
  const dialog = el('dialog', { className: 'settings-dialog licence-dialog' }); dialog.setAttribute('aria-labelledby', 'licence-title');
  openDialog = dialog;
  const reviewPrompt = confirm ?? ((lines, yes, options) => ask(dialog, lines, yes, options));
  const status = el('p', { className: 'status', role: 'status' });
  const body = el('div');
  const close = el('button', { className: 'secondary', textContent: 'Close', onclick: () => dialog.close() });
  dialog.append(
    el('h2', { id: 'licence-title', textContent: 'Licenses' }),
    el('p', { className: 'note', textContent: ACCEPTED_BY_NOTE }),
    status,
    body,
    el('div', { className: 'actions' }, close)
  );
  dialog.onclose = () => { dialog.remove(); if (openDialog === dialog) openDialog = null; };
  document.body.append(dialog); openAtTop(dialog, close);

  let busy = false;
  // The status line sits at the top of a window that scrolls; a new message is brought into view, so the result of
  // a button further down is never hidden above it.
  const say = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle('error', error);
    if (text) status.scrollIntoView?.({ block: 'nearest' });
  };
  // onError: where a failure is shown instead of the window's status line (an add shows it by its own field).
  const run = async (action, done, onError) => {
    if (busy) return; busy = true; dialog.querySelectorAll('button').forEach(b => { if (b !== close) b.disabled = true; });
    try {
      const result = await action();
      if (result?.cancelled) { say('Nothing changed.'); return; }
      // A site change also writes an audit record; one that could not be written is shown with the change, never
      // hidden (outcomeMessage).
      if (done) { const outcome = outcomeMessage(result, done); say(outcome.text, outcome.error); }
    } catch (error) { if (onError) { say(''); onError(error.message); } else say(error.message, true); }
    finally { busy = false; await load(false); }
  };
  const call = (name, payload) => host.services.call('app.' + name, payload);

  // Add from a licence file, or from a key pasted or typed into the box (readPastedLicence). A key that is refused,
  // here or by the server, is explained right under the box, styled as an error and announced (role="alert"); the
  // box is marked invalid and takes the focus, so the message is in view even far down the window. Typing clears it.
  // Every write reads the list again and rebuilds the window, so a server refusal is kept here by operation and shown
  // by the rebuilt field, with the pasted text put back; focusAfterLoad is that field.
  let adders = 0, focusAfterLoad = null;
  const addErrors = new Map();
  function adder(operation, token, label, done) {
    const box = el('textarea', { rows: 2, placeholder: 'SL1-… or the contents of a license file' }); box.setAttribute('aria-label', `Paste a ${label}`);
    const error = el('p', { className: 'field-error', id: `licence-add-error-${++adders}` }); error.setAttribute('role', 'alert'); error.hidden = true;
    const showError = (text, pasted = true, focus = true) => {
      error.textContent = text ?? ''; error.hidden = !text;
      box.setAttribute('aria-invalid', String(Boolean(text) && pasted));
      if (text && pasted) { box.setAttribute('aria-describedby', error.id); if (focus) box.focus?.(); }
    };
    box.oninput = () => showError('');
    const kept = addErrors.get(operation);
    if (kept) { addErrors.delete(operation); box.value = kept.value; showError(kept.text, kept.pasted, false); focusAfterLoad = kept.pasted ? box : null; }
    const send = (payload, pasted) => {
      showError('');
      const value = box.value;
      run(() => call(operation, { ...payload, licenceHash: token }), done, text => addErrors.set(operation, { text, pasted, value }));
    };
    return el('div', { className: 'licence-adder' },
      el('div', { className: 'actions' },
        el('button', { textContent: `Add ${label} from file…`, onclick: async () => {
          const text = await pickFile();
          if (text != null) {
            try { send({ file: readLicenceFile(text) }, false); } catch (failure) { showError(failure.message, false); }
          }
        } })),
      el('label', { textContent: `Or paste a ${label}` }), box, error,
      el('div', { className: 'actions' },
        el('button', { className: 'secondary', textContent: 'Add pasted key', onclick: () => {
          try { send(readPastedLicence(box.value), true); } catch (failure) { showError(failure.message); }
        } })));
  }

  // Remove by key id; an entry whose key cannot be read has none and is removed with the empty id, which removes
  // every unreadable entry in that list. The question names the apps that lose what the key gives them
  // (removeQuestion), and a readable key is removed only after its key id is typed.
  function removeButton(key, label, note, remove) {
    const keyId = key.keyId ?? '';
    const question = removeQuestion(key, label, note);
    return el('button', {
      className: 'secondary',
      textContent: keyId ? 'Remove' : 'Remove unreadable entry',
      onclick: async () => {
        if (await reviewPrompt(question, 'Remove', { typed: keyId || undefined, danger: true }))
          run(() => remove(keyId), keyId ? `Removed ${keyId}.` : 'Unreadable entries removed.');
      }
    });
  }

  // Get renewed key, for a paid key whose accepting app declares a renewal endpoint (renewUrl). Only this press sends
  // anything: licence.renew has the Epicor server post the stored key (and, for a site key, the site identity) to
  // that endpoint, and add a renewed key with the same checks as an added key, replacing the key it renews. The
  // button is the primary one while the key is in its warning window, in grace or lapsed. When the publisher cannot
  // be reached, the window says to paste the key by hand.
  function renewButton(key, kind, today, token) {
    const url = renewUrl(key);
    if (!url) return null;
    const renew = () => run(async () => {
      say(`Asking ${new URL(url).host} for a renewed key…`);
      const answer = await call('licence.renew', { kind, keyId: key.keyId, licenceHash: token });
      const shown = renewalMessage(answer, url);
      const final = answer?.status === 'renewed' ? outcomeMessage(answer, shown.text) : shown;
      say(final.text, final.error);
    });
    return el('button', { className: expiryWarning(key, today) ? '' : 'secondary', textContent: 'Get renewed key', onclick: renew });
  }

  function keyCard(key, today, actions) {
    const card = el('section', { className: 'licence-key' }, factList(keyRows(key)));
    const warning = expiryWarning(key, today); if (warning) card.prepend(el('p', { className: 'warning', textContent: warning }));
    actions = actions.filter(Boolean);
    if (actions.length) card.append(el('div', { className: 'actions' }, ...actions));
    return card;
  }

  async function load(clear = true) {
    if (clear) say('Reading licenses…');
    const sections = [];
    try {
      if (admin) {
        const site = await call('licence.site.read', {});
        const seatEditor = key => {
          const box = el('textarea', { rows: 3, value: (key.assigned ?? []).join('\n') }); box.setAttribute('aria-label', `Seats for ${key.keyId}`);
          const save = el('button', {
            className: 'secondary',
            textContent: 'Save seats',
            onclick: () => run(
              () => call('licence.seats.set', { keyId: key.keyId, users: parseSeatList(box.value), licenceHash: site.licenceHash }),
              'Seats saved.'
            )
          });
          return el('div', { className: 'seat-editor' }, el('label', { textContent: 'Epicor user ids, one per line, in priority order' }), box, save);
        };
        const cards = site.keys.map(key => keyCard(key, site.today, [
          ...(key.consistent && key.kind === 'site' && Number(key.seats) > 0 ? [seatEditor(key)] : []),
          renewButton(key, 'site', site.today, site.licenceHash),
          removeButton(key, 'site key', 'Its seat list is removed with it.', keyId => call('licence.site.remove', { keyId, licenceHash: site.licenceHash }))]));
        // Restore shows the recorded list first (when, who, every key and its seats) and writes exactly that record.
        const restore = () => run(async () => {
          const { snapshot } = await call('licence.site.restore', { preview: true, licenceHash: site.licenceHash });
          if (!snapshot.allConsistent)
            throw Error('The last recorded list holds a key that cannot be read, so it cannot be restored. Add or remove keys instead.');
          if (!await ask(dialog, restoreSummary(snapshot).split('\n'), 'Restore this list')) return { cancelled: true };
          return call('licence.site.restore', { snapshotHash: snapshot.snapshotHash, licenceHash: site.licenceHash });
        }, 'Site key list restored.');
        sections.push(el('section', { className: 'licence-site' },
          el('h3', { textContent: 'This database' }),
          el('p', {
            textContent: 'Send this site identity to the publisher to get a site key. It names this database, not one company; copies of the database share it.'
          }),
          el('pre', { className: 'site-identity', textContent: site.siteId }),
          el('div', { className: 'actions' },
            el('button', {
              className: 'secondary',
              textContent: 'Copy identity',
              onclick: () => navigator.clipboard?.writeText(identityFileText(site)).then(
                () => say('Site identity copied.'), () => say('Copy failed; use Save instead.', true)
              )
            }),
            el('button', {
              className: 'secondary',
              textContent: 'Save identity file',
              onclick: () => saveText('inlay-site-identity.json', identityFileText(site))
            })),
          // Start a trial: copies the site identity to the clipboard, then opens the publisher's own page in a new tab
          // exactly as the app declares it (no referrer, nothing added to the address, so the identity never sits in
          // browser history). That page says how to send it to the publisher. The copy starts before the tab opens, while this page
          // still has the focus the clipboard needs; its result is reported when it settles.
          ...(trialLinks(site.trials).length ? [el('div', { className: 'licence-trials' },
            el('p', {
              textContent: 'To try an app first, select its trial button. Inlay copies this database\'s site identity, then opens the publisher\'s trial page in a new tab, which explains how to send it. Add the trial key the publisher gives you here.'
            }),
            // The copy finishes before the page opens, so its result is known here first: when it fails, the
            // publisher's page is not opened, and the message and Save identity file stay in front of the person.
            el(
              'div',
              { className: 'actions' },
              ...trialLinks(site.trials).map(trial => el('button', {
                className: 'secondary', textContent: trial.label, onclick: async () => {
              try { await (navigator.clipboard?.writeText(identityFileText(site)) ?? Promise.reject(Error('no clipboard'))); }
              catch {
                say(
                  'The site identity could not be copied here, so the trial page was not opened. Select Save identity file, then select this button again and send that file as the trial page explains.',
                  true
                );
                return;
              }
              say('Site identity copied. The trial page that just opened explains how to send it.');
              (dialog.ownerDocument.defaultView ?? globalThis.window)?.open(trial.url, '_blank', 'noopener,noreferrer');
            } }))))] : []),
          ...(site.damaged ? [el('div', { className: 'warning' },
            el('p', {
              textContent: 'The stored site key list is damaged, so no site key counts until it is replaced. Restore returns it to the list after the last recorded change; Clear empties it. Both copy the damaged text into the audit record; if that record cannot be written, the result says so, and the damaged text is not kept.'
            }),
            el('div', { className: 'actions' },
              el('button', { className: 'secondary', textContent: 'Review last recorded list…', onclick: restore }),
              el('button', { className: 'secondary', textContent: 'Clear the damaged list', onclick: async () => {
                if (await reviewPrompt(['Replace the damaged site key list with an empty list?',
                  'The damaged text is copied into the audit record (the result says if that record could not be written), '
                  + 'and Review last recorded list still offers the list from before.'], 'Clear the list', { danger: true }))
                  run(() => call('licence.site.clear', { licenceHash: site.licenceHash }), 'Site key list cleared.');
              } })))] : []),
          // Renew keys automatically: off by default; administrators turn it on here (licence.autorenew.set).
          el('div', { className: 'licence-autorenew' },
            el('h4', { textContent: 'Renew keys automatically' }),
            ...autoRenewLines(site.autoRenew).map(line => el('p', { textContent: line })),
            el('div', { className: 'actions' }, el('button', { className: 'secondary', textContent: site.autoRenew?.on === true ? 'Turn off' : 'Turn on',
              onclick: () => {
                const on = site.autoRenew?.on !== true;
                run(() => call('licence.autorenew.set', { on }), on ? 'Automatic renewal is on.' : 'Automatic renewal is off.');
              }
              }))),
          adder('licence.site.put', site.licenceHash, 'site key', 'Site key added.'),
          ...(cards.length ? cards : [el('p', { className: 'empty', textContent: 'No site keys. Apps run Free until one is added.' })])));
      }
      const own = await call('licence.partner.read', {});
      const partnerCards = own.keys.map(key => keyCard(key, own.today, [
        renewButton(key, 'partner', own.today, own.licenceHash),
        removeButton(key, 'Partner key', '', keyId => call('licence.partner.remove', { keyId, licenceHash: own.licenceHash }))
      ]));
      sections.push(el('section', { className: 'licence-partner' },
        el('h3', { textContent: `Your Partner keys (${own.user})` }),
        el('p', { textContent: 'Partner keys are personal: they work for you in any database and are never shown to anyone else.' }),
        adder('licence.partner.put', own.licenceHash, 'Partner key', 'Partner key added.'),
        ...(partnerCards.length ? partnerCards : [el('p', { className: 'empty', textContent: 'You have no Partner keys.' })])));
      body.replaceChildren(...sections);
      focusAfterLoad?.focus?.(); focusAfterLoad = null;
      if (clear) say('');
    } catch (error) { say(error.message, true); }
  }
  load();
  // Keys can change elsewhere (another admin, another tab). Read again when this window comes back into
  // view or focus, so the screen does not keep showing a list a write would be refused for.
  const win = dialog.ownerDocument.defaultView ?? globalThis.window;
  const refresh = () => { if (!busy && dialog.open && !dialog.ownerDocument.hidden) load(false); };
  const onVisible = () => { if (!dialog.ownerDocument.hidden) refresh(); };
  win?.addEventListener('focus', refresh); dialog.ownerDocument.addEventListener('visibilitychange', onVisible);
  dialog.addEventListener('close', () => {
    win?.removeEventListener('focus', refresh);
    dialog.ownerDocument.removeEventListener('visibilitychange', onVisible);
  });
  return dialog;
}
