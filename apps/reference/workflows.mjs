// App examples, not host adapters. Native arguments and results stay native.
export const workflows = {
  context: async epicor => ({ company: await epicor.dataViews.get('Constant').call('get', 'CurrentCompany') }),
  baq: async (epicor, { queryId, options = '{"topN":5}' }) => {
    const bindings = await inlay.application.bindings();
    const actualId = bindings.find(b => b.id === queryId && b.kind === 'baq')?.installedQuery ?? queryId;
    return epicor.services.get('ErpBaqService').call('executeBaq', actualId, { executeOptions: JSON.parse(options) });
  },
  parameterBaq: async (epicor, { message }) => {
    const binding = (await inlay.application.bindings()).find(b => b.id === 'InlayReferenceParams');
    if (!binding) throw Error('Activate the parameter BAQ fixture first.');
    return epicor.services.get('ErpBaqService').call('executeBaq', binding.installedQuery, {
      executeOptions: { topN: 5, parameters: [{ ParameterID: 'Message', ParameterValue: message, ValueType: 'nvarchar', IsEmpty: false }] }
    });
  },
  updateBaq: async epicor => {
    const binding = (await inlay.application.bindings()).find(b => b.id === 'InlayUProbe' && b.kind === 'ubaq');
    if (!binding) throw Error('Activate the synthetic UBAQ fixture first.');
    const rows = await epicor.services.get('ErpBaqService').call('executeBaq', binding.installedQuery, {});
    if (rows.length !== 1) throw Error('Synthetic UBAQ returned an unexpected row count.');
    const response = await epicor.bo.call('Ice.BO.DynamicQuerySvc', 'UpdateByID', {
      queryID: binding.installedQuery,
      queryResultDataset: { Results: [{ ...rows[0], Calculated_Message: 'Synthetic change', RowMod: 'U' }], Errors: [], ExecutionInfo: [] }
    });
    if (response.returnObj?.Errors?.length) throw Error(response.returnObj.Errors.map(error => error.ErrorText).join('; '));
    return response;
  },
  function: async (epicor, { message }) => {
    const bindings = await globalThis.inlay.application.bindings();
    const backend = bindings.find(b => b.library === 'InlayReference' && b.function === 'Echo');
    if (!backend) throw Error('Activate this app to install its Echo Function.');
    return epicor.functions.call(backend.installedLibrary, 'Echo', { Message: message });
  },
  businessObject: epicor => epicor.bo.call('Erp.BO.PartSvc', 'GetList', { whereClause: "PartNum = 'INLAY-REFERENCE-NO-SUCH-PART'", pageSize: 1, absolutePage: 0 }),
  notification: epicor => epicor.services.get('EpMessageHandlerService').call('handleMessage', { type: 'Toast', level: 'info', message: 'Hello from your hosted app.' }),
  confirmation: epicor => epicor.services.get('EpMessageHandlerService').call('handleMessage', { type: 'Slideout', level: 'info', title: 'Native confirmation', message: 'This demonstration changes no business records.', buttons: 'yesNo' }),
  event: async epicor => {
    const name = 'InlayReference.' + crypto.randomUUID();
    let timer, unsubscribe;
    const value = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Error('Native event was not received within five seconds.')), 5000);
      unsubscribe = epicor.events.on(name, resolve, reject);
    });
    // Attach the rejection handler before awaiting subscription setup.
    value.catch(() => {});
    let stop;
    try { stop = await unsubscribe; await epicor.events.broadcast(name, { message: 'Round trip complete' }); return await value; }
    finally { clearTimeout(timer); await stop?.(); }
  },
  action: epicor => epicor.services.get('MetaFxEventManagementService').call('executeEvent', {
    id: 'InlayReferenceToast', mode: 'A', disable: false,
    actions: [{ type: 'erp-message-handler', param: { type: 'Toast', level: 'info', message: 'An App Studio event ran from HTML.' } }]
  }),
  search: async epicor => epicor.workflows.withNativeResultSlots(async () => {
    // Native search writes with DataView.set(), which cannot populate an empty
    // actionResult view. Transaction.set() creates its current row first.
    // Initialize inside the shared lease so another search cannot reuse it.
    await epicor.services.get('MetaFxTransactionService').call('set', 'actionResult.searchCancelled', false);
    await epicor.services.get('MetaFxEventManagementService').call('executeEvent', {
      id: 'InlayReferenceSearch', mode: 'A', disable: false,
      actions: [{ type: 'search-show', param: { searchOptions: { like: 'Part.PartNum', selectMode: 'SingleSelect' } }, onSuccess: [] }]
    });
    const cancelled = await epicor.dataViews.get('actionResult').call('get', 'searchCancelled');
    const selected = cancelled === true ? null : await epicor.dataViews.get('searchResult').read('curDataRow');
    if (typeof cancelled !== 'boolean' || cancelled === false && !selected)
      return { cancelled: null, selected: null, outcome: 'Native search closed without a transferable result in this view.' };
    return { cancelled, selected };
  }),
  slider: async epicor => {
    const r = await epicor.services.get('ErpMenuService').call('getMenuById', 'IMGO3002');
    // This is the native Part Tracker fixture's launch contract, not a general argument parser.
    const menu = { menuId: r.MenuID, menuDesc: r.MenuDesc, optionType: r.OptionType,
      customization: r.Customization, webResourceURL: r.WebResourceURL, secCode: r.SecCode,
      program: r.Program, defaultFormType: r.DefaultFormType, runOnClassic: r.RunOnClassic,
      arguments: { KineticUI: 'KineticUI', ro: 'ro' } };
    await epicor.services.get('MetaFxAppOpenEventService').call('openViewInSlider', {
      view: r.MenuID, menuId: r.MenuID, slideOut: true, width: 'Medium', whoLaunched: 'InlayReference',
      launchOptions: { options: { MenuItemRow: menu } }
    });
    return { dispatched: true, note: 'Epicor owns the slider. This acknowledgement does not mean it has closed.' };
  },
  screen: epicor => epicor.services.get('MetaFxAppOpenEventService').call('executeAppOpen',
    { view: 'IMGO3002', slideOut: false, whoLaunched: 'InlayReference' }, { metaFxEventAction: { onSuccess: [] } }),
  dataView: (epicor, { view = 'RichLab', column = 'Title' }) => epicor.dataViews.get(view).call('get', column),
  editDataView: async epicor => {
    const view = epicor.dataViews.get('RichLab');
    const original = await view.call('get', 'Status');
    try {
      await view.call('set', 'Status', 'Reference app temporary value');
      const result = await view.call('get', 'Status');
      return { result, restoredOnExit: true };
    } finally { await view.call('set', 'Status', original); }
  },
  observeDataView: async epicor => {
    const view = epicor.dataViews.get('RichLab'), original = await view.call('get', 'Status');
    let stop, timer;
    try {
      let receive, fail;
      const changed = new Promise((resolve, reject) => { receive = resolve; fail = reject; timer = setTimeout(() => reject(Error('No native change event arrived.')), 5000); });
      changed.catch(() => {});
      stop = await view.observe('onColumnChangeCompleted', [], receive, fail, { pick: ['column', 'row', 'value', 'oldValue', 'cancelled'] });
      await view.call('set', 'Status', 'Native change observed');
      return await changed;
    } finally { clearTimeout(timer); await stop?.(); await view.call('set', 'Status', original); }
  },
  application: async () => ({ bindings: await inlay.application.bindings(), configuration: await inlay.application.configuration() }),
  functionCall: (epicor, { library, functionId, parameters }) => epicor.functions.call(library, functionId, JSON.parse(parameters)),
  boCall: (epicor, { service, method, parameters }) => epicor.bo.call(service, method, JSON.parse(parameters)),
  concurrent: async epicor => {
    const [company, parts] = await Promise.all([
      epicor.dataViews.get('Constant').call('get', 'CurrentCompany'),
      epicor.bo.call('Erp.BO.PartSvc', 'GetList', { whereClause: "PartNum = 'INLAY-REFERENCE-NO-SUCH-PART'", pageSize: 1, absolutePage: 0 })
    ]);
    return { company, partCount: parts.returnObj.PartList.length };
  },
  error: async epicor => {
    try { await epicor.services.get('InlayReferenceMissingService').call('doesNotExist'); }
    catch (error) { return { expectedFailure: true, message: error.message, status: error.status ?? null }; }
    throw Error('Expected missing-service failure did not occur.');
  },
  storage: () => inlay.ferry.plugins.list(),
  serviceCall: (epicor, { service, method, args }) => epicor.services.get(service).call(method, ...JSON.parse(args)),
  reports: async epicor => {
    const session = await inlayHost.services.call('context.get');
    const rows = await epicor.services.get('ErpRestReportMonitorService').call('getReports', session.context.user);
    return { total: rows.length, displayed: rows.slice(0, 20).map(row => ({ id: row.SysRowID, report: row.ReportID, note: row.RptNote })) };
  },
  renderReport: async epicor => {
    const bindings = await inlay.application.bindings();
    const backend = bindings.find(b => b.library === 'InlayReference' && b.function === 'RenderReport');
    const report = bindings.find(b => b.id === 'InlayReferenceReport' && b.kind === 'baq-report');
    if (!backend || !report) throw Error('Activate the synthetic report fixtures first.');
    // Rendering belongs to this demo backend. Report retrieval uses native JavaScript.
    const rendered = await epicor.functions.call(backend.installedLibrary, 'RenderReport', { ReportId: report.installedReport });
    const base64 = await epicor.services.get('ErpRestReportMonitorService').call('getReportBytes', rendered.ReportSysRowID);
    const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') throw Error('Native report did not return a PDF.');
    return { reportSysRowID: rendered.ReportSysRowID, byteLength: bytes.length, format: 'PDF', base64 };
  },
  reportBytes: async (epicor, { id }) => {
    const base64 = await epicor.services.get('ErpRestReportMonitorService').call('getReportBytes', id);
    const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    return { byteLength: bytes.length, prefix: new TextDecoder().decode(bytes.slice(0, 5)), note: 'Bytes retrieved using native report security. No report was submitted or printed.' };
  }
};
