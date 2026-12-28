// One review row per planned component: its name, what activation or repair does to it in plain words,
// and, for the review's details area, its Kinetic ID and what is installed now.
// `options.keep` holds Kinetic IDs the new version uses too: in the previous version's effects such a
// component is not switched off, so its row says it stays on instead of contradicting the new version.
// `options.menuShown` maps a menu entry ID to whether its Kinetic menu item is shown now (the catalog's app.menus):
// the app's own menu item (a stable entry, server/menus.cs) carries no observed state of its own, so without this
// every review would say "Switch on" for an item that is already on. `options.menuTitles` maps a menu entry ID to
// its title, so the row names the item as the menu does, not by its entry ID.
const currentStates = {
  present: 'installed', published: 'installed and published', unpublished: 'installed, not published',
  missing: 'not installed', complete: 'already ran',
  recreated: 're-created with a new Kinetic row ID',
  incomplete: 'partly created',
    'layout-differs': 'its layout differs from the package',
    'layout-missing': 'no layout stored in SSRS',
    'layout-leftover': 'an earlier layout is stored at its path',
    'scope-differs': 'its style is not limited to this company',
    unknown: 'not checked' };
export const currentStateText = state => currentStates[state] ?? state;
export function componentPlanRows(bindings = [], options = {}) {
  return bindings.flatMap(binding => [
    binding,
    ...(binding.libraryReferences ?? []),
    ...(binding.kind === 'bpm' ? [...binding.forms ?? [], ...binding.holds ?? []] : [])
  ]).map(binding => {
    const menuTitle = binding.kind === 'menu' ? (typeof binding.titleAfter === 'string' && binding.titleAfter
      ? binding.titleAfter
      : options.menuTitles?.get?.(binding.id)) : '';
    const label = menuTitle || binding.id || binding.sourceForm || binding.sourceHold || [binding.library, binding.function].filter(Boolean).join('.');
    const nativeId = binding.installedHold
      || binding.installedForm
      || binding.installedLibrary
      || binding.installedQuery
      || binding.installedReport
      || binding.installedSearch
      || binding.installedLayer
      || binding.installedView
      || binding.installedMenu
      || binding.installedDirective
      || binding.installedSchedule
      || '';
    let action = 'No change: already installed and checked';
    if (binding.owned === false) action = 'Check that this component it needs is there (it is not owned by this app)';
    // A contract-only host entry whose view was built from an earlier Inlay template.
    else if (binding.kind === 'native-app' && binding.templateUpdate)
      action = 'Update its Kinetic entry page to Inlay\'s current version'
        + (binding.observedState === 'missing' && binding.viewPresent ? ' and restore its menu route' : '');
    else if (binding.kind === 'baq-report' && binding.verification === 'retained-rdl') action = 'Keep the unchanged report; its layout is not checked again';
    else if (binding.observedState === 'layout-differs') action = 'Save the current report layout, then replace it with the package\'s layout';
    else if (binding.observedState === 'layout-missing') action = 'Recreate the report layout and upload the package\'s layout (none is stored now)';
    else if (binding.observedState === 'layout-leftover')
      action = 'Save the layout stored at the report\'s path, then create the report with the package\'s layout';
    else if (binding.observedState === 'incomplete') action = 'Finish the interrupted report creation';
    else if (binding.observedState === 'scope-differs') action = 'Limit the report style to this company';
    else if (binding.observedState === 'complete') action = 'Keep: this one-time task already ran and is not run again';
    else if (binding.observedState === 'missing')
      action = binding.kind === 'native-app' && binding.viewPresent
        ? 'Restore its missing menu route'
        : 'Create it (not installed yet)';
    else if (binding.willUpdate === true) action = 'Replace the Function library; users who have the app open must reopen it';
    else if (binding.observedState === 'unpublished') action = 'Publish the Function library';
    else if (binding.kind === 'schedule' && binding.taskPresent === false) action = 'Restore its scheduled task';
    // A Repair takes over the app's menu item when it was re-created (Kinetic gives it a new row ID).
    else if (binding.kind === 'menu' && binding.observedState === 'recreated')
      action = 'Take over the re-created menu item and record its new Kinetic row ID';
    else if (binding.kind === 'menu' && binding.stableEntry === true && binding.observedEnabled === undefined)
      action = stableEntryAction(binding, options.menuShown?.get?.(binding.id));
    else if (typeof binding.enabledIntent === 'boolean' && binding.observedEnabled !== binding.enabledIntent)
      action = binding.enabledIntent ? 'Switch on' : 'Switch off';
    else if (binding.kind === 'menu' && binding.observedHidden === binding.enabledIntent)
      action = binding.enabledIntent ? 'Show in the menu' : 'Hide from the menu';
    if (binding.enabledIntent === false && nativeId && options.keep?.has(nativeId)) action = 'Stays on: the new version uses it too';
    return {label, nativeId, action, currentState:binding.observedState || 'unknown', current: currentStateText(binding.observedState || 'unknown')};
  });
}
// The app's own menu item: what changes, from the name, folder and order before and after (the binding) and
// whether it is shown now (`shownNow`, from the catalog; undefined when the page does not know).
function stableEntryAction(binding, shownNow) {
  const target = typeof binding.shownAfter === 'boolean' ? binding.shownAfter : binding.enabledIntent;
  const changes = [];
  if (typeof binding.titleBefore === 'string' && typeof binding.titleAfter === 'string' && binding.titleBefore !== binding.titleAfter) changes.push('name');
  if (binding.parentBefore !== undefined && binding.parentAfter !== undefined && binding.parentBefore !== binding.parentAfter) changes.push('folder');
  if (binding.orderBefore !== undefined && binding.orderAfter !== undefined && binding.orderBefore !== binding.orderAfter) changes.push('order');
  const update = changes.length ? `Change its ${changes.length === 1 ? changes[0] : `${changes.slice(0, -1).join(', ')} and ${changes.at(-1)}`}` : '';
  if (typeof target !== 'boolean') return update || 'No change: already installed and checked';
  if (typeof shownNow === 'boolean' && shownNow === target) return update || (target ? 'No change: it is already on' : 'No change: it is already off');
  const switching = typeof shownNow === 'boolean' ? (target ? 'Switch on' : 'Switch off') : (target ? 'Make sure it is on' : 'Make sure it is off');
  return update ? `${update}; ${switching.toLowerCase()}` : switching;
}
