// A native schedule retains this Inlay operation, not a disposable generation
// endpoint. Resolve and verify the active owned package under the actual caller.
var scheduledApp=apps[appId] as JObject;
if(scheduledApp==null||(bool?)scheduledApp["enabled"]!=true||(bool?)scheduledApp["deletionPending"]==true)
    throw new Ice.BLException("Scheduled application is unavailable.");
if(scheduledApp["backendMaintenance"]!=null||scheduledApp["recoveryRequired"]!=null)
    throw new Ice.BLException("Scheduled backend is in maintenance or requires recovery. No Function was invoked.");
checkApp(scheduledApp);
revision=(string)scheduledApp["active"];validateIdentity();
var scheduledVersion=scheduledApp["versions"]?[revision] as JObject;
if(scheduledVersion==null||(bool?)scheduledVersion["deletionPending"]==true||packageKind(scheduledVersion)!="app")
    throw new Ice.BLException("Scheduled application version is unavailable.");
requiredResourcePlan(scheduledVersion);
var scheduledContext=acquireVersion(scheduledVersion);
var scheduledManifest=parseObject(UsePackageContext(scheduledContext).Manifest);
if((string)scheduledManifest["appId"]!=appId||(string)scheduledManifest["revision"]!=revision)throw new Ice.BLException("Scheduled package identity differs.");
var verifiedBackend=this.ThisLib.Backends(scheduledContext,"verify",json(scheduledVersion["bindings"] as JArray??new JArray()),"");
if(!verifiedBackend.oSuccess)throw new Ice.BLException(verifiedBackend.oMessage);
string logicalLibrary=(string)payload["library"],logicalFunction=(string)payload["function"];
var scheduledBindings=JArray.Parse(verifiedBackend.oBindings).Where(b=>(bool?)b["owned"]==true&&(string)b["library"]==logicalLibrary).ToList();
var targets=scheduledBindings.Select(b=>(string)b["installedLibrary"]).Distinct().ToArray();
if(targets.Length!=1)throw new Ice.BLException("Scheduled call requires one verified app-owned backend.");
var endpoints=scheduledBindings.Select(b=>(string)b["functionEndpoints"]?[logicalFunction]
    ??((string)b["function"]==logicalFunction?(string)b["installedFunction"]:null))
    .Where(s=>s!=null)
    .Distinct()
    .ToArray();
if(endpoints.Length>1)throw new Ice.BLException("Scheduled backend endpoint is ambiguous.");
string physicalFunction=endpoints.Length==1?endpoints[0]:logicalFunction;
var named=payload["parameters"] as JObject??new JObject();
if(payload["parameters"]!=null&&!(payload["parameters"] is JObject))throw new Ice.BLException("Scheduled parameters must be a named record.");
object[] arguments=null;
this.CallService<Ice.Contracts.EfxLibraryDesignerSvcContract>(svc=>{
 var backend=svc.GetLibrary(targets[0]);var fn=backend.EfxFunction.SingleOrDefault(f=>f.FunctionID==physicalFunction);
 if(fn==null||fn.Private||fn.Invalid||fn.Disabled)throw new Ice.BLException("Scheduled Function is unavailable.");
 var inputs=backend.EfxFunctionSignature.Where(s=>s.FunctionID==physicalFunction&&!s.Response).OrderBy(s=>s.Order).ToArray();
 if(named.Properties().Count()!=inputs.Length||inputs.Any(p=>named.Property(p.ArgumentName,StringComparison.Ordinal)==null))
     throw new Ice.BLException("Scheduled parameter names differ from the native signature.");
 arguments=inputs.Select(p=>{
     Type type=p.DataType=="System.Data.DataSet"?typeof(System.Data.DataSet):Type.GetType(p.DataType,false);
     if(type==null&&!string.IsNullOrEmpty(p.DataTypeInfo))type=Type.GetType(p.DataType+", "+p.DataTypeInfo,false);
     if(type==null)throw new Ice.BLException("Scheduled parameter CLR type is unavailable: "+p.DataType);
     return named[p.ArgumentName].ToObject(type);
 }).ToArray();
});
// Call retains its native authorization, signature binding, transaction and
// failure semantics. One invocation; unknown outcomes are never retried here.
var dispatched=this.EfxLib.CallLib.Call(targets[0],physicalFunction,arguments,"Throw");
if(!dispatched.Item1)throw new Ice.BLException("Scheduled backend dispatch failed.");
result=new JObject{
    ["appId"]=appId,
    ["revision"]=revision,
    ["library"]=logicalLibrary,
    ["function"]=logicalFunction,
    ["installedLibrary"]=targets[0],
    ["installedFunction"]=physicalFunction,
    ["outputs"]=JArray.FromObject(dispatched.Item2)
};
