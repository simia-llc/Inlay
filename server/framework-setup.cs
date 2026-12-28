oReceipt="";
if(!Session.SecurityManager)throw new Ice.BLException("Only an Epicor security manager can set up or repair Inlay for a company. Ask one to run Simia Setup.");
var fwRequest=Newtonsoft.Json.Linq.JObject.Parse(iRequest);
string fwOperation=(string)fwRequest["operation"];
if(!new[]{"inspect","install","repair","empty","configure"}.Contains(fwOperation))throw new Ice.BLException("Unknown framework setup operation.");
__ASSET_HELPERS__
__INSTALLATION_SETTINGS__
string fwCarrier=(string)fwDescriptor["carrierLibrary"],fwNotes=null,fwEntryNotes=null;
// The host entry template travels in its own carrier function (HostEntry) and
// is installed as its own company file, so the launch asset stays small.
var fwEntryPin=fwDescriptor["hostEntry"] as Newtonsoft.Json.Linq.JObject;
bool fwPublished=false;string[] fwCompanies=null;long fwRevision=0;string fwOwner=null;
this.CallService<Ice.Contracts.EfxLibraryDesignerSvcContract>(svc=>{
    var core=svc.GetLibrary((string)fwDescriptor["hostLibrary"]).EfxLibrary.Single();
    var ts=svc.GetLibrary(fwCarrier);var row=ts.EfxLibrary.SingleOrDefault();
    if(row==null)throw new Ice.BLException("Framework carrier is missing. Reinstall this release's carrier.");
    if(core.GlobalID!=new Guid((string)fwDescriptor["hostGlobalId"])
        ||row.GlobalID!=new Guid((string)fwDescriptor["carrierGlobalId"])
        ||row.OwnedByCompany!=core.OwnedByCompany
        ||row.Disabled)
        throw new Ice.BLException("Framework carrier ownership/state differs.");
    fwCompanies=ts.EfxLibraryMapping.Where(m=>m.Allowed).Select(m=>m.Company).Distinct().OrderBy(c=>c).ToArray();
    if(!fwCompanies.Contains(Session.CompanyID))throw new Ice.BLException("Framework carrier is not mapped to this company.");
    fwNotes=ts.EfxFunction.Single(f=>f.FunctionID=="Payload").Notes;fwPublished=row.Published;fwRevision=row.Revision;fwOwner=row.OwnedByCompany;
    if(fwEntryPin!=null){
        var entryFunction=ts.EfxFunction.SingleOrDefault(f=>f.FunctionID=="HostEntry");
        if(entryFunction==null)
            throw new Ice.BLException("Framework carrier lacks this release's host entry template. Reinstall this release's carrier.");
        fwEntryNotes=entryFunction.Notes;
    }
});
// A carrier function is either this release's exact bytes or the small empty receipt.
Func<string,string,long,bool> fwCarrierEmpty=(notes,sha,bytes)=>{
    var parsed=Newtonsoft.Json.Linq.JObject.Parse(notes);
    bool empty=(string)parsed["schema"]=="inlay/framework-carrier/1"&&(string)parsed["state"]=="empty"&&(string)parsed["sha256"]==sha;
    if(empty&&parsed.Properties().Any(p=>!new[]{"schema","state","sha256","restorePublished"}.Contains(p.Name)))
        throw new Ice.BLException("Empty carrier contains unexpected fields.");
    if(!empty&&(System.Text.Encoding.UTF8.GetByteCount(notes)!=bytes||fwHash(System.Text.Encoding.UTF8.GetBytes(notes))!=sha))
        throw new Ice.BLException("Framework carrier payload differs from this release.");
    return empty;
};
var fwCarrierObject=Newtonsoft.Json.Linq.JObject.Parse(fwNotes);
bool fwEmpty=fwCarrierEmpty(fwNotes,(string)fwDescriptor["sha256"],(long)fwDescriptor["bytes"]);
bool fwEntryEmpty=fwEntryPin==null||fwCarrierEmpty(fwEntryNotes,(string)fwEntryPin["sha256"],(long)fwEntryPin["bytes"]);
var fwCurrent=fwRead(Session.CompanyID);
var fwEntry=fwEntryRead(Session.CompanyID);
bool fwCreated=false,fwRepaired=false,fwEntryCreated=false,fwEntryRepaired=false,fwSettingsProtected=false;
Func<Newtonsoft.Json.Linq.JObject,bool> fwEntryReady=meta=>(string)meta["state"]=="verified"||(string)meta["state"]=="not-in-release";
// New framework and settings rows go on fwTrustedCode once it exists in the company, is limited to security
// managers and lets this caller in (the Simia installer creates it). Until then they go on SEC000, as before.
Func<bool> fwSetupProtectable=()=>{
    var record=Ice.TableCache.SecurityTableCache.GetByKey(Session.CompanyID,fwTrustedCode);
    return record!=null&&record.SecurityMgr&&Ice.Manager.Security.CheckSecurityAccess(fwTrustedCode);
};
// A verified file that is not yet on the protected code is copied onto it by install (the old row is then ignored).
Func<Newtonsoft.Json.Linq.JObject,bool> fwNeedsProtection=meta=>(string)meta["state"]=="verified"&&meta["protected"]?.Type==JTokenType.Boolean&&!(bool)meta["protected"]&&fwSetupProtectable();
// Saves the installation settings against the state the caller read. When the protected code is ready the row is
// created there (an unprotected row is then ignored); otherwise the existing row is written in place, as before.
// Confirmed by reading back.
Action<JObject,byte[]> saveInstallationSettings=(settingsCurrent,settingsBytes)=>{
    bool settingsProtect=fwSetupProtectable();
    this.CallService<Ice.Contracts.FileStoreSvcContract>(settingsSvc=>{
        if((string)readInstallationSettings()["hash"]!=(string)settingsCurrent["hash"])throw new Ice.BLException("Installation settings changed before save.");
        if(string.IsNullOrEmpty((string)settingsCurrent["id"])||settingsProtect&&!(bool)settingsCurrent["protected"])
            settingsSvc.Create(
                bytes:settingsBytes,companyID:Session.CompanyID,fileName:installationName,foreignSysRowID:Guid.Empty,
                relatedToSchemaName:"",relatedToTable:"",secCode:settingsProtect?fwTrustedCode:"SEC000",tenantID:Session.TenantID
            );
        else settingsSvc.WriteAllBytes(new Guid((string)settingsCurrent["id"]),settingsBytes);
    });
    var settingsBack=readInstallationSettings();
    if((string)settingsBack["hash"]!=installationHash(settingsBytes)||settingsProtect&&!(bool)settingsBack["protected"])
        throw new Ice.BLException("Installation settings save was not confirmed. Check installation before retrying.");
};
if(fwOperation=="configure"){
    string selected=(string)fwRequest["taskAgentId"];
    if(string.IsNullOrWhiteSpace(selected)||!readInstallationAgents().Any(a=>(string)a==selected))
        throw new Ice.BLException("Select an existing Task Agent. Inlay does not create agents.");
    var current=readInstallationSettings();
    if(fwRequest["expectedSettingsHash"]?.Type!=JTokenType.String
        ||(string)current["hash"]!=(string)fwRequest["expectedSettingsHash"])
        throw new Ice.BLException("Installation settings changed. Check installation before saving again.");
    var settings=(JObject)current["settings"].DeepClone();settings["taskAgentId"]=selected;
    saveInstallationSettings(current,System.Text.Encoding.UTF8.GetBytes(settings.ToString(Newtonsoft.Json.Formatting.None)));
}
if(fwOperation=="install"||fwOperation=="repair"){
    requireInstallationAgent();
    // Writes one pinned company file from carrier bytes: only against the exact
    // state the caller inspected, an invalid file only on reviewed repair, and
    // confirmed by an independent readback. A new row goes on the protected code
    // when it is ready; an unprotected row is then replaced by a new protected one
    // (the old row stays, ignored) rather than written in place. A verified file
    // that is not protected yet is copied from its own verified bytes, so this also
    // works after the carrier was emptied.
    Func<Newtonsoft.Json.Linq.JObject,bool,string,Newtonsoft.Json.Linq.JToken,Func<Newtonsoft.Json.Linq.JObject>,string,bool> writePinned=
        (current,empty,notes,expectedToken,read,label)=>{
        string state=(string)current["state"];
        bool protect=fwSetupProtectable(),copy=state=="verified";
        if(empty&&!copy)throw new Ice.BLException("Reinstall this release's carrier to restore its "+label.ToLowerInvariant()+".");
        if(state=="invalid"&&fwOperation!="repair")throw new Ice.BLException(label+" needs an explicit reviewed repair.");
        var expected=expectedToken as Newtonsoft.Json.Linq.JObject;
        if(expected==null||(string)expected["id"]!=(string)current["id"]||(string)expected["sha256"]!=(string)current["sha256"])
            throw new Ice.BLException(label+" state changed; inspect before retrying.");
        var bytes=copy?fwContent(new Guid((string)current["id"])):System.Text.Encoding.UTF8.GetBytes(notes);bool created=false;
        this.CallService<Ice.Contracts.FileStoreSvcContract>(svc=>{
            var check=read();
            if((string)check["id"]!=(string)expected["id"]||(string)check["sha256"]!=(string)expected["sha256"])
                throw new Ice.BLException(label+" changed before write.");
            if((string)check["state"]=="missing"||protect&&!(bool)check["protected"]){
                svc.Create(
                    bytes:bytes,companyID:Session.CompanyID,fileName:(string)current["name"],foreignSysRowID:Guid.Empty,
                    relatedToSchemaName:"",relatedToTable:"",secCode:protect?fwTrustedCode:"SEC000",tenantID:Session.TenantID
                );
                created=true;
            }
            else svc.WriteAllBytes(new Guid((string)expected["id"]),bytes);
        });
        var written=read();
        if((string)written["state"]!="verified"||protect&&!(bool)written["protected"])
            throw new Ice.BLException(label+" write readback differs; reconcile before retrying.");
        return created;
    };
    // The template file is written and verified first. GetContent starts apps
    // once the launch asset is verified and offers setup only while it is not,
    // so a failed template write must leave the asset unwritten: setup is then
    // offered again instead of apps starting without the template.
    if(!fwEntryReady(fwEntry.Item1)||fwNeedsProtection(fwEntry.Item1)){
        if(writePinned(fwEntry.Item1,fwEntryEmpty,fwEntryNotes,fwRequest["expectedHostEntry"],()=>fwEntryRead(Session.CompanyID).Item1,"Host entry template"))
            fwEntryCreated=true;
        else fwEntryRepaired=true;
        fwEntry=fwEntryRead(Session.CompanyID);
    }
    if((string)fwCurrent.Item1["state"]!="verified"||fwNeedsProtection(fwCurrent.Item1)){
        if(writePinned(fwCurrent.Item1,fwEmpty,fwNotes,fwRequest["expectedAsset"],()=>fwRead(Session.CompanyID).Item1,"Framework asset"))
            fwCreated=true;
        else fwRepaired=true;
        fwCurrent=fwRead(Session.CompanyID);
    }
    // The installation settings go onto the protected code too, so no other user can add or change them later.
    var settingsNow=readInstallationSettings();
    if(fwSetupProtectable()&&!(bool)settingsNow["protected"]){
        saveInstallationSettings(settingsNow,System.Text.Encoding.UTF8.GetBytes(((JObject)settingsNow["settings"]).ToString(Newtonsoft.Json.Formatting.None)));
        fwSettingsProtected=true;
    }
}
var fwDiagnostics=new Newtonsoft.Json.Linq.JArray();
// Only the company that owns the carrier library can change it. In any other mapped company Epicor reads the library
// as frozen and drops a save without an error, while a demote still goes through. Cleanup there changes nothing: it
// is left to a setup in the owning company, and the carrier keeps its bytes and its publication until then. Every
// company's own files are verified first either way, so apps start the same in both.
bool fwCarrierWritable=!string.IsNullOrEmpty(fwOwner)&&string.Equals(fwOwner,Session.CompanyID,StringComparison.OrdinalIgnoreCase);
bool fwCleanupDeferred=false;
if(fwOperation=="empty"&&!fwCarrierWritable){
    if((string)fwCurrent.Item1["state"]!="verified"||!fwEntryReady(fwEntry.Item1))
        throw new Ice.BLException("Verify framework assets before emptying the carrier.");
    var expected=fwRequest["expectedCarrier"] as Newtonsoft.Json.Linq.JObject;
    if(expected==null
        ||(string)expected["notesSha256"]!=fwHash(System.Text.Encoding.UTF8.GetBytes(fwNotes))
        ||fwEntryPin!=null&&(string)expected["hostEntryNotesSha256"]!=fwHash(System.Text.Encoding.UTF8.GetBytes(fwEntryNotes)))
        throw new Ice.BLException("Carrier changed; inspect before cleanup.");
    fwCleanupDeferred=!(fwEmpty&&fwEntryEmpty);
}
else if(fwOperation=="empty"){
    if((string)fwCurrent.Item1["state"]!="verified"||!fwEntryReady(fwEntry.Item1))
        throw new Ice.BLException("Verify framework assets before emptying the carrier.");
    // Carrier bytes may be needed by another mapped company. Retain them unless
    // every required copy can actually be verified through the native service.
    foreach(string company in fwCompanies){
        if((string)fwRead(company).Item1["state"]!="verified"||!fwEntryReady(fwEntryRead(company).Item1))
            throw new Ice.BLException("Carrier is still needed by company "+company+". Complete its setup before cleanup.");
    }
    string noteHash=fwHash(System.Text.Encoding.UTF8.GetBytes(fwNotes));
    var expected=fwRequest["expectedCarrier"] as Newtonsoft.Json.Linq.JObject;
    if(expected==null
        ||(string)expected["notesSha256"]!=noteHash
        ||fwEntryPin!=null&&(string)expected["hostEntryNotesSha256"]!=fwHash(System.Text.Encoding.UTF8.GetBytes(fwEntryNotes)))
        throw new Ice.BLException("Carrier changed; inspect before cleanup.");
    bool restore=fwEmpty?(bool?)fwCarrierObject["restorePublished"]??fwPublished:fwPublished;
    string receipt=new Newtonsoft.Json.Linq.JObject{
        ["schema"]="inlay/framework-carrier/1",["state"]="empty",["sha256"]=fwDescriptor["sha256"],
        ["restorePublished"]=restore
    }.ToString(Newtonsoft.Json.Formatting.None);
    string entryReceipt=fwEntryPin==null?null:new Newtonsoft.Json.Linq.JObject{
        ["schema"]="inlay/framework-carrier/1",["state"]="empty",["sha256"]=fwEntryPin["sha256"]
    }.ToString(Newtonsoft.Json.Formatting.None);
    // A function already emptied keeps its existing receipt.
    string finalNotes=fwEmpty?fwNotes:receipt,finalEntry=fwEntryEmpty?fwEntryNotes:entryReceipt;
    this.CallService<Ice.Contracts.EfxLibraryDesignerSvcContract>(svc=>{
        var ts=svc.GetLibrary(fwCarrier);
        var row=ts.EfxLibrary.Single();
        var f=ts.EfxFunction.Single(x=>x.FunctionID=="Payload");
        var e=fwEntryPin==null?null:ts.EfxFunction.Single(x=>x.FunctionID=="HostEntry");
        if(row.GlobalID!=new Guid((string)fwDescriptor["carrierGlobalId"])
            ||f.Notes!=fwNotes
            ||e!=null&&e.Notes!=fwEntryNotes
            ||row.Published!=fwPublished
            ||row.Revision!=fwRevision)
            throw new Ice.BLException("Carrier changed before cleanup.");
        if(!fwEmpty||!fwEntryEmpty){
            string originalBody=f.Body,originalEntryBody=e?.Body;if(row.Published)svc.DemoteFromProduction(fwCarrier);
            ts=svc.GetLibrary(fwCarrier);
            row=ts.EfxLibrary.Single();
            f=ts.EfxFunction.Single(x=>x.FunctionID=="Payload");
            e=fwEntryPin==null?null:ts.EfxFunction.Single(x=>x.FunctionID=="HostEntry");
            if(row.Published
                ||row.GlobalID!=new Guid((string)fwDescriptor["carrierGlobalId"])
                ||f.Notes!=fwNotes
                ||f.Body!=originalBody
                ||e!=null&&(e.Notes!=fwEntryNotes||e.Body!=originalEntryBody))
                throw new Ice.BLException("Carrier changed during cleanup; reconcile before retry.");
            if(!fwEmpty){f.Notes=receipt;f.RowMod="U";}
            if(e!=null&&!fwEntryEmpty){e.Notes=entryReceipt;e.RowMod="U";}
            IEnumerable<string> diagnostics;svc.ApplyChangesWithDiagnostics(ref ts,out diagnostics);
            foreach(var d in diagnostics??Enumerable.Empty<string>())fwDiagnostics.Add(d);
            ts=svc.GetLibrary(fwCarrier);
            row=ts.EfxLibrary.Single();
            f=ts.EfxFunction.Single(x=>x.FunctionID=="Payload");
            e=fwEntryPin==null?null:ts.EfxFunction.Single(x=>x.FunctionID=="HostEntry");
            if(row.GlobalID!=new Guid((string)fwDescriptor["carrierGlobalId"])
                ||f.Notes!=finalNotes
                ||f.Body!=originalBody
                ||f.Invalid
                ||f.Disabled
                ||e!=null&&(e.Notes!=finalEntry||e.Body!=originalEntryBody||e.Invalid||e.Disabled))
                throw new Ice.BLException("Carrier cleanup readback differs.");
        }
        if(restore&&!row.Published)svc.PromoteToProduction(fwCarrier);
        ts=svc.GetLibrary(fwCarrier);
        row=ts.EfxLibrary.Single();
        f=ts.EfxFunction.Single(x=>x.FunctionID=="Payload");
        e=fwEntryPin==null?null:ts.EfxFunction.Single(x=>x.FunctionID=="HostEntry");
        if(row.GlobalID!=new Guid((string)fwDescriptor["carrierGlobalId"])
            ||row.Published!=restore
            ||f.Notes!=finalNotes
            ||e!=null&&e.Notes!=finalEntry)
            throw new Ice.BLException("Carrier final state differs; reconcile cleanup.");
        fwPublished=row.Published;fwRevision=row.Revision;
    });fwNotes=finalNotes;fwEmpty=true;if(fwEntryPin!=null){fwEntryNotes=finalEntry;fwEntryEmpty=true;}
}
JObject fwAgent;
try{
    fwAgent=inspectInstallationAgent();
}catch(Exception ex){
    fwAgent=new JObject{["state"]="inspection-failed",["message"]=ex.Message,["agents"]=new JArray(),["selectedAgentId"]=""};
}
var fwCarrierReceipt=new Newtonsoft.Json.Linq.JObject{
    ["empty"]=fwEmpty&&fwEntryEmpty,
    ["published"]=fwPublished,
    ["revision"]=fwRevision,
    ["notesBytes"]=System.Text.Encoding.UTF8.GetByteCount(fwNotes),
    ["notesSha256"]=fwHash(System.Text.Encoding.UTF8.GetBytes(fwNotes)),
    ["companies"]=Newtonsoft.Json.Linq.JArray.FromObject(fwCompanies),
    ["owningCompany"]=fwOwner??"",
    ["writable"]=fwCarrierWritable,
    ["cleanupDeferred"]=fwCleanupDeferred
};
if(fwEntryPin!=null){
    fwCarrierReceipt["hostEntryEmpty"]=fwEntryEmpty;
    fwCarrierReceipt["hostEntryNotesSha256"]=fwHash(System.Text.Encoding.UTF8.GetBytes(fwEntryNotes));
}
oReceipt=new Newtonsoft.Json.Linq.JObject{
    ["schema"]="inlay/framework-setup/1",["release"]=fwDescriptor,["asset"]=fwCurrent.Item1,["hostEntry"]=fwEntry.Item1,
    ["taskAgent"]=fwAgent,["carrier"]=fwCarrierReceipt,["created"]=fwCreated,["repaired"]=fwRepaired,
    ["hostEntryCreated"]=fwEntryCreated,["hostEntryRepaired"]=fwEntryRepaired,["diagnostics"]=fwDiagnostics,
    ["protectedCode"]=fwTrustedCode,["protectedCodeReady"]=fwSetupProtectable(),["settingsProtected"]=fwSettingsProtected
}.ToString(Newtonsoft.Json.Formatting.None);
