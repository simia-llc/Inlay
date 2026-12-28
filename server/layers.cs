oSuccess=false;oBindings="";oMessage="";
try {
 if(!new[]{"plan","install","verify","delete"}.Contains(iMode))throw new Ice.BLException("Invalid layer operation.");
 var packageContext = UsePackageContext(iContext);
    var manifest = JObject.Parse(packageContext.Manifest);var declarations=manifest["inlay"]?["layers"];
 if(declarations!=null&&!(declarations is JArray))throw new Ice.BLException("Invalid packaged layers.");
 var layers=declarations as JArray??new JArray();
 var owned=JArray.Parse(iOwned??"[]");
 if(layers.Count>0&&iMode!="verify"){
     var u=Session.User;
     if(u==null||u.UserDisabled||!Session.SecurityManager)
         throw new Ice.BLException("Security administrator access is required to provision layers.");
 }
 Func<string,string> hash=s=>{
     using(var h=System.Security.Cryptography.SHA256.Create())
         return BitConverter.ToString(h.ComputeHash(System.Text.Encoding.UTF8.GetBytes(s))).Replace("-","").ToLowerInvariant();
 };
 Func<JToken,JToken> canonical=null;
 canonical=t=>t is JObject
     ?new JObject(((JObject)t).Properties()
         .OrderBy(p=>p.Name,StringComparer.Ordinal)
         .Select(p=>new JProperty(p.Name,canonical(p.Value))))
     :t is JArray
     ?new JArray(((JArray)t).Select(canonical))
     :t.DeepClone();
 Func<JToken,string> fingerprint=t=>hash(canonical(t).ToString(Newtonsoft.Json.Formatting.None));
 var emptyPatch=JObject.Parse(
     "{\"$schema\":\"https://schemas.developer.epicor.com/schemas/v2.0/patch.json\",\"contentVersion\":\"2.0\",\"imports\":[],\"patch\":[]}"
 );
 Func<IDictionary<string,string>,string> baseFingerprint=files=>{
     if(files==null||files.Count==0)throw new Ice.BLException("Base app cannot be read.");
     var result=new JObject();
     foreach(var file in files){
         var value=JToken.Parse(file.Value);
         if(file.Key=="patch.json"&&JToken.DeepEquals(canonical(value),canonical(emptyPatch)))continue;
         result[file.Key]=value;
     }
     return fingerprint(result);
 };
 var resultBindings=new JArray();var ids=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
 foreach(var item in layers){
  string logical=(string)item["id"],path=(string)item["path"],view=(string)item["viewId"],baseHash=(string)item["baseFingerprint"];
  if(!System.Text.RegularExpressions.Regex.IsMatch(logical??"","^[A-Za-z][A-Za-z0-9]*\\z")
      ||!ids.Add(logical)
      ||!System.Text.RegularExpressions.Regex.IsMatch(path??"","^layers/[A-Za-z0-9][A-Za-z0-9._-]*\\.json\\z")
      ||!System.Text.RegularExpressions.Regex.IsMatch(view??"","^(Erp|Ice)\\.(UI|UIDbd)\\.[A-Za-z0-9_.-]+\\z")
      ||!System.Text.RegularExpressions.Regex.IsMatch(baseHash??"","^[a-f0-9]{64}\\z")
      ||(string)item["deviceType"]!="Desktop"
      ||item["parentLayers"]!=null&&(!(item["parentLayers"] is JArray)||((JArray)item["parentLayers"]).Count>0))
      throw new Ice.BLException("Invalid layer declaration or undeclared parent layers.");
  if(manifest["files"]?[path]==null)throw new Ice.BLException("Layer package is missing.");
  JObject source=JObject.Parse(new System.Text.UTF8Encoding(false,true).GetString(packageContext.Read(path)));
  if((string)source["TypeCode"]!="KNTCCustLayer"
      ||(string)source["Key1"]!=logical
      ||(string)source["Key2"]!=view
      ||(string)source["Key3"]!="Desktop"
      ||(bool?)source["SystemFlag"]!=false
      ||!string.IsNullOrEmpty((string)source["CGCCode"])
      ||!string.IsNullOrEmpty((string)source["SysCharacter02"]))
      throw new Ice.BLException("Layer identity or parent scope is invalid.");
  var content=JObject.Parse((string)source["Content"]??"");var expected=fingerprint(content);
  if(!string.IsNullOrEmpty((string)source["SysCharacter03"])
      &&fingerprint(JObject.Parse((string)source["SysCharacter03"]))!=expected)
      throw new Ice.BLException("Layer has divergent unpublished content.");
  var versions=new Dictionary<string,string>{{"config","2.0"},{"layout","3.0"},{"events","5.0"},{"rules","3.0"},{"tools","2.0"},{"dataviews","4.0"}};
  foreach(var v in versions)
      if((string)content[v.Key]?["Name"]!=v.Key||(string)content[v.Key]?["Version"]!=v.Value)
          throw new Ice.BLException("Missing or incompatible layer section.");
  foreach(var section in content.Properties()){
   var s=section.Value as JObject;if(s==null||(string)s["Name"]!=section.Name)throw new Ice.BLException("Invalid layer section.");
   if(section.Name=="config")continue;
   if((string)s["Operation"]=="Remove"&&!versions.ContainsKey(section.Name))continue;
   if((string)s["Operation"]!="Replace"||!(s["Diffs"] is JArray))throw new Ice.BLException("Invalid layer diffs.");
   foreach(var diff in (JArray)s["Diffs"])
    if(diff["Id"]?.Type!=JTokenType.String||diff["Path"]?.Type!=JTokenType.String
      ||!new[]{"Add","Replace","Remove","Move"}.Contains((string)diff["Operation"])||diff["Value"]==null
      ||(string)diff["Operation"]=="Add"&&(diff["Index"]?.Type!=JTokenType.Integer||(int)diff["Index"]<0))
     throw new Ice.BLException("Incomplete layer diff wrapper.");
  }
  string target="InlayL"
      +hash(Session.CompanyID+"\n"+(string)manifest["appId"]+"\n"+(string)manifest["revision"]+"\n"+logical+"\n"+view
          +"\n"+baseHash+"\n"+expected).Substring(0,24);
  var prior=owned.FirstOrDefault(b=>(string)b["kind"]=="layer"
      &&(string)b["installedLayer"]==target
      &&(string)b["viewId"]==view
      &&(string)b["company"]==Session.CompanyID);
  if(iMode=="delete"&&prior==null)continue;
  if(prior!=null&&((string)prior["fingerprint"]!=expected||(string)prior["baseFingerprint"]!=baseHash))
      throw new Ice.BLException("Layer ownership receipt differs from its package.");
  var request=new Epicor.MetaFX.Core.Models.Layers.EpMetaFxLayerRequest{
      ViewId=view,Company=Session.CompanyID,TypeCode="KNTCCustLayer",LayerName=target,DeviceType="Desktop",
      UserName=Session.UserID,IncludeDraftContent=true
  };
  var identity=new Epicor.MetaFX.Core.Models.Layers.EpMetaFxLayerForApplication{
      Id=view,IsPublished=true,ViewId=view,Company=Session.CompanyID,TypeCode="KNTCCustLayer",LayerName=target,
      DeviceType="Desktop",SystemFlag=false
  };
  Func<JObject> read=()=>{
      JObject record=null;
      this.CallService<Ice.Contracts.MetaFXSvcContract>(svc=>{
          if(!svc.LayerExists(request))return;
          var exported=svc.ExportLayers(new List<Epicor.MetaFX.Core.Models.Layers.EpMetaFxLayerForApplication>{identity});
          using(var z=new System.IO.Compression.ZipArchive(
              new System.IO.MemoryStream(Convert.FromBase64String(exported)),System.IO.Compression.ZipArchiveMode.Read
          )){
              var part=z.GetEntry("Layers/"+view+"/"+target+".jsonc");
              if(part==null||z.Entries.Count!=1)throw new Ice.BLException("Layer export identity mismatch.");
              using(var reader=new System.IO.StreamReader(part.Open()))record=JObject.Parse(reader.ReadToEnd());
          }
      });
      return record;
  };
  Action<JObject> check=record=>{
      if((string)record["Company"]!=Session.CompanyID
          ||(string)record["TypeCode"]!="KNTCCustLayer"
          ||(string)record["Key1"]!=target
          ||(string)record["Key2"]!=view
          ||(string)record["Key3"]!="Desktop"
          ||(bool?)record["SystemFlag"]!=false
          ||fingerprint(JObject.Parse((string)record["Content"]??""))!=expected
          ||!string.IsNullOrEmpty((string)record["SysCharacter03"])
              &&fingerprint(JObject.Parse((string)record["SysCharacter03"]))!=expected)
          throw new Ice.BLException("Owned layer has changed; nothing was overwritten or deleted.");
  };
  Action checkBase=()=>this.CallService<Ice.Contracts.MetaFXSvcContract>(svc=>{
      if(baseFingerprint(svc.ExportApp(view).Files)!=baseHash)
          throw new Ice.BLException("Layer target base has changed. Rebuild against the current base before activating.");
  });
  if(iMode!="delete")checkBase();
  var current=read();
  if(current!=null){
      if(prior==null)throw new Ice.BLException("Layer exists without an ownership receipt.");
      check(current);
  }
  resultBindings.Add(new JObject{
      ["kind"]="layer",
      ["id"]=logical,
      ["installedLayer"]=target,
      ["viewId"]=view,
      ["company"]=Session.CompanyID,
      ["fingerprint"]=expected,
      ["baseFingerprint"]=baseHash,
      ["observedState"]=current==null?"missing":"present"
  });
  activity("Checking customization layer - "+logical,"running",view+"/"+target);
  if(iMode=="plan")continue;if(prior==null)throw new Ice.BLException("Layer ownership must be recorded before provisioning.");
  if(iMode=="delete"){
      if(current!=null)this.CallService<Ice.Contracts.MetaFXSvcContract>(svc=>svc.DeleteLayer(request));
      if(read()!=null)throw new Ice.BLException("Layer remains after deletion.");
      activity("Customization layer - deleted and verified","complete",target);
      continue;
  }
  if(current==null){if(iMode=="verify")throw new Ice.BLException("Owned layer is missing.");
   var record=new JObject{
       ["Company"]=Session.CompanyID,
       ["ProductID"]="EP",
       ["TypeCode"]="KNTCCustLayer",
       ["Key1"]=target,
       ["Key2"]=view,
       ["Key3"]="Desktop",
       ["Description"]="",
       ["LastUpdated"]=DateTime.UtcNow,
       ["LastUpdatedBy"]=Session.UserID,
       ["Version"]=DateTime.UtcNow.ToString("o"),
       ["DataBaseVersion"]=0,
       ["CommentText"]="Inlay:"+(string)manifest["appId"],
       ["CGCCode"]="",
       ["SystemFlag"]=false,
       ["SysRevID"]="AAAAAAAAAAA=",
       ["SysRowID"]=Guid.NewGuid(),
       ["OnMenu"]=true,
       ["Duplicate"]=false,
       ["Cosmetic"]=false,
       ["Content"]=content.ToString(Newtonsoft.Json.Formatting.None)
   };
   for(int n=1;n<=5;n++){
       record["SysCharacter"+n.ToString("00")]="";
       record["SysNumber"+n.ToString("00")]=0;
       record["SysDate"+n.ToString("00")]=null;
   }
   for(int n=1;n<=7;n++)record["SysCheckBox"+n.ToString("00")]=false;
   byte[] archive;
   using(var stream=new System.IO.MemoryStream()){
       using(var z=new System.IO.Compression.ZipArchive(stream,System.IO.Compression.ZipArchiveMode.Create,true)){
           var part=z.CreateEntry("Layers/"+view+"/"+target+".jsonc");
           using(var writer=new System.IO.StreamWriter(part.Open(),new System.Text.UTF8Encoding(false)))
               writer.Write(record.ToString(Newtonsoft.Json.Formatting.None));
       }
       archive=stream.ToArray();
   }
   // Native import requires overwrite for an existing base. Archive contains exactly one absence-checked owned layer, no base entries.
   this.CallService<Ice.Contracts.MetaFXSvcContract>(svc=>svc.ImportLayers(new Epicor.MetaFX.Core.Models.ImportLayerRequest{
       content=Convert.ToBase64String(archive),overwrite=true,overrideCompanyId=Session.CompanyID
   }));
  }
  var after=read();
  if(after==null)throw new Ice.BLException("Layer import was not confirmed.");
  check(after);
  checkBase();
  activity("Customization layer - verified","complete",target);
 }
 oBindings=resultBindings.ToString(Newtonsoft.Json.Formatting.None);oSuccess=true;
}catch(Exception ex){
    if(!(ex is Ice.BLException))Ice.Diagnostics.Log.WriteEntry("Inlay layers: "+ex.ToString());
    oMessage=ex is Ice.BLException?ex.Message:"Customization layer operation failed. Inspect before retrying.";
}
