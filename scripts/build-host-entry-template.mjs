import { nativeEditorHostModel } from '../src/native-editor-chrome.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { bundle } from '../runtime/scripts/bundle-runtime.mjs';
import { handoffSource } from './view-handoff.mjs';
const root=resolve(import.meta.dirname,'..'),read=path=>readFile(resolve(root,path),'utf8');
const recipe=JSON.parse(await read('native/v2-workspace-recipe.json')),viewId='Ice.UIDbd.InlayHostEntry',guid='c278d078-589f-4e26-a6c7-88f8d6bbeff6';
const layout=recipe.layout;
Object.assign(layout.layout,{
  name:'InlayHostEntry',namespace:viewId,caption:'Inlay application',guid:'d3f9266d-33fc-4eae-8f48-3cb63c35d3dc'
});
layout.layout.components=layout.layout.components.filter(c=>['labWork','labRenderCol','labEditor'].includes(c.id));
const component=id=>layout.layout.components.find(c=>c.id===id);
component('labWork').model.columns=1;
component('labRenderCol').model.flexBasis='100%';
Object.assign(component('labEditor').model,nativeEditorHostModel({guid,height:690}));
const client=await bundle(resolve(root,'src/native-bootstrap-client.mjs'),root),
  workspace=await bundle(resolve(root,'scripts/native-editor-workspace.mjs'),root);
// appId is an explicit argument outside the encoded script, so the native
// package renderer substitutes it without modifying or searching code text.
// There is deliberately no package revision argument: each new entry resolves
// active, while its acquired application session keeps that immutable revision.
const source=`const bootstrap=${client};const state=trans.__inlayStableHostEntry??={};
const element=()=>{const matches=trans.epSharedService.epObjectManagerSvc.components.filter(c=>c.objectModel?.guid==='${guid}'&&c.childComponent&&c.elementRef?.nativeElement?.isConnected);if(matches.length!==1)throw Error('Owned Inlay entry is unavailable');return matches[0].elementRef.nativeElement;};
const close=async()=>{state.closed=true;state.abort?.abort(Object.assign(Error('Native entry closed'),{code:'HOST_CLOSED'}));state.viewport?.dispose();state.presentation?.dispose();await state.launcher?.dispose({restoreDocument:false});};
const open=async adapter=>{if(state.opening)return state.opening;if(state.launcher&&!state.launcher.closed&&state.element?.isConnected&&state.launcher.isCurrent?.()!==false)return;state.abort?.abort();state.closed=false;const abort=state.abort=new AbortController();const owner=state.generation=(state.generation??0)+1;state.opening=(async()=>{await bootstrap.waitForNativeEditor({trans,guid:'${guid}',signal:abort.signal});if(state.closed||state.generation!==owner)return;const root=element();state.element=root;const result=await bootstrap.loadNativeBootstrap({trans,appId,options:{guid:'${guid}',regionId:'InlayStableEntry',signal:abort.signal,nativeWindow:window,...(adapter?{hostAdapter:adapter}:{})}});if(state.closed||state.generation!==owner){await result.launcher.dispose({restoreDocument:false});return;}const launcher=result.launcher;let presentation,viewport;state.launcher=launcher;const dispose=launcher.dispose.bind(launcher);launcher.dispose=options=>{viewport?.dispose();presentation?.dispose();return dispose(options);};const live=result.element?.isConnected?result.element:element();state.element=live;presentation=await ${workspace}.presentNativeWorkspace({element:live,owner:launcher.current.instanceId});if(state.closed||launcher.closed||state.generation!==owner){presentation.dispose();return;}state.presentation=presentation;viewport=${workspace}.fitNativeWorkspace({element:live,isCurrent:()=>live.isConnected&&!launcher.closed});state.viewport=viewport;})();try{return await state.opening;}finally{if(state.generation===owner)state.opening=undefined;}};
const report=task=>Promise.resolve(task).catch(error=>{state.error={code:error.code??'ENTRY_OPEN_FAILED',message:error.message};console.error('Inlay native entry',error);if(!state.closed&&state.element?.isConnected)trans.getDataView('RichLab').set('Html','<p>Inlay could not open this application: '+String(error.message).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+'</p>');throw error;});
${handoffSource({ kind: 'app-entry', appId: 'appId', regions: `[{regionId:'InlayStableEntry',guid:'${guid}'}]` })}
if(operation==='open')report(announce('open',open,()=>[state.launcher])).catch(()=>{});else{announce('close');report(close()).catch(()=>{});}return true;`;
new Function('trans','operation','appId',source);const encoded=Buffer.from(source).toString('base64');
const expression=
  operation=>
    `(()=>{Function('trans','operation','appId',new TextDecoder().decode(Uint8Array.from(atob('${encoded}'),c=>c.charCodeAt(0))))(trans,'${operation}','__INLAY_APP_ID__');return true;})()`;
const events={$schema:'https://schemas.developer.epicor.com/schemas/v5.0/events.json',contentVersion:'5.0',imports:[],events:[
 {
   id:'OpenInlayEntry',mode:'A',customizable:true,disable:false,trigger:{type:'Window',hook:'onLoad'},actions:[
     {
       type:'row-add',param:{dataview:'RichLab',values:{Html:'<p>Opening Inlay application…</p>',Title:'Inlay application'}}
     },
     {type:'condition',param:{expression:expression('open')}}
   ]
 },
 {
   id:'CloseInlayEntry',
     mode:'A',
     customizable:true,
     disable:false,
     trigger:{type:'Window',hook:'onClosed'},
     actions:[{type:'condition',param:{expression:expression('close')}}]
 }
]};
const Files={'layout.jsonc':JSON.stringify(layout),'events.jsonc':JSON.stringify(events),'dataviews.jsonc':JSON.stringify(recipe.dataviews)};
for(const name of ['rules','tools','strings','patch']){
  const value=JSON.parse(await read('runtime/native-fixture/'+name+'.jsonc'));
  value.imports=[];
  for(const key of Object.keys(value))if(Array.isArray(value[key]))value[key]=[];
  Files[name+'.jsonc']=JSON.stringify(value);
}
const canonical=value=>Array.isArray(value)
  ?value.map(canonical)
  :value&&typeof value==='object'
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]))
  :value;
const digest=createHash('sha256').update(JSON.stringify(canonical(Object.fromEntries(Object.entries(Files).map(([key,value])=>
  [key,JSON.parse(value)]))))).digest('hex');
const previous=JSON.parse(await read('native/host-entry-template-registry.json'));
// --check: rebuild in memory and fail when the stored active template differs from what its sources build. Writes nothing.
if(process.argv.includes('--check')){
  const active=previous.templates.find(t=>t.digest===previous.active);
  const stored=active?JSON.parse(await read(active.path)):null;
  const same=previous.active===digest&&stored&&JSON.stringify(stored)===JSON.stringify({ViewId:viewId,Files});
  console.log(JSON.stringify({active:previous.active,built:digest,current:Boolean(same)}));
  if(!same){
    console.error('The stored host entry template differs from its sources: run node scripts/build-host-entry-template.mjs and commit the result.');
    process.exit(1);
  }
  process.exit(0);
}
// Installed packages retain their template digest. Never replace the bytes or
// registration needed to validate an older, still-installed entry.
const templatePath=previous.templates.find(t=>t.digest===digest)?.path??`native/host-entry-template-${digest}.json`;
const template={ViewId:viewId,Files};await writeFile(resolve(root,templatePath),JSON.stringify(template,null,2)+'\n');
// "active" is the template Inlay supplies to contract-only host entries; the
// host build carries it in the framework asset. Older entries stay registered
// so packages that carry a copy of them keep validating.
const registry={
  ...previous,
  contract:'inlay/native-editor-entry/1',
  active:digest,
  templates:[
    {id:'InlayHostEntry',digest,path:templatePath,selector:'active',editorGuid:guid},
    ...previous.templates.filter(t=>t.digest!==digest)
  ]
};
await writeFile(resolve(root,'native/host-entry-template-registry.json'),JSON.stringify(registry,null,2)+'\n');console.log(JSON.stringify(registry));
