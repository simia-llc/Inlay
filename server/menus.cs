oSuccess=false;oBindings="";oMessage="";
// The stable entries this call re-created under a new row ID, noted as soon as each is read back. A refusal later
// in the call still answers them (adoptedRow), so execute.cs records their new row IDs before it reports the error.
var recreatedEntries=new JArray();
try{
 // verify expects the package's enabled intent (the active, enabled version);
 // verify-disabled expects every owned menu disabled (any other version).
 // plan-disable reviews what disable would do to a version being switched away from, without writing.
 if(!new[]{"plan","plan-disable","stage","verify","verify-disabled","finalize","disable","delete"}.Contains(iMode))throw new Ice.BLException("Invalid menu operation.");
 bool verifying=iMode=="verify"||iMode=="verify-disabled";
 //#include app-access.cs
 var packageContext=UsePackageContext(iContext);
 var manifest=JObject.Parse(packageContext.Manifest);
 var declarations=manifest["inlay"]?["menus"] as JArray??new JArray();
 if(manifest["inlay"]?["menus"]!=null&&!(manifest["inlay"]["menus"] is JArray))
     throw new Ice.BLException("Invalid menu declarations.");
 var owned=JArray.Parse(iOwned??"[]");
 var dependencies=JArray.Parse(iDependencies??"[]");
 var bindings=new JArray();
 var ids=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
 if(declarations.Count>0&&!verifying){
     var u=Session.User;
     if(u==null||u.UserDisabled||!Session.SecurityManager)
         throw new Ice.BLException("Security administrator access is required to manage menus.");
 }
 Func<string,string> hash=text=>{
     using(var sha=System.Security.Cryptography.SHA256.Create())
         return BitConverter.ToString(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(text))).Replace("-","").ToLowerInvariant();
 };
 // Menu fields an administrator may change in Menu Maintenance: security code, folder,
 // order and title. Inlay keeps them as found and compares only the rest (stable-entries.cs
 // uses the same list). The access menu's current code is the app's only security source:
 // it is read when Inlay creates a row, and never compared with existing rows.
 var adminMenuFields=new[]{"SecCode","ParentMenuID","Sequence","MenuDesc"};
 // SysRowID is compared on its own (the receipt's rowId), so a row Inlay re-created under a new row ID
 // can be told apart from any other change.
 Func<JToken,JObject> menuIdentity=menuFields=>{
     var identityFields=(menuFields as JObject)?.DeepClone() as JObject??new JObject();
     foreach(var adminField in adminMenuFields)identityFields.Remove(adminField);
     identityFields.Remove("SysRowID");
     return identityFields;
 };
 // The security code a new item gets: the access menu's when the package names a usable one, else the code of the
 // folder it is created in (for the Inlay folder, administrators only). Not named access*: app-access.cs reserves those
 // names, and the Epicor EF6 compilers reject a reuse (CS0136).
 Func<string,string> menuAccessCode=folderId=>{
     string code=appMenuCode(iMenu);
     if(code!=null)return code;
     this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
         try{code=svc.GetByID(Session.CompanyID,folderId).Menu.FirstOrDefault()?.SecCode;}catch(Ice.Common.RecordNotFoundException){}
     });
     if(string.IsNullOrWhiteSpace(code))throw new Ice.BLException("The menu folder "+folderId+" has no security code. Give it one, then retry.");
     return code;
 };
 // A folder Inlay may create an item in: this company's or a Kinetic system folder (Company ""), a folder, and enabled.
 Func<string,bool> usableFolder=folderId=>{
     Ice.Tablesets.MenuRow folderRow=null;
     this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
         try{folderRow=svc.GetByID(Session.CompanyID,folderId).Menu.FirstOrDefault();}catch(Ice.Common.RecordNotFoundException){}
     });
     // All apps (INLAYALL) holds administrators' shortcuts only and counts for no one's access: never an item's folder,
     // so an item last there is re-created in the Inlay folder.
     return folderRow!=null&&(folderRow.Company==Session.CompanyID||folderRow.Company=="")&&folderRow.MenuID==folderId&&folderRow.OptionType=="S"&&folderRow.Enabled
         &&!String.Equals(folderId,"INLAYALL",StringComparison.OrdinalIgnoreCase);
 };
 // A new item starts in the Inlay folder, which only security managers can open, whatever folder the package
 // suggests: nobody else sees an app until an administrator places it. The activation's placement (Applications,
 // "Where should this appear?") or a later menu setting then moves the item (stable-entries.cs planEntry).
 const string adminFolder="INLAYMN";
 foreach(var item in declarations){
  string logical=(string)item["id"],title=(string)item["title"],parent=(string)item["parentMenu"],
      kind=(string)item["target"]?["kind"],targetId=(string)item["target"]?["id"];
  if(!System.Text.RegularExpressions.Regex.IsMatch(logical??"","^[A-Za-z][A-Za-z0-9_-]*\\z")
      ||!ids.Add(logical)
      ||string.IsNullOrWhiteSpace(title)
      ||!System.Text.RegularExpressions.Regex.IsMatch(parent??"","^[A-Za-z][A-Za-z0-9_-]*\\z")
      ||item["enabled"]?.Type!=JTokenType.Boolean
      ||item["order"]?.Type!=JTokenType.Integer
      ||(int)item["order"]<0
      ||(int)item["order"]>2147483647
      ||!new[]{"native-app","layer"}.Contains(kind))
      throw new Ice.BLException("Invalid menu declaration.");
  if(item["entryContract"]!=null&&(string)item["entryContract"]!="inlay/entry/2")throw new Ice.BLException("Unsupported logical entry contract.");
  var dependency=dependencies.FirstOrDefault(b=>(string)b["kind"]==kind
      &&(string)b["id"]==targetId
      &&(string)b["company"]==Session.CompanyID);
  if(dependency==null)throw new Ice.BLException("Menu target must be a verified owned dashboard or layer.");
  string view=(string)dependency[kind=="layer"?"viewId":"installedView"],layer=kind=="layer"?(string)dependency["installedLayer"]:"";
  if(!System.Text.RegularExpressions.Regex.IsMatch(view??"","^(Ice|Erp)\\.(UI|UIDbd)\\.[A-Za-z0-9_.-]+\\z")
      ||kind=="layer"&&!System.Text.RegularExpressions.Regex.IsMatch(layer??"","^InlayL[a-f0-9]{24}\\z"))
      throw new Ice.BLException("Invalid menu target binding.");
  string targetUrl="metafx/#/view/"+view+(layer.Length>0?"?layerNames="+Uri.EscapeDataString(layer):"");
  var stable=owned.FirstOrDefault(b=>(string)b["contract"]=="inlay/entry/2"
      &&(string)b["identity"]?["company"]==Session.CompanyID
      &&(string)b["identity"]?["appId"]==(string)manifest["appId"]
      &&(string)b["identity"]?["entryId"]==logical);
  if(stable!=null){
   bool stablePresent=false;JObject observedStable=null;
   // A row ID other than the receipt's is accepted only for the row this call re-created (recreatedRowId, read
   // back by StableEntryNative), or, in a Repair the administrator reviewed, for a row that matches the receipt
   // in everything else (execute.cs marks those receipts adoptRecreated). Either way the binding carries
   // adoptedRow, and execute.cs records the new row ID on the receipt. Any other row ID change is drift.
   string recreatedRowId=null,adoptedRowId=null;
   bool adoptRecreated=(bool?)stable["adoptRecreated"]==true;
   // Only the row's identity is compared; the administrator's code, folder, order and title are kept.
   Action verifyStable=()=>this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
       Ice.Tablesets.MenuTableset found=null;
       try{
           found=svc.GetByID(Session.CompanyID,(string)stable["installedMenu"]);
       }catch(Ice.Common.RecordNotFoundException){}
       var row=found?.Menu.SingleOrDefault();
       stablePresent=row!=null;
       if(row!=null){
           var actual=JObject.Parse(Newtonsoft.Json.JsonConvert.SerializeObject(row));
           actual.Remove("SysRevID");
           actual.Remove("RowMod");
           string rowId=row.SysRowID.ToString();
           bool sameIdentity=JToken.DeepEquals(menuIdentity(actual),menuIdentity(stable["snapshot"]?["fields"]));
           if(rowId!=(string)stable["snapshot"]?["rowId"]){
               if(!sameIdentity||rowId!=recreatedRowId&&!adoptRecreated)
                   throw new Ice.BLException(sameIdentity
                       ?"The menu item "+title+" ("+(string)stable["installedMenu"]+") was re-created and Kinetic gave it a new row ID. Run Repair to take it over."
                       :"Stable entry drift requires inspection.");
               adoptedRowId=rowId;
           }
           else if(!sameIdentity)throw new Ice.BLException("Stable entry drift requires inspection.");
           observedStable=actual;
       }
   });
   verifyStable();
   if(!stablePresent&&iMode=="stage"){
       // A deleted entry is re-created in its last folder while that folder can hold it, else the Inlay folder, with
       // the current code (menuAccessCode), never an older, possibly wider one.
       var recreate=(JObject)stable["snapshot"].DeepClone();
       if(!usableFolder((string)recreate["fields"]["ParentMenuID"])){
           if(!usableFolder(adminFolder))
               throw new Ice.BLException("This app's menu item "+title+" is missing, and neither its last folder "
                   +(string)recreate["fields"]["ParentMenuID"]+" nor the Inlay folder "+adminFolder
                   +" is an enabled folder in company "+Session.CompanyID+". Create or enable one, then repair.");
           recreate["fields"]["ParentMenuID"]=adminFolder;
       }
       recreate["fields"]["SecCode"]=menuAccessCode((string)recreate["fields"]["ParentMenuID"]);
       var recreated=JObject.Parse(this.ThisLib.StableEntryNative(new JObject{
           ["mode"]="repair",["menuId"]=stable["installedMenu"],["snapshot"]=recreate
       }.ToString(Newtonsoft.Json.Formatting.None)));
       recreatedRowId=(string)recreated["rowId"];
       verifyStable();
       if(!stablePresent)throw new Ice.BLException("Stable entry repair was not confirmed.");
       if(adoptedRowId!=null)recreatedEntries.Add(new JObject{
           ["kind"]="menu",["id"]=logical,["stableEntry"]=true,["installedMenu"]=stable["installedMenu"],
           ["company"]=Session.CompanyID,["adoptedRow"]=adoptedRowId});
   }
   if(!stablePresent&&new[]{"verify","verify-disabled","finalize"}.Contains(iMode))throw new Ice.BLException("Stable entry is missing. Repair before opening.");
   // The review shows what the activation will write (stable-entries.cs planEntry): the
   // administrator's settings (carried on the receipt as menuSettings) over the package for
   // title and visibility; for folder and order, the item's current place unless a setting
   // moves it. The package's parentMenu and order only placed the item when it was created.
   // A field changed in Menu Maintenance since Inlay last wrote the row (it differs from the
   // receipt) is the administrator's and is kept over a stored setting, as planEntry does.
   var stableSettings=stable["menuSettings"] as JObject;var receiptFields=stable["snapshot"]?["fields"];
   var stableFields=observedStable??receiptFields;
   Func<string,bool> adminChanged=field=>observedStable!=null&&!JToken.DeepEquals(observedStable[field],receiptFields?[field]);
   string stableTitle=adminChanged("MenuDesc")?(string)stableFields["MenuDesc"]
       :stableSettings?["title"]?.Type==JTokenType.String?(string)stableSettings["title"]:title;
   bool parentSetting=!adminChanged("ParentMenuID")&&stableSettings?["parentMenu"]?.Type==JTokenType.String;
   string stableParent=parentSetting?(string)stableSettings["parentMenu"]:(string)stableFields?["ParentMenuID"];
   int? stableOrder=!adminChanged("Sequence")&&stableSettings?["order"]?.Type==JTokenType.Integer?(int?)stableSettings["order"]:(int?)stableFields?["Sequence"];
   bool stableShown=(bool)item["enabled"]&&(stableSettings?["shown"]?.Type==JTokenType.Boolean?(bool)stableSettings["shown"]:true);
   // An administrator's folder may have been disabled or deleted since it was set. Refuse at
   // review (plan) and before staging, never later at the switch after other components finalize.
   if((iMode=="plan"||iMode=="stage")&&parentSetting){
    if(stableParent==(string)stable["installedMenu"]||!usableFolder(stableParent))
        throw new Ice.BLException("The menu folder "+stableParent
            +" set in Applications is missing or disabled. Change the app's menu folder first.");
   }
   bindings.Add(new JObject{
       ["kind"]="menu",
       ["id"]=logical,
       ["stableEntry"]=true,
       ["installedMenu"]=stable["installedMenu"],
       ["company"]=Session.CompanyID,
       ["viewId"]=view,
       ["layer"]=layer,
       ["fingerprint"]=stable["implementation"]?["fingerprint"],
       ["secCode"]=stableFields?["SecCode"],
       ["observedState"]=!stablePresent?"missing":adoptedRowId!=null&&recreatedRowId==null?"recreated":"present",
       ["adoptedRow"]=adoptedRowId,
       ["enabledIntent"]=item["enabled"],
       ["titleBefore"]=stableFields?["MenuDesc"],
       ["titleAfter"]=stableTitle,
       ["parentBefore"]=stableFields?["ParentMenuID"],
       ["parentAfter"]=stableParent,
       ["orderBefore"]=stableFields?["Sequence"],
       ["orderAfter"]=stableOrder,
       ["shownAfter"]=stableShown
   });
   // App-level journal owns switching/disabling/deleting this stable row.
   // Per-revision lifecycle must never reassign or delete it.
   continue;
  }
  string identity=hash(Session.CompanyID+"\n"+(string)manifest["appId"]+"\n"+(string)manifest["revision"]+"\n"
      +item.ToString(Newtonsoft.Json.Formatting.None)+"\n"+view+"\n"+layer),
      comment="Inlay menu "+identity;
  // A new menu's first candidate ID is the one this entry had before the app was deleted (a "menu-former" hint from
  // the registry), else one derived from the company, app and entry only. Neither depends on the revision, so delete
  // then reinstall at any revision keeps the same menu ID. A row already holding the candidate, or an ID another
  // version's receipt holds ("menu-held"), is never taken over: the loop below picks another ID, and the receipt
  // keeps the preferred one so the review can say so.
  var former=owned.FirstOrDefault(b=>(string)b["kind"]=="menu-former"
      &&(string)b["id"]==logical
      &&(string)b["company"]==Session.CompanyID
      &&System.Text.RegularExpressions.Regex.IsMatch((string)b["installedMenu"]??"","^IM[A-F0-9]{6}\\z"));
  string preferredMenu=former!=null
      ?(string)former["installedMenu"]
      :"IM"+hash(Session.CompanyID+"\n"+(string)manifest["appId"]+"\n"+logical).Substring(0,6).ToUpperInvariant(),
      menu=preferredMenu;
  // Retain a persisted alternative ID by full identity, not its short suffix.
  // Eight-character IM IDs are native-readback verified; occupied candidates
  // select another digest without overwriting a foreign row or a retry cap.
  var prior=owned.FirstOrDefault(b=>(string)b["kind"]=="menu"&&(string)b["fingerprint"]==identity&&(string)b["company"]==Session.CompanyID);
  if(prior!=null){
      menu=(string)prior["installedMenu"];
      if(!System.Text.RegularExpressions.Regex.IsMatch(menu??"","^IM[A-F0-9]{6}\\z"))
          throw new Ice.BLException("Invalid menu ownership receipt.");
  }
  else if(iMode=="delete"||iMode=="disable"||iMode=="plan-disable")continue;
  else {
      while(true){
          bool occupied=false;
          this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
              try{occupied=svc.GetByID(Session.CompanyID,menu).Menu.Count>0;}catch(Ice.Common.RecordNotFoundException){}
          });
          if(!occupied
              &&!owned.Any(b=>(string)b["kind"]!="menu-former"
                  &&(string)b["installedMenu"]==menu
                  &&(string)b["company"]==Session.CompanyID))
              break;
          menu="IM"+hash(identity+"\n"+Guid.NewGuid().ToString("N")).Substring(0,6).ToUpperInvariant();
      }
  }
  bool cleanup=iMode=="disable"||iMode=="delete"||iMode=="plan-disable";
  Func<Ice.Tablesets.MenuRow> read=()=>{
      Ice.Tablesets.MenuRow row=null;
      this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
          try{row=svc.GetByID(Session.CompanyID,menu).Menu.FirstOrDefault();}catch(Ice.Common.RecordNotFoundException){}
      });
      return row;
  };
  // Identity only. The code, folder, order and title are the administrator's to change
  // (adminMenuFields); Inlay never compares or reverts them.
  Action<Ice.Tablesets.MenuRow> check=row=>{
      if(row.Company!=Session.CompanyID
          ||row.MenuID!=menu
          ||row.Comment!=comment
          ||row.OptionType!="K"
          ||row.DefaultFormType!="Url"
          ||row.WebResourceURL!=targetUrl
          ||!string.IsNullOrEmpty(row.CustomizationKinetic)
          ||row.RunOnClassic)
          throw new Ice.BLException("Owned menu has changed; nothing was overwritten.");
  };
  var current=read();
  // A row under this ID that carries another Inlay menu identity is not this receipt's: this receipt's own row was
  // deleted, and the ID was later given to another menu. Disabling, deleting and the disabled check leave it alone.
  if(current!=null&&(cleanup||iMode=="verify-disabled")&&current.Comment!=comment
      &&System.Text.RegularExpressions.Regex.IsMatch(current.Comment??"","^Inlay menu [0-9a-f]{64}\\z"))current=null;
  if(current!=null){if(prior==null)throw new Ice.BLException("Menu identity exists without ownership.");check(current);}
  // An existing row keeps its own code. A new one takes menuAccessCode's, read when it is planned or staged.
  string sec=current?.SecCode;
  if(!cleanup&&!verifying){
   if(current==null){
    // MenuSvc.GetByID throws RecordNotFoundException for a missing folder; the refusal names it instead.
    this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
       Ice.Tablesets.MenuRow container=null;
       try{
           container=svc.GetByID(Session.CompanyID,adminFolder).Menu.FirstOrDefault();
       }catch(Ice.Common.RecordNotFoundException){}
    if(container==null||container.OptionType!="S")
        throw new Ice.BLException("A new menu item starts in the Inlay folder "+adminFolder
            +", and that folder doesn't exist in company "+Session.CompanyID
            +". Run Inlay's setup for this company (Simia Setup), then retry.");
    if(!container.Enabled)
        throw new Ice.BLException("A new menu item starts in the Inlay folder "+adminFolder
            +", and that folder is disabled. Enable it, then retry.");
    });
    sec=menuAccessCode(adminFolder);
   }
  }
  sec=sec??(string)prior?["secCode"]??"";
  var menuReceipt=new JObject{
      ["kind"]="menu",
      ["id"]=logical,
      ["installedMenu"]=menu,
      ["company"]=Session.CompanyID,
      ["preferredMenu"]=prior==null&&menu!=preferredMenu?preferredMenu:null,
      ["fingerprint"]=identity,
      ["viewId"]=view,
      ["layer"]=layer,
      ["secCode"]=sec,
      ["observedState"]=current==null?"missing":"present",
      ["observedEnabled"]=current?.Enabled??false,
      ["observedHidden"]=current?.DoNotDisplayInMenu??true,
      ["enabledIntent"]=item["enabled"]
  };
  bindings.Add(menuReceipt);
  activity("Checking menu - "+title,"running",menu);
  // The receipt describes the menu as read back after this call's own change.
  Action<Ice.Tablesets.MenuRow> observe=row=>{
      menuReceipt["observedState"]=row==null?"missing":"present";
      menuReceipt["observedEnabled"]=row?.Enabled??false;
      menuReceipt["observedHidden"]=row?.DoNotDisplayInMenu??true;
  };
  if(iMode=="plan"||iMode=="plan-disable")continue;if(prior==null)throw new Ice.BLException("Persist menu ownership before staging.");
  if(iMode=="delete"){
      if(current!=null){
          if(current.Enabled)throw new Ice.BLException("Disable the menu before deletion.");
          this.CallService<Ice.Contracts.MenuSvcContract>(svc=>svc.DeleteByID(Session.CompanyID,menu));
          if(read()!=null)throw new Ice.BLException("Menu deletion readback failed.");
      }
      continue;
  }
  if(iMode=="stage"&&current==null){
   this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
    var ds=new Ice.Tablesets.MenuTableset();svc.GetNewMenu(ref ds,Session.CompanyID);
    var row=ds.Menu.First();row.MenuID=menu;row.MenuDesc=title;row.ParentMenuID=adminFolder;row.Sequence=(int)item["order"];row.SecCode=sec;
    row.OptionType="K";row.OptionSubType="E";row.Module="UD";row.MenuType="MAINMENU";row.DefaultFormType="Url";
    row.WebResourceURL=targetUrl;row.Comment=comment;row.Enabled=false;row.DoNotDisplayInMenu=true;row.RunOnClassic=false;row.RowMod="A";
    svc.Update(ref ds);
   });
   current=read();if(current==null||current.Enabled||!current.DoNotDisplayInMenu)throw new Ice.BLException("Menu staging failed.");
   check(current);observe(current);activity("Menu - staged disabled","complete",menu);
  }
  // A menu that was never created, or that an administrator deleted, is already disabled.
  if(current==null&&(iMode=="verify-disabled"||iMode=="disable"))continue;
  if(current==null)throw new Ice.BLException("Owned menu is missing.");
  if(iMode=="finalize"||iMode=="disable"){
      bool enabled=iMode=="finalize"&&(bool)item["enabled"];
      this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
          var ds=svc.GetByID(Session.CompanyID,menu);
          check(ds.Menu[0]);
          var before=JObject.FromObject(ds.Menu[0]).ToObject<Ice.Tablesets.MenuRow>();
          before.RowMod="";
          ds.Menu[0].Enabled=enabled;
          ds.Menu[0].DoNotDisplayInMenu=!enabled;
          ds.Menu[0].RowMod="U";
          ds.Menu.Add(before);
          svc.Update(ref ds);
      });
      current=read();
      check(current);
      if(current.Enabled!=enabled||current.DoNotDisplayInMenu==enabled)
          throw new Ice.BLException("Menu state readback failed.");
      observe(current);
  }
  if(iMode=="verify"&&(current.Enabled!=(bool)item["enabled"]||current.DoNotDisplayInMenu==(bool)item["enabled"]))
      throw new Ice.BLException("Menu state differs from the active package.");
  if(iMode=="verify-disabled"&&(current.Enabled||!current.DoNotDisplayInMenu))
      throw new Ice.BLException("Menu is enabled, but this version is not the active enabled version. Disable it or repair the app.");
 }
 oBindings=bindings.ToString(Newtonsoft.Json.Formatting.None);oSuccess=true;
}catch(Exception ex){
    if(!(ex is Ice.BLException))Ice.Diagnostics.Log.WriteEntry("Inlay menus: "+ex.ToString());
    oMessage=ex is Ice.BLException?ex.Message:"Menu operation failed. Inspect native state before retrying.";
    oBindings=recreatedEntries.ToString(Newtonsoft.Json.Formatting.None);
}
