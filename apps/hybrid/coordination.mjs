// A persisted pagehide freezes this document for Back/Forward restoration.
// Keep its grid and subscriptions alive; only a real document exit owns cleanup.
export function onPageExit(cleanup, target = globalThis) {
  const stop = () => target.removeEventListener('pagehide', onHide);
  const onHide = event => { if (event.persisted) return; stop(); cleanup(); };
  target.addEventListener('pagehide', onHide);
  return stop;
}

// Each event owns immutable inputs; there are no shared Draft/EditKey slots.
// JavaScript Number must represent integer quantities exactly. MAX_SAFE_INTEGER
// is a representation boundary, not a workload or business quantity cap.
export function quantitySaveEvent(key, value, dataView = 'HybridState') {
  const command = JSON.stringify({ key, value, dataView });
  return { id: 'InlayHybridSave', mode: 'A', disable: false, actions: [{ type: 'condition', param: {
    expression: `(() => { const c=${command},v=Number(c.value); if(c.value===null||String(c.value).trim()===''||!Number.isSafeInteger(v)||v<0)throw Error('Completed must be a nonnegative whole number represented exactly by JavaScript.'); const d=trans.getDataView(c.dataView),rows=JSON.parse(d.curDataRow.Items),item=rows.find(x=>x.key===c.key); if(!item)throw Error('Job no longer available.'); item.completed=v; d.set('Items',JSON.stringify(rows)); d.set('Saved',c.key+' completed: '+v+' kg'); d.set('Validation',''); return true; })()`,
    onSuccess: [], onFailure: []
  } }] };
}

// Failed writes are not acknowledgements. Before another attempt, read back
// the assignment: a timeout may have occurred after it was applied.
export function createStatePublisher({ write, read, onError = () => {} }) {
  let desired, acknowledged, running, reconcile = false, closed = false;
  async function drain() {
    while (!closed && desired !== acknowledged) {
      try {
        if (reconcile) { acknowledged = await read(); reconcile = false; }
        if (closed || desired === acknowledged) return;
        const sent = desired;
        await write(sent);
        acknowledged = sent;
      } catch (error) { reconcile = true; onError(error); return; }
    }
  }
  const start = () => {
    if (!running && !closed) running = drain().finally(() => {
      running = undefined;
      if (!closed && !reconcile && desired !== acknowledged) start();
    });
    return running ?? Promise.resolve();
  };
  return {
    publish(value) { desired = value; return start(); },
    close() { closed = true; },
    get state() { return { desired, acknowledged, reconcile }; }
  };
}
