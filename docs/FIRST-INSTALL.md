# Install Inlay on a new system

Simia Setup is a page inside Epicor Kinetic software. It installs Inlay, together with Call, Silica, Ferry, Transpose and LogLib, as one tested release. [Installing Inlay](INSTALLING.md) is the full guide; this page is the short version for a new system.

1. Check the requirements in [Installing Inlay](INSTALLING.md#what-you-need): a supported Kinetic release, an Epicor security manager and a running Task Agent.
2. Download Simia Setup and its Getting Started guide from the [Simia download page](https://simia-llc.ai/download/). Import Simia Setup once, as the Getting Started guide describes. On Kinetic 2025.2 and 2026.100 it is a solution; on Kinetic 2024.2 it is an Application Studio page export. It adds a **Simia Setup** menu item.
3. Open Simia Setup in the company that will run Inlay, and install the release. Simia Setup installs Inlay with Call, Silica, Ferry, Transpose and LogLib; creates the **Inlay** menu folder (`INLAYMN`) with **Applications** (`INLAY`) in it, both on the security code `INLAYADM` (security managers only); and runs Inlay's setup for the company.
4. Set menu security as step 3 of [First installation](INSTALLING.md#first-installation) describes. Kinetic protects each menu item by its own security code; for Inlay apps, Inlay also checks the folders above the item. Only Epicor security managers can manage apps, whatever any menu allows. A new app's menu item starts in the **Inlay** folder, for administrators only; you choose where it appears when you activate it.
5. Check the installation as described in [Installing Inlay](INSTALLING.md#check-the-installation).

Do not import these packages by hand. Simia Setup installs them in the right order and checks them together.

Each company that runs Inlay needs its own setup. Until a company is set up, Applications and every Inlay app show "Inlay is not set up for this company yet. Ask an administrator to run Simia Setup."

To build Inlay from this source instead, see [Build](BUILD.md).

Epicor is a trademark or registered trademark of Epicor Software Corporation registered in the United States and other countries. Kinetic is a brand of Epicor Software Corporation. Simia is independent and not affiliated with Epicor.
