import { nativeEditorHostModel } from '../src/native-editor-chrome.mjs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { bundle } from '../runtime/scripts/bundle-runtime.mjs';
import { writeViewFolder } from './view-folder.mjs';
import { distDir } from './scratch.mjs';
import { handoffSource } from './view-handoff.mjs';

const root = resolve(import.meta.dirname, '..');
const output = resolve(
  root,
  process.argv.includes('--output-dir') ? process.argv[process.argv.indexOf('--output-dir') + 1] : resolve(distDir(root), 'v2-host')
);
const recipe = JSON.parse(await readFile(resolve(root, 'native/v2-workspace-recipe.json'), 'utf8'));
const config = JSON.parse(await readFile(resolve(root, 'native/v2-host.json'), 'utf8'));
const viewIndex=process.argv.indexOf('--view-id'),viewId=viewIndex<0?'Ice.UIDbd.InlayV2':process.argv[viewIndex+1];
if(!/^Ice\.UIDbd\.[A-Za-z][A-Za-z0-9]*$/.test(viewId))throw Error('Supply a native owned dashboard view identity');
const guid=config.editorGuid,layout=recipe.layout;
Object.assign(layout.layout, {
  name: viewId.slice('Ice.UIDbd.'.length),
  namespace: viewId,
  caption: 'Inlay Applications',
  guid: 'c216594d-2e32-4a3b-b3fb-283dd1be4e16'
});
const component = id => layout.layout.components.find(c => c.id === id);
component('labWork').model.columns = 1;
component('labRenderCol').model.flexBasis = '100%';
Object.assign(component('labEditor').model, nativeEditorHostModel({ guid, height: 690 }));
const client = await bundle(resolve(root, 'src/native-bootstrap-client.mjs'), root);
const workspace = await bundle(resolve(root, 'scripts/native-editor-workspace.mjs'), root);
const source = `const bootstrap=${client};const state=trans.__inlayV2Applications??={};
const element=()=>{const matches=trans.epSharedService.epObjectManagerSvc.components.filter(c=>c.objectModel?.guid==='${guid}'&&c.childComponent&&c.elementRef?.nativeElement?.isConnected);if(matches.length!==1)throw Error('Owned Inlay workspace is unavailable');return matches[0].elementRef.nativeElement;};
const open=async adapter=>{if(state.opening)return state.opening;if(state.launcher&&!state.launcher.closed&&state.element?.isConnected&&state.launcher.isCurrent?.()!==false)return;state.abort?.abort();state.closed=false;const abort=state.abort=new AbortController();const generation=state.generation=(state.generation??0)+1;state.opening=(async()=>{await bootstrap.waitForNativeEditor({trans,guid:'${guid}',signal:abort.signal});if(state.closed||state.generation!==generation)return;state.element=element();const result=await bootstrap.loadNativeBootstrap({trans,appId:'',options:{guid:'${guid}',regionId:'InlayApplications',signal:state.abort.signal,...(adapter?{hostAdapter:adapter}:{})}});const launcher=result.launcher;let presentation,viewport;const dispose=launcher.dispose.bind(launcher);launcher.dispose=options=>{viewport?.dispose();presentation?.dispose();return dispose(options);};if(state.closed||state.generation!==generation){await launcher.dispose({restoreDocument:false});return;}state.launcher=launcher;const root=element();presentation=await ${workspace}.presentNativeWorkspace({element:root,owner:launcher.current.instanceId});if(state.closed||launcher.closed||state.generation!==generation){presentation.dispose();return;}state.presentation=presentation;viewport=${workspace}.fitNativeWorkspace({element:root,isCurrent:()=>root.isConnected&&!launcher.closed});state.viewport=viewport;})();try{return await state.opening;}finally{if(state.generation===generation)state.opening=undefined;}};
const close=async()=>{const launcher=state.launcher,pending=state.opening;state.closed=true;state.abort?.abort(Object.assign(Error('Inlay workspace closed'),{code:'HOST_CLOSED'}));try{await pending;}catch{}await launcher?.dispose({restoreDocument:false});};
const report=task=>Promise.resolve(task).catch(error=>{state.error={message:error.message,code:error.code};if(!state.closed)trans.getDataView('RichLab').set('Html','<p>Inlay could not open. '+String(error.message).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+'</p>');throw error;});
${handoffSource({ kind: 'applications', regions: `[{regionId:'InlayApplications',guid:'${guid}'}]` })}
if(operation==='open')report(announce('open',open,()=>[state.launcher])).catch(()=>{});else{announce('close');report(close()).catch(()=>{});}return true;`;
new Function('trans', 'operation', source);
const encoded = Buffer.from(source).toString('base64');
const expression =
  operation =>
    `(()=>{Function('trans','operation',new TextDecoder().decode(Uint8Array.from(atob('${encoded}'),c=>c.charCodeAt(0))))(trans,'${operation}');return true;})()`;
const events = { $schema: 'https://schemas.developer.epicor.com/schemas/v5.0/events.json', contentVersion: '5.0', imports: [], events: [
  {
    id: 'OpenInlay',
      mode: 'A',
      customizable: true,
      disable: false,
      trigger: { type: 'Window', hook: 'onLoad' },
      actions: [
        {
          type: 'row-add',
            param: { dataview: 'RichLab', values: { Html: '<p>Opening Inlay…</p>', Title: 'Inlay Applications' } }
        },
        { type: 'condition', param: { expression: expression('open') } }
      ]
  },
  {
    id: 'CloseInlay',
      mode: 'A',
      customizable: true,
      disable: false,
      trigger: { type: 'Window', hook: 'onClosed' },
      actions: [{ type: 'condition', param: { expression: expression('close') } }]
  }
] };
const Files = { 'layout.jsonc': JSON.stringify(layout), 'events.jsonc': JSON.stringify(events), 'dataviews.jsonc': JSON.stringify(recipe.dataviews) };
for (const name of ['rules', 'tools', 'strings', 'patch']) {
  const section = JSON.parse(await readFile(resolve(root, 'runtime/native-fixture/' + name + '.jsonc'), 'utf8'));
  section.imports = [];
  for (const key of Object.keys(section)) if (Array.isArray(section[key])) section[key] = [];
  Files[name + '.jsonc'] = JSON.stringify(section);
}
// The Applications view is written as a view folder, views/InlayV2 (scripts/view-folder.mjs).
await writeViewFolder(resolve(output, 'views/InlayV2'), { viewId, companyId: config.company, files: Files });
console.log(JSON.stringify({ viewId, editorGuid: guid, output }));
