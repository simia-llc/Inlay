// App-level receipts are separate from immutable per-revision components.
// Registry writes retain the framework's documented single-installer model;
// each native menu switch is additionally protected by native SysRevID CAS.
// An activation's inverse restores the receipt it replaced. That receipt is
// kept without its own inverse: restoreEntry and the failed-activation recovery
// only ever undo the current activation. Keeping the whole chain would nest one
// level per activation until it exceeded Newtonsoft's 64-level read limit and the
// registry became unreadable. Longer chains found in a stored registry are trimmed
// when the registry loads.
Func<JToken,JToken> withoutInverse=receipt=>{
    if(!(receipt is JObject))return receipt?.DeepClone();
    var copy=(JObject)receipt.DeepClone();
    copy.Remove("inverse");
    return copy;
};
Func<string,JObject> readEntryMenu=menu=>parseObject(this.ThisLib.StableEntryNative(json(new JObject{["mode"]="read",["menuId"]=menu})));
// Menu fields an administrator may change in Menu Maintenance, with the Applications menu
// setting each one corresponds to (SecCode has none). Inlay compares only the rest of the row
// (the entry's identity). A field that differs from the receipt, which holds what Inlay last
// wrote, is the administrator's: activations, repairs, disables and rollbacks keep it, and a
// stored setting for it is dropped so a later activation does not move it back. The access
// menu's code is read live at every runtime check (app-access.cs); the item's own code only
// narrows who Kinetic lets open the item.
var adminEntryFields=new Dictionary<string,string>{["SecCode"]=null,["ParentMenuID"]="parentMenu",["Sequence"]="order",["MenuDesc"]="title"};
Func<JToken,JObject> entryIdentity=entryFields=>{
    var identityFields=(entryFields as JObject)?.DeepClone() as JObject??new JObject();
    foreach(var adminField in adminEntryFields.Keys)identityFields.Remove(adminField);
    return identityFields;
};
// Same row (SysRowID) and same identity fields.
Func<JToken,JToken,bool> sameEntry=(observedImage,receiptImage)=>
    (string)observedImage?["rowId"]==(string)receiptImage?["rowId"]
    &&JToken.DeepEquals(entryIdentity(observedImage?["fields"]),entryIdentity(receiptImage?["fields"]));
// The admin fields that differ between the observed row and the receipt.
Func<JToken,JToken,List<string>> adminChanges=(observedImage,receiptImage)=>adminEntryFields.Keys.Where(adminField=>
    receiptImage?["fields"]!=null&&!JToken.DeepEquals(observedImage?["fields"]?[adminField],receiptImage["fields"][adminField])).ToList();
// Settings without the ones the administrator has since overridden in Menu Maintenance.
Func<JToken,IEnumerable<string>,JToken> withoutSettings=(settingsValue,changedFields)=>{
    if(!(settingsValue is JObject))return settingsValue?.DeepClone();
    var kept=(JObject)settingsValue.DeepClone();
    foreach(var changedField in changedFields)if(adminEntryFields[changedField]!=null)kept.Remove(adminEntryFields[changedField]);
    return kept.Count==0?(JToken)JValue.CreateNull():kept;
};
// Records the row ID of a menu item that Inlay re-created, or that a reviewed Repair took over (menus.cs adoptedRow):
// Kinetic gives a re-created row a new SysRowID. Every image of the old row in the receipt (its snapshot, the
// inverse's snapshot and the receipt the inverse restores) moves to the new ID, so later switches, disables and
// rollbacks address the row as it is now. Nothing else in the receipt changes.
Action<JObject,JArray> adoptEntryRows=(app,menuBindings)=>{
    foreach(var adoptedBinding in menuBindings.Where(b=>(string)b["kind"]=="menu"
        &&(bool?)b["stableEntry"]==true&&b["adoptedRow"]?.Type==JTokenType.String)){
        string adoptedEntry=(string)adoptedBinding["id"],newRowId=(string)adoptedBinding["adoptedRow"];
        var adoptedReceipt=app["entries"]?[adoptedEntry] as JObject;
        if(adoptedReceipt==null||(string)adoptedReceipt["installedMenu"]!=(string)adoptedBinding["installedMenu"])
            throw new Ice.BLException("The re-created menu item "+adoptedEntry+" has no matching receipt. Nothing was recorded.");
        if((string)app["entryTransition"]?["entryId"]==adoptedEntry)
            throw new Ice.BLException("Reconcile the original stable entry transition before continuing.");
        string oldRowId=(string)adoptedReceipt["snapshot"]?["rowId"];
        Action<JToken> moveRow=image=>{
            if(!(image is JObject)||(string)image["rowId"]!=oldRowId)return;
            image["rowId"]=newRowId;
            if(image["fields"]?["SysRowID"]!=null)image["fields"]["SysRowID"]=newRowId;
        };
        moveRow(adoptedReceipt["snapshot"]);
        moveRow(adoptedReceipt["inverse"]?["restoreSnapshot"]);
        moveRow(adoptedReceipt["inverse"]?["restoreReceipt"]?["snapshot"]);
    }
};
// Copies of the app's entry receipts for Menus; each carries its administrator menu settings
// (menuSettings) so the activation review shows the values the switch will write.
Func<JObject,JArray> entryReceipts=app=>new JArray((app["entries"] as JObject??new JObject()).Properties().Select(p=>{
    var receiptCopy=p.Value.DeepClone();
    if(receiptCopy is JObject&&app["menuSettings"]?[p.Name] is JObject)
        receiptCopy["menuSettings"]=app["menuSettings"][p.Name].DeepClone();
    return receiptCopy;
}));
Func<JObject,JObject,JArray> candidateEntryReceipts=(app,version)=>{
    var receipts=entryReceipts(app);var previous=app["versions"]?[(string)app["active"]??""] as JObject;
    if(previous==null)return receipts;
    foreach(var declaration in (version["metadata"]?["menus"] as JArray??new JArray()).Where(m=>(string)m["entryContract"]=="inlay/entry/2")){
        string logical=(string)declaration["id"];if(receipts.Any(r=>(string)r["id"]==logical))continue;
        var legacy=(previous["bindings"] as JArray??new JArray()).FirstOrDefault(b=>(string)b["kind"]=="menu"
            &&(string)b["id"]==logical
            &&(string)b["company"]==company);
        var oldDeclaration=(previous["metadata"]?["menus"] as JArray??new JArray()).FirstOrDefault(m=>(string)m["id"]==logical);
        if(legacy==null||oldDeclaration==null)continue;
        var snapshot=readEntryMenu((string)legacy["installedMenu"]);var fields=snapshot["fields"];
        string oldRoute="metafx/#/view/"+(string)legacy["viewId"]
            +(String.IsNullOrEmpty((string)legacy["layer"])?"":"?layerNames="+Uri.EscapeDataString((string)legacy["layer"]));
        if(fields==null
            ||(string)fields["Comment"]!="Inlay menu "+(string)legacy["fingerprint"]
            ||(string)fields["WebResourceURL"]!=oldRoute
            ||(string)fields["OptionType"]!="K"
            ||(string)fields["DefaultFormType"]!="Url"
            ||(bool?)fields["RunOnClassic"]!=false
            ||!String.IsNullOrEmpty((string)fields["CustomizationKinetic"]))
            throw new Ice.BLException("Current authoritative legacy entry differs from its receipt.");
        if((string)declaration["parentMenu"]!=(string)oldDeclaration["parentMenu"])
            throw new Ice.BLException("Review the stable entry parent migration explicitly.");
        receipts.Add(new JObject{
            ["contract"]="inlay/entry/2",
            ["kind"]="stable-entry",
            ["id"]=logical,
            ["installedMenu"]=legacy["installedMenu"],
            ["company"]=company,
            ["identity"]=new JObject{["company"]=company,["appId"]=appId,["entryId"]=logical},
            ["snapshot"]=snapshot,
            ["provisional"]=true,
            ["implementation"]=new JObject{["target"]=legacy["viewId"],["fingerprint"]=legacy["fingerprint"]}
        });
    }
    return receipts;
};
Func<JObject,JObject,string,string,JObject> planEntry=(app,version,logical,activationId)=>{
    var declaration=(version["metadata"]?["menus"] as JArray??new JArray()).FirstOrDefault(m=>(string)m["id"]==logical);
    var entry=app["entries"]?[logical] as JObject;
    string ownerId=(string)app["appId"]??appId;
    if(entry!=null
        &&((string)entry["contract"]!="inlay/entry/2"
            ||(string)entry["identity"]?["company"]!=company
            ||(string)entry["identity"]?["appId"]!=ownerId
            ||(string)entry["identity"]?["entryId"]!=logical))
        throw new Ice.BLException("Stable entry ownership differs.");
    if(declaration==null){
        if(entry==null)throw new Ice.BLException("Selected logical entry is absent from this revision.");
        var removedBefore=readEntryMenu((string)entry["installedMenu"]);
        if(!sameEntry(removedBefore,entry["snapshot"]))
            throw new Ice.BLException("Removed logical entry changed before disable.");
        var removedAfter=(JObject)removedBefore.DeepClone();removedAfter["fields"]["Enabled"]=false;removedAfter["fields"]["DoNotDisplayInMenu"]=true;
        var retainedReceipt=(JObject)entry.DeepClone();
        retainedReceipt["activationId"]=activationId;
        retainedReceipt["snapshot"]=removedAfter.DeepClone();
        retainedReceipt["removedFromSelectedRevision"]=true;
        var removedPlan=new JObject{
            ["contract"]="inlay/entry-switch/1",["entryId"]=logical,["menuId"]=entry["installedMenu"],
            ["activationId"]=activationId,["before"]=removedBefore,["after"]=removedAfter,
            ["previousReceipt"]=entry.DeepClone(),["receipt"]=retainedReceipt
        };
        removedPlan["planHash"]=hash(utf8(json(removedPlan)));
        return removedPlan;
    }
    var bindings=version["bindings"] as JArray??new JArray();
    string targetKind=(string)declaration["target"]?["kind"],targetId=(string)declaration["target"]?["id"];
    var implementation=bindings.FirstOrDefault(b=>(string)b["kind"]==targetKind&&(string)b["id"]==targetId&&(string)b["company"]==company);
    if(implementation==null||!new[]{"native-app","layer"}.Contains(targetKind))throw new Ice.BLException("Stable entry needs a verified owned implementation.");
    string view=(string)implementation[targetKind=="native-app"?"installedView":"viewId"],layer=targetKind=="layer"?(string)implementation["installedLayer"]:"";
    string route="metafx/#/view/"+view+(String.IsNullOrEmpty(layer)?"":"?layerNames="+Uri.EscapeDataString(layer));
    var currentVersion=app["versions"]?[(string)app["active"]??""] as JObject;
    var currentLegacy=(currentVersion?["bindings"] as JArray??new JArray()).FirstOrDefault(b=>(string)b["kind"]=="menu"
        &&(string)b["id"]==logical
        &&(string)b["company"]==company);
    var legacy=currentLegacy??bindings.FirstOrDefault(b=>(string)b["kind"]=="menu"&&(string)b["id"]==logical&&(string)b["company"]==company);
    var legacyDeclaration=currentLegacy==null
        ?declaration
        :(currentVersion?["metadata"]?["menus"] as JArray??new JArray()).FirstOrDefault(m=>(string)m["id"]==logical);
    string menuId=(string)entry?["installedMenu"]??(string)legacy?["installedMenu"];
    if(String.IsNullOrEmpty(menuId))throw new Ice.BLException("Stage the selected owned menu before migrating its logical entry.");
    var before=readEntryMenu(menuId);var fields=before["fields"];
    // Fields the administrator changed in Menu Maintenance since Inlay last wrote the row.
    var adminChanged=new List<string>();
    if(entry!=null){
        if(!sameEntry(before,entry["snapshot"]))
            throw new Ice.BLException("Stable entry native settings changed. Review the drift before switching.");
        adminChanged=adminChanges(before,entry["snapshot"]);
    }
    else {
        string legacyRoute="metafx/#/view/"+(string)legacy["viewId"]
            +(String.IsNullOrEmpty((string)legacy["layer"])?"":"?layerNames="+Uri.EscapeDataString((string)legacy["layer"]));
        if((string)fields["Comment"]!="Inlay menu "+(string)legacy["fingerprint"]
            ||(string)fields["WebResourceURL"]!=legacyRoute
            ||(string)fields["OptionType"]!="K"
            ||(string)fields["DefaultFormType"]!="Url"
            ||(bool?)fields["RunOnClassic"]!=false
            ||!String.IsNullOrEmpty((string)fields["CustomizationKinetic"]))
            throw new Ice.BLException("Legacy menu does not match its selected ownership receipt.");
    }
    if(declaration["title"]?.Type!=JTokenType.String||String.IsNullOrWhiteSpace((string)declaration["title"]))
        throw new Ice.BLException("Stable entry requires a nonempty declared title.");
    // Administrator menu settings (Applications > Menu; menu.preview/menu.apply) live at
    // app level in menuSettings.<entryId>, so they survive new versions. Title and shown:
    // a setting overrides the package's declaration. Folder and order:
    // the package's parentMenu and order only place the item when it is first created
    // (menus.cs stage); afterwards an activation keeps the item's current ParentMenuID and
    // Sequence unless a setting overrides them, so a new version never moves or reorders an
    // installed item. Shown only narrows: a package that declares the entry disabled wins.
    // A field the administrator changed in Menu Maintenance wins over a stored setting and the
    // package, unless this plan is an Applications menu change that sets that field itself
    // (planMenuChange names them in menuChangeFields on its working copy).
    var explicitFields=(app["menuChangeFields"] as JArray??new JArray()).Select(f=>(string)f).ToList();
    var keptByAdmin=adminChanged.Where(f=>adminEntryFields[f]==null||!explicitFields.Contains(adminEntryFields[f])).ToList();
    var menuSetting=withoutSettings(app["menuSettings"]?[logical],keptByAdmin) as JObject;
    // An item this activation creates goes to the folder the administrator chose for it (Applications, "Where
    // should this appear?"; activationPlacement checked it). The folder becomes the entry's folder setting when the
    // switch is confirmed, so later versions keep it. Without a choice the item stays in the Inlay folder, where
    // menus.cs created it.
    string placedFolder=entry==null&&payload["menuPlacement"]?[logical]?.Type==JTokenType.String?(string)payload["menuPlacement"][logical]:null;
    if(placedFolder!=null){
        menuSetting=(menuSetting?.DeepClone() as JObject)??new JObject();
        menuSetting["parentMenu"]=placedFolder;
    }
    string effectiveTitle=keptByAdmin.Contains("MenuDesc")?(string)fields["MenuDesc"]
        :menuSetting?["title"]?.Type==JTokenType.String?(string)menuSetting["title"]:(string)declaration["title"];
    string effectiveParent=menuSetting?["parentMenu"]?.Type==JTokenType.String?(string)menuSetting["parentMenu"]:(string)fields["ParentMenuID"];
    int? effectiveOrder=menuSetting?["order"]?.Type==JTokenType.Integer?(int?)menuSetting["order"]:(int?)fields["Sequence"];
    bool effectiveEnabled=(bool)declaration["enabled"]&&(menuSetting?["shown"]?.Type==JTokenType.Boolean?(bool)menuSetting["shown"]:true);
    if(String.IsNullOrWhiteSpace(effectiveTitle))throw new Ice.BLException("Stable entry requires a nonempty title.");
    if(String.IsNullOrEmpty(effectiveParent))throw new Ice.BLException("Stable entry requires a parent menu.");
    // An administrator's folder can be disabled or deleted later. Check it read-only while
    // planning, so an activation stops at review, before any component is changed.
    if(menuSetting?["parentMenu"]?.Type==JTokenType.String){
        try{this.ThisLib.StableEntryNative(json(new JObject{["mode"]="folder",["menuId"]=menuId,["parentMenu"]=effectiveParent}));}
        catch(Ice.BLException){
            throw new Ice.BLException("The menu folder "+effectiveParent
                +" set in Applications is missing or disabled. Change the app's menu folder first.");
        }
    }
    // A setting's folder or order moves the same menu row; StableEntryNative checks a new
    // parent is an enabled folder of this company before writing.
    var after=(JObject)before.DeepClone();
    after["fields"]["MenuDesc"]=effectiveTitle;
    after["fields"]["WebResourceURL"]=route;
    after["fields"]["Enabled"]=effectiveEnabled;
    after["fields"]["DoNotDisplayInMenu"]=!effectiveEnabled;
    after["fields"]["ParentMenuID"]=effectiveParent;
    if(effectiveOrder!=null)after["fields"]["Sequence"]=effectiveOrder.Value;
    // A placed item takes the code of the folder it is placed in (it was created with the Inlay folder's), unless the
    // package names a usable access menu, whose code it already has. StableEntryNative checks the code against the
    // folder again before writing.
    if(placedFolder!=null&&effectiveParent==placedFolder&&(string)before["fields"]["ParentMenuID"]!=placedFolder
        &&appMenuCode((string)app["accessMenu"])==null){
        string placedCode=(string)parseObject(this.ThisLib.StableEntryNative(json(new JObject{["mode"]="folder",["menuId"]=menuId,["parentMenu"]=placedFolder})))["securityCode"];
        if(String.IsNullOrWhiteSpace(placedCode))throw new Ice.BLException("The menu folder "+placedFolder+" has no security code. Choose another folder.");
        after["fields"]["SecCode"]=placedCode;
    }
    var receipt=new JObject{["contract"]="inlay/entry/2",["kind"]="stable-entry",["id"]=logical,["installedMenu"]=menuId,["company"]=company,
        ["identity"]=new JObject{["company"]=company,["appId"]=ownerId,["entryId"]=logical},["activationId"]=activationId,["snapshot"]=after.DeepClone(),
        ["implementation"]=new JObject{["kind"]=targetKind,["id"]=targetId,["target"]=view,["layer"]=layer,["fingerprint"]=implementation["fingerprint"]},
        ["aliases"]=entry?["aliases"]?.DeepClone()??new JArray(),
            ["references"]=new JArray(new JObject{
                ["revision"]=(app["versions"] as JObject??new JObject()).Properties().FirstOrDefault(p=>
                    Object.ReferenceEquals(p.Value,version))?.Name
                    ??(string)version["revision"],
                ["installedView"]=view,
                ["installedLayer"]=layer
            })};
    var plan=new JObject{
        ["contract"]="inlay/entry-switch/1",["entryId"]=logical,["menuId"]=menuId,["activationId"]=activationId,
        ["before"]=before,["after"]=after,["previousReceipt"]=entry?.DeepClone(),["receipt"]=receipt
    };
    if(keptByAdmin.Count>0){
        // The review names what Menu Maintenance changed, and the switch drops the settings it overrode.
        plan["adminKept"]=new JArray(keptByAdmin);
        var storedSetting=app["menuSettings"]?[logical];
        var trimmedSetting=withoutSettings(storedSetting,keptByAdmin);
        if(storedSetting is JObject&&!JToken.DeepEquals(storedSetting,trimmedSetting))
            plan["menuSettings"]=new JObject{["entryId"]=logical,["before"]=storedSetting.DeepClone(),["after"]=trimmedSetting};
    }
    if(placedFolder!=null){
        var storedPlacement=app["menuSettings"]?[logical];
        var placedSetting=(withoutSettings(storedPlacement,keptByAdmin)?.DeepClone() as JObject)??new JObject();
        placedSetting["parentMenu"]=placedFolder;
        plan["menuSettings"]=new JObject{["entryId"]=logical,["before"]=storedPlacement?.DeepClone()??JValue.CreateNull(),["after"]=placedSetting};
    }
    plan["planHash"]=hash(utf8(json(plan)));return plan;
};
// The activation's placement: {entryId: folderId} for the menu items this activation creates. Only entries the
// version declares as stable entries (inlay/entry/2) and that have no item yet may be placed; an existing item is
// moved under Applications > Menu instead. Each folder must exist, be enabled and be a folder, this company's or
// a Kinetic system folder. Checked read-only, at review and again when the job rebuilds the plan, before any change.
Func<JObject,JObject,JObject> activationPlacement=(app,version)=>{
    var placementRequest=payload["menuPlacement"];var placementResult=new JObject();
    if(placementRequest==null||placementRequest.Type==JTokenType.Null)return placementResult;
    if(!(placementRequest is JObject))throw new Ice.BLException("Menu placement must name each new menu entry and its folder.");
    var placementEntries=(version["metadata"]?["menus"] as JArray??new JArray()).Where(m=>(string)m["entryContract"]=="inlay/entry/2")
        .Select(m=>(string)m["id"]).ToList();
    foreach(var placementEntry in ((JObject)placementRequest).Properties()){
        if(!placementEntries.Contains(placementEntry.Name))
            throw new Ice.BLException("This version has no menu entry "+placementEntry.Name+" to place.");
        if(app["entries"]?[placementEntry.Name] is JObject)
            throw new Ice.BLException("The menu item for "+placementEntry.Name+" already exists. Move it under Manage versions, Menu.");
        string placementFolder=placementEntry.Value.Type==JTokenType.String?(string)placementEntry.Value:null;
        if(!System.Text.RegularExpressions.Regex.IsMatch(placementFolder??"","^[A-Za-z][A-Za-z0-9_-]*\\z"))
            throw new Ice.BLException("Choose a folder for "+placementEntry.Name+": a Kinetic menu ID.");
        // Kinetic receives an item placed directly in the main menu but shows it neither in the menu tree nor in menu
        // search (Kinetic 2026.100, checked 2026-12-14), so users could not find it.
        if(placementFolder.Equals("MAINMENU",StringComparison.OrdinalIgnoreCase))
            throw new Ice.BLException("Kinetic does not show menu items placed directly in the Main Menu. Choose a folder for "+placementEntry.Name+".");
        try{this.ThisLib.StableEntryNative(json(new JObject{["mode"]="folder",["menuId"]="",["parentMenu"]=placementFolder}));}
        catch(Ice.BLException placementError){
            throw new Ice.BLException("The menu item for "+placementEntry.Name+" cannot go in "+placementFolder+": "+placementError.Message);
        }
        placementResult[placementEntry.Name]=placementFolder;
    }
    return placementResult;
};
// Stores one entry's menu settings; null or an empty object removes them.
Action<JObject,string,JToken> storeMenuSetting=(app,logical,settingValue)=>{
    if(settingValue is JObject&&((JObject)settingValue).Count>0){
        if(!(app["menuSettings"] is JObject))app["menuSettings"]=new JObject();
        app["menuSettings"][logical]=settingValue.DeepClone();
    }
    else if(app["menuSettings"] is JObject){
        ((JObject)app["menuSettings"]).Remove(logical);
        if(((JObject)app["menuSettings"]).Count==0)app.Remove("menuSettings");
    }
};
// Records a confirmed switch (commitEntry after readback, reconcileEntry when "applied").
// A plan from menu.apply or a restore carries menuSettings {entryId, before, after}; they
// are written here and only here, so a refused or unconfirmed switch never changes them.
// The inverse keeps the settings in force before this switch, so restoreEntry returns both.
Action<JObject,JObject,JObject> finishEntry=(app,plan,observed)=>{
    string finishedEntry=(string)plan["entryId"];
    var receipt=(JObject)plan["receipt"].DeepClone();receipt["snapshot"]=observed;
    if((bool?)plan["restoring"]!=true)
        receipt["inverse"]=new JObject{
            ["activationId"]=plan["activationId"],
            ["restoreSnapshot"]=plan["before"].DeepClone(),
            ["restoreReceipt"]=withoutInverse(plan["previousReceipt"]),
            ["restoreMenuSettings"]=app["menuSettings"]?[finishedEntry]?.DeepClone()??JValue.CreateNull()
        };
    if(plan["menuSettings"] is JObject)storeMenuSetting(app,finishedEntry,plan["menuSettings"]["after"]);
    if(app["entries"]==null)app["entries"]=new JObject();
    if((bool?)plan["removeReceipt"]==true)((JObject)app["entries"]).Remove(finishedEntry);
    else app["entries"][finishedEntry]=receipt;
};
Func<JObject,JObject> reconcileEntry=null;
Action<JObject,JObject> commitEntry=(app,plan)=>{
    var body=(JObject)plan.DeepClone();string expected=(string)body["planHash"];body.Remove("planHash");
    if(hash(utf8(json(body)))!=expected)throw new Ice.BLException("Stable entry plan changed.");
    if(app["entryTransition"]!=null)throw new Ice.BLException("Reconcile the original stable entry transition before continuing.");
    app["entryTransition"]=plan.DeepClone();payload["expectedHash"]=registryHash;saveRegistry();
    try{this.ThisLib.StableEntryNative(json(new JObject{["mode"]="apply",["menuId"]=plan["menuId"],["before"]=plan["before"],["after"]=plan["after"]}));}
    catch(Exception){
        // Any failure of the native call (a business refusal, an update conflict, an exception
        // wrapped by the Function call, a lost reply): reconcile at once, read-only, from the
        // observed row, so no pending transition is left to block opening the app. It never
        // replays the write. entryCommitRefused makes that save record the change as failed;
        // entryCommitSettled says the outcome is known (not applied), so the error is not
        // uncertain. Drift, or a reconciliation that fails, keeps the transition for Reconcile.
        entryCommitRefused=true;string settled=null;
        try{settled=(string)reconcileEntry(app)["status"];}catch(Exception){}
        // The write did land (the reply was lost or the error came after it): a success.
        if(settled=="applied"){entryCommitRefused=false;payload["expectedHash"]=registryHash;saveRegistry();return;}
        if(settled=="not-applied")entryCommitSettled=true;
        throw;
    }
    var observed=readEntryMenu((string)plan["menuId"]);
    if((string)observed["rowId"]!=(string)plan["after"]?["rowId"]
        ||!JToken.DeepEquals(observed["fields"],plan["after"]?["fields"]))
        throw new Ice.BLException("Stable entry switch is unconfirmed; reconcile its original activation identity.");
    finishEntry(app,plan,observed);app.Remove("entryTransition");payload["expectedHash"]=registryHash;saveRegistry();
};
reconcileEntry=app=>{
    var plan=app["entryTransition"] as JObject;if(plan==null)return new JObject{["status"]="no-transition"};
    var observed=readEntryMenu((string)plan["menuId"]);string status="drift";
    if(JToken.DeepEquals(observed["fields"],plan["after"]?["fields"])
        &&(string)observed["rowId"]==(string)plan["after"]?["rowId"]){
        finishEntry(app,plan,observed);
        status="applied";
    }
    else if(JToken.DeepEquals(observed["fields"],plan["before"]?["fields"])&&(string)observed["rowId"]==(string)plan["before"]?["rowId"])status="not-applied";
    // A reconciled unchanged row permits a new reviewed attempt; it never
    // replays the original mutation. Drift retains the whole recovery envelope.
    // entryReconciled tells Execute's lastChange stamp the outcome (entry.reconcile).
    entryReconciled=new JObject{["status"]=status,["menu"]=plan["menuSettings"] is JObject};
    if(status!="drift"){app.Remove("entryTransition");payload["expectedHash"]=registryHash;saveRegistry();}
    return new JObject{["status"]=status,["activationId"]=plan["activationId"],["entryId"]=plan["entryId"],["native"]=observed};
};

Action<JObject,string,string> restoreEntry=(app,logical,activationId)=>{
    var receipt=app["entries"]?[logical] as JObject;
    if(receipt==null||(string)receipt["activationId"]!=activationId||(string)receipt["inverse"]?["activationId"]!=activationId)
        throw new Ice.BLException("Entry inverse was superseded or is unavailable.");
    var before=readEntryMenu((string)receipt["installedMenu"]);
    if(!sameEntry(before,receipt["snapshot"]))
        throw new Ice.BLException("Native entry changed after this activation. Inverse refused.");
    var old=receipt["inverse"]?["restoreReceipt"] as JObject;
    var after=(JObject)before.DeepClone();after["fields"]=receipt["inverse"]["restoreSnapshot"]["fields"].DeepClone();
    // A rollback undoes Inlay's own change only: fields changed in Menu Maintenance since stay, and so
    // does the current security code (a switch never changes it; StableEntryNative refuses that).
    var restoreKept=adminChanges(before,receipt["snapshot"]);
    foreach(var keptField in restoreKept.Concat(new[]{"SecCode"}))after["fields"][keptField]=before["fields"][keptField]?.DeepClone();
    var plan=new JObject{
        ["contract"]="inlay/entry-switch/1",
        ["entryId"]=logical,
        ["menuId"]=receipt["installedMenu"],
        ["activationId"]=activationId,
        ["before"]=before,
        ["after"]=after,
        ["previousReceipt"]=receipt.DeepClone(),
        ["receipt"]=old?.DeepClone()??receipt.DeepClone(),
        ["removeReceipt"]=old==null,
        ["restoring"]=true
    };
    // A receipt whose inverse carries restoreMenuSettings keeps the menu settings that were in force
    // before the change; the restore returns them with the native row. Receipts without it leave
    // settings alone.
    if(receipt["inverse"]["restoreMenuSettings"]!=null)
        plan["menuSettings"]=new JObject{
            ["entryId"]=logical,
            ["before"]=app["menuSettings"]?[logical]?.DeepClone()??JValue.CreateNull(),
            ["after"]=withoutSettings(receipt["inverse"]["restoreMenuSettings"],restoreKept)??JValue.CreateNull()
        };
    plan["planHash"]=hash(utf8(json(plan)));commitEntry(app,plan);
};

// menu.preview and menu.apply: validate a settings change for one stable entry and plan it
// with the same planEntry an activation uses, on a copy of the app that holds the proposed
// settings. A field absent from the change keeps its stored setting; null clears it back to
// the package value. The entry must exist, belong to the enabled app's active version, and
// match its receipt (planEntry's drift check). Nothing is written here.
Func<JObject,string,JToken,string,JObject> planMenuChange=(app,logical,menuChange,activationId)=>{
    var changeFields=menuChange as JObject;if(changeFields==null)throw new Ice.BLException("Menu settings must be an object.");
    foreach(var changeField in changeFields.Properties())
        if(!new[]{"title","parentMenu","order","shown"}.Contains(changeField.Name))
            throw new Ice.BLException("Unknown menu setting "+changeField.Name+". Use title, parentMenu, order or shown.");
    if(!(app["entries"]?[logical??""] is JObject))
        throw new Ice.BLException("This app has no menu entry "+logical+". Activate a version that declares it first.");
    var proposedApp=(JObject)app.DeepClone();
    var activeCopy=proposedApp["versions"]?[(string)app["active"]??""] as JObject;
    if(activeCopy==null||(bool?)app["enabled"]!=true)throw new Ice.BLException("Enable the app (activate a version) before changing its menu.");
    var packageMenu=(activeCopy["metadata"]?["menus"] as JArray??new JArray()).FirstOrDefault(m=>
        (string)m["id"]==logical&&(string)m["entryContract"]=="inlay/entry/2");
    if(packageMenu==null)throw new Ice.BLException("The active version no longer declares menu entry "+logical+".");
    var storedSettings=(proposedApp["menuSettings"]?[logical] as JObject)?.DeepClone() as JObject??new JObject();
    foreach(var changeField in changeFields.Properties()){
        var proposedValue=changeField.Value;
        if(proposedValue.Type==JTokenType.Null){storedSettings.Remove(changeField.Name);continue;}
        if(changeField.Name=="title"){
            if(proposedValue.Type!=JTokenType.String||String.IsNullOrWhiteSpace((string)proposedValue))
                throw new Ice.BLException("Menu title cannot be empty.");
            storedSettings["title"]=((string)proposedValue).Trim();
        }
        else if(changeField.Name=="parentMenu"){
            if(proposedValue.Type!=JTokenType.String
                ||!System.Text.RegularExpressions.Regex.IsMatch((string)proposedValue,"^[A-Za-z][A-Za-z0-9_-]*\\z"))
                throw new Ice.BLException("Parent folder must be a Kinetic menu ID: a letter, then letters, digits, _ or -.");
            storedSettings["parentMenu"]=(string)proposedValue;
        }
        // Order is the native Sequence column, an Int32; negative values are refused like package orders.
        else if(changeField.Name=="order"){
            if(proposedValue.Type!=JTokenType.Integer||(long)proposedValue<0||(long)proposedValue>int.MaxValue)
                throw new Ice.BLException("Menu order must be a whole number from 0 to 2147483647.");
            storedSettings["order"]=(int)(long)proposedValue;
        }
        else {
            if(proposedValue.Type!=JTokenType.Boolean)throw new Ice.BLException("Show in menu must be true or false.");
            storedSettings["shown"]=(bool)proposedValue;
        }
    }
    // Plan on a copy. Folder and order cleared back to the package (null in this change) move
    // the item to the package's place once; afterwards nothing is stored, and activations keep
    // the item where it is (planEntry).
    var planningSettings=(JObject)storedSettings.DeepClone();
    foreach(string placeField in new[]{"parentMenu","order"})
        if(changeFields[placeField]?.Type==JTokenType.Null&&packageMenu[placeField]!=null)
            planningSettings[placeField]=packageMenu[placeField].DeepClone();
    storeMenuSetting(proposedApp,logical,planningSettings);
    // The fields this change sets win over Menu Maintenance changes (planEntry); this marker
    // lives only on the working copy.
    proposedApp["menuChangeFields"]=new JArray(changeFields.Properties().Select(p=>p.Name));
    // A proposed folder is checked read-only now, at preview and again at apply, before any
    // registry write: it must exist in this company, be an enabled folder, not the item. The
    // native refusal names the reason. (planEntry checks any settings folder again.)
    if(planningSettings["parentMenu"]?.Type==JTokenType.String)
        this.ThisLib.StableEntryNative(json(new JObject{
            ["mode"]="folder",
            ["menuId"]=app["entries"][logical]["installedMenu"],
            ["parentMenu"]=planningSettings["parentMenu"]
        }));
    var menuPlan=planEntry(proposedApp,activeCopy,logical,activationId);
    // Stored settings the administrator has since overridden in Menu Maintenance are dropped.
    var keptFromMaintenance=(menuPlan["adminKept"] as JArray??new JArray()).Select(f=>(string)f).ToList();
    storedSettings=withoutSettings(storedSettings,keptFromMaintenance) as JObject??new JObject();
    // The settings travel in the plan and are stored only when the switch is confirmed.
    var settingsBefore=app["menuSettings"]?[logical]?.DeepClone()??JValue.CreateNull();
    menuPlan.Remove("planHash");
    menuPlan["menuSettings"]=new JObject{
        ["entryId"]=logical,
        ["before"]=settingsBefore,
        ["after"]=storedSettings.Count==0?(JToken)JValue.CreateNull():storedSettings.DeepClone()
    };
    menuPlan["planHash"]=hash(utf8(json(menuPlan)));
    Func<JToken,JObject> menuView=image=>new JObject{
        ["title"]=image?["fields"]?["MenuDesc"]?.DeepClone(),
        ["parentMenu"]=image?["fields"]?["ParentMenuID"]?.DeepClone(),
        ["order"]=image?["fields"]?["Sequence"]?.DeepClone(),
        ["shown"]=(bool?)image?["fields"]?["Enabled"]==true&&(bool?)image?["fields"]?["DoNotDisplayInMenu"]!=true
    };
    bool nativeChange=!JToken.DeepEquals(menuPlan["before"]?["fields"],menuPlan["after"]?["fields"]);
    bool settingsChange=!JToken.DeepEquals(settingsBefore.Type==JTokenType.Null?new JObject():settingsBefore,storedSettings);
    return new JObject{
        ["entryId"]=logical,["plan"]=menuPlan,["planHash"]=menuPlan["planHash"],["before"]=menuView(menuPlan["before"]),
        ["after"]=menuView(menuPlan["after"]),
        ["settings"]=storedSettings,
        ["package"]=new JObject{
            ["title"]=packageMenu["title"]?.DeepClone(),
            ["parentMenu"]=packageMenu["parentMenu"]?.DeepClone(),
            ["order"]=packageMenu["order"]?.DeepClone(),
            ["shown"]=packageMenu["enabled"]?.DeepClone()
        },
        ["nativeChange"]=nativeChange,["changed"]=nativeChange||settingsChange};
};
// The catalog's per-app menu entries for Applications: the receipt's last observed native
// row (no native read), the active package's declaration and the stored settings.
Func<JObject,JArray> catalogMenus=app=>{
    var activeMenus=app["versions"]?[(string)app["active"]??""]?["metadata"]?["menus"] as JArray??new JArray();
    return new JArray((app["entries"] as JObject??new JObject()).Properties().Where(entryProperty=>entryProperty.Value is JObject).Select(entryProperty=>{
        var rowFields=entryProperty.Value["snapshot"]?["fields"];
        var declaredMenu=activeMenus.FirstOrDefault(m=>(string)m["id"]==entryProperty.Name
            &&(string)m["entryContract"]=="inlay/entry/2");
        return new JObject{
            ["entryId"]=entryProperty.Name,
            ["installedMenu"]=entryProperty.Value["installedMenu"]?.DeepClone(),
            ["title"]=rowFields?["MenuDesc"]?.DeepClone(),
            ["parentMenu"]=rowFields?["ParentMenuID"]?.DeepClone(),
            ["order"]=rowFields?["Sequence"]?.DeepClone(),
            ["shown"]=(bool?)rowFields?["Enabled"]==true&&(bool?)rowFields?["DoNotDisplayInMenu"]!=true,["declared"]=declaredMenu!=null,
            ["package"]=declaredMenu==null
                ?null
                :new JObject{
                    ["title"]=declaredMenu["title"]?.DeepClone(),
                    ["parentMenu"]=declaredMenu["parentMenu"]?.DeepClone(),
                    ["order"]=declaredMenu["order"]?.DeepClone(),
                    ["shown"]=declaredMenu["enabled"]?.DeepClone()
                },
            ["settings"]=(app["menuSettings"]?[entryProperty.Name] as JObject)?.DeepClone()??new JObject()};
    }));
};

Action<JObject,string> disableEntries=(app,operationId)=>{
    foreach(var property in (app["entries"] as JObject??new JObject()).Properties().ToList()){
        var receipt=(JObject)property.Value;var before=readEntryMenu((string)receipt["installedMenu"]);
        if((bool?)before["present"]==false)continue;
        if(!sameEntry(before,receipt["snapshot"]))
            throw new Ice.BLException("Stable entry changed before disable.");
        if((bool?)before["fields"]?["Enabled"]==false&&(bool?)before["fields"]?["DoNotDisplayInMenu"]==true)continue;
        var after=(JObject)before.DeepClone();after["fields"]["Enabled"]=false;after["fields"]["DoNotDisplayInMenu"]=true;
        var plan=new JObject{
            ["contract"]="inlay/entry-switch/1",["entryId"]=property.Name,["menuId"]=receipt["installedMenu"],
            ["activationId"]=operationId,["before"]=before,["after"]=after,["previousReceipt"]=receipt.DeepClone(),
            ["receipt"]=receipt.DeepClone()
        };
        plan["receipt"]["activationId"]=operationId;
        plan["planHash"]=hash(utf8(json(plan)));
        commitEntry(app,plan);
    }
};
