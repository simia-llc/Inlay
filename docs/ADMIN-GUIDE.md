# Inlay administrator guide

This guide is for the administrators who install and look after apps in Inlay 1.0 or later. Inlay runs web apps inside Epicor Kinetic software and installs the Kinetic components they need. Everything here happens on one page, **Inlay → Applications**; its **Help** button shows a short version of this guide. Installing Inlay itself is described in [Installing Inlay](INSTALLING.md).

## Who can do what

- **Administrators** use **Applications** to install, update, repair, disable and delete apps. Managing apps needs the Security Manager flag, and Kinetic permissions for the kinds of components the app installs (for example Function libraries, queries, reports and menus).
- **Users** never open Applications. They open their apps from the menu folder an administrator placed them in, or from a dashboard. Home Tiles has no menu item: users reach it through **Edit Home** on the Home page. Each app runs with that user's own Kinetic rights.
- Keep **Applications** restricted to administrators.

Before you change anything, check the company, site and user shown at the top of Applications. Every change applies to that company only.

## How an app gets installed

Installing an app has two steps, and nothing users see changes until the second one.

1. **Upload** stores a new version of the app. Inlay checks the package in your browser, the Task Agent checks it again, and the version is stored.
2. **Activate** makes a stored version the one users get. Inlay first shows a review of every Kinetic component it will create, change or switch off, and you confirm it by typing the app ID.

Every version you upload stays stored. That is what makes updates and rollbacks safe: you can activate an earlier version the same way you activated the new one.

## Install an application

Simia Setup installs and updates the Simia apps for you. Use **Install an application** for an app package from another publisher.

1. Under **Install an application**, choose the app's ZIP file and select **Validate and upload**.
2. Inlay shows the app's name, ID and version, and the components it declares. A package that says it was built for another Kinetic version is refused, with a message naming the version it was built for. Use the package built for yours. A package built for a different version of Inlay is refused too, with a message that names the app and asks for an updated one from its publisher. A package that does not say which version it was built for cannot be checked; when it contains Function libraries, queries, reports or BPM directives, the upload message says so.
3. Wait for the upload to finish. The new version is then selected on the app's card, and **Activate this version** appears beside the message.

Uploading the same file again is harmless. A different file needs a new version number: a stored version never changes.

## Activate a version or roll back

1. On the app's card, open **Manage versions**, choose the version and select **Activate version** (or **Activate this version** right after an upload).
2. Read the review. It names the version you are activating and the one that is active now, says when you are rolling back to an older version, and lists every component it will change: Function libraries, queries, reports, dashboards, menu items, scheduled Functions and BPM directives. Components of the current version that the new one no longer uses are switched off.
3. Type the app ID and select **Confirm activation**. Nothing changes until you do.
4. Watch the activity panel until the activation finishes.

Only a version whose app installs nothing in the Kinetic system (no Function libraries, queries, reports, dashboards, menu items, scheduled Functions or BPM directives) activates without a review. An app with any of these always shows the review, even when every item says "No change". **A rollback to an older version is always reviewed and confirmed**, even when it changes nothing.

After you type the app ID exactly, you can press Enter to confirm.

Users get the new version the next time they open the app. Anyone who has it open keeps the old version until then.

If the review shows something you did not expect, cancel. Nothing has been changed.

## Update available

An app whose stored versions include one newer than the active version shows **Update available**, with the newer version. Inlay compares the versions already uploaded to this company; it does not look anywhere else. Only versions built for the same Kinetic release are compared. After you activate an older version on purpose (a rollback), the offer stays hidden until the next change to the app, such as an upload. To see why an app has no offer, use **Copy diagnostics**: an app whose newer version is held back by that choice says "newer stored, not offered because the active version was chosen". There is also no offer while the app needs recovery or is being deleted, for a version being deleted, for a version built for another Kinetic release, or for a version label Inlay cannot order.

**Review update** opens the same review as **Activate version**. Nothing is updated until you confirm, and Inlay never updates an app on its own.

## Preserving unchanged reports

When a version's reports are already installed, the review offers to preserve the unchanged ones. It is not offered when every report is still to be created. Inlay then leaves those reports as they are instead of writing them again, which is faster. This needs identical report files in the package, the same installed query and an earlier full check of the reports. Inlay checks the report definitions, but does not read the report layout again. Choose **Review with full report verification** to check everything.

## Inspect version

**Inspect version** compares the version's components with what is installed and reports anything missing or different. It changes nothing. Use it after a failed operation, or when an app stops working as expected.

On a version that is not active, Inspect says so. Components that are created only when the version is activated are marked **Added when activated**; anything else that is wrong is marked **Needs attention**. A stored version that has never been activated is a normal state, not a problem.

## Repair version

**Repair version** re-creates the version's missing components, repairs damaged ones and reuses the ones that check out. The active version, and whether the app is enabled, stay as they are, and saved data is kept. You review the changes and type the app ID before anything is repaired.

While a repair runs, the app's menu items, BPM directives and schedules are switched off, so users briefly lose the menu item. They come back when the repair ends, if the repaired version is the active one and the app is enabled.

Repair also brings an app's own menu page up to date after an Inlay update that changes it, and uploads a report layout that has gone missing from the report server.

## Disable and Enable

**Disable** turns the app off for all users: its menu items, dashboards, scheduled Functions and BPM directives are switched off. Stored versions and saved data are kept. You type the app ID to confirm. An app that is already open is not closed; ask users to close it.

**Enable** turns the active version back on. It uses the same review and typed confirmation as **Activate version**.

## Delete a version or an app

**Delete selected version** removes an inactive version's stored package and the components only that version uses. The active version cannot be deleted: activate another version first. Close sessions that still use the old version before you delete it.

**Delete app…** removes the app, every stored version and everything it installed. The review lists what will be deleted and what will be kept. Function libraries, queries and reports that other apps use, and components the app did not create, are kept. Saved settings are kept too, and come back if the app is installed again in the same company. So do the app's menu item IDs: installed again in the same company, at any version, the app's menu items get the IDs they had before, so bookmarks, menu security and tools that use the IDs keep working. If another menu item has taken an ID in the meantime, Inlay picks a new one and leaves that item alone.

To remove the app's saved data as well, tick **Also remove this app's saved data** in the delete review. The review then lists exactly what goes: the app's saved settings and records (every saved version of them) and each user's saved state for the app, with how many users that is. It also names other installed apps whose saved records refer to this app; those are never changed. You confirm by typing the app ID followed by "and its data". The data is removed after everything the app installed, and Inlay then reads again to check that none of it is left. If anything changed since the review, nothing is removed and you review again. Data an app keeps in each user's own browser is not on the server; **Browser storage** on the app's card clears it for one browser.

Deleting cannot be undone from Inlay. If some items cannot be deleted, the app stays disabled, the result names those items, and you can run the deletion again after resolving them.

## Menu items

An app with its own menu item shows it under **Manage versions**: its name, folder, order, and whether it is shown. **Edit menu** changes these for this system without a new app version.

- For **Show in the Kinetic menu** and **Name**, set a value or tick **No override: follow the package**.
- For **Folder** and **Order**, set a value or tick **No override: keep it where it is**. If a folder or order was set here before, the choice reads **No override: move it back to the package's folder** (or order): ticking it puts the item back where the package placed it.
- The name can be up to 40 characters. A longer name is not cut short: the counter turns into an error, and the change cannot be reviewed until you shorten it.
- Closing the dialog, or pressing Escape, with changes you have not applied asks before discarding them. The folder must exist in this company, be a folder and be enabled.
- Select **Review change** to compare the item now and after, then **Apply**.

The change applies at once and stays when later versions are activated, but users see it only after they sign out of Kinetic and sign in again (reloading the page is not enough). Security on the menu item does not change. The app must be enabled to change its menu item.

### Who can use an app

The folder an app's menu item sits in decides who can use the app. Each time the app opens or reads its data, Inlay checks that the user passes, for at least one of the app's enabled menu items, the item's own security code and the code of every folder above it. Nothing else gates the app: its access menu does not.

An app's **access menu** is an existing Kinetic menu item that its package names, or that you enter under **Package options**, **Access menu** when you first upload it. Inlay gives the rows it creates for the app that menu item's security code. It is optional.

An app with no menu item (a shared component such as a provider, or Home Tiles) may be used by anyone signed in. Such an app only draws; every Kinetic call it makes still goes through that user's own Kinetic security. The access menu, when a package names one, only supplies the security code for the rows Inlay creates for the app (menu items, settings rows and schedules). A settings row's own code is not the access boundary: Inlay's item check is. An app without a usable access menu gets `SEC000` on its settings rows and `INLAYADM` on its schedules, the same exposure as before, when such rows were readable by every user.

This is the same rule Kinetic uses for its own menu. Kinetic leaves a folder out of a user's menu when the user does not pass its code, together with every item inside it, even items whose own code would let them in. Such an item does not open by its ID either: Kinetic opens Home, or another menu item for the same screen. Inlay applies the folder chain on its own calls too, so the app's data stays closed to that user whichever way the app is reached. The Kinetic menu also leaves out, for everyone, an item marked "Do not display in menu" and an item whose folders do not lead up to the main menu (`MAINMENU`); Inlay does not count those items either, and Inspect names the reason.

Every menu item Inlay creates for an app starts in the **Inlay** folder (`INLAYMN`), which only security managers can open, whatever folder the package suggests. It carries the security code of the app's access menu, or the **Inlay** folder's code when the app has none; an item you place at activation then takes the code of the folder you chose. So a new app reaches nobody else until you place it. When you activate the app, the review asks **Where should this appear?** for each new menu item: keep **Inlay (administrators only)**, or choose a folder your users can open. Choosing a folder reviews the activation again; the folder is kept for later versions. The Kinetic main menu itself is not offered, because Kinetic does not show items placed directly in it. Later, move an item with **Manage versions**, **Edit menu**. To give an app a narrower audience, move its menu item into a folder whose security code allows only those users.

### All apps

Every installed app that opens a screen has a shortcut in the **All apps** folder (`INLAYALL`) inside the **Inlay** folder, so administrators can open any app without placing it first. Simia Setup creates the folder with the **Inlay** folder's security code. The shortcut is the app's launch route, named after the app; it never counts for or against who may use the app, and neither does any other item you put directly in **All apps**. An app whose only item is its shortcut is decided as an app with no menu item. Without the folder, activation and Repair refuse and ask you to run Simia Setup.

### Changing security, folders and menu items

You can change an app's menu items and their folders in Security Maintenance and Menu Maintenance. Inlay keeps what you change; no reinstall is needed.

- **Codes and folders are read at every check.** Moving an item to another folder, or changing a code or its allowed and disallowed lists, takes effect the next time the app is opened or reads its data.
- **Activation and repair keep your changes.** They keep each existing item's security code, folder, order and name. Changes made with **Edit menu** in Applications still apply to the fields they set.
- **A deleted menu item is re-created by Repair** in its last folder, or the **Inlay** folder if that is gone. It gets the access menu's current security code, or, without one, the code of the folder it is re-created in. Until then, the app's other menu items still work.
- **Kinetic gives a re-created menu item a new row ID.** Repair records the new ID itself. If an app was left with "Recovery required" or the message "…was re-created and Kinetic gave it a new row ID. Run Repair to take it over", run Repair: its review shows "Take over the re-created menu item", and only a Repair does that. A menu item whose route, comment or type also changed is still refused.
- **Inspect shows the items and folders** under **Menu items and folders**. It warns about an item nobody can reach (it, or a folder above it, is missing or disabled), about an item whose own code differs from a folder above it in this company, because a user needs every one of them, and when every user in the company can use the app (an item's code and all its folders' codes let everyone in). A warning does not make the app unhealthy. If no item can be reached, Inspect shows it as needing attention: nobody can open the app.
- **A missing or disabled access menu locks nothing.** New rows then take the codes above instead of its code.

Inlay refuses only changes to what makes an item belong to the app: the route it opens, its menu ID, its comment and its type. Restore those, or delete and reinstall the app.

## Restrict Inlay's administrator menus

The **Inlay** folder (`INLAYMN`), **Applications** (`INLAY`), the **All apps** folder (`INLAYALL`) and the **Simia Setup** item (`SIMIASET`) are for administrators. Simia Setup creates the ones that are missing: the **Inlay** folder, **Applications** and **Simia Setup** with the security code `INLAYADM`, which allows security managers only, and **All apps** with the **Inlay** folder's code. It never changes the security code of one that already exists. On a server where any of them existed before Simia Setup ran, check them:

1. In **Menu Maintenance**, open each of these items and note its **Security ID**.
2. In **Security Maintenance**, open each code. If it lets in users who are not security managers, either select **Security Manager Access Only** on the code, or give the menu item a code that has it, such as `INLAYADM`. Every menu item that shares a code changes with it; an item given its own code changes alone.
3. Users see the change after they sign out of Kinetic and sign in again.

What each code controls:

- **The Inlay folder's code decides who can reach a new app.** A new app's menu item starts in this folder until you place it, and nobody who fails the folder's code can use the app through that item. If the folder lets everyone in, a new app reaches every user whose access the item's own code allows as soon as it is activated. Simia Setup checks this code before it installs a new app: if the code is not limited to security managers, its plan refuses and names the code. Make the change above, then select **Check again** in Simia Setup.
- **Applications' code decides who can open Applications.** Opening it is not enough to change anything: installing, activating, repairing, deleting and every other change to an app refuse anyone who is not a security manager, whatever the menu codes say.
- **The All apps folder's code decides who sees the shortcuts.** A shortcut never lets anyone use an app: opening an app through it still needs one of the app's own menu items ([Who can use an app](#who-can-use-an-app)).
- **Keep `INLAYADM` limited to security managers.** Inlay protects its own records with it. While that code lets in anyone else, every change to Inlay's protected records refuses, and Inlay's setup for a company stores its files unprotected. Use it for these items, and do not widen it.

## Licenses

Some apps have a free mode and a paid Pro mode. **Licenses** is where administrators add the site keys for paid apps and choose which users have a seat. Each user can also add their own personal (Partner) keys: a Partner key is issued to one person, such as a consultant, and counts only for the user who added it, on any system. An app runs in its free mode until a valid key is added, and falls back to it when a key lapses; it never locks data.

To get a site key, send the publisher this system's **site identity** (**Copy identity** or **Save identity file**). It holds two things:

- `siteId`: a code that names this Epicor database. It is a one-way hash of the system task agent's internal ID, so it holds no server name, database name or path. Every company in the database, and every copy of the database, has the same `siteId`. Only `siteId` goes into a site key.
- `companies`: the ID of the company you are signed in to, as a label so the publisher can recognize your request. It lists that one company only; it does not list the database's other companies and holds no company name.

Each key lists what it grants and, under **Accepted by**, the installed apps that use it. An app accepts a key when its own publisher signed it. An app that is not listed does not use the key, even when the key names it. **Signed by key** is the ID of the publisher key the license was signed with.

A key that cannot be added is explained right under the field you used.

Removing a key names the apps that lose what it gives them, and asks you to type the key ID first.

## Loading screen

**Loading screen** sets what apps show while they open, in your company's look: a logo, a motion, a tagline and colors. **Use Inlay default** removes it. Closing the dialog with unsaved changes asks before discarding them. Leaving Applications while it holds unsaved changes (a Kinetic menu item, Home, or Back) asks too: Discard all leaves without them, Stay keeps the dialog. The menu item settings window does the same.

## Operations

**Operations** lists the work Inlay has run on the server, newest first: what it was, who started it, how long it took and, if it failed, where it stopped. **Resume watching** follows an operation that is still running. Closing the page never stops an operation on the server.

## Copy diagnostics

**Copy diagnostics** shows a plain-text summary for a support request: the Inlay version and build, the Kinetic release, the company and site, your user ID, each app with its version and state, problems Inlay has recorded, and errors on this page since it opened.

Check the text before you copy it, and edit it if you need to. Inlay replaces values that look like passwords, tokens or email addresses with [removed], but error messages appear as they were shown and can name records. **Copy** copies the text as it is in the box. If the browser does not allow copying, select the text and copy it.

## Why work runs on the Task Agent

Storing, activating, repairing and deleting apps can take minutes. Inlay hands that work to the Epicor Task Agent, so it does not depend on your browser staying open or on a single web request finishing in time.

Each operation is recorded, so you can watch it, close the page and come back, or review it later in **Operations**. Inlay runs one operation at a time per company. While one is running, in this tab or any other, the page follows it and opens no new review until it ends. If you reload the page during an operation, the page finds it again and shows how it ended.

"Queued" means the Task Agent has not started yet. A browser timeout does not mean the server stopped: check **Operations** before you try again.

## Package recovery

**Package recovery** keeps a record, in this browser, of uploads that did not finish, for your user and this company. **Inspect and reconcile** finds out what happened. **Install this package** finishes an upload whose package was already checked. Nothing is ever repeated automatically.

Each record is named after its app and version (or the file you chose) and says in plain words what happened. The IDs support may ask for are under **Support details**, and **Save for support** downloads the record as a file. Each record that cannot be dismissed yet says what to do next, usually **Inspect and reconcile**. Once a record shows that it is finished, with nothing left to check or clean up, **Dismiss** removes it from this browser. Records that are still open, and records kept by an older version of Inlay, cannot be dismissed.

## Browser cache and Browser storage

App files are kept in the browser so apps open faster. **Browser cache** shows that store for this company and your user, clears it, or turns it off. **Browser storage** on an app's card shows and clears that app's share. Clearing deletes nothing on the server; the files are downloaded again the next time an app opens.

## Settings and saved data

**Settings** on an app's card edits the settings the app declares. **Inspect saved data** shows the app's saved records and any conflicts. Activating a version adds missing defaults and new starting records, and keeps what users changed or deleted. If two saves started from the same data, Inlay keeps both and asks you to choose; it never picks one silently.

## Shared providers

The **Resources** section lists the shared packages apps use but never open directly. Inlay ships seven: a code editor (Monaco), accessibility checks (axe), HTML sanitizing (DOMPurify), charts (Apache ECharts), 3D scenes (three.js), diagrams (Nexus) and the About card's media. The charts package is about 16 MB, so its upload takes longer than the others. Keep them installed and active. Applications will not let you disable or delete a resource that an enabled app needs.

## Reference apps

Inlay comes with two apps, installed with it:

- **Inlay Reference** shows what an Inlay app can do: calls through the Kinetic session, its own Functions, queries and a report, and diagnostics. It uses sample data only. It installs the `InlayReference` Function library, the BAQs `InlayProbe`, `InlayReferenceParams` and `InlayUProbe`, and a BAQ report.
- **Inlay Hybrid Demo** shows an Inlay app sharing one Kinetic screen with native Kinetic components. Its data is sample data that resets each time the screen opens.

Each has its own menu item in the **Inlay** folder and uses the access menu `INLAY`, so their menu items carry Applications' security code, `INLAYADM`, and only people who may open Applications can open them. You can disable or delete them in Applications; nothing else depends on them.

## A report layout or style is refused

Inlay replaces a report layout on the report server (SSRS) only when it is the app package's own layout or a BAQ report layout for that report, and it saves the second kind to a recovery snapshot first. The message says which of these applies:

- **A layout Inlay did not create is stored at the report's path.** Inlay never replaces it. Ask Epicor Support to remove the item at the path the message gives, then activate the version again.
- **An earlier layout is stored at a new report's path** (shown in the activation review). Activation saves it, then creates the report with the package's layout. Nothing to do.
- **The report style is not limited to this company.** Set its company list to this company in Report Style Maintenance, then try again.
- **The stored layout differs on a report Inlay installed.** Repair the app version. Repair saves the current layout before it replaces it.
- **A report Inlay installed has no layout on the report server.** Activate or repair the app version. Inlay checks that nothing unknown has been stored at that path, creates the layout through the Epicor report template, then puts the package's own layout in it.

Deleting an app removes the report rows Inlay created. A layout that is not the package's own stays on the report server, and the message names it. If it is a BAQ report layout for that report, activating the version again saves it and replaces it.

## When something goes wrong

- **Read the result first.** A failed operation says which step stopped and what was already done. **Inspect version** shows the exact state.
- **Do not repeat an action whose result you did not see.** Check **Operations**; Inlay never repeats work on its own.
- **An operation that never finishes** blocks new changes in that company. In **Operations**, open it and choose **Review what happened**. Inlay matches it to the Task Agent's own record and offers to close it only when that record shows it ended. Closing it does not undo or repeat the work: inspect and repair the app afterwards.
- **A user cannot see an app's menu item:** check that the item is not still in the **Inlay** folder, where new items start (move it with **Manage versions**, **Edit menu**). Then the user signs out of Kinetic and signs in again, and the security codes of the item and its folders must allow them ([Who can use an app](#who-can-use-an-app)).

## Backups

Inlay keeps every uploaded package and its saved data in the Kinetic system's file store, so back up the system as usual. Inlay itself is upgraded and rolled back through Simia Setup, as described in [Installing Inlay](INSTALLING.md).

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
