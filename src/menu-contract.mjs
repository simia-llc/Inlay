import { HOST_ENTRY_CONTRACT } from './host-entry-template.mjs';
const key=/^[A-Za-z][A-Za-z0-9_-]*$/;
export function validateMenus(value=[],nativeApps=[],layers=[]){
  if(!Array.isArray(value))throw Error('Menu declarations must be an array');
  const ids=new Set();
  for(const menu of value){
    if(!menu||typeof menu!=='object'||Array.isArray(menu)||!key.test(menu.id??'')||ids.has(menu.id.toLowerCase()))
      throw Error('Invalid or duplicate menu identity');
    ids.add(menu.id.toLowerCase());
    if(typeof menu.title!=='string'||!menu.title.trim()||!key.test(menu.parentMenu??''))throw Error('Menu requires a title and an existing parent menu');
    if(typeof menu.enabled!=='boolean'||!Number.isInteger(menu.order)||menu.order<0||menu.order>2147483647)
      throw Error('Menu enabled state and sequence must be explicit');
    if (menu.entryContract !== undefined && menu.entryContract !== 'inlay/entry/2') throw Error('Unsupported logical entry contract');
    const target=menu.target;
    if(!target||!['native-app','layer'].includes(target.kind)||!(target.kind==='native-app'?nativeApps:layers).some(x=>
      x.id===target.id))
      throw Error('Menu target must be a declared native application or customization layer');
  }
  return structuredClone(value);
}

// Package shorthand. `inlay.menu: true` or
// `inlay.menu: { title, parentMenu, order, enabled }` asks for one Kinetic menu
// item that opens the app full-page. expandAppMenu rewrites it into the full
// form: a contract-only host entry native app plus one stable (`inlay/entry/2`)
// menu that targets it. Builders call it before they write manifest.json, so a
// ZIP always carries the full form and every Inlay server, including releases
// older than the shorthand, understands it. Package validation and the server
// refuse an unexpanded `inlay.menu`.
//
// Defaults, each a placement choice and not a limit (administrators change the
// title, folder, order and visibility per environment in Applications > Menu):
// - id 'Main' and nativeAppId 'InlayEntry': the logical names of the menu and
//   its host entry. They name declarations only, never Epicor IDs. An app that
//   already has a stable menu passes its existing ids so the same menu item and
//   host entry view carry over (a new id would create a new menu item).
// - title: the app's display name (inlay.name), else its appId.
// - parentMenu 'INLAYMN': the folder the package suggests. Inlay creates every
//   new item in its own "Inlay" folder (INLAYMN, administrators only) whatever
//   the package says, and Applications offers the suggestion when the
//   administrator places the item at activation ("Where should this appear?").
// - order 100: after Inlay's own Applications item (10) in that folder, so apps
//   list below it.
// - enabled true: the item shows once the app is activated.
export const APP_MENU_DEFAULTS = Object.freeze({ id: 'Main', nativeAppId: 'InlayEntry', parentMenu: 'INLAYMN', order: 100, enabled: true });
const shorthandFields = ['id', 'nativeAppId', 'title', 'parentMenu', 'order', 'enabled'];
export function expandAppMenu(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw Error('expandAppMenu needs a manifest object');
  const inlay = manifest.inlay;
  if (!inlay || typeof inlay !== 'object' || Array.isArray(inlay) || inlay.menu === undefined) return manifest;
  const expanded = structuredClone(manifest);
  const value = inlay.menu === true ? {} : inlay.menu;
  delete expanded.inlay.menu;
  if (value === false) return expanded;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('inlay.menu must be true, false or an object { title, parentMenu, order, enabled }');
  const unknown = Object.keys(value).filter(name => !shorthandFields.includes(name));
  if (unknown.length)
    throw Error(`Unknown inlay.menu field ${unknown.join(', ')}. Use title, parentMenu, order, enabled (and id, nativeAppId to keep existing identities)`);
  const id = value.id ?? APP_MENU_DEFAULTS.id, nativeAppId = value.nativeAppId ?? APP_MENU_DEFAULTS.nativeAppId;
  if (!key.test(id)) throw Error('inlay.menu id must start with a letter and use letters, digits, _ or -');
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(nativeAppId)) throw Error('inlay.menu nativeAppId must start with a letter and use letters and digits');
  const name = typeof inlay.name === 'string' && inlay.name.trim() ? inlay.name.trim() : manifest.appId;
  const title = value.title ?? name;
  if (typeof title !== 'string' || !title.trim()) throw Error('inlay.menu title must be nonempty text');
  const parentMenu = value.parentMenu ?? APP_MENU_DEFAULTS.parentMenu;
  if (typeof parentMenu !== 'string' || !key.test(parentMenu))
    throw Error('inlay.menu parentMenu must be a Kinetic menu ID (a letter, then letters, digits, _ or -)');
  const order = value.order ?? APP_MENU_DEFAULTS.order;
  if (!Number.isInteger(order) || order < 0 || order > 2147483647)
    throw Error('inlay.menu order must be a whole number from 0 to 2147483647 (the native Int32 range)');
  const enabled = value.enabled ?? APP_MENU_DEFAULTS.enabled;
  if (typeof enabled !== 'boolean') throw Error('inlay.menu enabled must be true or false');
  const nativeApps = expanded.inlay.nativeApps ?? [], menus = expanded.inlay.menus ?? [];
  if (!Array.isArray(nativeApps) || !Array.isArray(menus)) throw Error('inlay.nativeApps and inlay.menus must be arrays');
  if (nativeApps.some(app => typeof app?.id === 'string' && app.id.toLowerCase() === nativeAppId.toLowerCase()))
    throw Error(
      `inlay.menu adds native app ${nativeAppId}, which the package already declares. Remove the hand-written declaration or the shorthand, or give the shorthand another nativeAppId`
    );
  if (menus.some(menu => typeof menu?.id === 'string' && menu.id.toLowerCase() === id.toLowerCase()))
    throw Error(
      `inlay.menu adds menu ${id}, which the package already declares. Remove the hand-written declaration or the shorthand, or give the shorthand another id`
    );
  expanded.inlay.nativeApps = [...nativeApps, { id: nativeAppId, title: title.trim(), hostEntry: { contract: HOST_ENTRY_CONTRACT, selector: 'active' } }];
  expanded.inlay.menus = [...menus, {
    id,
    title: title.trim(),
    parentMenu,
    enabled,
    order,
    entryContract: 'inlay/entry/2',
    target: { kind: 'native-app', id: nativeAppId }
  }];
  return expanded;
}
