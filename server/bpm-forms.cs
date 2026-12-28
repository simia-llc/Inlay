oSuccess=false;oBinding="";oMessage="";
try{
 if(!new[]{"plan","stage","verify","delete"}.Contains(iMode)||string.IsNullOrWhiteSpace(iOwner))throw new Ice.BLException("Invalid BPM form operation.");
 {
     var user=Session.User;
     if(user==null||user.UserDisabled||!Session.SecurityManager)
         throw new Ice.BLException("Security administrator access is required to manage BPM forms.");
 }
 JObject source;
 using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(iFormData))){
     reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;
     source=JObject.Load(reader);
 }
 var allowed=new HashSet<string>{"IPForm","IPFormBPAction","IPFormCtrl","IPFormCtrlValues"};
 if(source.Properties().Any(p=>!allowed.Contains(p.Name)||!(p.Value is JArray))||(source["IPForm"] as JArray)?.Count!=1)
     throw new Ice.BLException("BPM form must contain one parent and only native form tables.");
 string sourceId=(string)source["IPForm"][0]["FormId"];
 if(string.IsNullOrWhiteSpace(sourceId)
     ||source.Properties().SelectMany(p=>(JArray)p.Value).Any(r=>!(r is JObject)||(string)r["FormId"]!=sourceId))
     throw new Ice.BLException("BPM form contains unrelated resource rows.");
 Func<string,string> hash=value=>{
     using(var sha=System.Security.Cryptography.SHA256.Create())
         return BitConverter.ToString(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(value))).Replace("-","").ToLowerInvariant();
 };
 var ignored=new HashSet<string>{"SysRevID","SysRowID","RowMod","BitFlag","SpecifiedProperties"};
 Func<JObject,string> fingerprint=data=>hash(new JObject(allowed.OrderBy(x=>x,StringComparer.Ordinal).Select(table=>
     new JProperty(
     table,
     new JArray(((data[table] as JArray)??new JArray()).Select(row=>new JObject(((JObject)row).Properties()
         .Where(p=>!ignored.Contains(p.Name))
         .OrderBy(p=>p.Name,StringComparer.Ordinal)
         .Select(p=>new JProperty(p.Name,p.Value.DeepClone())))).OrderBy(
         row=>row.ToString(Newtonsoft.Json.Formatting.None),StringComparer.Ordinal
     ))
 ))).ToString(Newtonsoft.Json.Formatting.None));
 // Native FormId is limited to 15 characters. Ownership/content checks reject
 // any truncated-hash collision rather than adopting an existing form.
 string target="IF"+hash(Session.CompanyID+"\n"+iOwner+"\n"+fingerprint(source)).Substring(0,13);
 foreach(var property in source.Properties())foreach(JObject row in (JArray)property.Value){
     row["FormId"]=target;
     row["SysRevID"]=0;
     row["SysRowID"]=Guid.Empty;
     row["RowMod"]="A";
 }
 var desired=new Ice.Tablesets.InfoPromptFormTableset();
 foreach(var row in (source["IPForm"] as JArray)??new JArray())desired.IPForm.Add(row.ToObject<Ice.Tablesets.IPFormRow>());
 foreach(var row in (source["IPFormBPAction"] as JArray)??new JArray())desired.IPFormBPAction.Add(row.ToObject<Ice.Tablesets.IPFormBPActionRow>());
 foreach(var row in (source["IPFormCtrl"] as JArray)??new JArray())desired.IPFormCtrl.Add(row.ToObject<Ice.Tablesets.IPFormCtrlRow>());
 foreach(var row in (source["IPFormCtrlValues"] as JArray)??new JArray())desired.IPFormCtrlValues.Add(row.ToObject<Ice.Tablesets.IPFormCtrlValuesRow>());
 // Epicor supplies an OK button when no ButtonSet is provided. Materialize
 // that default before saving so its content and IDs are covered by the plan.
 if(!desired.IPFormCtrl.Any(row=>row.ControlType=="ButtonSet")){
  string control=new Guid(hash(target+"\nbutton").Substring(0,32)).ToString();
  desired.IPFormCtrl.Add(new Ice.Tablesets.IPFormCtrlRow{
      FormId=target,ControlId=control,DataSource="BPMData.ButtonValue",ControlLabel="",ControlFormat="",Mandatory=false,
      DefaultValue="",DisplayOrder=0,ControlType="ButtonSet",RowMod="A"
  });
  desired.IPFormCtrlValues.Add(new Ice.Tablesets.IPFormCtrlValuesRow{
      FormId=target,
      ControlId=new Guid(hash(target+"\nbutton-value").Substring(0,32)).ToString(),
      ParentId=control,
      ValueMember="",
      DisplayMember="OK",
      ValueSeq=1111,
      RowMod="A"
  });
 }
 string expected=fingerprint(JObject.FromObject(desired));
 var prior=string.IsNullOrWhiteSpace(iOwned)?null:JObject.Parse(iOwned);
 if(prior!=null
     &&((string)prior["kind"]!="bpm-form"
         ||(string)prior["company"]!=Session.CompanyID
         ||(string)prior["owner"]!=iOwner
         ||(string)prior["installedForm"]!=target
         ||(string)prior["fingerprint"]!=expected))
     throw new Ice.BLException("BPM form ownership receipt differs from its package.");
 Func<Ice.Tablesets.InfoPromptFormTableset> read=()=>{
     Ice.Tablesets.InfoPromptFormTableset result=null;
     this.CallService<Ice.Contracts.InfoPromptFormSvcContract>(svc=>{
         try{result=svc.GetByID(target);}catch(Ice.Common.RecordNotFoundException){}
     });
     return result;
 };
 var current=read();
 if(current!=null&&(prior==null||fingerprint(JObject.FromObject(current))!=expected))
     throw new Ice.BLException("BPM form exists without matching ownership or its content changed.");
 oBinding=new JObject{
     ["kind"]="bpm-form",
     ["company"]=Session.CompanyID,
     ["owner"]=iOwner,
     ["sourceForm"]=sourceId,
     ["installedForm"]=target,
     ["fingerprint"]=expected,
     ["observedState"]=current==null?"missing":"present"
 }.ToString(Newtonsoft.Json.Formatting.None);
 if(iMode=="plan"){oSuccess=true;return;}
 if(prior==null)throw new Ice.BLException("Persist BPM form ownership before mutation.");
 if(iMode=="stage"&&current==null){this.CallService<Ice.Contracts.InfoPromptFormSvcContract>(svc=>svc.Update(ref desired));current=read();}
 if(iMode=="delete"){
  if(current!=null){
   // A generated ID contains only safe identifier characters. Search persisted
   // bodies conservatively: any mention, including disabled directives, blocks.
   this.CallService<Ice.Contracts.BpMethodSvcContract>(svc=>{
    foreach(string sourceKind in new[]{"BO","DB","DQ"}){
     bool more;var references=svc.GetRowsEx(sourceKind,"","",0,0,out more);
     if(more)throw new Ice.BLException("BPM reference inspection is incomplete; form deletion was refused.");
     if(references.BpDirective.Any(row=>(row.Body??"").IndexOf(target,StringComparison.OrdinalIgnoreCase)>=0))
         throw new Ice.BLException("BPM form is still referenced by a directive. Remove its references before deletion.");
    }
   });
   var fresh=read();if(fresh==null||fingerprint(JObject.FromObject(fresh))!=expected)throw new Ice.BLException("BPM form changed during deletion review.");
   this.CallService<Ice.Contracts.InfoPromptFormSvcContract>(svc=>svc.DeleteByID(target));
   if(read()!=null)throw new Ice.BLException("BPM form deletion readback failed.");
  }
 }else if(current==null||fingerprint(JObject.FromObject(current))!=expected)throw new Ice.BLException("BPM form native readback differs from its package.");
 oSuccess=true;
}catch(Exception ex){
    if(!(ex is Ice.BLException))Ice.Diagnostics.Log.WriteEntry("Inlay BPM forms: "+ex.ToString());
    oMessage=ex is Ice.BLException?ex.Message:"BPM form "+iMode+" failed ("+"server exception"+"): "+ex.Message;
}
