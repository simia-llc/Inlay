oSuccess=false;oData="";oMessage="";
try {
 if(!new[]{"validate","read","seed","update","inspect","reconcile"}.Contains(iMode)
     ||!System.Text.RegularExpressions.Regex.IsMatch(iAppId??"","^[a-z0-9][a-z0-9.-]*\\z")
     ||iAppId.StartsWith("inlay."))
     throw new Ice.BLException("Invalid application data request.");
 // JSON strings remain strings, including ISO timestamps supplied by an application.
 Func<string,JObject> parseObject=json=>{using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(json))){reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;return JObject.Load(reader);}};
 var defaults=parseObject(iDefaults??"{}");var seeds=parseObject(iSeed??"{}");var payload=parseObject(iPayload??"{}");
 // History retention comes from the active package (inlay.dataHistory.keepRevisions), supplied by Execute, never by app code.
 // Default 10 generations: an operating default, not a platform limit. It keeps recent recovery points for an
 // administrator while bounding what every read loads. 0 keeps every revision. Conflict detection needs none of
 // the older revisions: a save whose parent was pruned still shows up as a second head.
 int keepRevisions=10;
 if(payload["keepRevisions"]!=null){
     var k=payload["keepRevisions"];
     if(k.Type!=JTokenType.Integer||(long)k<0||(long)k>int.MaxValue)
         throw new Ice.BLException("Invalid application data history retention.");
     keepRevisions=(int)(long)k;
     payload.Remove("keepRevisions");
 }
 Func<string,bool> validKey=k=>System.Text.RegularExpressions.Regex.IsMatch(k??"","^[A-Za-z][A-Za-z0-9_-]*\\z");
 Action<JObject> scalars=obj=>{
     if(obj.Properties().Any(p=>!validKey(p.Name)
         ||!new[]{JTokenType.String,JTokenType.Boolean,JTokenType.Integer,JTokenType.Float}.Contains(p.Value.Type)
         ||p.Value.Type==JTokenType.Float&&(Double.IsNaN((double)p.Value)||Double.IsInfinity((double)p.Value))))
         throw new Ice.BLException("Application data requires finite scalar fields.");
 };
 scalars(defaults);
 Action<JObject> collections=value=>{
     foreach(var property in value.Properties()){
         if(!validKey(property.Name)||!(property.Value is JArray))throw new Ice.BLException("Invalid data collection.");
         var ids=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
         foreach(var row in (JArray)property.Value){
             var record=row as JObject;
             if(record==null||record["id"]?.Type!=JTokenType.String||!validKey((string)record["id"])||!ids.Add((string)record["id"]))
                 throw new Ice.BLException("Invalid or duplicate record identity.");
             scalars(record);
         }
     }
 };
 collections(seeds);
 if(iMode=="validate"){oSuccess=true;oData="{}";return;}
 bool admin=false;{var u=Session.User;if(u==null||u.UserDisabled)throw new Ice.BLException("User unavailable.");admin=Session.SecurityManager;}
 if(new[]{"seed","inspect","reconcile"}.Contains(iMode)&&!admin)throw new Ice.BLException("Security administrator access is required to initialize app data.");
 //#include app-access.cs
 // The code new data rows carry. Execute has already checked that the caller may use the app (its menu items); a row's
 // own code is not the access boundary. Without a usable access menu the rows take SEC000, as open as the INLAYAPP
 // code they carried before (open to all users).
 string sec=appMenuCode(iMenu)??"SEC000";
 Func<byte[],string> hash=bytes=>{
     using(var h=System.Security.Cryptography.SHA256.Create())
         return BitConverter.ToString(h.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();
 };
 Func<JToken,byte[]> encode=value=>System.Text.Encoding.UTF8.GetBytes(value.ToString(Newtonsoft.Json.Formatting.None));
 string name="Inlay.data.v1."+hash(System.Text.Encoding.UTF8.GetBytes(Session.CompanyID+"\n"+iAppId))+".json",currentHash="";Guid id=Guid.Empty;
 //#include inlay-store.cs
 // Settings decide how an app behaves for every user, so they live in their own protected row (inlay-store.cs) that
 // only a security manager can change. Saved records stay on the access menu's security code: any user of the app
 // may write them, so they are user input. Settings inside a data revision are used only while the protected row
 // does not exist; once it does, they are ignored and dropped from new revisions.
 string settingsName="Inlay.settings.v1."+hash(System.Text.Encoding.UTF8.GetBytes(Session.CompanyID+"\n"+iAppId))+".json";
 JObject settingsDocument=null;
 // The save token callers echo as expectedHash: the data revision's hash, combined with the protected settings row's
 // hash when there is one, so a stale save is refused whether the records or the settings changed.
 string settingsToken="";
 Func<string,string> saveToken=revision=>settingsToken.Length==0?revision:hash(System.Text.Encoding.UTF8.GetBytes(revision+"\n"+settingsToken));
 {var settingsBytes=storeRead(settingsName);
  if(settingsBytes!=null){
   settingsToken=hash(settingsBytes);
   settingsDocument=parseObject(System.Text.Encoding.UTF8.GetString(settingsBytes));
   if((int?)settingsDocument["schema"]!=1||(string)settingsDocument["company"]!=Session.CompanyID
       ||(string)settingsDocument["appId"]!=iAppId||!(settingsDocument["settings"] is JObject))
       throw new Ice.BLException("Application settings ownership or schema mismatch.");
   scalars((JObject)settingsDocument["settings"]);
  }}
 Func<Guid,byte[]> read=key=>{
     byte[] b=null;
     string fileName;
     this.CallService<Ice.Contracts.FileStoreSvcContract>(svc=>b=svc.ReadAllBytes(key,out fileName));
     if(b==null)throw new Ice.BLException("Application data is unavailable.");
     return b;
 };
 var document=new JObject{
     ["schema"]=1,["company"]=Session.CompanyID,["appId"]=iAppId,["settings"]=new JObject(),
     ["collections"]=new JObject(),["seeded"]=new JObject()
 };
 // Immutable revisions preserve both sides of a concurrent save. No existing user-data bytes are overwritten.
 // Revisions older than the retained generations are deleted after a save that leaves a single head, so a
 // parent may legitimately be missing; a revision removed by pruning between listing and reading is skipped.
 var nodes=new Dictionary<string,Tuple<Guid,JObject>>(StringComparer.Ordinal);
 Func<JObject,List<string>> parentHashes=value=>{
  if(value["parents"]!=null){
      var list=value["parents"] as JArray;
      if(list==null||list.Any(x=>x.Type!=JTokenType.String
          ||!System.Text.RegularExpressions.Regex.IsMatch((string)x,"^[a-f0-9]{64}\\z")))
          throw new Ice.BLException("Invalid application data history.");
      return list.Values<string>().Distinct().ToList();
  }
  string previous=(string)value["previousHash"]??"";return previous.Length==0?new List<string>():new List<string>{previous};
 };
 Func<Tuple<Guid,string,JObject>> snapshot=()=>{
  nodes=new Dictionary<string,Tuple<Guid,JObject>>(StringComparer.Ordinal);
  this.CallService<Ice.Contracts.FileStoreSvcContract>(svc=>{
   var rows=svc.ReadAllFilesByKey(searchFieldKey:"FileName",value:name).Where(r=>r.FileName==name).ToList();
   foreach(var row in rows){
       byte[] bytes=null;
       string ignored;
       try{bytes=svc.ReadAllBytes(row.SysRowID,out ignored);}catch(Ice.Common.RecordNotFoundException){}
       if(bytes==null)continue;
       var value=parseObject(System.Text.Encoding.UTF8.GetString(bytes));
    if((int?)value["schema"]!=1||(string)value["company"]!=Session.CompanyID||(string)value["appId"]!=iAppId)
        throw new Ice.BLException("Application data revision ownership mismatch.");
    var digest=hash(bytes);if(!nodes.ContainsKey(digest))nodes.Add(digest,Tuple.Create(row.SysRowID,value));
   }
  });
  if(nodes.Count==0)return Tuple.Create(Guid.Empty,"",(JObject)null);
  var parents=new HashSet<string>(StringComparer.Ordinal);
  foreach(var node in nodes.Values)foreach(var parent in parentHashes(node.Item2))if(nodes.ContainsKey(parent))parents.Add(parent);
  var heads=nodes.Where(n=>!parents.Contains(n.Key)).ToList();
  var visited=new HashSet<string>(StringComparer.Ordinal);var visiting=new HashSet<string>(StringComparer.Ordinal);Action<string> visit=null;
  visit=key=>{
      if(visiting.Contains(key))throw new Ice.BLException("Application data history contains a cycle.");
      if(visited.Contains(key))return;
      visiting.Add(key);
      foreach(var parent in parentHashes(nodes[key].Item2))if(nodes.ContainsKey(parent))visit(parent);
      visiting.Remove(key);
      visited.Add(key);
  };
  foreach(var head in heads)visit(head.Key);if(visited.Count!=nodes.Count)throw new Ice.BLException("Application data has disconnected or cyclic revisions.");
  if(heads.Count!=1){
      if(iMode=="inspect"||iMode=="reconcile")return Tuple.Create(Guid.Empty,"",(JObject)null);
      throw new Ice.BLException(
          "Application data has concurrent revisions. Both saves are retained; inspect and reconcile before saving again."
      );
  }
  return Tuple.Create(heads[0].Value.Item1,heads[0].Key,heads[0].Value.Item2);
 };
 // Runs only after a save whose final snapshot showed this save as the single head, so every
 // other revision is an ancestor. A failure leaves extra history behind; the save itself stands.
 int pruned=0;
 Action prune=()=>{
  if(keepRevisions==0)return;
  try{
   var kept=new HashSet<string>(StringComparer.Ordinal);var generation=new List<string>{currentHash};
   for(int depth=0;depth<keepRevisions&&generation.Count>0;depth++){
       var older=new List<string>();
       foreach(var key in generation){
           if(!nodes.ContainsKey(key)||!kept.Add(key))continue;
           older.AddRange(parentHashes(nodes[key].Item2));
       }
       generation=older;
   }
   foreach(var node in nodes.Where(n=>!kept.Contains(n.Key)).ToList()){
       this.CallService<Ice.Contracts.FileStoreSvcContract>(svc=>{
           try{svc.Delete(node.Value.Item1);}catch(Ice.Common.RecordNotFoundException){}
       });
       pruned++;
   }
  }catch(Exception ex){Ice.Diagnostics.Log.WriteEntry("Inlay data history pruning: "+ex.ToString());}
 };
 var loaded=snapshot();id=loaded.Item1;currentHash=loaded.Item2;if(loaded.Item3!=null)document=loaded.Item3;
 if(iMode=="inspect"||iMode=="reconcile"){
  var parentSet=new HashSet<string>(nodes.Values.SelectMany(n=>parentHashes(n.Item2)),StringComparer.Ordinal);
  var heads=nodes.Where(n=>!parentSet.Contains(n.Key)).OrderBy(n=>n.Key,StringComparer.Ordinal).ToList();
  string planHash=hash(System.Text.Encoding.UTF8.GetBytes(string.Join("\n",nodes.Keys.OrderBy(k=>k,StringComparer.Ordinal))));
  if(iMode=="inspect"){
   oData=new JObject{
       ["storeName"]=name,
       ["settingsStoreName"]=settingsName,
       ["protectedSettings"]=settingsDocument?["settings"]?.DeepClone(),
       ["planHash"]=planHash,
       ["revisionCount"]=nodes.Count,
       ["conflict"]=heads.Count>1,
       ["heads"]=new JArray(heads.Select(n=>new JObject{
           ["hash"]=n.Key,
           ["updatedBy"]=n.Value.Item2["updatedBy"],
           ["updatedAtUtc"]=n.Value.Item2["updatedAtUtc"],
           ["settings"]=n.Value.Item2["settings"].DeepClone(),
           ["collections"]=n.Value.Item2["collections"].DeepClone()
       }))
   }.ToString(Newtonsoft.Json.Formatting.None);
   oSuccess=true;
   return;
  }
  if(heads.Count<2)throw new Ice.BLException("No conflicting application data revisions need reconciliation.");
  if((string)payload["confirm"]!=iAppId||(string)payload["planHash"]!=planHash)
      throw new Ice.BLException("Review the current data plan and type the app ID to confirm reconciliation.");
  var mergedSettings=payload["settings"] as JObject;var mergedCollections=payload["collections"] as JObject;
  if(mergedSettings==null||mergedCollections==null)
      throw new Ice.BLException("Reconciliation must include reviewed settings and records.");
  scalars(mergedSettings);
  collections(mergedCollections);
  var history=new JObject();
  foreach(var n in nodes.Values){
      var known=n.Item2["seeded"] as JObject;
      if(known==null)throw new Ice.BLException("Invalid seed history.");
      foreach(var p in known.Properties()){
          if(!(p.Value is JArray))throw new Ice.BLException("Invalid seed history.");
          if(history[p.Name]==null)history[p.Name]=new JArray();
          foreach(var key in ((JArray)p.Value).Values<string>())
              if(!((JArray)history[p.Name]).Values<string>().Contains(key,StringComparer.OrdinalIgnoreCase))
                  ((JArray)history[p.Name]).Add(key);
      }
  }
  document=new JObject{
      ["schema"]=1,
      ["company"]=Session.CompanyID,
      ["appId"]=iAppId,
      ["settings"]=mergedSettings.DeepClone(),
      ["collections"]=mergedCollections.DeepClone(),
      ["seeded"]=history,
      ["parents"]=new JArray(heads.Select(n=>n.Key)),
      ["commitId"]=Guid.NewGuid().ToString("N"),
      ["updatedBy"]=Session.UserID,
      ["updatedAtUtc"]=DateTime.UtcNow.ToString("o")
  };
  // With protected settings, the reviewed settings in a data revision are ignored; keep none.
  if(settingsDocument!=null)document["settings"]=new JObject();
  snapshot();
  if(hash(System.Text.Encoding.UTF8.GetBytes(string.Join("\n",nodes.Keys.OrderBy(k=>k,StringComparer.Ordinal))))!=planHash)
      throw new Ice.BLException("Application data changed after inspection. Inspect again before reconciling.");
  var bytes=encode(document);
  this.CallService<Ice.Contracts.FileStoreSvcContract>(svc=>id=svc.Create(
      bytes:bytes,companyID:Session.CompanyID,fileName:name,foreignSysRowID:Guid.Empty,relatedToSchemaName:"",
      relatedToTable:"",secCode:sec,tenantID:Session.TenantID
  ));
  if(id==Guid.Empty||hash(read(id))!=hash(bytes))throw new Ice.BLException("Reconciliation readback failed. Inspect before retrying.");currentHash=hash(bytes);
  if(snapshot().Item2!=currentHash)throw new Ice.BLException("Another revision arrived during reconciliation. All revisions remain retained; inspect again.");
  prune();
 }
 if((int?)document["schema"]!=1
     ||(string)document["company"]!=Session.CompanyID
     ||(string)document["appId"]!=iAppId
     ||!(document["settings"] is JObject)
     ||!(document["collections"] is JObject)
     ||!(document["seeded"] is JObject))
     throw new Ice.BLException("Application data ownership or schema mismatch.");
 // The first protected row starts from the settings the app was already using. Once the company's storage is secured
 // (storage.secure moved every app's settings into protected rows), settings inside a data revision are never used:
 // any user of the app can write a revision, so without a protected row the app runs on its declared defaults.
 bool settingsProtected=settingsDocument!=null||admin&&storeWritable()==null;
 var settings=settingsDocument!=null?(JObject)settingsDocument["settings"]
     :storeSecured()?new JObject()
     :(JObject)((JObject)document["settings"]).DeepClone();
 var data=(JObject)document["collections"];
 var seeded=(JObject)document["seeded"];
 scalars(settings);
 collections(data);
 bool changed=false,settingsChanged=false;
 if(iMode=="seed"){
  foreach(var p in defaults.Properties())if(settings[p.Name]==null){settings[p.Name]=p.Value.DeepClone();settingsChanged=true;}
  foreach(var p in seeds.Properties()){
   if(data[p.Name]==null){data[p.Name]=new JArray();changed=true;}if(seeded[p.Name]==null){seeded[p.Name]=new JArray();changed=true;}
   var rows=(JArray)data[p.Name];var known=seeded[p.Name] as JArray;if(known==null)throw new Ice.BLException("Invalid seed history.");
   foreach(var row in (JArray)p.Value){
       string key=(string)row["id"];
       if(known.Values<string>().Any(k=>string.Equals(k,key,StringComparison.OrdinalIgnoreCase)))continue;
       if(!rows.Any(r=>string.Equals((string)r["id"],key,StringComparison.OrdinalIgnoreCase)))rows.Add(row.DeepClone());
       known.Add(key);
       changed=true;
   }
  }
 }
 if(iMode=="update"){
  if((string)payload["expectedHash"]!=saveToken(currentHash))throw new Ice.BLException("Application data changed. Reload before saving.");
  if(payload.Properties().Any(p=>!new[]{"expectedHash","settings","upsert","remove"}.Contains(p.Name)))
      throw new Ice.BLException("Unknown application data update field.");
  if(payload["settings"]!=null){
      if(!admin)throw new Ice.BLException("Security administrator access is required to change application settings.");
      var patch=payload["settings"] as JObject;
      if(patch==null)throw new Ice.BLException("Invalid settings update.");
      scalars(patch);
      foreach(var p in patch.Properties()){
          if(defaults[p.Name]==null)throw new Ice.BLException("Setting is not declared by the active package.");
          settings[p.Name]=p.Value.DeepClone();
          settingsChanged=true;
      }
  }
  var upsert=payload["upsert"] as JObject??new JObject();
  if(payload["upsert"]!=null&&!(payload["upsert"] is JObject))throw new Ice.BLException("Invalid record update.");
  collections(upsert);
  foreach(var p in upsert.Properties()){
      if(!(seeds[p.Name] is JArray))throw new Ice.BLException("Collection is not declared by the active package.");
      if(data[p.Name]==null)data[p.Name]=new JArray();
      var rows=(JArray)data[p.Name];
      foreach(var row in (JArray)p.Value){
          var old=rows.FirstOrDefault(r=>string.Equals((string)r["id"],(string)row["id"],StringComparison.OrdinalIgnoreCase));
          if(old!=null)old.Replace(row.DeepClone());
          else rows.Add(row.DeepClone());
          changed=true;
      }
  }
  var remove=payload["remove"] as JObject??new JObject();
  if(payload["remove"]!=null&&!(payload["remove"] is JObject))throw new Ice.BLException("Invalid record deletion.");
  foreach(var p in remove.Properties()){
      if(!(seeds[p.Name] is JArray)||!(p.Value is JArray)||((JArray)p.Value).Any(x=>x.Type!=JTokenType.String
          ||!validKey((string)x)))
          throw new Ice.BLException("Invalid record deletion.");
      var rows=data[p.Name] as JArray;
      if(rows!=null)foreach(var key in ((JArray)p.Value).Values<string>()){
          var row=rows.FirstOrDefault(r=>string.Equals((string)r["id"],key,StringComparison.OrdinalIgnoreCase));
          if(row!=null){
              row.Remove();
              changed=true;
          }
      }
  }
 }
 if(settingsChanged){
  scalars(settings);
  if(settingsProtected){
   // Refused if the protected row changed since this request read it (another manager saved meanwhile).
   var settingsNow=storeRead(settingsName);
   if((settingsNow==null?"":hash(settingsNow))!=settingsToken)
       throw new Ice.BLException("Application settings changed. Reload before saving.");
   var settingsBytes=encode(new JObject{
       ["schema"]=1,["company"]=Session.CompanyID,["appId"]=iAppId,["settings"]=settings.DeepClone(),
       ["updatedBy"]=Session.UserID,["updatedAtUtc"]=DateTime.UtcNow.ToString("o")
   });
   storeWrite(settingsName,settingsBytes);
   settingsToken=hash(settingsBytes);
   settingsDocument=new JObject{["settings"]=settings};
  }else{document["settings"]=settings.DeepClone();changed=true;}
 }
 if(changed){collections(data);
  if(settingsDocument!=null)document["settings"]=new JObject();
  if(snapshot().Item2!=currentHash)throw new Ice.BLException("Application data changed during this operation. Reload before saving.");
  document.Remove("previousHash");
  document["parents"]=currentHash.Length==0?new JArray():new JArray(currentHash);
  document["commitId"]=Guid.NewGuid().ToString("N");
  document["updatedBy"]=Session.UserID;
  document["updatedAtUtc"]=DateTime.UtcNow.ToString("o");
  var bytes=encode(document);
  this.CallService<Ice.Contracts.FileStoreSvcContract>(svc=>id=svc.Create(
      bytes:bytes,companyID:Session.CompanyID,fileName:name,foreignSysRowID:Guid.Empty,relatedToSchemaName:"",
      relatedToTable:"",secCode:sec,tenantID:Session.TenantID
  ));
  if(id==Guid.Empty||hash(read(id))!=hash(bytes))
      throw new Ice.BLException("Application data readback failed. Inspect before retrying.");
  currentHash=hash(bytes);
  if(snapshot().Item2!=currentHash)throw new Ice.BLException("Application data changed after this save. Your revision is retained; reload before continuing.");
  prune();
 }
 var effective=(JObject)defaults.DeepClone();foreach(var p in settings.Properties())effective[p.Name]=p.Value.DeepClone();
 oData=new JObject{
     ["exists"]=id!=Guid.Empty,
     ["hash"]=saveToken(currentHash),
     ["settings"]=effective,
     ["declaredSettings"]=new JArray(defaults.Properties().Select(p=>p.Name)),
     ["settingsSource"]=settingsDocument!=null?"protected":storeSecured()?"defaults":"data",
     ["collections"]=data.DeepClone(),
     ["retainedOnDelete"]=true,
     ["storeName"]=name,
     ["prunedRevisions"]=pruned
 }.ToString(Newtonsoft.Json.Formatting.None);
 oSuccess=true;
}catch(Exception ex){
    if(!(ex is Ice.BLException))Ice.Diagnostics.Log.WriteEntry("Inlay data: "+ex.ToString());
    oMessage=ex is Ice.BLException?ex.Message:"Application data operation failed; inspect before retrying.";
}
