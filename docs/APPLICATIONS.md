# Develop an application

## Create the package

Start with examples/hello-inlay.
The example reads the current company and region identity.
It does not change business data.

| File | Purpose |
| --- | --- |
| index.html | Define the page and startup markers. |
| app.css | Define the app appearance. |
| app.js | Define behavior through the Inlay SDK. |
| build.mjs | Build and check the package. |

Keep exactly one PACKAGE_DATA marker in the page.
Keep each declared startup marker exactly once.
Bundle JavaScript dependencies before packaging.
Use startup slots for executable scripts and styles.
Use the package file API for other assets.
A ZIP is not a web server.

## Wait for readiness

~~~js
const epicor = await inlay.ready();
const company = await epicor.dataViews.get('Constant').call('get', 'CurrentCompany');
const region = await inlay.application.region();
~~~

The host supplies inlay and inlayHost.
A normal browser page does not supply the native bridge.
Show an explicit error when the app starts outside its supported host.

## Preserve identity

Use one stable app ID for the same application.
Use a new revision whenever package bytes change.
Stored revisions are immutable.
Resolve packaged native components through inlay.application.bindings().
Do not copy installed library names from another environment.

## Open the app from its own menu

The short way: add `"menu": true` to `inlay`, or `"menu": { "title": "Log", "parentMenu": "SALESMN", "order": 100 }`.
The title defaults to the app's name, the suggested folder to INLAYMN (the Inlay folder) and the order to 100.
`parentMenu` is only a suggestion: Inlay creates every new item in the Inlay folder, which only security managers can open.
When the administrator activates the app, Applications asks "Where should this appear?" and offers your suggestion.
An app that ordinary users open needs no access menu: the folder its menu item is placed in decides who may use it.
Administrator tools and first tests use the access menu INLAY, which keeps their items on the Applications code.
Do not suggest MAINMENU: Kinetic does not show items placed directly in the main menu. Do not suggest INLAYALL either: All apps holds only administrators' shortcuts, and Inlay refuses to place an item there. Applications suggests a package's folder only when it exists on the site.
Later versions keep the item where it is; administrators move it in Applications.
Use `inlay.menu` or stable menus (`entryContract: "inlay/entry/2"`); a menu without it is created per version and cannot be placed at activation.
Call expandAppMenu(manifest) before you write manifest.json.
It writes the host entry and menu shown below, so the package works with every Inlay release.
An unexpanded inlay.menu is refused.

The full form, for more than one menu or a layer target:

~~~json
"nativeApps": [{ "id": "Open", "title": "My app",
  "hostEntry": { "contract": "inlay/native-editor-entry/1", "selector": "active" } }],
"menus": [{ "id": "Main", "title": "My app", "parentMenu": "SALESMN", "enabled": true, "order": 30,
  "entryContract": "inlay/entry/2", "target": { "kind": "native-app", "id": "Open" } }]
~~~

Do not add a path or a template file to the host entry.
Inlay creates the view from its own current template at activation.
After an Inlay update with a new template, Inspect reports the template as outdated.
Activate or repair the active version to update the view.
The menu entry stays the same across versions.
Inlay generates the native menu IDs and records them in the installation.
The logical IDs in the manifest only name the declarations.

## Change the menu item in Applications

An administrator can change an app's menu item per environment, without a new app release.
Open **Manage versions** on the app's card. **Menu** shows the Epicor Kinetic menu item: name, folder, order, and shown or hidden.
Select **Edit menu**. For Show in the Kinetic menu and Name, either set a value or tick **No override: follow the package**.
For Folder and Order, either set a value or tick **No override**. With no override set, the item stays where it is.
When you set a folder or order earlier, the option reads **No override: move it back to the package's** folder or order, and ticking it does that.
Kinetic allows a menu name of up to 40 characters. The Name field counts as you type; a longer name shows an error and Review change refuses it.
Close and Escape ask before discarding changes you have not applied.
The folder list comes from your own Kinetic session. If it cannot be read, type the folder's menu ID.
Select **Review change** to see the item now and after. Select **Apply** to change it.
The change applies at once to the app's single menu item and stays when later versions are activated.
Users see the change in the Kinetic menu after they sign out of Kinetic and sign in again.
To undo it, edit the menu again; no typed confirmation is needed.
The new folder must exist in this company, be a folder and be enabled. It is checked at Review and again at Apply, before anything is saved.
Security on the item does not change.
A package that declares its menu disabled keeps it disabled.
The app must be enabled, and the menu must be declared by its active version.

What activations do with the item:
Each activation points the item at the new version and applies the title, unless you set one.
It keeps the item's folder and order, unless you set them. A new version never moves the item.
If the folder you set was later disabled or deleted, activation stops at review and says so. Change the app's menu folder first.

If a menu change does not finish (for example the reply is lost), the card shows **Reconcile menu**, and the app does not open until you select it.
Reconcile reads the menu item and records what it finds. It never repeats the change.
Your settings are kept only once the menu item is confirmed changed.

Rolling back:
A menu change replaces the activation's own rollback for the menu item.
Rolling back the menu change (entry.rollback with the change's operation ID) restores the item and the settings before it.
After that, the activation's menu rollback is no longer available. To return to the previous version's menu, activate the previous version.
A change that only stores a setting (the item already matches) keeps the activation's rollback. That rollback restores the settings in force before the activation.

## Release resources

~~~js
const requests = new AbortController();
addEventListener('inlay:close', () => {
  requests.abort();
  // Dispose app-owned editors and subscriptions here.
}, { once: true });
~~~

The close notification runs synchronously.
It cannot delay or refuse navigation.
Do not use it for an asynchronous save.
Check disposal state before a late asynchronous result changes the UI.

## Test the app

1. Check the final ZIP.
2. Test success, failure, cancellation, and disposal.
3. Review native component plans before activation.
4. Check installed components through independent exports.
5. Open the app through its actual native route.
6. Test the intended user workflow.
7. Remove only the owned test resources.

See [SDK reference](SDK.md) for calls and lifecycle boundaries.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
