// Applications > Menu: the administrator's title, folder, order and visibility for an app's stable
// Kinetic menu item (server menu.preview / menu.apply, stored per app in menuSettings so they
// survive new versions). These helpers are pure.
export const MENU_FIELDS = ['shown', 'title', 'parentMenu', 'order'];
// The title is the menu item's Name in Kinetic (Ice.BO.MenuSvc MenuDesc), so the field uses the Kinetic word.
export const menuFieldLabels = { shown: 'Show in the Kinetic menu', title: 'Name', parentMenu: 'Folder', order: 'Order' };
// The Kinetic limit: Ice.BO.MenuSvc refuses a longer Name with "The maximum number of characters allowed
// for Name is 40". Counted as the browser
// and .NET count string length (UTF-16 code units), which is how the field's maxlength counts too.
export const MENU_NAME_MAX = 40;
export const menuNameCount = text => `${String(text ?? '').length} of ${MENU_NAME_MAX} characters`;
// The "no override" choice beside each field. For folder and order the package placed the item only when it
// was created, so no override keeps it where it is; for visibility and name it follows the package. Ticking
// it on a folder or order that has an override clears the override, and the server then puts the item back in
// the package's place (server/menus.cs), so the label says that instead (`overridden`).
export function menuDefaultLabel(field, packaged, overridden = false) {
  const value = menuValueText(field, packaged) || 'none';
  if (field !== 'parentMenu' && field !== 'order') return `No override: follow the package (${value})`;
  return overridden
    ? `No override: move it back to the package's ${field === 'order' ? 'order' : 'folder'} (${value})`
    : `No override: keep it where it is (package: ${value})`;
}

// The folder list comes from the administrator's own Kinetic session (Ice.BO.MenuSvc), not from
// Inlay's server. pageSize 0 is the Epicor "every row": a company's folder count is whatever it is,
// and a partial list would hide a valid choice. Folders whose Enabled is false are left out; when
// the list row has no Enabled field the folder stays, and the server's folder check (menu.preview,
// StableEntryNative "folder") refuses a disabled one before anything is written.
export const folderRequest = Object.freeze({
  service: 'Ice.BO.MenuSvc',
    method: 'GetList',
    parameters: Object.freeze({ whereClause: "OptionType = 'S'", pageSize: 0, absolutePage: 0 }),
    options: Object.freeze({})
});
export function folderRows(response) {
  const rows = response?.returnObj?.MenuList ?? response?.returnObj?.Menu ?? response?.MenuList ?? response?.Menu;
  if (!Array.isArray(rows)) throw Error('Kinetic returned no menu folder list');
  const folders = new Map();
  for (const row of rows) {
    if (typeof row?.MenuID !== 'string' || !row.MenuID) continue;
    if (row.OptionType !== undefined && row.OptionType !== 'S') continue;
    if (row.Enabled === false) continue;
    folders.set(row.MenuID, { id: row.MenuID, title: typeof row.MenuDesc === 'string' && row.MenuDesc.trim() ? row.MenuDesc.trim() : row.MenuID });
  }
  return [...folders.values()].sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

const display = {
  shown: value => value ? 'Shown' : 'Hidden',
  title: value => value ?? '',
  parentMenu: value => value ?? '',
  order: value => value === undefined || value === null ? '' : String(value)
};
export const menuValueText = (field, value) => display[field](value);
export function menuSummary(menu) {
  return `${menu.title ?? menu.entryId} · folder ${menu.parentMenu ?? '?'} · order ${menu.order ?? '?'} · ${menu.shown ? 'shown' : 'hidden'}`;
}

// The settings to send. `form` maps each field to { useDefault, value } as read from the dialog;
// `current` is the entry's stored settings. A chosen value is sent; a field set back to the default
// is sent as null only when it is overridden now (clearing it). A default that was already a default
// is left out, so the server keeps it as is: editing the title never moves the item.
export function menuSettingsRequest(form, current = {}) {
  const settings = {};
  for (const field of MENU_FIELDS) {
    const entry = form[field];
    if (!entry || entry.useDefault) { if (current[field] !== undefined) settings[field] = null; continue; }
    if (field === 'shown') settings.shown = Boolean(entry.value);
    else if (field === 'order') {
      const text = String(entry.value ?? '').trim();
      if (!/^\d+$/.test(text) || Number(text) > 2147483647) throw Error('Enter an order from 0 to 2147483647.');
      settings.order = Number(text);
    } else if (field === 'title') {
      const text = String(entry.value ?? '').trim();
      if (!text) throw Error('Enter a menu Name, or tick No override to follow the package.');
      if (text.length > MENU_NAME_MAX)
        throw Error(`A menu Name can have at most ${MENU_NAME_MAX} characters (the Kinetic limit); this one has ${text.length}.`);
      settings.title = text;
    } else {
      const text = String(entry.value ?? '').trim();
      if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(text)) throw Error('Choose a folder, or enter its menu ID (a letter, then letters, digits, _ or -).');
      settings.parentMenu = text;
    }
  }
  return settings;
}

// Rows for the before/after review: only fields that change are marked.
export function menuReviewChanges(preview) {
  return MENU_FIELDS.map(field => ({
    field,
      label: menuFieldLabels[field],
      before: menuValueText(field, preview.before?.[field]),
      after: menuValueText(field, preview.after?.[field]),
      changed: preview.before?.[field] !== preview.after?.[field]
  }));
}
