const field = (key, label, value = '', multiline = false) => ({ key, label, value, multiline });
export const examples = [
  {
    id: 'context', group: 'Data', title: 'Session context',
    description: 'Read the current company from the host’s native Constant DataView.',
  },
  {
    id: 'parameterBaq', group: 'Data', title: 'Pass BAQ parameters',
    description: 'Send a native execution parameter to the packaged synthetic query. It reads no business tables.',
    fields: [field('message', 'Query message', 'Parameters work.')],
  },
  {
    id: 'updateBaq', group: 'Data', title: 'Update a synthetic UBAQ',
    description: 'Send RowMod U through native DynamicQuery.UpdateByID. Its packaged directive changes only the returned synthetic message, never a business table.',
  },
  {
    id: 'baq', group: 'Data', title: 'Run a BAQ',
    description: 'Read a query. Native execution options support parameters, paging, sorting and row limits.',
    fields: [
      field('queryId', 'Query ID', 'InlayProbe'),
      field('options', 'Native execution options (JSON)', '{"topN":5}', true),
    ],
  },
  {
    id: 'function', group: 'Data', title: 'Call a Function',
    description: 'The packaged Echo Function returns named outputs unchanged. No host JSON convention.',
    fields: [field('message', 'Message', 'Hello, Epicor.')],
  },
  {
    id: 'businessObject', group: 'Data', title: 'Call a business object',
    description: 'Read PartSvc.GetList using an intentionally nonexistent part number.',
  },
  {
    id: 'dataView', group: 'Data', title: 'Read a DataView',
    description: 'Read one native field. This returns its current value, not a live object reference.',
    fields: [
      field('view', 'DataView', 'RichLab'),
      field('column', 'Column', 'Title'),
    ],
  },
  {
    id: 'editDataView', group: 'Data', title: 'Change and restore a field',
    description: 'Set the host’s local RichLab.Status, read it back, then restore it in finally. No database save.',
  },
  {
    id: 'notification', group: 'Native UI', title: 'Show a notification',
    description: 'Let Epicor display its own toast notification.',
  },
  {
    id: 'confirmation', group: 'Native UI', title: 'Ask for an answer',
    description: 'Open the Epicor confirmation panel and await Yes or No.',
  },
  {
    id: 'search', group: 'Native UI', title: 'Search and select',
    description: 'Open native Part search. Return the selected row, or an explicit cancellation.',
  },
  {
    id: 'slider', group: 'Native UI', title: 'Open a Tracker slider',
    description: 'Launch native Part Tracker with its read-only menu arguments. Close it using the Epicor header control.',
  },
  {
    id: 'screen', group: 'Native UI', title: 'Open a native screen',
    description: 'Launch Part Tracker through the normal Epicor screen route.',
  },
  {
    id: 'event', group: 'Events', title: 'Send and receive an event',
    description: 'Subscribe, broadcast a value, receive it and release the subscription.',
  },
  {
    id: 'observeDataView', group: 'Events', title: 'Observe a DataView change',
    description: 'Subscribe to the native change stream, select serializable fields, change a local value, then unsubscribe and restore it.',
  },
  {
    id: 'action', group: 'Events', title: 'Run an App Studio event',
    description: 'Execute an event containing the native message action.',
  },
  {
    id: 'concurrent', group: 'Events', title: 'Make concurrent calls',
    description: 'Read context and call a BO together. Each response stays with its own request.',
  },
  {
    id: 'error', group: 'Events', title: 'Handle an error',
    description: 'Request a nonexistent service and catch its error. No server-side data changes.',
  },
  {
    id: 'application', group: 'Integration', title: 'App configuration and bindings',
    description: 'Read this app’s configuration and resolve its versioned backend libraries.',
  },
  {
    id: 'storage', group: 'Integration', title: 'Discover file storage',
    description: 'Read Ferry’s actual plugin descriptors. Storage capabilities come from Ferry.',
  },
  {
    id: 'reports', group: 'Integration', title: 'Find your recent reports',
    description: 'Use the Epicor report-monitor service for the current user’s last five days. Display up to twenty report identities.',
  },
  {
    id: 'renderReport', group: 'Integration', title: 'Render a demo report',
    description: 'Create a native PDF from the packaged synthetic BAQ. Its app-owned Function uses native report BOs; retrieval uses native JavaScript. Nothing is emailed or sent to a printer.',
  },
  {
    id: 'reportBytes', group: 'Integration', title: 'Read a report result',
    description: 'Retrieve an existing report by its SysRowID. Show size and file signature without printing, resubmitting or exposing Base64.',
    fields: [field('id', 'Report SysRowID')],
  },
  {
    id: 'transfer', group: 'Integration', title: 'Transfer a demo file',
    description: 'Upload 1 MiB of synthetic bytes, download and verify them, then delete that exact demo file. Includes progress and cancellation.',
  },
  {
    id: 'functionCall', group: 'Advanced', title: 'Call your own Function',
    description: 'Supply native named parameters. This can change data; use a known safe test Function.',
    fields: [
      field('library', 'Library'),
      field('functionId', 'Function'),
      field('parameters', 'Named parameters (JSON)', '{}', true),
    ],
  },
  {
    id: 'serviceCall', group: 'Advanced', title: 'Call native JavaScript',
    description: 'Call a service from the dashboard’s object manager. Arguments and result must be transferable values. Native methods can have side effects.',
    fields: [
      field('service', 'Native service', 'EpMessageHandlerService'),
      field('method', 'Method', 'handleMessage'),
      field('args', 'Positional arguments (JSON array)', '[{"type":"Toast","level":"info","message":"A direct native service call."}]', true),
    ],
  },
  {
    id: 'boCall', group: 'Advanced', title: 'Call a native BO method',
    description: 'Supply the native service, method and parameters. Editing the default read call can perform writes.',
    fields: [
      field('service', 'Service', 'Erp.BO.PartSvc'),
      field('method', 'Method', 'GetList'),
      field('parameters', 'Parameters (JSON)', '{"whereClause":"PartNum = \'INLAY-REFERENCE-NO-SUCH-PART\'","pageSize":1,"absolutePage":0}', true),
    ],
  },
];
