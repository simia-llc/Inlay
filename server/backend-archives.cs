// Included after fingerprint/parse/hash and inlay-store.cs (from job-progress.cs). Archives are exact native Backup
// bytes; receipts are a separate FileStore journal. FileStore has no CAS, so the existing
// single-installer rule still applies. Hash checks detect drift, not distributed
// mutual exclusion. Never replay a write with an unknown result.
// After the company's storage secure step, archives and journals are protected rows (inlay-store.cs). An archive is
// read by the id in its receipt, only when that id is a protected row of this tenant and company, and checked against
// the receipt's hash. The secure step re-points each journal's receipt at the archive's protected copy.
Func<Guid,byte[]> backendRead=id=>{
    if(storeSecured())return storeTrustedContent(id);
    byte[] bytes=null;
    string name;
    this.CallService<Ice.Contracts.FileStoreSvcContract>(files=>bytes=files.ReadAllBytes(id,out name));
    return bytes;
};
Func<string,Tuple<Guid,byte[]>> backendFile=name=>{
    Guid id=Guid.Empty;
    if(storeSecured()){var trusted=storeFind(name).Item1;return Tuple.Create(trusted,trusted==Guid.Empty?null:storeContent(trusted)??new byte[0]);}
    this.CallService<Ice.Contracts.FileStoreSvcContract>(files=>{
        var rows=storeLegacyRows(files,name);
        if(rows.Count>1){
            // Exact immutable duplicates can be read safely. Mutable journals
            // have no such equivalence and always require reconciliation.
            var match=System.Text.RegularExpressions.Regex.Match(name,"^Inlay\\.backend\\.[a-f0-9]{64}\\.([a-f0-9]{64})\\.efxj\\z");
            if(!match.Success||rows.Any(r=>hash(backendRead(r))!=match.Groups[1].Value))
                throw inlayMessage("Backend FileStore identity is ambiguous. Inspect before continuing.");
        }
        if(rows.Count>0)id=rows.OrderBy(r=>r).First();
    });
    return Tuple.Create(id,id==Guid.Empty?null:backendRead(id));
};
Func<byte[],string,Guid> backendCreate=(bytes,name)=>{
    if(storeSecured())return storeWrite(name,bytes);
    Guid id=Guid.Empty;
    this.CallService<Ice.Contracts.FileStoreSvcContract>(files=>id=files.Create(
        bytes:bytes,companyID:Session.CompanyID,fileName:name,foreignSysRowID:Guid.Empty,relatedToSchemaName:"",
        relatedToTable:"",secCode:"SEC000",tenantID:Session.TenantID
    ));
    if(id==Guid.Empty||hash(backendRead(id))!=hash(bytes))
        throw inlayMessage("Backend archive write outcome is unknown. Inspect the exact FileStore record; do not retry automatically.");
    return id;
};
Func<byte[],string,JObject> backendArchive=(bytes,scope)=>{
    string digest=hash(bytes),name="Inlay.backend."+scope+"."+digest+".efxj";
    var existing=backendFile(name);Guid id=existing.Item1;
    if(id==Guid.Empty)id=backendCreate(bytes,name);
    else if(existing.Item2==null||hash(existing.Item2)!=digest)throw inlayMessage("Backend archive content differs from its identity.");
    return new JObject{["id"]=id.ToString(),["sha256"]=digest,["bytes"]=bytes.Length,["fileName"]=name};
};
Func<JObject,byte[]> backendArchiveRead=receipt=>{
    Guid id;if(receipt==null||!Guid.TryParse((string)receipt["id"],out id))throw inlayMessage("Backend archive receipt is missing.");
    var bytes=backendRead(id);
    if(bytes==null||hash(bytes)!=(string)receipt["sha256"]||bytes.LongLength!=(long)receipt["bytes"])
        throw inlayMessage("Backend archive integrity verification failed.");
    return bytes;
};
Func<string,string> backendJournalName=scope=>{
    if(!System.Text.RegularExpressions.Regex.IsMatch(iJobId??"","^[a-f0-9]{32}\\z"))throw inlayMessage("Backend mutation requires its persisted job identity.");
    return "Inlay.backend-job."+iJobId+"."+scope+".json";
};
Action<string,JObject> backendJournalSave=(scope,receipt)=>{
    string name=backendJournalName(scope);var existing=backendFile(name);var bytes=utf8(receipt.ToString(Newtonsoft.Json.Formatting.None));
    if(existing.Item1==Guid.Empty)backendCreate(bytes,name);
    else{
        if(hash(backendRead(existing.Item1))!=hash(existing.Item2))throw inlayMessage("Backend deployment journal changed. Inspect before continuing.");
        if(storeSecured()){storeWrite(name,bytes);return;}
        this.CallService<Ice.Contracts.FileStoreSvcContract>(files=>files.WriteAllBytes(existing.Item1,bytes));
        if(hash(backendRead(existing.Item1))!=hash(bytes))throw inlayMessage("Backend deployment journal write outcome is unknown. Inspect before continuing.");
    }
};
Func<string,JObject> backendJournalRead=scope=>{var file=backendFile(backendJournalName(scope));return file.Item2==null?null:parse(file.Item2);};
// After a job's backend is committed or restored, nothing reads its journal or its previous archive again
// The single-installer rule above means no other running job of this scope can
// still reference the same archive. A failed removal leaves the files in place and never fails the job.
// The previous archive is removed only under the name its own scope and digest give (Inlay.backend.<scope>.<sha256>.efxj),
// so a journal can never name another record for deletion. Removal goes through storeRemove/storeDelete, which also
// remove an identical protected copy an interrupted secure step left behind.
Action<string,JObject> backendJobForget=(scope,journal)=>{
    try{
        var bjfPrevious=journal?["previous"] as JObject;
        string bjfDigest=(string)bjfPrevious?["sha256"];
        string bjfName=bjfDigest!=null&&System.Text.RegularExpressions.Regex.IsMatch(scope??"","^[a-f0-9]{64}\\z")
            &&System.Text.RegularExpressions.Regex.IsMatch(bjfDigest,"^[a-f0-9]{64}\\z")
            ?"Inlay.backend."+scope+"."+bjfDigest+".efxj":null;
        if(bjfName!=null&&(string)bjfPrevious["fileName"]!=null&&(string)bjfPrevious["fileName"]!=bjfName)bjfName=null;
        if(storeSecured()){
            if(bjfName!=null)storeDelete(bjfName);
            storeDelete(backendJournalName(scope));
            return;
        }
        if(bjfName!=null)storeRemove(bjfName);
        storeRemove(backendJournalName(scope));
    }catch(Exception){}
};
Func<JObject,string> backendPolicy=package=>{
    var lib=(JObject)package["Library"];
    return canonical(new JObject{
        ["globalId"]=lib["GlobalID"],
        ["company"]=lib["OwnedByCompany"],
        ["owner"]=lib["Owner"],
        ["sharedWithGroup"]=lib["SharedWithGroup"],
        ["private"]=lib["Private"],
        ["disabled"]=lib["Disabled"],
        ["protected"]=lib["IsProtected"],
        ["mappings"]=new JArray((lib["LibraryMappings"] as JArray??new JArray()).OrderBy(r=>(string)r["Company"],StringComparer.Ordinal).Select(r=>
            new JObject{["company"]=r["Company"],["allowed"]=r["Allowed"]}))}).ToString(Newtonsoft.Json.Formatting.None);
};
Action<Ice.Contracts.EfxLibraryDesignerSvcContract,JObject> backendRestore=(svc,journal)=>{
    if(journal==null||(string)journal["state"]=="restored")return;
    string target=(string)journal["target"],scope=(string)journal["scope"];
    // JObject retains an explicit JSON null as JValue, not a null reference.
    // A first install therefore has no previous archive even after persistence.
    var previousArchive=journal["previous"] as JObject;
    if(journal["previous"]!=null&&journal["previous"].Type!=JTokenType.Null&&previousArchive==null)
        throw inlayMessage("Backend previous archive receipt is invalid.");
    Ice.Tablesets.EfxLibraryTableset current=null;
    try{
        current=svc.GetLibrary(target);
    }catch(Ice.Common.RecordNotFoundException){
        if(previousArchive!=null)throw;
        journal["state"]="restored";
        backendJournalSave(scope,journal);
        return;
    }
    var row=current.EfxLibrary.FirstOrDefault();
    if(row==null&&previousArchive==null){journal["state"]="restored";backendJournalSave(scope,journal);return;}
    if(row==null||row.GlobalID.ToString()!=(string)journal["globalId"]||row.OwnedByCompany!=Session.CompanyID)
        throw inlayMessage("Backend identity changed. Automatic restoration stopped.");
    var actual=parse(svc.ExportLibrary(
        target,
        new Ice.Lib.EfxLibraryDesigner.ExportOptions{
            Mode=Ice.Lib.EfxLibraryDesigner.ExportMode.Backup,
            Format=Ice.Lib.EfxLibraryDesigner.ExportFileFormat.PlainText
        }
    ));
    string actualFingerprint=fingerprint(actual);
    if(actualFingerprint!=(string)journal["candidateFingerprint"]&&actualFingerprint!=(string)journal["previousFingerprint"])
        throw inlayMessage("Backend content changed outside this deployment. Restoration stopped.");
    if(previousArchive==null){
        // A failed first install is retained for explicit owned cleanup, not
        // silently deleted during compensation.
        if(row.Published)svc.DemoteFromProduction(target);
        journal["state"]="failed-first-install";backendJournalSave(scope,journal);return;
    }
    byte[] previous=backendArchiveRead(previousArchive);
    var before=parse(previous);before["Library"]["Published"]=false;
    journal["state"]="restoring";backendJournalSave(scope,journal);
    if(row.Published)svc.DemoteFromProduction(target);
    svc.ImportLibrary(
        utf8("\ufeff"+before.ToString(Newtonsoft.Json.Formatting.None)),
        new Ice.Lib.EfxLibraryDesigner.ImportOptions{
            NewLibraryId=target,OverwriteMode=Ice.Lib.EfxLibraryDesigner.OverwriteOnImportMode.Force
        }
    );
    current=svc.GetLibrary(target);foreach(var fn in current.EfxFunction)fn.RowMod="U";
    IEnumerable<string> diagnostics;svc.ApplyChangesWithDiagnostics(ref current,out diagnostics);
    current=svc.GetLibrary(target);
    if(current.EfxFunction.Any(fn=>fn.Invalid||fn.Disabled))
        throw inlayMessage("Previous backend failed restoration compilation. Application remains in recovery state.");
    var restored=parse(svc.ExportLibrary(
        target,
        new Ice.Lib.EfxLibraryDesigner.ExportOptions{
            Mode=Ice.Lib.EfxLibraryDesigner.ExportMode.Backup,
            Format=Ice.Lib.EfxLibraryDesigner.ExportFileFormat.PlainText
        }
    ));
    if(fingerprint(restored)!=(string)journal["previousFingerprint"]||backendPolicy(restored)!=(string)journal["previousPolicy"])
        throw inlayMessage("Previous backend content or permissions did not restore exactly.");
    if((bool?)journal["previousPublished"]==true)svc.PromoteToProduction(target);
    current=svc.GetLibrary(target);
    if(current.EfxLibrary[0].Published!=((bool?)journal["previousPublished"]==true))throw inlayMessage("Previous backend publication did not restore.");
    journal["state"]="restored";
    journal["restoredAt"]=DateTime.UtcNow;
    journal["restorationDiagnostics"]=JArray.FromObject(diagnostics??Enumerable.Empty<string>());
    backendJournalSave(scope,journal);
};
