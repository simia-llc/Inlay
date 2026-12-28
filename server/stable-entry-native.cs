// Private transactional menu adapter. Execute constructs the plan from owned
// registry receipts; this function never adopts an arbitrary client menu.
oResponse="";
if(Session.User==null||Session.User.UserDisabled||!Session.SecurityManager)throw new Ice.BLException("Security administrator access is required.");
var request=JObject.Parse(iRequest);string mode=(string)request["mode"],menuId=(string)request["menuId"];
// "folder" is read-only: it checks that parentMenu could hold menuId (Applications > Menu
// preview and apply call it before any registry write, so a bad folder never starts a switch).
// An activation's placement checks a folder before the item exists and names no menu ID of its own.
if(mode=="folder"&&menuId==null)menuId="";
if(!new[]{"read","apply","delete","repair","folder"}.Contains(mode)
    ||mode!="folder"&&!System.Text.RegularExpressions.Regex.IsMatch(menuId??"","^[A-Za-z0-9_-]+\\z")
    ||mode=="folder"&&menuId!=""&&!System.Text.RegularExpressions.Regex.IsMatch(menuId,"^[A-Za-z0-9_-]+\\z"))
    throw new Ice.BLException("Invalid stable entry operation.");
Func<Ice.Tablesets.MenuRow,JObject> fields=row=>{
    var value=JObject.Parse(Newtonsoft.Json.JsonConvert.SerializeObject(row));
    value.Remove("SysRevID");
    value.Remove("RowMod");
    return value;
};
this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
    // A parent must be this company's folder or a Kinetic system folder (Company "", shared by every company,
    // such as MAINMENU and the module folders), be a folder (OptionType S), be enabled, and not be the item itself.
    // Answers the folder's security code.
    Func<string,string> requireFolder=parentId=>{
        if(!System.Text.RegularExpressions.Regex.IsMatch(parentId??"","^[A-Za-z][A-Za-z0-9_-]*\\z")||parentId==menuId)
            throw new Ice.BLException("Invalid stable entry parent folder.");
        Ice.Tablesets.MenuTableset parentSet=null;try{parentSet=svc.GetByID(Session.CompanyID,parentId);}catch(Ice.Common.RecordNotFoundException){}
        var parentRow=parentSet==null?null:parentSet.Menu.FirstOrDefault();
        if(parentRow==null||(parentRow.Company!=Session.CompanyID&&parentRow.Company!="")||parentRow.MenuID!=parentId)
            throw new Ice.BLException("Folder "+parentId+" does not exist in this company. Nothing changed.");
        if(parentRow.OptionType!="S")throw new Ice.BLException(parentId+" is not a menu folder. Nothing changed.");
        if(!parentRow.Enabled)throw new Ice.BLException("Folder "+parentId+" is disabled. Nothing changed.");
        // All apps holds each app's administrator shortcut, and access counts no item in it (AppAccess): an app whose
        // items were all there would be open to everyone signed in.
        if(parentId.Equals("INLAYALL",StringComparison.OrdinalIgnoreCase))
            throw new Ice.BLException("All apps (INLAYALL) holds only each app's shortcut for administrators, and an item there does not decide who may use the app. Choose another folder. Nothing changed.");
        return parentRow.SecCode;
    };
    if(mode=="folder"){oResponse=new JObject{["status"]="folder",["securityCode"]=requireFolder((string)request["parentMenu"])}.ToString(Newtonsoft.Json.Formatting.None);return;}
    Ice.Tablesets.MenuTableset ds=null;try{ds=svc.GetByID(Session.CompanyID,menuId);}catch(Ice.Common.RecordNotFoundException){}
    if(ds==null||ds.Menu.Count==0){
        if(mode=="read"||mode=="delete"){oResponse="{\"present\":false}";return;}
        if(mode=="repair"){
            var snapshot=request["snapshot"] as JObject;var saved=snapshot?["fields"] as JObject;Guid rowId;
            if(saved==null
                ||!Guid.TryParse((string)snapshot["rowId"],out rowId)
                ||(string)saved["Company"]!=Session.CompanyID
                ||(string)saved["MenuID"]!=menuId
                ||(string)saved["SysRowID"]!=rowId.ToString()
                ||(string)saved["OptionType"]!="K"
                ||String.IsNullOrEmpty((string)saved["SecCode"]))
                throw new Ice.BLException("Exact owned stable entry snapshot is required for repair.");
            requireFolder((string)saved["ParentMenuID"]);
            ds=new Ice.Tablesets.MenuTableset();svc.GetNewMenu(ref ds,Session.CompanyID);
            var restored=saved.ToObject<Ice.Tablesets.MenuRow>();
            // Kinetic assigns a new SysRowID on add even when the row carries the saved one (2024.2, 2025.2 and 2026.100).
            // The row read back here is the one this call created, so its row ID is returned for the caller
            // to record (menus.cs); any later change of row ID is still drift.
            restored.SysRowID=rowId;
            restored.SysRevID=0;
            restored.RowMod="A";
            ds.Menu.Clear();
            ds.Menu.Add(restored);
            svc.Update(ref ds);
            Ice.Tablesets.MenuTableset created=null;try{created=svc.GetByID(Session.CompanyID,menuId);}catch(Ice.Common.RecordNotFoundException){}
            var createdRow=created?.Menu.SingleOrDefault();
            if(createdRow==null||createdRow.Company!=Session.CompanyID||createdRow.MenuID!=menuId)
                throw new Ice.BLException("Stable entry repair was not confirmed.");
            oResponse=new JObject{
                ["status"]="recreated",
                ["rowId"]=createdRow.SysRowID.ToString(),
                ["revision"]=createdRow.SysRevID.ToString(System.Globalization.CultureInfo.InvariantCulture),
                ["fields"]=fields(createdRow)
            }.ToString(Newtonsoft.Json.Formatting.None);
            return;
        }
        throw new Ice.BLException("Stable entry menu is missing.");
    }
    var row=ds.Menu.Single();
    if(row.Company!=Session.CompanyID||row.MenuID!=menuId)throw new Ice.BLException("Native menu identity differs.");
    var actual=fields(row);
    if(mode=="repair"){
        if((string)request["snapshot"]?["rowId"]!=row.SysRowID.ToString()
            ||!JToken.DeepEquals(request["snapshot"]?["fields"],actual))
            throw new Ice.BLException("Existing stable entry differs. Repair refused.");
        oResponse="{\"status\":\"already-present\"}";
        return;
    }
    if(mode=="read"){
        oResponse=new JObject{
            ["rowId"]=row.SysRowID.ToString(),
            ["revision"]=row.SysRevID.ToString(System.Globalization.CultureInfo.InvariantCulture),
            ["fields"]=actual
        }.ToString(Newtonsoft.Json.Formatting.None);
        return;
    }
    var before=request["before"] as JObject;var after=request["after"] as JObject;
    if(mode=="delete"){
        if(before==null
            ||(string)before["rowId"]!=row.SysRowID.ToString()
            ||(string)before["revision"]!=row.SysRevID.ToString(System.Globalization.CultureInfo.InvariantCulture)
            ||!JToken.DeepEquals(before["fields"],actual))
            throw new Ice.BLException("Stable entry deletion before-image changed.");
        if(row.Enabled)throw new Ice.BLException("Disable the selected stable entry before deletion.");
        row.RowMod="D";svc.Update(ref ds);oResponse="{\"status\":\"delete-returned-readback-required\"}";return;
    }
    if(before==null
        ||after==null
        ||(string)before["rowId"]!=row.SysRowID.ToString()
        ||!(before["fields"] is JObject)
        ||!(after["fields"] is JObject)
        ||(string)after["rowId"]!=row.SysRowID.ToString())
        throw new Ice.BLException("Exact stable entry before-image is required.");
    var proposed=(JObject)after["fields"].DeepClone();var preserved=(JObject)proposed.DeepClone();
    // Caption, route, visibility, folder and order may change (activations and the
    // administrator's Applications > Menu settings). Identity, security, comment and type may not.
    foreach(string field in new[]{"MenuDesc","WebResourceURL","Enabled","DoNotDisplayInMenu","ParentMenuID","Sequence"})
        preserved[field]=before["fields"][field].DeepClone();
    // One security change is allowed: an item placed at activation moves into a folder and takes that folder's code,
    // read live below, so whoever may open the folder may open the item. Any other code is refused.
    bool takesFolderCode=!JToken.DeepEquals(proposed["SecCode"],before["fields"]["SecCode"]);
    if(takesFolderCode)preserved["SecCode"]=before["fields"]["SecCode"].DeepClone();
    if(!JToken.DeepEquals(preserved,before["fields"]))
        throw new Ice.BLException("Stable entry switch cannot change ownership, row identity, security or other native settings.");
    if(JToken.DeepEquals(actual,proposed)){oResponse="{\"status\":\"already-applied\"}";return;}
    if(!JToken.DeepEquals(actual,before["fields"])
        ||(string)before["revision"]!=row.SysRevID.ToString(System.Globalization.CultureInfo.InvariantCulture))
        throw new Ice.BLException("Stable entry changed after preview. Nothing overwritten.");
    if(proposed["MenuDesc"]?.Type!=JTokenType.String||String.IsNullOrWhiteSpace((string)proposed["MenuDesc"]))
        throw new Ice.BLException("Stable entry requires a nonempty declared title.");
    if(proposed["Enabled"]?.Type!=JTokenType.Boolean
        ||proposed["DoNotDisplayInMenu"]?.Type!=JTokenType.Boolean
        ||!System.Text.RegularExpressions.Regex.IsMatch(
            (string)proposed["WebResourceURL"]??"",
            "^metafx/#/view/(Ice|Erp)\\.(UI|UIDbd)\\.[A-Za-z0-9_.-]+(?:\\?layerNames=[A-Za-z0-9_.%,-]+)?\\z"
        ))
        throw new Ice.BLException("Invalid stable entry destination.");
    // Sequence is the native Int32 column; negative values are refused like package orders.
    if(proposed["Sequence"]?.Type!=JTokenType.Integer||(long)proposed["Sequence"]<0||(long)proposed["Sequence"]>int.MaxValue)
        throw new Ice.BLException("Stable entry order must be a whole number from 0 to 2147483647.");
    string proposedParent=(string)proposed["ParentMenuID"];
    // A move is checked again here, read before writing (the planner checked it at preview).
    if(proposedParent!=row.ParentMenuID){
        string folderCode=requireFolder(proposedParent);
        if(takesFolderCode&&(String.IsNullOrWhiteSpace(folderCode)||(string)proposed["SecCode"]!=folderCode))
            throw new Ice.BLException("Stable entry switch cannot change ownership, row identity, security or other native settings.");
    }else if(takesFolderCode)throw new Ice.BLException("Stable entry switch cannot change ownership, row identity, security or other native settings.");
    var original=JObject.FromObject(row).ToObject<Ice.Tablesets.MenuRow>();original.RowMod="";ds.Menu.Add(original);
    row.MenuDesc=(string)proposed["MenuDesc"];
    row.WebResourceURL=(string)proposed["WebResourceURL"];
    row.Enabled=(bool)proposed["Enabled"];
    row.DoNotDisplayInMenu=(bool)proposed["DoNotDisplayInMenu"];
    row.ParentMenuID=proposedParent;
    if(takesFolderCode)row.SecCode=(string)proposed["SecCode"];
    row.Sequence=(int)(long)proposed["Sequence"];
    row.RowMod="U";
    svc.Update(ref ds);
    oResponse="{\"status\":\"write-returned-readback-required\"}";
});
