import { createEpicorBridge } from './epicor-bridge.mjs';

// Native layout renders this before Window.onLoad. Keep the entire host editor
// concealed until its owned chrome rule exists; a downloaded host is too late.
export function nativeEditorHostModel(model = {}) {
  // Native cached-view focus can run before Kendo recreates this technical
  // editor. Its app owns focus; the supported native flag skips that focus call.
  const result = { ...model, hidden: true, inlayHostEditor: true, preventAutoFocus: true };
  delete result.hideToolBar; // Not implemented by the native Epicor editor.
  return result;
}

export async function prepareNativeEditorChrome({ trans, owned, guid, signal }) {
  signal?.throwIfAborted();
  const element = owned.wrapper.elementRef.nativeElement;
  if (!element.isConnected || owned.wrapper.objectModel?.guid !== guid)
    throw Error('Native editor chrome requires the connected owned editor');
  // Retain this rule for the lifetime of the native element, including app
  // replacement and departure. Removing it on app teardown would flash chrome.
  if (!element.querySelector('style[data-inlay-editor-chrome]')) {
    const style = element.ownerDocument.createElement('style');
    style.setAttribute('data-inlay-editor-chrome', '');
    style.textContent = '[data-inlay-editor-host] .k-editor-toolbar{display:none!important}';
    element.setAttribute('data-inlay-editor-host', '');
    element.appendChild(style);
  }
  // Only the shared authored startup gate is ours to release. A consumer's
  // independently hidden native control must not be made visible by mounting.
  if (owned.wrapper.objectModel?.inlayHostEditor === true) {
    const bridge = createEpicorBridge({ trans, emit: () => {} });
    try {
      await bridge.call({ target: 'service', name: 'MetaFxEventManagementService', method: 'executeEvent', args: [{
        id: 'InlayRevealOwnedEditor', mode: 'A', disable: false,
        actions: [{ type: 'property-set', param: { component: guid, props: [{ prop: 'hidden', value: false }] } }]
      }] }, { signal });
    } finally { bridge.close(); }
  }
}
