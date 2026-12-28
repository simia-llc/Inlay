function createAxeProvider(env) {
  const document = env.root.ownerDocument, realm = document.defaultView;
  const key = Symbol.for('inlay.axe.document-engines.v1'), registry = document[key] ??= new Map();
  let shared = registry.get(env.artifactDigest);
  if (!shared) {
    const previous = Object.getOwnPropertyDescriptor(realm, 'axe'); let engine;
    try { engine = realm.Function('module', 'exports', env.readText('axe.min.js') + ';return window.axe;')({}, {}); }
    finally { if (previous) Object.defineProperty(realm, 'axe', previous); else delete realm.axe; }
    if (engine?.version !== env.descriptor.version || typeof engine.run !== 'function') throw Error('AXE_PROVIDER_IDENTITY');
    shared = { engine, tail: Promise.resolve(), leases: 0 }; registry.set(env.artifactDigest,shared);
  }
  shared.leases++; let closed = false;
  const check = target => { if (closed || env.signal.aborted) throw Object.assign(Error('Axe owner closed'),{code:'HOST_CLOSED'}); if (!target?.isConnected || target.ownerDocument !== document || target !== env.root && !env.root.contains(target)) throw Object.assign(Error('Axe target is not owned'),{code:'ELEMENT_OWNERSHIP'}); };
  return { api: Object.freeze({
    run(target = env.root, options = {}) {
      check(target); const signal = options.signal, settings = { ...options }; delete settings.signal;
      // Nested documents require their own explicitly acquired document engine.
      if (settings.iframes === true) throw Object.assign(Error('Acquire a scanner in each authorized nested document'),{code:'NESTED_DOCUMENT_REQUIRED'});
      settings.iframes = false;
      const work = shared.tail.catch(()=>{}).then(async()=>{check(target);signal?.throwIfAborted();const report=await shared.engine.run(target,settings);check(target);signal?.throwIfAborted();return { ...report,inlayScope:{artifactDigest:env.artifactDigest,root:'owned',nestedDocuments:'not-tested'} };});
      shared.tail=work.catch(()=>{});
      return new Promise((resolve,reject)=>{
        const abort=()=>{cleanup();reject(signal?.reason??Object.assign(Error('Axe owner closed'),{code:'HOST_CLOSED'}));};
        const cleanup=()=>{signal?.removeEventListener('abort',abort);env.signal.removeEventListener('abort',abort);};
        signal?.addEventListener('abort',abort,{once:true});env.signal.addEventListener('abort',abort,{once:true});
        if(signal?.aborted||env.signal.aborted)abort();
        work.then(value=>{cleanup();resolve(value);},error=>{cleanup();reject(error);});
      });
    }
  }), dispose() { if(closed)return;closed=true;shared.leases--; /* Keep the document engine and its queue; no global reset while another app runs. */ } };
}
