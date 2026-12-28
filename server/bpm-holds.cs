oSuccess=false;oBinding="";oMessage="";
try{
 if(!new[]{"plan","stage","verify","delete"}.Contains(iMode)||string.IsNullOrWhiteSpace(iOwner))throw new Ice.BLException("Invalid BPM hold operation.");
 {
     var user=Session.User;
     if(user==null||user.UserDisabled||!Session.SecurityManager)
         throw new Ice.BLException("Security administrator access is required to manage BPM hold types.");
 }
 JObject data;
 using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(iHoldData))){
     reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;
     data=JObject.Load(reader);
 }
 if(data.Properties().Count()!=1||!(data["BpHoldType"] is JArray)||((JArray)data["BpHoldType"]).Count!=1||!(data[
     "BpHoldType"
 ][0] is JObject))
     throw new Ice.BLException(
         "Package exactly one hold type. Hold attachments and history are business data and cannot be provisioned."
     );
 var row=data["BpHoldType"][0].ToObject<Ice.Tablesets.BpHoldTypeRow>();string sourceId=row.HoldTypeID;
 if(string.IsNullOrWhiteSpace(sourceId)||row.SystemFlag||row.HistoryLength<0)throw new Ice.BLException("Invalid or system-owned BPM hold type.");
 if(string.IsNullOrWhiteSpace(row.SystemCode))throw new Ice.BLException("BPM hold system code must be explicit before planning.");
 Func<string,string> hash=value=>{
     using(var sha=System.Security.Cryptography.SHA256.Create())
         return BitConverter.ToString(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(value))).Replace("-","").ToLowerInvariant();
 };
 var ignored=new HashSet<string>{"SysRevID","SysRowID","RowMod","BitFlag","SpecifiedProperties"};
 Func<Ice.Tablesets.BpHoldTypeRow,string> fingerprint=value=>hash(new JObject(JObject.FromObject(value)
     .Properties()
     .Where(p=>!ignored.Contains(p.Name))
     .OrderBy(p=>p.Name,StringComparer.Ordinal)
     .Select(p=>new JProperty(p.Name,p.Value.DeepClone()))).ToString(Newtonsoft.Json.Formatting.None));
 row.Company=Session.CompanyID;
 // Native HoldTypeID format is x(20); collisions are refused by receipt checks.
 string target="IH"+hash(Session.CompanyID+"\n"+iOwner+"\n"+fingerprint(row)).Substring(0,18);
 row.HoldTypeID=target;row.SysRevID=0;row.SysRowID=Guid.Empty;row.RowMod="A";string expected=fingerprint(row);
 var prior=string.IsNullOrWhiteSpace(iOwned)?null:JObject.Parse(iOwned);
 if(prior!=null
     &&((string)prior["kind"]!="bpm-hold"
         ||(string)prior["company"]!=Session.CompanyID
         ||(string)prior["owner"]!=iOwner
         ||(string)prior["installedHold"]!=target
         ||(string)prior["fingerprint"]!=expected))
     throw new Ice.BLException("BPM hold ownership receipt differs from its package.");
 Func<Ice.Tablesets.BpHoldsTableset> read=()=>{
     Ice.Tablesets.BpHoldsTableset result=null;
     this.CallService<Ice.Contracts.BpHoldsSvcContract>(svc=>{
         try{result=svc.GetByID(target);}catch(Ice.Common.RecordNotFoundException){}
     });
     return result;
 };
 var current=read();
 Action<Ice.Tablesets.BpHoldsTableset> check=currentData=>{
     if(currentData.BpHoldType.Count!=1
         ||currentData.BpHoldType[0].Company!=Session.CompanyID
         ||fingerprint(currentData.BpHoldType[0])!=expected)
         throw new Ice.BLException("BPM hold native content differs from its package.");
 };
 if(current!=null){if(prior==null)throw new Ice.BLException("BPM hold exists without matching ownership.");check(current);}
 oBinding=new JObject{
     ["kind"]="bpm-hold",
     ["company"]=Session.CompanyID,
     ["owner"]=iOwner,
     ["sourceHold"]=sourceId,
     ["installedHold"]=target,
     ["fingerprint"]=expected,
     ["observedState"]=current==null?"missing":"present",
     ["hasBusinessData"]=current!=null&&(current.BpHoldAttachment.Count>0||current.BpHoldAttachHist.Count>0)
 }.ToString(Newtonsoft.Json.Formatting.None);
 if(iMode=="plan"){oSuccess=true;return;}
 if(prior==null)throw new Ice.BLException("Persist BPM hold ownership before mutation.");
 if(iMode=="stage"&&current==null){
     var desired=new Ice.Tablesets.BpHoldsTableset();
     desired.BpHoldType.Add(row);
     this.CallService<Ice.Contracts.BpHoldsSvcContract>(svc=>svc.Update(ref desired));
     current=read();
 }
 if(iMode=="delete"){
  if(current!=null){
   if(current.BpHoldAttachment.Count>0||current.BpHoldAttachHist.Count>0)
       throw new Ice.BLException("BPM hold has business attachments or history and must be retained.");
   this.CallService<Ice.Contracts.BpMethodSvcContract>(svc=>{
       foreach(string sourceKind in new[]{"BO","DB","DQ"}){
           bool more;
           var directives=svc.GetRowsEx(sourceKind,"","",0,0,out more);
           if(more)throw new Ice.BLException("BPM reference inspection is incomplete; hold deletion refused.");
           if(directives.BpDirective.Any(d=>(d.Body??"").IndexOf(target,StringComparison.OrdinalIgnoreCase)>=0))
               throw new Ice.BLException("BPM hold is still referenced by a directive.");
       }
   });
   var fresh=read();
   if(fresh==null)throw new Ice.BLException("BPM hold changed during deletion review.");
   check(fresh);
   if(fresh.BpHoldAttachment.Count>0||fresh.BpHoldAttachHist.Count>0)
       throw new Ice.BLException("BPM hold acquired business data during deletion review.");
   this.CallService<Ice.Contracts.BpHoldsSvcContract>(svc=>svc.DeleteByID(target));
   if(read()!=null)throw new Ice.BLException("BPM hold deletion readback failed.");
  }
 }else{if(current==null)throw new Ice.BLException("Owned BPM hold is missing.");check(current);}
 oSuccess=true;
}catch(Exception ex){
    if(!(ex is Ice.BLException))Ice.Diagnostics.Log.WriteEntry("Inlay BPM holds: "+ex.ToString());
    oMessage=ex is Ice.BLException?ex.Message:"BPM hold "+iMode+" failed ("+"server exception"+"): "+ex.Message;
}
