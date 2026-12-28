// Applications runs inside a shadow root, where document.activeElement is the shadow host rather than the control
// that has focus. This helper follows shadow roots down to the real element.

export function focusedElement(doc = document) {
  let element = doc.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element;
}

// Opens a modal dialog with its top in view and focus on `control` (usually Cancel or Close). Focusing a button at
// the bottom of a long dialog would otherwise scroll the dialog to the bottom, hiding its title and the summary of
// what is about to happen.
export function openAtTop(dialog, control) {
  dialog.showModal();
  control?.focus?.({ preventScroll: true });
  dialog.scrollTop = 0;
}
