# Hello Inlay

This example reads the native company and its own region.
It does not change business data or create native components.

Run this command from the Inlay root. It needs Node.js 22 or later and Python 3.

```text
node examples/hello-inlay/build.mjs
```

The builder checks the final ZIP and writes dist/hello-inlay-1.0.0.zip in the Inlay folder.
This command does not install the app.

This builder uses helpers that only Inlay's own examples need, such as the About section.
To start your own app, copy the builder in the [developer guide](../../docs/DEVELOPER-GUIDE.md#a-complete-app-with-a-menu-item-and-a-server-function) instead.
Keep your app in its own folder, and build it into that folder's own dist/.

1. Select an authorized development target.
2. Upload the ZIP through Applications.
3. Review the activation plan.
4. Activate the version.
5. Open the app.

The example has no menu item, so it opens from Applications only.
It names the access menu INLAY, because it is a first test: a menu item you add takes the security code of Applications.
For an app that ordinary users open, leave `accessMenu` out. The administrator picks the folder for its menu item at activation, and the item takes that folder's code.
Use a new revision when stored package bytes change.

## Give the app its own menu item (optional)

The example opens from Applications only, so it creates no native components.
To open it full page from its own menu item in Epicor Kinetic software, add these fields to `manifest.inlay` in `build.mjs`:

```json
"nativeApps": [{ "id": "Open", "title": "Hello Inlay",
  "hostEntry": { "contract": "inlay/native-editor-entry/1", "selector": "active" } }],
"menus": [{ "id": "Main", "title": "Hello Inlay", "parentMenu": "INLAYMN", "enabled": true, "order": 90,
  "entryContract": "inlay/entry/2", "target": { "kind": "native-app", "id": "Open" } }],
"launch": { "kind": "native-app", "id": "Open" }
```

- The host entry needs no file: Inlay builds its view from its own current template.
- `entryContract: "inlay/entry/2"` keeps one menu item across versions.
- `parentMenu` is the folder the package suggests. Every new item starts in `INLAYMN`, the Inlay folder for administrators. At activation the administrator keeps it there or picks a folder that users can open.
- Activation then creates a view and menu items. Review them in the activation plan.

The Reference app (`scripts/build-reference.mjs`) declares exactly this.
See [Giving the app its own menu item](../../docs/DEVELOPER-GUIDE.md#giving-the-app-its-own-menu-item) in the developer guide.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
