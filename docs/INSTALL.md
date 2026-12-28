# Update Inlay

Simia Setup upgrades and rolls back Inlay, together with Call, Silica, Ferry, Transpose and LogLib, as one tested release. Simia Setup is a page inside Epicor Kinetic software. [Installing Inlay](INSTALLING.md) is the full guide; this page is the short version for an existing installation. For a new system, see [First installation](FIRST-INSTALL.md).

## Upgrade

1. In **Applications**, note each installed app and its active version.
2. Run the upgrade in Simia Setup. It needs an Epicor security manager and a running Task Agent. It installs the new libraries and view and runs Inlay's setup for the company again.
3. If the release notes say so, repair each app that has its own menu item (**Manage versions → Repair version** on its active version).
4. Check the installation as described in [Installing Inlay](INSTALLING.md#check-the-installation). Every app that was active before is still active and opens.

Do not import Inlay libraries, views or solutions by hand. Library identities are compatibility contracts; Simia Setup keeps them.

A failed or timed-out step does not prove that the server made no change. Check what is installed before you repeat it.

## Roll back

Roll back through Simia Setup. A rollback undoes only the latest Simia Setup run: it re-imports the Function libraries that run replaced, from its backups. Installed apps, their saved data and the shared components are kept. Check the installation again afterwards.

After an upgrade from an Inlay release before 1.0.0, a rollback cannot bring back the old `InlayV2Host` and `InlayV2Carrier` libraries. Restore them by hand from the downloaded backup zip and its `RESTORE.txt`. See [Rolling back](INSTALLING.md#rolling-back).

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
