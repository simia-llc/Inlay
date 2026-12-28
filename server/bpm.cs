// Native exception and compiler text can name server paths, hosts, addresses or connection settings. Text from Epicor
// passes through this filter before it is returned or stored: secrets, URLs, paths, addresses and host names are
// replaced with placeholders. Messages Inlay writes itself are marked (inlayMessage) and pass unchanged.
Func<string,string> redact=text=>{
    if(String.IsNullOrEmpty(text))return text;
    var rx=System.Text.RegularExpressions.RegexOptions.IgnoreCase;
    text=System.Text.RegularExpressions.Regex.Replace(text,"\\b[a-z][a-z0-9+.-]*://[^\\s\"'<>)]+","<url>",rx);
    text=System.Text.RegularExpressions.Regex.Replace(text,"(\\bInvalid\\s+API[\\s_-]*Key\\b\\s*[:=]?\\s*)(\"(?:[^\"\\\\]|\\\\.)*\"|'(?:[^'\\\\]|\\\\.)*'|[^\\s,;]+?)(?=[.,;]?(?:\\s|$))","$1<hidden>",rx);
    text=System.Text.RegularExpressions.Regex.Replace(text,"(\\b(?:password|pwd|passwd|token|access[_ -]?token|api[_ -]?key|apikey|secret|client[_ -]?secret|authorization|user id|uid|data source|server|host|initial catalog|database)\\s*[=:]\\s*)((?:Bearer|Basic)\\s+\\S+|\"(?:[^\"\\\\]|\\\\.)*\"|'(?:[^'\\\\]|\\\\.)*'|[^;,\\s]+)","$1<hidden>",rx);
    text=System.Text.RegularExpressions.Regex.Replace(text,"\\b(Bearer|Basic)\\s+[A-Za-z0-9._~+/=-]{8,}","$1 <hidden>",rx);
    text=System.Text.RegularExpressions.Regex.Replace(text,"(?:\\b[A-Za-z]:[\\\\/]|\\\\\\\\[^\\\\\\s]+\\\\|(?<![\\w.])/(?=[^\\s/]+/))(?:[^\\\\/\\r\\n\"'<>|*?():]+[\\\\/])*[^\\s\\\\/\"'<>|*?():]*","<path>");
    text=System.Text.RegularExpressions.Regex.Replace(text,"\\b(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d+)?\\b","<address>");
    text=System.Text.RegularExpressions.Regex.Replace(text,"\\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:local|lan|corp|internal|intra|intranet|test|example|localdomain|home|com|net|org|io|cloud|biz|info)\\b(?::\\d+)?","<host>",rx);
    return text;
};
// Marks a message Inlay wrote itself; only marked messages are returned unfiltered.
Func<string,Ice.BLException> inlayMessage=text=>{var e=new Ice.BLException(text);e.Data["Inlay.Message"]=true;return e;};
Func<Exception,bool> isInlayMessage=e=>e is Ice.BLException&&Equals(e.Data["Inlay.Message"],true);
oSuccess=false;oBindings="";oMessage="";
try{
 if(!new[]{"plan","stage","verify","verify-disabled","finalize","disable","delete"}.Contains(iMode))throw new Ice.BLException("Invalid BPM operation.");
 var packageContext=UsePackageContext(iContext);
 JObject manifest;
 using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(packageContext.Manifest))){
     reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;
     manifest=JObject.Load(reader);
 }
 var declared=manifest["inlay"]?["bpm"];
 if(declared!=null&&!(declared is JArray))throw new Ice.BLException("Invalid BPM declarations.");
 var declarations=declared as JArray??new JArray();
 bool globalManager=false;
 if(declarations.Count>0){
     var u=Session.User;
     if(u==null||u.UserDisabled||!Session.SecurityManager)
         throw new Ice.BLException("Security administrator access is required to manage BPM directives.");
     globalManager=Session.GlobalSecurityManager;
 }
 // Check every declaration before any directive can be staged or changed.
 if(declarations.Any(d=>(string)d["scope"]=="global")){
  if(!globalManager)throw new Ice.BLException("Global BPM scope requires Global Security Manager access. No BPM directives were changed.");
  {
      if(!Session.GlobalSecurityManager||!Session.IsMultiTenant)
          throw new Ice.BLException(
              "Global BPM scope requires an authorized Global Security Manager session in a multi-tenant environment. No BPM directives were changed."
          );
  }
 }
 var owned=JArray.Parse(iOwned??"[]");var bindings=new JArray();var logicalIds=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
 Func<string,string> digest=text=>{
     using(var sha=System.Security.Cryptography.SHA256.Create())
         return BitConverter.ToString(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(text))).Replace("-","").ToLowerInvariant();
 };
 Func<string,JObject> parseKinetic=text=>{
     using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(text))){
         reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;
         return JObject.Load(reader);
     }
 };
 Func<JToken,JToken> canonical=null;
 canonical=value=>value is JObject
     ?new JObject(((JObject)value).Properties()
         .OrderBy(p=>p.Name,StringComparer.Ordinal)
         .Select(p=>new JProperty(p.Name,canonical(p.Value))))
     :value is JArray
     ?new JArray(((JArray)value).Select(v=>canonical(v)))
     :value.DeepClone();
 // Native Newtonsoft deserialization reads metadata before ordinary properties.
 // Preserve all values and array order; only normalize object property order.
 Func<string,int> metadataOrder=name=>name=="$id"?0:name=="$ref"?1:name=="$type"?2:name=="$values"?3:4;
 Func<JToken,JToken> nativeJson=null;
 nativeJson=value=>value is JObject
     ?new JObject(((JObject)value).Properties()
         .OrderBy(p=>metadataOrder(p.Name))
         .ThenBy(p=>p.Name,StringComparer.Ordinal)
         .Select(p=>new JProperty(p.Name,nativeJson(p.Value))))
     :value is JArray
     ?new JArray(((JArray)value).Select(v=>nativeJson(v)))
     :value.DeepClone();
 // GetKineticDirective names the .NET type of every list, dictionary and link table. Kinetic 2024.2 cannot read those
 // names back ("Error resolving type specified in JSON"), and no release needs them, so the copy sent for validation
 // carries plain containers. Names of workflow steps and actions stay.
 Func<JToken,JToken> plainContainers=null;
 plainContainers=value=>{
     if(value is JArray)return new JArray(((JArray)value).Select(v=>plainContainers(v)));
     var item=value as JObject;
     if(item==null)return value.DeepClone();
     string clr=item["$type"]?.Type==JTokenType.String?(string)item["$type"]:"";
     bool container=clr.StartsWith("System.Collections.Generic.",StringComparison.Ordinal)
         ||clr.StartsWith("Ice.Lib.Blaq.Json.Converters.LinkConverter,",StringComparison.Ordinal);
     if(container&&item["$values"] is JArray)return plainContainers(item["$values"]);
     return new JObject(item.Properties()
         .Where(p=>!container||p.Name!="$type")
         .Select(p=>new JProperty(p.Name,plainContainers(p.Value))));
 };
 Func<System.IO.Compression.ZipArchive,string,byte[]> readEntry=(zip,path)=>{
     var e=zip.GetEntry(path);
     if(e==null)throw new Ice.BLException("BPM package entry missing.");
     using(var input=e.Open())using(var output=new System.IO.MemoryStream()){
         input.CopyTo(output);
         if(output.Length!=e.Length)throw new Ice.BLException("BPM entry length mismatch.");
         return output.ToArray();
     }
 };
 foreach(var declaration in declarations){
  string logical=(string)declaration["id"],
      path=(string)declaration["path"],
      source=(string)declaration["source"],
      method=(string)declaration["method"],
      phase=(string)declaration["phase"],
      scope=(string)declaration["scope"];
  Guid sourceId;
  if(!System.Text.RegularExpressions.Regex.IsMatch(logical??"","^[A-Za-z][A-Za-z0-9_-]*\\z")
      ||!logicalIds.Add(logical)
      ||!System.Text.RegularExpressions.Regex.IsMatch(path??"","^bpm/[A-Za-z0-9][A-Za-z0-9._-]*\\.bpm\\z")
      ||!new[]{"BO","DB"}.Contains(source)
      ||!System.Text.RegularExpressions.Regex.IsMatch(method??"","^(Ice|Erp)\\.[A-Za-z][A-Za-z0-9_.]*\\z")
      ||!Guid.TryParse((string)declaration["directiveId"],out sourceId)
      ||sourceId==Guid.Empty
      ||declaration["enabled"]?.Type!=JTokenType.Boolean
      ||declaration["order"]?.Type!=JTokenType.Integer
      ||(int)declaration["order"]<0)
      throw new Ice.BLException("Invalid BPM declaration.");
  int type=source=="BO"?(phase=="pre"?1:phase=="base"?2:phase=="post"?3:-1):(phase=="in-transaction"?0:phase=="standard"?1:-1),
      visibility=scope=="company"?0:scope=="tenant"?1:scope=="global"?2:-1;
  if(type<0||visibility<0)throw new Ice.BLException("BPM phase or scope must be explicit.");
  var nativeBytes=packageContext.Read(path);
  var methods=new List<JObject>();
  var arguments=new List<JObject>();
  var directives=new List<JObject>();
  var forms=new Dictionary<string,JObject>(StringComparer.Ordinal);
  var holds=new Dictionary<string,JObject>(StringComparer.Ordinal);
  using(var zip=new System.IO.Compression.ZipArchive(new System.IO.MemoryStream(nativeBytes),System.IO.Compression.ZipArchiveMode.Read)){
   if(zip.GetEntry("version")==null
       ||zip.GetEntry("BpMethodDataset")==null
       ||zip.Entries.Select(e=>e.FullName).Distinct(StringComparer.OrdinalIgnoreCase).Count()!=zip.Entries.Count)
       throw new Ice.BLException("Invalid BPM package streams.");
   foreach(var entry in zip.Entries.Where(e=>e.FullName!="version"&&e.FullName!="BpMethodDataset")){
    // Native column widths: HoldTypeID x(20) (bpm-holds.cs) and FormId x(15)
    // (Epicor data dictionary; bpm-forms.cs).
    if(entry.FullName.StartsWith("BpHolds_",StringComparison.Ordinal)){
     string holdId=entry.FullName.Substring("BpHolds_".Length);
     if(string.IsNullOrWhiteSpace(holdId)||holdId.Length>20)throw new Ice.BLException("Invalid BPM hold identity.");
     var holdXml=new System.Xml.XmlDocument{XmlResolver=null};
     using(var stream=new System.IO.MemoryStream(readEntry(zip,entry.FullName)))
         using(var reader=System.Xml.XmlReader.Create(
             stream,
             new System.Xml.XmlReaderSettings{
                 DtdProcessing=System.Xml.DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument = 0
             }
         ))
             holdXml.Load(reader);
     var rows=new JArray();
     foreach(System.Xml.XmlNode element in holdXml.DocumentElement.ChildNodes){
      if(element.NodeType!=System.Xml.XmlNodeType.Element||element.NamespaceURI=="http://www.w3.org/2001/XMLSchema")continue;
      if(element.LocalName!="BpHoldType")throw new Ice.BLException("Hold attachments and history are business data and cannot be provisioned.");
      var row=new JObject();
      foreach(System.Xml.XmlNode field in element.ChildNodes){
       if(field.NodeType!=System.Xml.XmlNodeType.Element)continue;
       if(row[field.LocalName]!=null||field.ChildNodes.Cast<System.Xml.XmlNode>().Any(n=>n.NodeType==System.Xml.XmlNodeType.Element))
        throw new Ice.BLException("Invalid BPM hold field.");
       row[field.LocalName]=field.InnerText;
      }
      if((string)row["HoldTypeID"]!=holdId)throw new Ice.BLException("BPM hold contains unrelated rows.");
      rows.Add(row);
     }
     holds.Add(holdId,new JObject{["BpHoldType"]=rows});continue;
    }
    if(!entry.FullName.StartsWith("BpmDataForm_",StringComparison.Ordinal))
        throw new Ice.BLException("This BPM dependency requires a dedicated provisioning handler: "+entry.FullName);
    string formId=entry.FullName.Substring("BpmDataForm_".Length);
    if(string.IsNullOrWhiteSpace(formId)||formId.Length>15)throw new Ice.BLException("Invalid BPM form identity.");
    var formXml=new System.Xml.XmlDocument{XmlResolver=null};
    using(var stream=new System.IO.MemoryStream(readEntry(zip,entry.FullName)))
        using(var reader=System.Xml.XmlReader.Create(
            stream,
            new System.Xml.XmlReaderSettings{
                DtdProcessing=System.Xml.DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument = 0
            }
        ))
            formXml.Load(reader);
    var data=new JObject();foreach(string table in new[]{"IPForm","IPFormBPAction","IPFormCtrl","IPFormCtrlValues"})data[table]=new JArray();
    foreach(System.Xml.XmlNode element in formXml.DocumentElement.ChildNodes){
     if(element.NodeType!=System.Xml.XmlNodeType.Element||element.NamespaceURI=="http://www.w3.org/2001/XMLSchema")continue;
     if(data[element.LocalName]==null)throw new Ice.BLException("Unknown BPM form table.");
     var row=new JObject();
     foreach(System.Xml.XmlNode field in element.ChildNodes){
      if(field.NodeType!=System.Xml.XmlNodeType.Element)continue;
      if(row[field.LocalName]!=null||field.ChildNodes.Cast<System.Xml.XmlNode>().Any(n=>n.NodeType==System.Xml.XmlNodeType.Element))
       throw new Ice.BLException("Invalid BPM form field.");
      row[field.LocalName]=field.InnerText;
     }
     if((string)row["FormId"]!=formId)throw new Ice.BLException("BPM form contains unrelated rows.");
     ((JArray)data[element.LocalName]).Add(row);
    }
    forms.Add(formId,data);
   }
   var xml=new System.Xml.XmlDocument{XmlResolver=null};
   using(var stream=new System.IO.MemoryStream(readEntry(zip,"BpMethodDataset")))
       using(var reader=System.Xml.XmlReader.Create(
           stream,
           new System.Xml.XmlReaderSettings{
               DtdProcessing=System.Xml.DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument = 0
           }
       ))
           xml.Load(reader);
   foreach(System.Xml.XmlNode element in xml.DocumentElement.ChildNodes){
       if(element.NodeType!=System.Xml.XmlNodeType.Element||element.NamespaceURI=="http://www.w3.org/2001/XMLSchema")
           continue;
       var row=new JObject();
       foreach(System.Xml.XmlNode field in element.ChildNodes){
           if(field.NodeType!=System.Xml.XmlNodeType.Element)continue;
           if(row[field.LocalName]!=null)throw new Ice.BLException("Duplicate BPM field.");
           row[field.LocalName]=field.InnerText;
       }
    if(element.LocalName=="BpMethod")methods.Add(row);
    else if(element.LocalName=="BpArgument")arguments.Add(row);
    else if(element.LocalName=="BpDirective")directives.Add(row);
    else throw new Ice.BLException("Unknown BPM dataset table.");
   }
  }
  if(methods.Count!=1
      ||directives.Count!=1
      ||methods.Any(r=>(string)r["Source"]!=source||(string)r["BpMethodCode"]!=method)
      ||arguments.Any(r=>(string)r["Source"]!=source||(string)r["BpMethodCode"]!=method))
      throw new Ice.BLException("BPM package must contain exactly its declared method and directive.");
  var original=directives[0].ToObject<Ice.Tablesets.BpDirectiveRow>();
  if(original.DirectiveID!=sourceId
      ||original.Source!=source
      ||original.BpMethodCode!=method
      ||original.DirectiveType!=type
      ||original.VisibilityScope!=visibility
      ||original.Order!=(int)declaration["order"]
      ||original.IsEnabled!=(bool)declaration["enabled"]
      ||original.IsProtected
      ||string.IsNullOrWhiteSpace(original.Body))
      throw new Ice.BLException("BPM source directive differs from its declaration.");
  bool kineticBody=!original.Body.TrimStart().StartsWith("<");
  string seed=digest(Session.CompanyID+"\n"+(string)manifest["appId"]+"\n"+(string)manifest["revision"]+"\n"+logical
      +"\n"+digest(Convert.ToBase64String(nativeBytes))),
      name="InlayD"+seed.Substring(0,24);
  Guid target=new Guid(seed.Substring(0,32));
  var expected=JObject.FromObject(original);
  expected["DirectiveID"]=target;
  expected["Name"]=name;
  expected["DirectiveGroup"]=name;
  expected["Company"]=Session.CompanyID;
  expected["IsEnabled"]=false;
  expected["SysRevID"]=0;
  expected["SysRowID"]=Guid.Empty;
  expected["RowMod"]="A";
  var prior=owned.FirstOrDefault(b=>(string)b["kind"]=="bpm"&&(string)b["installedDirective"]==target.ToString()&&(string)b["company"]==Session.CompanyID);
  var formBindings=new JArray();var holdBindings=new JArray();string formOwner=(string)manifest["appId"]+":"+(string)manifest["revision"]+":"+logical;
  foreach(var form in forms){
      var receipt=(prior?["forms"] as JArray??new JArray()).FirstOrDefault(f=>(string)f["sourceForm"]==form.Key);
      var result=this.ThisLib.BpmForms(
          "plan",
          formOwner,
          form.Value.ToString(Newtonsoft.Json.Formatting.None),
          receipt?.ToString(Newtonsoft.Json.Formatting.None)??""
      );
      if(!result.oSuccess)throw new Ice.BLException(result.oMessage);
      formBindings.Add(JObject.Parse(result.oBinding));
  }
  foreach(var hold in holds){
      var receipt=(prior?["holds"] as JArray??new JArray()).FirstOrDefault(h=>(string)h["sourceHold"]==hold.Key);
      var result=this.ThisLib.BpmHolds(
          "plan",
          formOwner,
          hold.Value.ToString(Newtonsoft.Json.Formatting.None),
          receipt?.ToString(Newtonsoft.Json.Formatting.None)??""
      );
      if(!result.oSuccess)throw new Ice.BLException(result.oMessage);
      holdBindings.Add(JObject.Parse(result.oBinding));
  }
  if(original.Body.TrimStart().StartsWith("<")){
   var body=new System.Xml.XmlDocument{XmlResolver=null};
   using(var reader=System.Xml.XmlReader.Create(
       new System.IO.StringReader(original.Body),
       new System.Xml.XmlReaderSettings{DtdProcessing=System.Xml.DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument = 0}
   ))
       body.Load(reader);
   var used=new HashSet<string>();
   foreach(System.Xml.XmlElement action in body.SelectNodes("//*"))if(action.LocalName=="BpmDataFormAction"||action.LocalName=="BpmDataFormAction2"){
    string formId=action.GetAttribute("FormId");
    if(string.IsNullOrWhiteSpace(formId))continue;
    if(!string.IsNullOrWhiteSpace(action.GetAttribute("CustomizationKey1")))
        throw new Ice.BLException("BPM form customizations require their dedicated provisioning handler.");
    var binding=formBindings.FirstOrDefault(f=>(string)f["sourceForm"]==formId);
    if(binding==null)throw new Ice.BLException("Package the referenced BPM form explicitly: "+formId);
    action.SetAttribute("FormId",(string)binding["installedForm"]);
    used.Add(formId);
   }
   var usedHolds=new HashSet<string>();
   foreach(System.Xml.XmlElement action in body.SelectNodes("//*"))if(
       new[]{"HoldCondition","AttachHoldAction","RemoveHoldAction"}.Contains(action.LocalName)
   ){
    string holdId=action.GetAttribute("HoldType");
    if(string.IsNullOrWhiteSpace(holdId))continue;
    var binding=holdBindings.FirstOrDefault(h=>(string)h["sourceHold"]==holdId);
    if(binding==null)throw new Ice.BLException("Package the referenced BPM hold explicitly: "+holdId);
    action.SetAttribute("HoldType",(string)binding["installedHold"]);
    usedHolds.Add(holdId);
   }
   if(used.Count!=forms.Count||usedHolds.Count!=holds.Count)
       throw new Ice.BLException("BPM package contains an unreferenced form or hold.");
   if(forms.Count>0||holds.Count>0)expected["Body"]=body.OuterXml;
  }else{
   var body=parseKinetic(original.Body);var usedForms=new HashSet<string>();var usedHolds=new HashSet<string>();
   foreach(var action in body.DescendantsAndSelf().OfType<JObject>()){
    string actionType=((string)action["$type"]??"").Split(',')[0].Trim();
    if(actionType=="Ice.Lib.Bpm.Model.Actions.BpmDataFormAction"||actionType=="Ice.Lib.Bpm.Model.Actions.BpmDataFormAction2"){
     string formId=(string)action["FormId"];
     if(string.IsNullOrWhiteSpace(formId))continue;
     if(!string.IsNullOrWhiteSpace((string)action["CustomizationKey1"]))
         throw new Ice.BLException("BPM form customizations require their dedicated provisioning handler.");
     var binding=formBindings.FirstOrDefault(f=>(string)f["sourceForm"]==formId);
     if(binding==null)throw new Ice.BLException("Package the referenced BPM form explicitly: "+formId);
     action["FormId"]=binding["installedForm"].DeepClone();
     usedForms.Add(formId);
    }else if(actionType=="Ice.Lib.Bpm.Model.Conditions.HoldCondition"
        ||actionType=="Ice.Lib.Bpm.Model.Actions.AttachHoldAction"
        ||actionType=="Ice.Lib.Bpm.Model.Actions.RemoveHoldAction"){
     string holdId=(string)action["HoldType"];
     if(string.IsNullOrWhiteSpace(holdId))continue;
     var binding=holdBindings.FirstOrDefault(h=>(string)h["sourceHold"]==holdId);
     if(binding==null)throw new Ice.BLException("Package the referenced BPM hold explicitly: "+holdId);
     action["HoldType"]=binding["installedHold"].DeepClone();
     usedHolds.Add(holdId);
    }
   }
   if(usedForms.Count!=forms.Count||usedHolds.Count!=holds.Count)
       throw new Ice.BLException("BPM package contains an unreferenced form or hold.");
   expected["Body"]=nativeJson(body).ToString(Newtonsoft.Json.Formatting.None);
  }
  Action<string> formOperation=mode=>{
      foreach(var form in forms){
          var receipt=(prior?["forms"] as JArray??new JArray()).FirstOrDefault(f=>(string)f["sourceForm"]==form.Key);
          if(receipt==null)throw new Ice.BLException("Persist BPM form ownership before provisioning.");
          if(mode=="delete"&&(bool?)receipt["retainOnDelete"]==true)continue;
          var result=this.ThisLib.BpmForms(
              mode,
              formOwner,
              form.Value.ToString(Newtonsoft.Json.Formatting.None),
              receipt.ToString(Newtonsoft.Json.Formatting.None)
          );
          if(!result.oSuccess)throw new Ice.BLException(result.oMessage);
          activity("BPM form - "+mode,"complete",(string)receipt["installedForm"]);
      }
  };
  Action<string> holdOperation=mode=>{
      foreach(var hold in holds){
          var receipt=(prior?["holds"] as JArray??new JArray()).FirstOrDefault(h=>(string)h["sourceHold"]==hold.Key);
          if(receipt==null)throw new Ice.BLException("Persist BPM hold ownership before provisioning.");
          if(mode=="delete"&&(bool?)receipt["retainOnDelete"]==true)continue;
          var result=this.ThisLib.BpmHolds(
              mode,
              formOwner,
              hold.Value.ToString(Newtonsoft.Json.Formatting.None),
              receipt.ToString(Newtonsoft.Json.Formatting.None)
          );
          if(!result.oSuccess)throw new Ice.BLException(result.oMessage);
          activity("BPM hold - "+mode,"complete",(string)receipt["installedHold"]);
      }
  };
  var ignored=new HashSet<string>{
      "SysRevID","SysRowID","RowMod","BitFlag","SpecifiedProperties","IsEnabled","IsUpToDate","CompilerDiagnostics",
      "DisplayOrder","Thumbnail"
  };
  Func<JObject,string> fingerprint=row=>{
      var content=(JObject)row.DeepClone();
      if(kineticBody){
          string bodyText=(string)content["Body"]??"";
          if(bodyText.TrimStart().StartsWith("<"))
              this.CallService<Ice.Contracts.BpMethodSvcContract>(svc=>
                  bodyText=svc.GetKineticDirective((Guid)content["DirectiveID"]));
          content["Body"]=canonical(parseKinetic(bodyText)).ToString(Newtonsoft.Json.Formatting.None);
      }
      return digest(new JObject(content.Properties()
          .Where(p=>!ignored.Contains(p.Name))
          .OrderBy(p=>p.Name,StringComparer.Ordinal)
          .Select(p=>new JProperty(p.Name,p.Value.DeepClone()))).ToString(Newtonsoft.Json.Formatting.None));
  };
  string expectedHash=fingerprint(expected);
  if(prior!=null&&(string)prior["fingerprint"]!=expectedHash)throw new Ice.BLException("BPM ownership receipt differs from its package.");
  if((iMode=="delete"||iMode=="disable")&&prior==null)continue;
  Func<Ice.Tablesets.BpMethodTableset> read=()=>{
      Ice.Tablesets.BpMethodTableset ds=null;
      this.CallService<Ice.Contracts.BpMethodSvcContract>(svc=>{
          bool more;
          ds=svc.GetRowsEx(source,"BpMethodCode = '"+method+"'","DirectiveID = '"+target+"'",0,0,out more);
          if(more)throw new Ice.BLException("BPM readback truncated.");
      });
      return ds;
  };
  Func<string> neighbors=()=>{
      Ice.Tablesets.BpMethodTableset ds=null;
      this.CallService<Ice.Contracts.BpMethodSvcContract>(svc=>{
          bool more;
          ds=svc.GetRowsEx(source,"BpMethodCode = '"+method+"'","",0,0,out more);
          if(more)throw new Ice.BLException("BPM neighboring directive readback truncated.");
      });
      return digest(new JArray(ds.BpDirective.Where(r=>r.DirectiveID!=target).OrderBy(r=>r.DirectiveID).Select(r=>
          new JObject{["id"]=r.DirectiveID,["content"]=fingerprint(JObject.FromObject(r)),["enabled"]=r.IsEnabled})).ToString(
          Newtonsoft.Json.Formatting.None
      ));
  };
  var current=read();if(current.BpDirective.Count>1)throw new Ice.BLException("Duplicate BPM identity.");var found=current.BpDirective.FirstOrDefault();
  if(found!=null&&(prior==null||fingerprint(JObject.FromObject(found))!=expectedHash))
      throw new Ice.BLException("BPM exists without matching ownership or has changed.");
  // Compiler state is intentionally outside the content fingerprint. Inspect
  // its diagnostics independently; cleanup of an owned diagnostic-producing
  // directive must remain possible without enabling or executing it.
  if(found!=null&&!string.IsNullOrEmpty(found.CompilerDiagnostics))activity("BPM compiler diagnostics: "+redact(found.CompilerDiagnostics),"warning",name);
  bindings.Add(new JObject{
      ["kind"]="bpm",
      ["id"]=logical,
      ["installedDirective"]=target.ToString(),
      ["name"]=name,
      ["source"]=source,
      ["method"]=method,
      ["company"]=Session.CompanyID,
      ["fingerprint"]=expectedHash,
      ["enabledIntent"]=declaration["enabled"],
      ["observedState"]=found==null?"missing":"present",
      ["observedEnabled"]=found?.IsEnabled??false,
      ["forms"]=formBindings,
      ["holds"]=holdBindings,
      ["compilerDiagnostics"]=redact(found?.CompilerDiagnostics??"")
  });
  activity("Checking BPM directive - "+logical,"running",name);
  bool existed=found!=null;
  Action<Ice.BO.BpValidationDataSet> inspectValidation=validation=>{
   // Native ValidationInfoServerity: Critical=0, Error=1, Warning=2, Information=3.
   // Warnings belong to the package author; only native errors block activation.
   var items=validation.BpValidation.Cast<Ice.BO.BpValidationDataSet.BpValidationRow>().ToArray();
   bindings.Last["validationDiagnostics"]=JArray.FromObject(items.Select(r=>new{severity=r.Severity,text=r.Text}));
   // One journal write per validation: each activity line rewrites the whole job journal.
   var warnings=items.Where(r=>r.Severity>1&&r.Severity!=3).Select(r=>r.Text).ToArray();
   if(warnings.Length>0)activityLines("BPM "+logical+": "+warnings.Length+" validation "+(warnings.Length==1?"warning":"warnings"),"warning",name,warnings);
   var errors=items.Where(r=>r.Severity==0||r.Severity==1).Select(r=>r.Text).ToArray();
   if(errors.Length>0)throw new Ice.BLException("BPM validation returned errors: "+string.Join("; ",errors));
  };
  if(iMode=="plan")continue;if(prior==null)throw new Ice.BLException("Persist BPM ownership before staging.");
  if(iMode=="stage"){
      formOperation("stage");
      holdOperation("stage");
  }else if(iMode=="verify"||iMode=="verify-disabled"||iMode=="finalize"){
      formOperation("verify");
      holdOperation("verify");
  }
  if(iMode=="stage"&&found==null){
   var ds=new Ice.Tablesets.BpMethodTableset();
   var m=methods[0].ToObject<Ice.Tablesets.BpMethodRow>();
   m.RowMod="";
   ds.BpMethod.Add(m);
   foreach(var a in arguments){
       var row=a.ToObject<Ice.Tablesets.BpArgumentRow>();
       row.RowMod="";
       ds.BpArgument.Add(row);
   }
   ds.BpDirective.Add(expected.ToObject<Ice.Tablesets.BpDirectiveRow>());
   if(!original.Body.TrimStart().StartsWith("<"))
       this.CallService<Ice.Contracts.BpMethodSvcContract>(svc=>{
           var validation=svc.ValidateKineticDirective(ds);
           inspectValidation(validation);
       });
   string neighborsBefore=neighbors();
   // Use the native editor preparation path after the ownership receipt is saved.
   // These APIs register BPM metadata for existing services/tables; they do not create schema.
   var methodParts=method.Split('.');
   this.CallService<Ice.Contracts.BpMethodSvcContract>(svc=>{
    string[] prepared;
    if(source=="DB"){
     if(methodParts.Length!=3||methodParts[2]!="Update")throw new Ice.BLException("Data directive method must identify one existing table update.");
     prepared=svc.PrepareTriggerDefinitions(methodParts[1],true);
    }else{
     if(methodParts.Length!=4||!new[]{"BO","Lib","Proc","Rpt"}.Contains(methodParts[1]))
         throw new Ice.BLException("Method directive must identify one native service method.");
     prepared=svc.RegisterMethodCustomization(methodParts[0].ToUpperInvariant(),methodParts[1],methodParts[2],methodParts[3]);
    }
    if(prepared==null||!prepared.Contains(method,StringComparer.Ordinal))
        throw new Ice.BLException("Native BPM method preparation did not resolve the declared method.");
   });
   if(neighbors()!=neighborsBefore)throw new Ice.BLException("Other directives changed during BPM method preparation. Inspect before continuing.");
   this.CallService<Ice.Contracts.BpMethodSvcContract>(svc=>{if(kineticBody)svc.Update(ref ds);else{var diagnostics=svc.ImportMethod(ds);if(diagnostics!=null){
     var compilerWarnings=diagnostics.Where(d=>IsWarningOnlyCompilerDiagnostic(d.CompileError)).Select(d=>d.CompileError).ToArray();
     if(compilerWarnings.Length>0)
         activityLines(
             "BPM "+logical+": "+compilerWarnings.Length+" compiler "+(compilerWarnings.Length==1?"warning":"warnings"),
             "warning",
             name,
             compilerWarnings
         );
     var errors=diagnostics.Where(d=>!IsWarningOnlyCompilerDiagnostic(d.CompileError)).ToArray();
     if(errors.Length>0)
         throw new Ice.BLException("BPM import returned compiler errors: "
             +JArray.FromObject(errors).ToString(Newtonsoft.Json.Formatting.None)
             +". Inspect the staged directive; no import was replayed.");
    }}});
   if(neighbors()!=neighborsBefore)throw new Ice.BLException("Other directives on this method changed during import. Inspect before continuing.");
   current=read();
   found=current.BpDirective.FirstOrDefault();
   if(found==null||found.IsEnabled||fingerprint(JObject.FromObject(found))!=expectedHash)
       throw new Ice.BLException("Staged BPM readback differs from the package.");
  }
  if((iMode=="stage"||iMode=="finalize"||iMode=="verify"||iMode=="verify-disabled")&&found!=null){
   var candidate=read();
   this.CallService<Ice.Contracts.BpMethodSvcContract>(svc=>{
       foreach(var row in candidate.BpDirective)
           if(row.Body.TrimStart().StartsWith("<"))
               row.Body=plainContainers(parseKinetic(svc.GetKineticDirective(row.DirectiveID))).ToString(Newtonsoft.Json.Formatting.None);
       var validation=svc.ValidateKineticDirective(candidate);
       inspectValidation(validation);
   });
   var compiled=read().BpDirective.FirstOrDefault();
   if(compiled==null)throw new Ice.BLException("Owned BPM disappeared during validation.");
   bindings.Last["compilerDiagnostics"]=redact(compiled.CompilerDiagnostics??"");
   if(!string.IsNullOrEmpty(compiled.CompilerDiagnostics))
       activity("BPM compiler diagnostics: "+redact(compiled.CompilerDiagnostics),"warning",name);
  }
  if(iMode=="stage")
      activity(
          existed?"BPM directive - existing state preserved and validated":"BPM directive - staged disabled and validated",
          existed?"reused":"complete",
          name
      );
  if(iMode=="delete"&&found==null){
      formOperation("delete");
      holdOperation("delete");
      continue;
  }
  if(found==null&&iMode=="verify-disabled")continue;
  if(found==null)throw new Ice.BLException("Owned BPM directive is missing.");
  if(iMode=="delete"&&found.IsEnabled)throw new Ice.BLException("Disable the BPM directive before deletion.");
  bool wanted=iMode=="finalize"&&(bool)declaration["enabled"];
  if(iMode=="delete"||((iMode=="finalize"||iMode=="disable")&&found.IsEnabled!=wanted)){
   var ds=new Ice.Tablesets.BpMethodTableset();
   var row=JObject.FromObject(found).ToObject<Ice.Tablesets.BpDirectiveRow>();
   row.RowMod=iMode=="delete"?"D":"U";
   if(iMode!="delete"){
       row.IsEnabled=wanted;
       var before=JObject.FromObject(found).ToObject<Ice.Tablesets.BpDirectiveRow>();
       before.RowMod="";
       ds.BpDirective.Add(before);
   }
   ds.BpDirective.Add(row);
   string neighborsBefore=neighbors();
   this.CallService<Ice.Contracts.BpMethodSvcContract>(svc=>svc.Update(ref ds));
   if(neighbors()!=neighborsBefore)
       throw new Ice.BLException("Other directives on this method changed during update. Inspect before continuing.");
   found=read().BpDirective.FirstOrDefault();
   if(iMode=="delete"){if(found!=null)throw new Ice.BLException("BPM deletion readback failed.");formOperation("delete");holdOperation("delete");continue;}
   if(found==null||found.IsEnabled!=wanted||fingerprint(JObject.FromObject(found))!=expectedHash)throw new Ice.BLException("BPM state readback failed.");
  }
  if(iMode=="verify"&&found.IsEnabled!=(bool)declaration["enabled"])throw new Ice.BLException("BPM enabled state differs from the active package.");
  // Any version other than the active one of an enabled app keeps its
  // directives disabled; an enabled one there is drift.
  if(iMode=="verify-disabled"&&found.IsEnabled)
      throw new Ice.BLException(
          "BPM directive is enabled, but this version is not the active enabled version. Disable it or repair the app."
      );
 }
 oBindings=bindings.ToString(Newtonsoft.Json.Formatting.None);oSuccess=true;
}catch(Exception ex){
    if(!(ex is Ice.BLException))Ice.Diagnostics.Log.WriteEntry("Inlay BPM: "+ex.ToString());
    oMessage=ex is Ice.BLException?ex.Message:"BPM "+iMode+" failed ("+"server exception"+"): "+ex.Message;
}
