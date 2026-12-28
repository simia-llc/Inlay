# Installing Inlay

This page is for the administrator who installs Inlay in Epicor Kinetic software. How to install and manage apps once Inlay is in place is in the [administrator guide](ADMIN-GUIDE.md). How to build an app is in the [developer guide](DEVELOPER-GUIDE.md).

Inlay is free and open source (Apache License 2.0). It runs web apps inside the Kinetic session of the signed-in user, and it installs the Kinetic components each app declares.

**Simia Setup installs Inlay.** Simia Setup is the platform installer: a page inside Kinetic that installs, upgrades and rolls back Inlay together with Call, Silica, Ferry, Transpose and LogLib, as one tested release. Its own steps and screens are in Simia Setup's documentation. This page covers what is specific to Inlay.

## What you need

- **Kinetic 2024.2, 2025.2 or 2026.100.** Simia Setup selects the Inlay build for your version.
- **An Epicor security manager.** Installing, upgrading and rolling back through Simia Setup need the Security Manager flag. Managing apps in Inlay needs it too.
- **A running Epicor Task Agent.** Simia Setup and Inlay hand long work to the Task Agent. A configured agent that does not actually run is not enough.
- **A test system first.** Install and check Inlay on a test copy before you install it on the system your users work in.

Inlay depends on [Call](https://github.com/simia-llc/Call), [Silica](https://github.com/simia-llc/Silica) and [Ferry](https://github.com/simia-llc/Ferry). Simia Setup installs them together with Inlay, so you do not install them one by one. The contracts Inlay uses are in [Dependencies](DEPENDENCIES.md).

## What an installation contains

- Three Function libraries: `InlayCarrier` (installation carrier), `InlayHost` (native editor host) and `Inlay` (shared application framework).
- One view: Applications (`Ice.UIDbd.Inlay`).
- The security code `INLAYADM` ("Inlay administrators"), set to Security Manager Access Only, and the **Inlay** menu folder (`INLAYMN`) with **Applications** (`INLAY`) in it, both with security code `INLAYADM`. Simia Setup creates each of them if it does not exist, and never changes the security of one that exists. It also gives its own **Simia Setup** menu item `INLAYADM`.
- The shared component packages that apps use: the Monaco code editor, axe accessibility checks, HTML sanitizing, charts and the About card's media.
- Two reference apps, each with its own menu item in the **Inlay** folder, for administrators:
  - **Inlay Reference** shows what an app can do with Inlay: calls through the Kinetic session, its own Functions, queries and a report, plus diagnostics. It installs the `InlayReference` Function library, three sample BAQs and a sample BAQ report. It works on sample data only.
  - **Inlay Hybrid Demo** shows an Inlay app sharing one Kinetic screen with native Kinetic components, on sample data that resets when the screen reopens.
  They are ordinary apps: you manage, restrict, disable or delete them in Applications like any other app.

## First installation

1. **Import Simia Setup once.** Download it and its Getting Started guide from the [Simia download page](https://simia-llc.ai/download/), and import it as that guide describes. On Kinetic 2025.2 and 2026.100 it is a solution; on Kinetic 2024.2 it is an Application Studio page export. It adds a **Simia Setup** menu item.
2. **Open Simia Setup** in the company that will run Inlay, and install the release. Simia Setup installs Inlay with Call, Silica, Ferry, Transpose and LogLib, creates the **Inlay** menu folder with the **All apps** folder inside it, and runs Inlay's setup for the company. That setup copies Inlay's files into the company and checks them.
3. **Set menu security.** Kinetic protects each menu item by its own security code only: a user who may not open a folder can still open an item in it by its menu ID. For Inlay apps, Inlay also checks the folder: a user needs the codes of one of the app's menu items and every folder above it; an app with no menu item may be used by anyone signed in ([Who can use an app](ADMIN-GUIDE.md#who-can-use-an-app)). Other items, such as **Applications** itself, are protected by their own code only.
   - **Applications** (`INLAY`) has security code `INLAYADM`, so only Epicor security managers can open it. To let other people open it, turn off Security Manager Access Only on `INLAYADM` and list them. They still cannot change anything: Inlay refuses every install, activation, repair, deletion, menu change and license change to anyone who is not a security manager, whatever any menu allows, and shows them only the apps they may open.
   - Every menu item Inlay creates for an app starts in the **Inlay** folder, for administrators only. It carries the security code of the app's access menu, or the folder's code without one, and takes the code of the folder you place it in at activation. When you activate an app, Applications asks **Where should this appear?** for each new item; choose a folder your users can open. The reference apps use **Applications** as their access menu, so their menu items carry `INLAYADM` too.
   - If **Applications** already existed before Simia Setup ran, it keeps its security code. Simia Setup's check reports that code. If it is a code that every user passes, such as `SEC000`, every user can open Applications.
   - Home Tiles has no menu item: every user reaches it through **Edit Home** on the Home page.
   - The **All apps** folder (`INLAYALL`), inside the **Inlay** folder with its security code, holds a shortcut for every installed app, for administrators. Simia Setup creates it. Shortcuts never decide who may use an app.
   - To change who may open an app, move its menu item into a folder with the right security code, or edit the allowed and disallowed lists of the codes involved, unless a code is shared with other Kinetic programs, such as `SEC000`. You can also give **Applications**, a folder or one of an app's menu items a different security code at any time. Inlay reads the codes and folders at every check and keeps what you set when it activates or repairs an app. No reinstall is needed. Inspect warns when an item's code differs from its folder's. See [Changing security, folders and menu items](ADMIN-GUIDE.md#changing-security-folders-and-menu-items).
4. **Check the result** as described in [Check the installation](#check-the-installation).

Each company that runs Inlay needs its own setup. Until a company is set up, Applications and every Inlay app show this message:

> Inlay is not set up for this company yet. Ask an administrator to run Simia Setup.

Run Simia Setup for that company to finish it.

## Upgrading Inlay

1. **Check the installed apps.** In **Applications**, note each app and its active version. An upgrade keeps them, and you check them again afterwards.
2. **Run the upgrade in Simia Setup.** It installs the new release of Inlay and the products it ships with, and runs Inlay's setup again.
3. **Repair apps when the release notes say so.** Some upgrades change the page Inlay uses to open apps from their own menu items. After such an upgrade, open each app that has its own menu item, choose **Manage versions → Repair version** on its active version, review and confirm. Until then, those apps keep opening with the previous page.
4. **Check the result** as described below.

Apps that are already installed keep working through an upgrade. Users who have an app open keep the old Inlay code until they reopen the app.

Inlay refuses to install or switch to an app version that was built for a different version of Inlay. Versions that are already active keep running. See [An app was built for a different version of Inlay](TROUBLESHOOTING.md#an-app-was-built-for-a-different-version-of-inlay).

## Rolling back

Roll back through Simia Setup. A rollback undoes only the latest Simia Setup run:

- It re-imports the Function libraries that run replaced, from the backups the run took, and reads each one back.
- It refuses if anything that run installed has changed since.
- It does not remove libraries that run installed for the first time, and it does not undo app, shared component or menu changes.
- Installed apps and their saved data are kept.

After an upgrade from an Inlay release before 1.0.0, a rollback cannot bring back the old `InlayV2Host` and `InlayV2Carrier` libraries, because that upgrade removes them. Restore them by hand from the backup zip that Simia Setup offers for download at the end of the run, as its `RESTORE.txt` describes. Download the backup before you leave the page.

Check the result afterwards, as for an upgrade.

## Check the installation

After a first installation, an upgrade or a rollback:

1. **Check menu security** on each menu item, not only on its folder. The **Inlay** folder, **Applications** and the reference apps carry `INLAYADM`.
2. **Open Applications** from the menu. Reload the page, and check that it shows your company, site and user.
3. **Inspect the apps.** For each installed app, choose **Manage versions → Inspect version** on its active version. Inspect changes nothing; it reports anything missing or different. Repair what it reports.
4. **Check the shared components.** In **Resources**, the shared providers are listed and active.
5. **Open an app.** On a new system, open **Inlay Reference** and **Inlay Hybrid Demo** from the **Inlay** menu folder. After an upgrade, also open each app that was active before. Users open their apps from the folders administrators placed them in.

If a step times out, check what was installed before you repeat it. A timeout does not prove that nothing changed.

## Removing Inlay

Simia Setup does not uninstall. To remove Inlay:

1. **Delete the apps.** In **Applications**, open each app and choose **Manage versions → Delete app…**. Inlay shows what it will remove before it does it, and keeps saved app settings so an app can be installed again later.
2. **Delete the shared components** in **Resources** the same way.
3. **Delete Inlay itself by hand in Kinetic:** the three Function libraries, the Applications view and the menu items listed in [What an installation contains](#what-an-installation-contains). Delete the security code `INLAYADM` only once no app or menu item uses them. Export each library first, so you can import it again.

Leave Call, Silica, Ferry, Transpose and LogLib in place unless you know nothing else uses them: your own Functions may call them directly.

## Security

Apps run with the signed-in user's own Kinetic rights. Inlay adds no rights of its own: the permissions on Function libraries, business objects and menus still apply. An app package contains code that runs in your users' browsers and, through its Functions, on your server, so install only apps you trust. Inlay shows every Kinetic component an app installs before you activate it.

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
