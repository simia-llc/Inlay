async function createMonacoProvider(env) {
  const values = Object.create(null);
  // A real iframe Window needs its native receiver; the native app facade
  // already owns/binds these methods and must retain those lifecycle wrappers.
  if (env.scope === env.root.ownerDocument.defaultView) for (const key of [
    'addEventListener','removeEventListener','dispatchEvent','postMessage',
    'setTimeout','clearTimeout','setInterval','clearInterval',
    'requestAnimationFrame','cancelAnimationFrame','requestIdleCallback','cancelIdleCallback',
    'getComputedStyle','matchMedia'
  ]) if (typeof env.scope[key] === 'function') values[key] = env.scope[key].bind(env.scope);
  const scope = new Proxy(env.scope, { get(target,key) { return Object.hasOwn(values,key) ? values[key] : target[key]; }, set(_,key,value) { values[key]=value; return true; } });
  const window = scope, globalThis = scope, self = scope, document = scope.document;
  const owned = new Set(), workers = new Set(), urls = new Set(); let closed = false;
  const check = () => { if(closed || env.signal.aborted)throw Object.assign(Error('Monaco session closed'),{code:'HOST_CLOSED'}); };
  const track = value => { check(); if(typeof value?.dispose!=='function')throw TypeError('A disposable is required'); owned.add(value); return value; };
  const workerStatus = { started:0, failure:null };
  values.MonacoEnvironment = { getWorker() {
    check(); const url=scope.URL.createObjectURL(new scope.Blob([env.readText('editor.worker.js')],{type:'text/javascript'}));urls.add(url);
    try { const worker=new scope.Worker(url,{name:'inlay-monaco-editor'});workers.add(worker);workerStatus.started++;worker.addEventListener('error',()=>{workerStatus.failure='WORKER_FAILED';});return worker; }
    catch(error){workerStatus.failure='WORKER_START_FAILED';throw error;}
  } };
  const style = document.createElement('style');style.textContent=env.readText('editor.css');document.head.append(style);
  env.own(()=>style.remove());
  // Native document.head is inside a ShadowRoot, where @font-face does not
  // register a document font. Use the real owner document in both host modes.
  // Each runtime owns distinct faces: never borrow or delete an app's face by
  // family name. A sibling (or an app's workaround) can close in either order.
  const fontDocument = style.ownerDocument, fonts = new Set();
  const releaseFonts = () => { for (const face of fonts) fontDocument.fonts.delete(face); fonts.clear(); };
  env.own(releaseFonts);
  const fontLoads = [];
  const registerFonts = sheet => {
    for (let index = sheet.cssRules.length - 1; index >= 0; index--) {
      const rule = sheet.cssRules[index];
      if (rule.type === fontDocument.defaultView.CSSRule.FONT_FACE_RULE) {
        const css = rule.style, descriptors = {};
        for (const [property, descriptor] of Object.entries({
          'font-style':'style', 'font-weight':'weight', 'font-stretch':'stretch',
          'unicode-range':'unicodeRange', 'font-variant':'variant',
          'font-feature-settings':'featureSettings', 'font-variation-settings':'variationSettings',
          'font-display':'display', 'ascent-override':'ascentOverride',
          'descent-override':'descentOverride', 'line-gap-override':'lineGapOverride', 'size-adjust':'sizeAdjust'
        })) if (css.getPropertyValue(property)) descriptors[descriptor] = css.getPropertyValue(property);
        const face = new fontDocument.defaultView.FontFace(css.getPropertyValue('font-family'), css.getPropertyValue('src'), descriptors);
        // Remove the CSS-owned registration in iframe mode too. Cleanup must
        // leave exactly the faces belonging to surviving runtimes/foreign apps.
        sheet.deleteRule(index);
        fonts.add(face); fontDocument.fonts.add(face); fontLoads.push(face.load());
      } else if (rule.cssRules) registerFonts(rule);
    }
  };
  registerFonts(style.sheet);
  await Promise.all(fontLoads);
  check();
  /*__MONACO_BUNDLE__*/
  const original = MonacoEngine, validModel = model => { if(model && !original.editor.getModels().includes(model))throw Object.assign(Error('Model belongs to another runtime'),{code:'MODEL_OWNERSHIP'}); };
  const mount = (target,options,diff) => {
    check();if(!target?.isConnected || !env.root.contains(target))throw Object.assign(Error('Editor target is not owned'),{code:'ELEMENT_OWNERSHIP'});
    if(options?.model)validModel(options.model);
    const editor=track(diff?original.editor.createDiffEditor(target,options):original.editor.create(target,options));
    const setModel=editor.setModel.bind(editor);editor.setModel=model=>{check();if(diff){validModel(model?.original);validModel(model?.modified);}else validModel(model);return setModel(model);};return editor;
  };
  track(original.editor.onDidCreateModel(model=>track(model)));
  const editorAPI = {...original.editor,create:(target,options)=>mount(target,options,false),createDiffEditor:(target,options)=>mount(target,options,true),createModel:(...args)=>{check();return track(original.editor.createModel(...args));}};
  const editor = new Proxy(editorAPI,{get(target,key){const value=target[key];return typeof value==='function'?(...args)=>{check();return value.apply(target,args);}:value;}});
  const languages = new Proxy(original.languages,{get(target,key){const value=target[key];return typeof value==='function'?(...args)=>{check();const result=value.apply(target,args);return typeof result?.dispose==='function'?track(result):result;}:value;}});
  const monaco=Object.freeze({...original,editor,languages});
  return {api:Object.freeze({monaco,track,workerStatus,
    adopt(model){check();validModel(model);return track(model);},
    borrow(model){check();validModel(model);return model;}
  }),dispose(){if(closed)return;closed=true;const failures=[];
    for(const item of [...owned].reverse())try{item.dispose();}catch(error){failures.push(error);}owned.clear();
    for(const worker of workers)worker.terminate();workers.clear();for(const url of urls)scope.URL.revokeObjectURL(url);urls.clear();releaseFonts();style.remove();
    if(failures.length)throw new AggregateError(failures,'Monaco cleanup failed');
  }};
}
