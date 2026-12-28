// A stable entry's binding (server/menus.cs) carries what the activation will write: the
// administrator's menu settings over the package for title and visibility, and for folder and
// order the item's current place unless a setting moves it (the package placed it only when it
// was first created). Other menus show the declaration.
// menuReviewRows gives the plain rows; menuReviewIds gives the Kinetic IDs for the review's details area.
const stableBinding = (menu, plan) => (plan.components ?? []).filter(group => group.kind === 'menu')
  .flatMap(group => group.bindings ?? []).find(item => item.id === menu.id && item.stableEntry === true);
// A new menu item starts in the Inlay folder, which only security managers can open, whatever folder the package
// suggests (server/menus.cs). The activation can place it elsewhere ("Where should this appear?"): the choice is sent
// as menuPlacement and stored as the item's folder setting.
export const ADMIN_FOLDER = 'INLAYMN';
export const ADMIN_FOLDER_LABEL = 'Inlay (administrators only)';
// The menu items this activation creates and may place: stable entries the app has no item for yet.
export function newMenuEntries(plan, app) {
  const existing = new Set((app?.menus ?? []).map(menu => menu.entryId));
  return (plan.menus ?? []).filter(menu => menu.entryContract === 'inlay/entry/2' && !existing.has(menu.id) && !stableBinding(menu, plan));
}
// Folders an item may not go in, so never offered (the server refuses them too): the main menu itself, where Kinetic
// shows no item, and All apps, which holds only administrators' shortcuts and counts no item for access, so an app
// placed only there would be open to everyone signed in.
const unshownFolders = new Set(['MAINMENU', 'INLAYALL']);
export const placeableFolders = folders => folders.filter(folder => !unshownFolders.has(String(folder.id).toUpperCase()));
// A package's folder is suggested only when it exists here, and never the retired Inlay apps folder (INLAYAPP).
const retiredFolders = new Set(['INLAYAPP']);
// The choices to offer: the Inlay folder first, then the package's suggestion, then every other folder.
export function placementOptions(allFolders, suggested) {
  const folders = placeableFolders(allFolders);
  const known = new Map(folders.map(folder => [folder.id, folder]));
  if (!known.has(suggested) || retiredFolders.has(String(suggested).toUpperCase())) suggested = undefined;
  const options = [{ id: ADMIN_FOLDER, label: ADMIN_FOLDER_LABEL }];
  if (suggested && suggested !== ADMIN_FOLDER)
    options.push({ id: suggested, label: `${known.get(suggested).title} (${suggested}), suggested by the app` });
  for (const folder of folders) if (folder.id !== ADMIN_FOLDER && folder.id !== suggested) options.push({ id: folder.id, label: `${folder.title} (${folder.id})` });
  return options;
}
// The request field: only items placed outside the Inlay folder are named, since that is where they start.
export function placementRequest(choices) {
  return Object.fromEntries(Object.entries(choices).filter(([, folder]) => folder && folder !== ADMIN_FOLDER));
}
export function menuReviewRows(menu, plan, previous = false) {
  const binding = stableBinding(menu, plan);
  const reused = binding && (plan.menus ?? []).some(item => item.id === menu.id);
  const stable = !previous && binding && typeof binding.titleBefore === 'string' && typeof binding.titleAfter === 'string';
  const rows = stable
    ? [['Current title', binding.titleBefore], ['Title after activation', binding.titleAfter]]
    : [['Title', menu.title]];
  const shown = stable && typeof binding.shownAfter === 'boolean' ? binding.shownAfter : menu.enabled;
  const state = previous && plan.previousRevision !== plan.revision
    ? reused ? 'Stays on: the new version uses it too' : 'Switched off with the previous version'
    : shown ? 'Visible and enabled' : 'Hidden and disabled';
  const parent = stable && typeof binding.parentAfter === 'string' ? binding.parentAfter
    : previous || binding ? menu.parentMenu
    : plan.menuPlacement?.[menu.id] ?? `${ADMIN_FOLDER_LABEL}, ${ADMIN_FOLDER}`;
  const order = stable && Number.isInteger(binding.orderAfter) ? binding.orderAfter : menu.order;
  return [...rows, ['Folder', parent], ['Order', order], ['After activation', state]];
}
const targetKinds = { 'native-app': 'App entry page', layer: 'Customization layer' };
export function menuReviewIds(menu, plan) {
  const binding = stableBinding(menu, plan);
  return [
    ...(binding?.installedMenu ? [['Menu item ID', binding.installedMenu]] : []),
    ['Opens', `${targetKinds[menu.target?.kind] ?? menu.target?.kind ?? ''} ${menu.target?.id ?? ''}`.trim()]
  ];
}
