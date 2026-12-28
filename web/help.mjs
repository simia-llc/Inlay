// Help for administrators, shown by the Help button in Applications. Each section is a title and
// paragraphs; a paragraph given as an array is shown as a list. Keep it in step with what the page
// does, with the troubleshooting guide ("A report layout or style is refused"), and with the
// administrator guide, which has a section for every title here.
export const HELP_INTRO =
  'Inlay runs web apps inside Epicor Kinetic software and installs the Kinetic components they need. Administrators install and manage them on this page; everyone else sees only the apps they can open.';
export const HELP_SECTIONS = [
  { title: 'Install an application', body: [
    'Choose the application ZIP and select Validate and upload. Inlay checks the package in your browser, then the Epicor Task Agent checks it again and stores it as a new version of the app.',
    'Uploading changes nothing users see. A package that says it was built for another Kinetic version is refused; use the package built for this one. A package that does not say which version it was built for cannot be checked, and the upload message says so.',
    'When the upload finishes, the new version is selected in the app\'s card, and Activate this version appears beside the message.'] },
  { title: 'Activate a version or roll back', body: [
    'Open Manage versions on the app, choose a version and select Activate version. Inlay first shows a review of every change it will make in the Kinetic system, such as Function libraries, queries, reports, dashboards, menu items, scheduled Functions and BPM directives. The review names the version you are activating and the current one, and says when you are rolling back to an older version.',
    'Type the app ID to confirm; Enter confirms once it matches. Nothing changes until you do.',
    'Only a version whose app installs nothing in the Kinetic system is activated without a review. An app with Function libraries, queries, reports, dashboards, menu items, schedules or BPM directives always shows the review, even when every item says No change.',
    'To roll back, activate an earlier stored version the same way. A rollback is always reviewed and confirmed, even when it changes nothing in the Kinetic system. People who already have the app open keep their version until they reopen it.'] },
  { title: 'Update available', body: [
    'An app whose stored versions include one newer than the active version shows Update available, with the newer version. Inlay compares the versions already uploaded to this company; it does not look anywhere else. Only versions built for the same Kinetic release are compared. After you activate an older version on purpose (a rollback), the offer stays hidden until the next change to the app, such as an upload.',
    'Review update opens the same review as Activate version. Nothing is updated until you confirm, and Inlay never updates an app on its own.'] },
  { title: 'Preserving unchanged reports', body: [
    'When a version\'s reports are already installed, the review offers to preserve the unchanged ones; it is not offered when every report is still to be created. Inlay then leaves those reports as they are instead of writing them again, which is faster.',
    'This needs identical packaged report files, the same installed query and an earlier full check of the reports. Inlay checks the report definitions, but does not read the report layout (RDL) again. Choose Review with full report verification to check everything.'] },
  { title: 'Inspect version', body: [
    'Compares the selected version\'s components with what is installed and reports anything missing or different. It changes nothing.',
    'On a version that is not active, it says so. Components that are created only when that version is activated are marked Added when activated.'] },
  { title: 'Repair version', body: [
    'Re-creates the selected version\'s missing components and reuses the ones that check out. The active version, and whether the app is enabled, stay as they are. Saved data is kept.',
    'While the repair runs, the app\'s menu items, BPM directives and schedules are switched off, so users briefly lose the menu item. They come back when the repair ends, if the repaired version is active and the app is enabled.',
    'You review the changes and type the app ID before anything is repaired.'] },
  { title: 'Disable and Enable', body: [
    'Disable turns the app off for all users: its menu items, dashboards, scheduled Functions and BPM directives are switched off. Stored versions and saved data are kept. You type the app ID to confirm.',
    'Enable turns the active version back on. It uses the same review and typed confirmation as Activate version.'] },
  { title: 'Delete a version or an app', body: [
    'Delete selected version removes an inactive version\'s stored package and the components only that version uses. The active version cannot be deleted; activate another version first.',
    'Delete app removes the app, every stored version and everything it installed. The review lists what will be deleted and what will be kept. Saved settings are kept and come back if the app is installed again, and so do its menu item IDs.',
    'To remove the saved data too, tick Also remove this app\'s saved data. The review lists exactly what goes and names other apps that refer to this app (they are not changed). Type the app ID followed by "and its data" to confirm.',
    'Deleting cannot be undone from Inlay.'] },
  { title: 'Menu items', body: [
    'An app with a Kinetic menu item shows it under Manage versions. Edit menu changes its name, folder, order and whether it is shown. Kinetic allows a name of up to 40 characters; a longer one is shown as an error, not cut short. You review the change before it is applied. The app must be enabled to change its menu item.',
    'For folder and order, No override keeps the item where it is. If you set a folder or order before, ticking No override moves the item back to the package\'s place, and the label says so. Closing with changes you have not applied asks first.',
    'The change applies at once, but users see it in the Kinetic menu only after they sign out of Kinetic and sign in again.'] },
  { title: 'Licenses', body: [
    'Administrators add the site keys for paid apps and choose who has a seat. Each user can also add their own Partner keys. Apps run in their free mode until a valid key is added.',
    'Accepted by lists the installed apps that use a key: an app accepts a key when its own publisher signed it. An app that is not listed does not use the key, even when the key names it.',
    'Removing a key names the apps that lose what it gives them, and asks you to type the key ID first.'] },
  { title: 'Loading screen', body: [
    'Sets an optional company look for the screen apps show while they open: a mark, motion, tagline and colors. Use Inlay default to remove it. Closing with unsaved changes asks before discarding them.'] },
  { title: 'Operations', body: [
    'Lists the work Inlay has run on the server, newest first: what it was, who started it, how long it took and, if it failed, where it stopped. Resume watching follows an operation that is still running. Closing this page never stops an operation on the server.'] },
  { title: 'Copy diagnostics', body: [
    'Shows a plain-text summary for a support request: the Inlay version and build, the Kinetic release, the company and site, your user ID, each app with its version and state, problems Inlay has recorded, and errors on this page since it opened.',
    'Check the text before you copy it, and edit it if you need to. Inlay replaces values that look like passwords, tokens or email addresses with [removed], but error messages appear as they were shown and can name records. Copy copies the text as it is in the box. If the browser does not allow copying, select the text and copy it.'] },
  { title: 'Why work runs on the Task Agent', body: [
    'Storing, activating, repairing and deleting apps can take minutes. Inlay hands that work to the Epicor Task Agent, so it does not depend on your browser staying open or on a single web request finishing in time.',
    'Each operation is recorded, so you can watch it, close the page and come back, or review it later in Operations. Inlay runs one operation at a time: while one is running, in this tab or any other, this page follows it and opens no new review until it ends.'] },
  { title: 'Package recovery', body: [
    'Keeps a record, in this browser, of uploads that did not finish, for your user and this company. Inspect and reconcile finds out what happened. Install this package finishes an upload whose package was already checked. Nothing is ever repeated automatically.',
    'Each record names its app and says what happened and what to do next; the IDs support may ask for are under Support details, and Save for support downloads the record as a file. Select Inspect and reconcile first: a record that has finished, with nothing left to check or clean up, can then be dismissed.'] },
  { title: 'Browser cache and Browser storage', body: [
    'Apps\' files are kept in this browser so they open faster. Browser cache shows that store for this company and your user, clears it, or turns it off. Browser storage on an app shows and clears that app\'s share.',
    'Clearing deletes nothing on the server; the files are downloaded again the next time an app opens.'] },
  { title: 'A report layout or style is refused', body: [
    'Inlay replaces a report layout in SSRS only when it is the app package\'s own layout or a BAQ report layout for that report, and it saves the second kind first. The message says which of these applies:',
    ['A layout Inlay did not create is stored at the report\'s path: Inlay never replaces it. Ask Epicor Support to remove the item at the path the message gives, then activate the version again.',
      'The report style is not limited to this company: set its company list to this company in Report Style Maintenance, then try again.',
      'The stored layout differs on a report Inlay installed: repair the app version. Repair saves the current layout before it replaces it.',
      'A report Inlay installed has no layout in SSRS: activate or repair the app version. Inlay checks that nothing unknown has been stored at that path, creates the layout through the Epicor report template, then puts the package\'s own layout in it.'],
    'Deleting an app removes the report rows Inlay created. A layout that is not the package\'s own stays in SSRS, and the message names it. If it is a BAQ report layout for that report, activating the version again saves it and replaces it.'] }
];
