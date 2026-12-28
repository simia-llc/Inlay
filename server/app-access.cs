// The security code Inlay writes on a new row for an app (menu item, launch route, schedule, data record): the access
// menu's, when the package names one that exists in this company, is enabled and carries a code with a security
// record. Otherwise null, and the caller uses its own default. It decides nothing about who may use the app.
Func<string,string> appMenuCode = accessMenuId => {
    if (string.IsNullOrEmpty(accessMenuId) || !System.Text.RegularExpressions.Regex.IsMatch(accessMenuId, "^[A-Za-z0-9_-]+\\z")) return null;
    Ice.Tablesets.MenuRow accessCodeMenu = null;
    this.CallService<Ice.Contracts.MenuSvcContract>(svc => {
        try { accessCodeMenu = svc.GetByID(Session.CompanyID, accessMenuId).Menu.SingleOrDefault(); } catch (Ice.Common.RecordNotFoundException) { }
    });
    if (accessCodeMenu == null || accessCodeMenu.Company != Session.CompanyID
        || !string.Equals(accessCodeMenu.MenuID, accessMenuId, StringComparison.OrdinalIgnoreCase)
        || !accessCodeMenu.Enabled || string.IsNullOrWhiteSpace(accessCodeMenu.SecCode)
        || Ice.TableCache.SecurityTableCache.GetByKey(Session.CompanyID, accessCodeMenu.SecCode) == null) return null;
    return accessCodeMenu.SecCode;
};
// Who may use an installed app: its menu items and the folders they sit in decide, nothing else
// (the access menu does not gate). The user must pass, for at least one enabled menu item of the app, the item's own
// security code and the code of every folder above it, read live on every call. Kinetic checks only the item's own
// code when the item is opened, so the folders are checked here. The hidden launch route is not counted:
// administrators place menu items, not the route. An app with no menu item (a shared component, a tile-only app)
// may be used by anyone signed in: it only draws, and its data goes through the Epicor security of each call. A
// missing or disabled folder, a code that names no security record and a folder loop all deny. The answer is the
// access menu's code when there is a usable one, else null; callers use it only as a row code.
//
// describeAppItems reads each menu item of the app and the folders above it, as Inspect reports them:
// [{id, found, enabled, securityCode, folders: [{id, found, enabled, isFolder, securityCode, company}], loop, hidden,
// root}], where root is the top folder's ID when the chain ends normally.
Func<Newtonsoft.Json.Linq.JObject,Newtonsoft.Json.Linq.JArray> describeAppItems = accessApp => {
    var accessItems = new List<string>();
    Action<string> accessAddItem = accessItem => {
        if (!string.IsNullOrEmpty(accessItem) && !accessItems.Contains(accessItem, StringComparer.OrdinalIgnoreCase)) accessItems.Add(accessItem);
    };
    // Only the selected revision's items: an entry the selected revision removed (kept, disabled, for rollback) and
    // other revisions' own menus are not the app's items now.
    foreach (var accessEntry in ((accessApp?["entries"] as Newtonsoft.Json.Linq.JObject)?.Properties()
        ?? Enumerable.Empty<Newtonsoft.Json.Linq.JProperty>()))
        if ((bool?)accessEntry.Value?["removedFromSelectedRevision"] != true) accessAddItem((string)accessEntry.Value?["installedMenu"]);
    foreach (var accessVersion in ((accessApp?["versions"] as Newtonsoft.Json.Linq.JObject)?.Properties()
        ?? Enumerable.Empty<Newtonsoft.Json.Linq.JProperty>())
        .Where(v => v.Name == (string)accessApp?["active"]))
        foreach (var accessBinding in ((accessVersion.Value?["bindings"] as Newtonsoft.Json.Linq.JArray)
            ?? new Newtonsoft.Json.Linq.JArray()).OfType<Newtonsoft.Json.Linq.JObject>())
            if ((string)accessBinding["kind"] == "menu") accessAddItem((string)accessBinding["installedMenu"]);
    var accessDescribed = new Newtonsoft.Json.Linq.JArray();
    if (accessItems.Count == 0) return accessDescribed;
    this.CallService<Ice.Contracts.MenuSvcContract>(svc => {
        var accessRows = new Dictionary<string, Ice.Tablesets.MenuRow>(StringComparer.OrdinalIgnoreCase);
        // GetRows also returns the system-wide rows (company ""), such as MAINMENU; the company's own row wins.
        Func<string, Ice.Tablesets.MenuRow> accessRead = accessId => {
            Ice.Tablesets.MenuRow accessFound = null;
            if (accessRows.TryGetValue(accessId, out accessFound)) return accessFound;
            if (System.Text.RegularExpressions.Regex.IsMatch(accessId, "^[A-Za-z0-9_-]+\\z")) {
                bool accessMore;
                var accessFoundRows = svc.GetRows("MenuID = '" + accessId + "'", 0, 0, out accessMore).Menu
                    .Where(r => string.Equals(r.MenuID, accessId, StringComparison.OrdinalIgnoreCase)).ToList();
                accessFound = accessFoundRows.FirstOrDefault(r => r.Company == Session.CompanyID)
                    ?? accessFoundRows.FirstOrDefault(r => string.IsNullOrEmpty(r.Company));
            }
            accessRows[accessId] = accessFound;
            return accessFound;
        };
        foreach (var accessItem in accessItems) {
            var accessRow = accessRead(accessItem);
            bool accessOwn = accessRow != null && accessRow.Company == Session.CompanyID;
            var accessFolders = new Newtonsoft.Json.Linq.JArray();
            var accessDescribedItem = new Newtonsoft.Json.Linq.JObject {
                ["id"] = accessItem, ["found"] = accessOwn, ["enabled"] = accessOwn && accessRow.Enabled,
                ["securityCode"] = accessOwn ? accessRow.SecCode : null, ["folders"] = accessFolders, ["loop"] = false,
                // The Kinetic menu leaves out an item marked "do not display" and any chain that does not end at
                // MAINMENU, even for a security manager, so neither can be reached.
                ["hidden"] = accessOwn && accessRow.DoNotDisplayInMenu, ["root"] = null
            };
            accessDescribed.Add(accessDescribedItem);
            if (!accessOwn) continue;
            var accessSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { accessRow.MenuID };
            string accessParent = accessRow.ParentMenuID;
            while (!string.IsNullOrEmpty(accessParent)) {
                if (!accessSeen.Add(accessParent)) { accessDescribedItem["loop"] = true; break; }
                var accessFolder = accessRead(accessParent);
                accessFolders.Add(new Newtonsoft.Json.Linq.JObject {
                    ["id"] = accessParent, ["found"] = accessFolder != null, ["enabled"] = accessFolder != null && accessFolder.Enabled,
                    ["isFolder"] = accessFolder != null && accessFolder.OptionType == "S",
                    ["securityCode"] = accessFolder?.SecCode,
                    // "" for a system-wide folder such as MAINMENU, which every company shares.
                    ["company"] = accessFolder?.Company
                });
                if (accessFolder == null) break;
                if (string.IsNullOrEmpty(accessFolder.ParentMenuID)) accessDescribedItem["root"] = accessFolder.MenuID;
                accessParent = accessFolder.ParentMenuID;
            }
        }
    });
    return accessDescribed;
};
// True when the item can be reached at all: it exists, is enabled and displayed, every folder above it exists and
// is an enabled folder, there is no loop, and the chain ends at MAINMENU. It says nothing about the user.
Func<Newtonsoft.Json.Linq.JObject,bool> accessItemReachable = accessItem =>
    (bool?)accessItem["enabled"] == true && (bool?)accessItem["loop"] != true && (bool?)accessItem["hidden"] != true
    && string.Equals((string)accessItem["root"], "MAINMENU", StringComparison.OrdinalIgnoreCase)
    && ((Newtonsoft.Json.Linq.JArray)accessItem["folders"]).All(f => (bool?)f["found"] == true && (bool?)f["enabled"] == true && (bool?)f["isFolder"] == true);
// True when every user of the company passes the security code: its entry list allows all ("*"), it denies
// nobody and it is not limited to security managers. Read from the same security cache Kinetic checks with.
// Inspect uses it to say an app is open to everyone; it decides nothing.
Func<string,bool> accessEveryone = accessCode => {
    if (string.IsNullOrWhiteSpace(accessCode)) return false;
    var accessRecord = Ice.TableCache.SecurityTableCache.GetByKey(Session.CompanyID, accessCode);
    return accessRecord != null && !accessRecord.SecurityMgr
        && (accessRecord.EntryList ?? "").Split(',').Any(accessEntry => accessEntry.Trim() == "*")
        && (accessRecord.NoEntryList ?? "").Split(',').All(accessEntry => string.IsNullOrWhiteSpace(accessEntry));
};
Func<Newtonsoft.Json.Linq.JObject,string> authorizeAppItems = accessApp => {
    var accessUser = Session.User;
    if (accessUser == null || accessUser.UserDisabled) {
        var accessUnavailable = new Ice.BLException("User is unavailable."); accessUnavailable.Data["Inlay.Code"] = "ACCESS_DENIED"; throw accessUnavailable;
    }
    string accessRowCode = appMenuCode((string)accessApp?["accessMenu"]);
    try {
        // An item directly in the All apps folder (INLAYALL) is an administrator's shortcut: it counts neither for nor
        // against access, so an app whose only item is there is decided as an app with none.
        var accessDescribedItems = describeAppItems(accessApp).OfType<Newtonsoft.Json.Linq.JObject>()
            .Where(i => !string.Equals((string)((Newtonsoft.Json.Linq.JArray)i["folders"]).FirstOrDefault()?["id"], "INLAYALL", StringComparison.OrdinalIgnoreCase)).ToList();
        if (accessDescribedItems.Count == 0) return accessRowCode;
        Func<string, bool> accessPasses = accessCode => !string.IsNullOrWhiteSpace(accessCode)
            && Ice.TableCache.SecurityTableCache.GetByKey(Session.CompanyID, accessCode) != null
            && Ice.Manager.Security.CheckSecurityAccess(accessCode);
        bool accessPassed = accessDescribedItems.Any(i =>
            accessItemReachable(i) && accessPasses((string)i["securityCode"])
            && ((Newtonsoft.Json.Linq.JArray)i["folders"]).All(f => accessPasses((string)f["securityCode"])));
        if (!accessPassed) throw new Ice.BLException(
            "Access denied: none of this app's menu items is one you may open, in folders you may open.");
    } catch (Exception accessError) { accessError.Data["Inlay.Code"] = "ACCESS_DENIED"; throw; }
    return accessRowCode;
};
