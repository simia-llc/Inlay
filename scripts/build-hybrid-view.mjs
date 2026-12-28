import { nativeEditorHostModel } from '../src/native-editor-chrome.mjs';
import { readFile } from 'node:fs/promises';
import { writeViewFolder } from './view-folder.mjs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { demoRows } from '../apps/hybrid/data.mjs';
import { bundle } from '../runtime/scripts/bundle-runtime.mjs';
import { buildOutput } from './build-output.mjs';
import { handoffSource } from './view-handoff.mjs';
import { option } from './native-build-target.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const out = buildOutput(root);
const read = async name => (await readFile(resolve(root, name), 'utf8')).replace(/\r\n/g, '\n');
// The view's company: --company, or the company in native/dev-target.json.
const companyId = option(process.argv, '--company') ?? JSON.parse(await read('native/dev-target.json')).company;
const layout = JSON.parse(await read('runtime/native-fixture/layout.jsonc'));
const viewId = 'Ice.UIDbd.InlayHybridDemo';
layout.layout.name = 'InlayHybridDemo'; layout.layout.namespace = viewId;
layout.layout.caption = 'Production grid & analytics';
layout.layout.components = [];
const components = layout.layout.components;
const guid = id => {
  const h = createHash('sha256').update('InlayHybridDemo/' + id).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
};
const add = (id, sourceTypeId, parentId, model = {}) => components.push({ id, sourceTypeId, parentId,
  model: { id, guid: guid(id), ...model } });
add('nativePanel', 'metafx-panel-card', null, {
  title: 'Search worklist · sample data — edits reset when reopened',
  expanded: true,
  bodyComponents: [],
  headerComponents: [],
  expandedHeaderComponents: []
});
add('nativeFilterRow', 'metafx-div', 'nativePanel#bodyComponents');
add('hybridFilterColumn', 'metafx-col', 'nativeFilterRow', { flexBasis: '60%' });
add('hybridFilter', 'erp-text-box', 'hybridFilterColumn', { labelText: 'Job, product, department or shift', epBinding: 'HybridState.Filter' });
add('hybridSearchColumn', 'metafx-col', 'nativeFilterRow', { flexBasis: '20%' });
add('hybridSearch', 'erp-button', 'hybridSearchColumn', { labelText: 'Search' });
add('hybridClearColumn', 'metafx-col', 'nativeFilterRow', { flexBasis: '20%' });
add('hybridClear', 'erp-button', 'hybridClearColumn', { labelText: 'Clear search' });
add('hybridRow', 'metafx-div', null);
for (const [id, width] of [['inlayDetailGrid', '72%'], ['inlaySummaryChart', '28%']]) {
  const col = id + 'Column'; add(col, 'metafx-col', 'hybridRow', { flexBasis: width });
  add(
    id,
    'erp-rich-text-editor',
    col,
    nativeEditorHostModel({
      epBinding: 'HybridState.' + (id === 'inlayDetailGrid' ? 'GridHtml' : 'ChartHtml'), height: 740, readonly: false
    })
  );
}
const views = { $schema: 'https://schemas.developer.epicor.com/schemas/v4.0/dataviews.json', contentVersion: '4.0', imports: [], dataviews: [
  {
    id: 'Bridge',
      table: 'Bridge',
      datasetId: 'InlayBridge',
      mode: 'A',
      confirmChanges: false,
      tools: {},
      additionalColumns: ['Status', 'AppId'].map(columnName => ({ columnName, datatype: 'string' }))
  },
  {
    id: 'HybridState', table: 'HybridState', datasetId: 'InlayHybridState', mode: 'A', confirmChanges: false, tools: {},
      additionalColumns: [
      'Filter', 'Selected', 'Draft', 'Validation', 'Saved', 'Items', 'EditKey', 'VisibleKeys', 'ChartFilter',
      'GridHtml', 'ChartHtml'
    ].map(columnName => ({ columnName, datatype: 'string' }))
  }
] };
const items = demoRows();
const bootstrap = await bundle(resolve(root, 'src/native-bootstrap-client.mjs'), root);
const regionStartup = await bundle(resolve(root, 'src/native-region-startup.mjs'), root);
const source = `const regionStartup=${regionStartup};const api=${bootstrap};const state=trans.__inlayHybridNative??={launchers:[]};
const close=async()=>{state.closed=true;state.initialized=false;state.abort?.abort();try{await state.opening;}catch{}await Promise.all(state.launchers.map(l=>l.dispose({restoreDocument:false})));state.launchers=[];};
const open=adapter=>{if(state.opening)return state.opening;if(state.launchers.length)return;state.closed=false;const abort=state.abort=new AbortController();state.opening=(async()=>{const launchers=await regionStartup.startNativeRegions({regions:[{guid:'${guid('inlayDetailGrid')}',role:'grid'},{guid:'${guid('inlaySummaryChart')}',role:'chart'}],signal:abort.signal,load:region=>api.loadNativeBootstrap({trans,appId,options:{guid:region.guid,revision,embedded:true,regionId:region.role,configuration:{role:region.role,dataView:'HybridState'},signal:abort.signal,...(adapter?{hostAdapter:adapter}:{})}})});if(state.closed||abort.signal.aborted){await Promise.all(launchers.map(l=>l.dispose({restoreDocument:false})));return;}state.launchers=launchers;})().finally(()=>{state.opening=null;});return state.opening;};
const report=task=>Promise.resolve(task).catch(error=>{if(!state.closed){state.error=error.message;trans.getDataView('HybridState').set('Saved','Demo startup failed: '+error.message);}throw error;});
${handoffSource({ bootstrap: 'api', kind: 'hybrid', appId: 'appId', regions: `[{regionId:'grid',guid:'${guid('inlayDetailGrid')}'},{regionId:'chart',guid:'${guid('inlaySummaryChart')}'}]` })}
if(operation==='open')report(announce('open',open,()=>state.launchers)).catch(()=>{});else{announce('close');report(close()).catch(()=>{});}return true;`;
new Function('trans', 'operation', 'appId', 'revision', source);
const encoded = Buffer.from(source).toString('base64');
const expression =
  operation =>
    `(()=>{Function('trans','operation','appId','revision',new TextDecoder().decode(Uint8Array.from(atob('${encoded}'),c=>c.charCodeAt(0))))(trans,'${operation}','__INLAY_APP_ID__','__INLAY_REVISION__');return true;})()`;
const initialize = {
  type:'condition',
  param:{
    expression:"(()=>{const s=trans.__inlayHybridNative??={launchers:[]};if(s.initialized)return false;s.initialized=true;return true;})()",
    onSuccess:[],
    onFailure:[]
  }
};
const events = { $schema:'https://schemas.developer.epicor.com/schemas/v5.0/events.json', contentVersion:'5.0', imports:[], events:[
  {id:'LoadInlay',mode:'A',customizable:true,disable:false,trigger:{type:'Window',hook:'onLoad'},actions:[
    {
      type:'row-add',
        param:{
          dataview:'HybridState',
          values:{
            Filter:'',
            Selected:'JOB-41001',
            Draft:'',
            Validation:'',
            Saved:'No changes this session',
            Items:JSON.stringify(items),
            EditKey:'',
            VisibleKeys:JSON.stringify(items.map(x=>x.key)),
            ChartFilter:'',
            GridHtml:'<p>Opening worklist...</p>',
            ChartHtml:'<p>Opening chart...</p>'
          }
        }
    },
    {type:'condition',param:{expression:expression('open')}}]},
  {
    id:'CloseInlay',
      mode:'A',
      customizable:true,
      disable:false,
      trigger:{type:'Window',hook:'onClosed'},
      actions:[{type:'condition',param:{expression:expression('close')}}]
  }
] };
initialize.param.onSuccess=events.events[0].actions;events.events[0].actions=[initialize];
// Search commits the textbox through normal native focus/blur behavior. The
// event also applies the current value explicitly; no internal state is shown.
for (const [id, expression] of [
  ['hybridSearch', "(() => { const d=trans.getDataView('HybridState'); d.set('Filter', String(d.curDataRow.Filter || '').trim()); return true; })()"],
  ['hybridClear', "(() => { trans.getDataView('HybridState').set('Filter',''); return true; })()"]
]) events.events.push({ id: id + 'Click', mode: 'A', customizable: true, disable: false,
  trigger: { type: 'Control', hook: 'onClick', target: id },
  actions: [{ type: 'condition', param: { expression, onSuccess: [], onFailure: [] } }] });

// The hybrid loads GetContent through an observable, so release its startup
// gate when mounting finishes (including its delayed widget discovery).
const files = { 'layout.jsonc': JSON.stringify(layout), 'events.jsonc': JSON.stringify(events), 'dataviews.jsonc': JSON.stringify(views) };
for (const section of ['rules', 'tools', 'strings', 'patch']) files[`${section}.jsonc`] = await read(`runtime/native-fixture/${section}.jsonc`);
// A view folder (scripts/view-folder.mjs); build-hybrid.mjs packages it as native/InlayHybridDemo.json.
await writeViewFolder(resolve(out, 'views/InlayHybridDemo'), { viewId, companyId, files });
console.log('Built views/InlayHybridDemo. Local build only.');
