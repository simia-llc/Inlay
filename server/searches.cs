oSuccess=false;oBindings="";oMessage="";
try {
 if(!new[]{"plan","install","verify","delete"}.Contains(iMode))throw new Ice.BLException("Invalid search operation.");
 var packageContext = UsePackageContext(iContext);
    var manifest = JObject.Parse(packageContext.Manifest);var declared=manifest["inlay"]?["searches"];
 if(declared!=null&&!(declared is JArray))throw new Ice.BLException("Invalid packaged searches.");
 var searches=declared as JArray??new JArray();
 var owned=JArray.Parse(iOwned??"[]");var dependencies=JArray.Parse(iDependencies??"[]");
 if(searches.Count>0&&iMode!="verify"){
     var u=Session.User;
     if(u==null||u.UserDisabled||!Session.SecurityManager)
         throw new Ice.BLException("Security administrator access is required to provision searches.");
 }
 Func<string,string> hash=value=>{
     using(var sha=System.Security.Cryptography.SHA256.Create())
         return BitConverter.ToString(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(value))).Replace("-","").ToLowerInvariant();
 };
 var ignored=new HashSet<string>{
     "SysRowID","SysRevID","RowMod","BitFlag","ExtensionTables","ReturnDataType","ReturnField","LikeField",
     "ColumnNames","SpecifiedProperties","UserDefinedColumns","Version"
 };
 Func<JToken,JToken> canonical=null;
 canonical=t=>t is JObject?new JObject(((JObject)t).Properties()
     .Where(p=>!ignored.Contains(p.Name))
     .OrderBy(p=>p.Name,StringComparer.Ordinal)
     .Select(p=>new JProperty(p.Name,canonical(p.Value)))):t is JArray?new JArray(((JArray)t).Select(canonical).OrderBy(
     x=>x.ToString(Newtonsoft.Json.Formatting.None),StringComparer.Ordinal
 )):t.DeepClone();
 Func<JToken,string> fingerprint=t=>{
     if(t.SelectTokens("$..UserDefinedColumns").Any(v=>v.HasValues))
         throw new Ice.BLException("Search contains unsupported user-defined columns; inspect before changing it.");
     return hash(canonical(t).ToString(Newtonsoft.Json.Formatting.None));
 };
 var bindings=new JArray();var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
 foreach(var search in searches.OrderBy(x=>((string)x["kind"]=="quick-search")==(iMode!="delete")?0:1)) {
  string kind=(string)search["kind"],logical=(string)search["id"],path=(string)search["path"];bool quick=kind=="quick-search";
  if(!new[]{"quick-search","named-search"}.Contains(kind)
      ||!System.Text.RegularExpressions.Regex.IsMatch(logical??"","^[A-Za-z][A-Za-z0-9]*\\z")
      ||!names.Add(logical)
      ||!System.Text.RegularExpressions.Regex.IsMatch(path??"","^searches/[A-Za-z0-9][A-Za-z0-9._-]*\\.json\\z"))
      throw new Ice.BLException("Invalid search declaration.");
  if(manifest["files"]?[path]==null)throw new Ice.BLException("Search is missing.");
  JObject source=JObject.Parse(new System.Text.UTF8Encoding(false,true).GetString(packageContext.Read(path)));
  string table=quick?"QuickSearch":"NamedSearch",key=quick?"QuickSearchID":"NSId";
  var allowed=quick
      ?new[]{"QuickSearch","QuickSearchCriteria","QuickSearchValueList","ExtensionTables"}
      :new[]{"NamedSearch","ControlSetting","WhereClause","ExtensionTables"};
  if(source.Properties().Any(p=>!allowed.Contains(p.Name)||!(p.Value is JArray))
      ||(source[table] as JArray)?.Count!=1
      ||(source["ExtensionTables"] as JArray)?.Count>0)
      throw new Ice.BLException("Search package must contain one complete search.");
  var header=(JObject)source[table][0];
  if((string)header[key]!=logical
      ||(bool?)header["SystemFlag"]==true
      ||(bool?)header["BaseDefault"]==true
      ||(bool?)header["ContextDefault"]==true
      ||(bool?)header["SuppressBaseSearch"]==true
      ||(bool?)header["IsDefault"]==true)
      throw new Ice.BLException("Packaged searches cannot replace native/default searches.");
  string target="InlayS"
      +hash(Session.CompanyID+"\n"+(string)manifest["appId"]+"\n"+(string)manifest["revision"]+"\n"+kind+"\n"+logical
          +"\n"+fingerprint(source)).Substring(0,24);
  var prior=owned.FirstOrDefault(b=>(string)b["installedSearch"]==target&&(string)b["company"]==Session.CompanyID&&(string)b["kind"]==kind);
  if(iMode=="delete"&&prior==null)continue;
  string owner=prior!=null?(string)prior["owner"]:Session.UserID,form=(string)header["SearchForm"]??"",called=(string)header["CalledFrom"]??"";
  foreach(var p in source.Properties().Where(p=>p.Name!="ExtensionTables"))foreach(JObject row in (JArray)p.Value){
      if((string)row[key]!=logical)throw new Ice.BLException("Search package contains unrelated rows.");
      row[key]=target;
      if(row["Company"]!=null)row["Company"]=Session.CompanyID;
      if(row["GlbCompany"]!=null)row["GlbCompany"]=Session.CompanyID;
      if(row["UserID"]!=null)row["UserID"]=owner;
      if(row["SearchForm"]!=null&&(string)row["SearchForm"]!=form||row["CalledFrom"]!=null&&(string)row["CalledFrom"]!=called)
          throw new Ice.BLException("Named Search child identity mismatch.");
      row["SysRowID"]=Guid.Empty;
      row["SysRevID"]=0;
      row["RowMod"]="A";
  }
  if(quick){
   var dep=dependencies.FirstOrDefault(b=>(string)b["kind"]=="baq"&&(string)b["id"]==(string)search["query"]);
   if(dep==null)throw new Ice.BLException("Quick Search requires its declared packaged BAQ.");
   header["ExportID"]=dep["installedQuery"];
   header["ReturnField"]=(string)header["ReturnFieldTableID"]+"_"+(string)header["ReturnFieldName"];
   header["LikeField"]=(string)header["LikeDataFieldTableID"]+"."+(string)header["LikeDataFieldName"];
  }else if(search["quickSearch"]!=null){
   var dep=bindings.FirstOrDefault(b=>(string)b["kind"]=="quick-search"&&(string)b["id"]==(string)search["quickSearch"])
    ??dependencies.FirstOrDefault(b=>(string)b["kind"]=="quick-search"&&(string)b["id"]==(string)search["quickSearch"])
    ??owned.FirstOrDefault(b=>(string)b["kind"]=="quick-search"&&(string)b["id"]==(string)search["quickSearch"]);
   if(dep==null)throw new Ice.BLException("Named Search requires its declared Quick Search.");
   header["SearchUsing"]=dep["installedSearch"];
  }
  string expected=fingerprint(source);
  if(prior!=null&&(string)prior["fingerprint"]!=expected)
      throw new Ice.BLException("Search ownership receipt differs from package.");
  Func<JObject> read=()=>{
      JObject ds=null;
      if(quick)
          this.CallService<Ice.Contracts.QuickSearchSvcContract>(svc=>{
              try{
                  ds=JObject.FromObject(svc.GetByID(Session.CompanyID,target));
              }catch(Ice.Common.RecordNotFoundException){}
          });
      else
          this.CallService<Ice.Contracts.NamedSearchSvcContract>(svc=>{
              try{
                  ds=JObject.FromObject(svc.GetByID(form,target,owner,called));
              }catch(Ice.Common.RecordNotFoundException){}
          });
      return ds!=null&&(ds[table] as JArray)?.Count>0?ds:null;
  };
  var current=read();
  if(current!=null&&(prior==null||fingerprint(current)!=expected))
      throw new Ice.BLException("Search already exists without matching ownership/content. Nothing was overwritten.");
  var binding=new JObject{
      ["kind"]=kind,
      ["id"]=logical,
      ["installedSearch"]=target,
      ["fingerprint"]=expected,
      ["company"]=Session.CompanyID,
      ["owner"]=owner,
      ["searchForm"]=form,
      ["calledFrom"]=called,
      ["observedState"]=current==null?"missing":"present"
  };
  bindings.Add(binding);
  string component=(quick?"Quick Search":"Named Search")+" - "+logical;activity("Checking "+component,"running",target);
  if(iMode=="plan")continue;if(prior==null)throw new Ice.BLException("Search ownership must be recorded before provisioning.");
  if(iMode=="delete"){
      if(current!=null){
          if(quick)
              this.CallService<Ice.Contracts.QuickSearchSvcContract>(svc=>svc.DeleteByID(Session.CompanyID,target));
          else this.CallService<Ice.Contracts.NamedSearchSvcContract>(svc=>svc.DeleteByID(form,target,owner,called));
      }
      if(read()!=null)throw new Ice.BLException("Search is still present after deletion.");
      activity(component+" - deleted and verified","complete",target);
      continue;
  }
  if(current==null){
   if(iMode=="verify")throw new Ice.BLException("Packaged search is missing. Activate the app first.");
   activity("Creating "+component,"running",target);
   if(quick)this.CallService<Ice.Contracts.QuickSearchSvcContract>(svc=>{
    var ds=new Ice.Tablesets.QuickSearchTableset();
    foreach(var row in (JArray)source["QuickSearch"])ds.QuickSearch.Add(row.ToObject<Ice.Tablesets.QuickSearchRow>());
    foreach(var row in source["QuickSearchCriteria"] as JArray??new JArray())ds.QuickSearchCriteria.Add(row.ToObject<Ice.Tablesets.QuickSearchCriteriaRow>());
    foreach(var row in source["QuickSearchValueList"] as JArray??new JArray())
        ds.QuickSearchValueList.Add(row.ToObject<Ice.Tablesets.QuickSearchValueListRow>());
    svc.Update(ref ds);
   });
   else this.CallService<Ice.Contracts.NamedSearchSvcContract>(svc=>{
    var ds=new Ice.Tablesets.NamedSearchTableset();
    foreach(var row in (JArray)source["NamedSearch"])ds.NamedSearch.Add(row.ToObject<Ice.Tablesets.NamedSearchRow>());
    foreach(var row in source["ControlSetting"] as JArray??new JArray())ds.ControlSetting.Add(row.ToObject<Ice.Tablesets.ControlSettingRow>());
    foreach(var row in source["WhereClause"] as JArray??new JArray())ds.WhereClause.Add(row.ToObject<Ice.Tablesets.WhereClauseRow>());
    svc.Update(ref ds);
   });
  }
  var after=read();if(after==null||fingerprint(after)!=expected)throw new Ice.BLException("Search readback differs from the package. Inspect before retrying.");
  activity(component+(current==null?" - created and verified":" - verified and reused"),current==null?"complete":"reused",target);
 }
 oBindings=bindings.ToString(Newtonsoft.Json.Formatting.None);oSuccess=true;
}catch(Exception ex){
    if(!(ex is Ice.BLException))Ice.Diagnostics.Log.WriteEntry("Inlay searches: "+ex.ToString());
    oMessage=ex is Ice.BLException?ex.Message:"Search provisioning failed; inspect native diagnostics before retrying.";
}
