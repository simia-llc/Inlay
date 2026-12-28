// Inlay operation scope; executable contexts are never persisted in registry/jobs.
var contexts = new Dictionary<string,System.Data.DataSet>(StringComparer.Ordinal);
// One Ferry plugins.list per Execute request: discovery calls are slow enough that
// repeating them per consumer adds up. Every consumer still checks the provider contract it needs against it.
System.Data.DataSet ferryDiscoveryResult=null;
Func<System.Data.DataSet> ferryDiscovery=()=>ferryDiscoveryResult??(ferryDiscoveryResult=PackageFerry("plugins.list",null,new JObject()));
var contextFacts = new Dictionary<string,JObject>(StringComparer.Ordinal);
// Durable acquisitions, including Task Agent requests, retain acquisition
// facts through the transactional helper before native dispatch. Job metadata is
// also projected into its existing job journal. Never persist executable delegates,
// business results, payloads or transport keys.
Func<string,string> acquisitionName=id=>"Inlay.acquisitions.v1."+hash(utf8(json(new JArray(company,Session.UserID,id))))+".json";
Func<string,JObject> readAcquisitionJournal=id=>{
    JObject doc=null;
    this.CallService<Ice.Contracts.FileStoreSvcContract>(svc=>{
        string name=acquisitionName(id??"");var matches=svc.ReadAllFilesByKey(searchFieldKey:"FileName",value:name).Where(x=>x.FileName==name).ToList();
        if(matches.Count>1)throw new Ice.BLException("Multiple acquisition journals found. Inspect before continuing.");
        if(matches.Count==1){string storedName;doc=parseObject(System.Text.Encoding.UTF8.GetString(svc.ReadAllBytes(matches[0].SysRowID,out storedName)));
            if((int?)doc["schema"]!=1
                ||(string)doc["company"]!=company
                ||(string)doc["user"]!=Session.UserID
                ||(string)doc["responseId"]!=(id??"")
                ||!(doc["acquisitions"] is JArray))
                throw new Ice.BLException("Acquisition journal identity differs.");
            }
    });return doc;
};
string inlineJournalHash="";JObject inlineJournal=null;
Action<JObject,string> writeAcquisitionJournal=(doc,expected)=>{
    var written=this.ThisLib.SaveAcquisitionJournal(json(doc),expected);
    if(!written.oSuccess)throw new Ice.BLException(written.oMessage);
    var persisted=readAcquisitionJournal((string)doc["responseId"]);
    if(persisted==null||hash(utf8(json(persisted)))!=hash(utf8(json(doc))))
        throw new Ice.BLException("Acquisition cleanup journal persistence differs. Reconcile this same request.");
};
Action saveInlineJournal=()=>{
    writeAcquisitionJournal(inlineJournal,inlineJournalHash);
    inlineJournalHash=hash(utf8(json(inlineJournal)));
};
// The browser keeps no recovery receipt for these once their reply arrives (src/result-transfer.mjs,
// readOnlyPackageOperations), so a terminal journal with nothing left to clean up is never read again.
var readOnlyPackageOperations=new HashSet<string>(StringComparer.Ordinal){
    "resolve","resource.resolve","inspect","activate.preview","repair.preview","delete.preview",
    "version.delete.preview","disable.preview"
};
Action<string> deleteAcquisitionJournal=id=>{
    string name=acquisitionName(id??"");
    this.CallService<Ice.Contracts.FileStoreSvcContract>(svc=>{
        foreach(var journalFile in svc.ReadAllFilesByKey(searchFieldKey:"FileName",value:name).Where(x=>x.FileName==name).ToList())
            svc.Delete(journalFile.SysRowID);
    });
    if(readAcquisitionJournal(id)!=null)throw new Ice.BLException("Acquisition journal removal was not confirmed.");
};
Action<JObject> retainAcquisition = facts => {
    string jobId=(string)payload["jobId"];
    // A queued job keeps its receipts in its own job journal (below), and no client holds a "job-" request ID,
    // so a second, inline journal would never be read.
    if(!String.IsNullOrEmpty(requestId)&&String.IsNullOrEmpty(jobId)){
        if(inlineJournal==null){
            if(readAcquisitionJournal(requestId)!=null)
                throw new Ice.BLException("This request already has an acquisition journal. Inspect it; do not replay its operation.");
            inlineJournal=new JObject{
                ["schema"]=1,["company"]=company,["user"]=Session.UserID,["responseId"]=requestId,
                ["generation"]=generation,["operation"]=operation,["state"]="running",["at"]=DateTime.UtcNow,
                ["acquisitions"]=new JArray()
            };
            finishPackageAcquisitions=state=>{
                inlineJournal["state"]=state;
                inlineJournal["finishedAt"]=DateTime.UtcNow;
                inlineJournal["cleanupPending"]=packageCleanup.Count>0;
                inlineJournal["cleanupReceipts"]=packageCleanup.DeepClone();
                // A read-only operation that finished with nothing left to clean up needs no recovery record.
                // If removal fails, the terminal journal is saved instead: kept, never lost.
                if(packageCleanup.Count==0&&readOnlyPackageOperations.Contains(operation)){try{deleteAcquisitionJournal(requestId);return;}catch{}}
                saveInlineJournal();
            };
        }
        var retained=(JArray)inlineJournal["acquisitions"];
        var previous=retained.OfType<JObject>().SingleOrDefault(r=>(string)r["requestId"]==(string)facts["requestId"]);
        if(previous==null)retained.Add(facts.DeepClone());else previous.Replace(facts.DeepClone());
        saveInlineJournal();
    }
    // Legacy uncorrelated callers retain their existing behavior. The supported
    // SDK and queued jobs supply an ID before dispatch for lost-reply recovery.
    if(String.IsNullOrEmpty(jobId))return;
    var current=loadJobs();var job=findJob(current,jobId);
    if(job==null)throw new Ice.BLException("The executing package job journal is missing.");
    // Reassigning an already-parented JArray clones it. Always mutate the array
    // attached to this journal, otherwise later cleanup receipts are discarded.
    if(!(job["packageAcquisitions"] is JArray))job["packageAcquisitions"]=new JArray();
    var receipts=(JArray)job["packageAcquisitions"];
    var prior=receipts.OfType<JObject>().SingleOrDefault(r=>(string)r["requestId"]==(string)facts["requestId"]);
    if(prior==null)receipts.Add(facts.DeepClone());else prior.Replace(facts.DeepClone());
    saveJobs(current.Item1,current.Item2);
};
closePackageContexts = () => {
    foreach(var pair in contexts.ToArray()) {
        var facts=contextFacts[pair.Key];
        try {
            var cleanup=UsePackageContext(pair.Value).Close();facts["cleanup"]=JToken.FromObject(cleanup);
            bool pending=cleanup.Tables["CleanupErrors"]?.Rows.Count>0;
            facts["cleanupPending"]=pending;facts["state"]=pending?"cleanupPending":"closed";
            if(pending)packageCleanup.Add(facts.DeepClone());else contexts.Remove(pair.Key);
        }catch(Exception ex){facts["cleanupPending"]=true;facts["cleanupError"]=ex.Message;packageCleanup.Add(facts.DeepClone());}
        try{
            if((bool?)facts["requestScoped"]!=true)retainAcquisition(facts);
        }catch(Exception ex){
            packageCleanup.Add(new JObject{["requestId"]=facts["requestId"],["cleanupPending"]=true,["journalError"]=ex.Message});
        }
    }
};
Func<JObject,string,long?,JObject> verifiedSource = (source,digest,expectedLength) => {
    if(source==null
        || (string)source["plugin"]!="FerryStorage/FerryPlugin_FileStore"
        || !(source["location"] is JObject)
        || !System.Text.RegularExpressions.Regex.IsMatch(digest??"","^[a-f0-9]{64}\\z"))
        throw new Ice.BLException("Invalid Inlay FileStore source.");
    string snapshotId=Guid.NewGuid().ToString("D");
    var facts=new JObject{
        ["requestId"]=snapshotId,["kind"]="sourceSnapshot",["source"]=source.DeepClone(),["sha256"]=digest,
        ["state"]="opening"
    };
    retainAcquisition(facts);
    try {
        var snapshot=PackageFerryResult(PackageFerry(
            "plugin.call",
            (string)source["plugin"],
            new JObject{["pluginOperation"]="read.begin",["location"]=source["location"],["snapshotId"]=snapshotId}
        ));
        long length=(long?)snapshot["byteLength"]??-1;
        if(length<1 || expectedLength.HasValue && expectedLength.Value!=length || (string)snapshot["contentSha256"]!=digest)
            throw new Ice.BLException("Uploaded source differs from its immutable facts.");
        var copy=PackageSnapshotCopy(
            PackageFerry(
                "plugin.call",
                (string)source["plugin"],
                new JObject{["pluginOperation"]="read.acquire",["location"]=source["location"],["snapshotId"]=snapshotId}
            ),
            length,
            digest
        );
        if(copy(System.IO.Stream.Null,null)!=length)throw new Ice.BLException("Source copy verification failed.");
        return new JObject{["id"]=source["location"]["id"],["sha256"]=digest,["byteLength"]=length};
    } finally {
        try{
            PackageFerry(
                "plugin.call",
                (string)source["plugin"],
                new JObject{["pluginOperation"]="read.close",["location"]=source["location"],["snapshotId"]=snapshotId}
            );
            facts["state"]="closed";
        }
        catch(Exception ex){
            facts["state"]="cleanupPending";
            facts["cleanupPending"]=true;
            facts["cleanupError"]=ex.Message;
            packageCleanup.Add(facts.DeepClone());
        }
        retainAcquisition(facts);
    }
};
// Compressed inline delivery uses the same managed snapshot-copy boundary as
// an uploaded source (above). Retain the exact identity before any native effect.
Func<JObject,string,long,byte[]> copyInlineZip = (source,digest,length) => {
    string snapshotId=Guid.NewGuid().ToString("D");
    var facts=new JObject{
        ["requestId"]=snapshotId,["kind"]="inlineZipSnapshot",["source"]=source.DeepClone(),["sha256"]=digest,
        ["byteLength"]=length,["state"]="opening"
    };
    retainAcquisition(facts);
    try {
        var snapshot=PackageFerryResult(PackageFerry(
            "plugin.call",
            (string)source["plugin"],
            new JObject{["pluginOperation"]="read.begin",["location"]=source["location"],["snapshotId"]=snapshotId}
        ));
        if((long?)snapshot["byteLength"]!=length||(string)snapshot["contentSha256"]!=digest)throw new Ice.BLException("Inline ZIP snapshot identity differs.");
        var copy=PackageSnapshotCopy(
            PackageFerry(
                "plugin.call",
                (string)source["plugin"],
                new JObject{["pluginOperation"]="read.acquire",["location"]=source["location"],["snapshotId"]=snapshotId}
            ),
            length,
            digest
        );
        using(var stream=new System.IO.MemoryStream()) {
            if(copy(stream,null)!=length||stream.Length!=length)throw new Ice.BLException("Inline ZIP snapshot copy length differs.");
            var bytes=stream.ToArray();
            if(hash(bytes)!=digest)throw new Ice.BLException("Inline ZIP snapshot copy hash differs.");
            facts["verified"]=true;
            return bytes;
        }
    } finally {
        try{
            PackageFerry(
                "plugin.call",
                (string)source["plugin"],
                new JObject{["pluginOperation"]="read.close",["location"]=source["location"],["snapshotId"]=snapshotId}
            );
            facts["state"]="closed";
        }
        catch(Exception ex){
            facts["state"]="cleanupPending";
            facts["cleanupPending"]=true;
            facts["cleanupError"]=ex.Message;
            packageCleanup.Add(facts.DeepClone());
        }
        retainAcquisition(facts);
    }
};
Func<JToken,System.Data.DataSet> acquireVersion = version => {
    string id=(string)version["id"],digest=(string)version["sha256"];long length=(long)version["byteLength"];
    Guid.Parse(id);string key=id+"\n"+digest+"\n"+length;
    if(contexts.ContainsKey(key))return contexts[key];
    // A scheduled backend call uses the package only within this request, and its server-generated
    // request ID reaches no client, so its acquisition is request-scoped too.
    bool requestScoped=operation=="resolve"||operation=="resource.resolve"||operation=="scheduled.backend.call";
    string acquisitionId=Guid.NewGuid().ToString("D");
    var source=new JObject{["plugin"]="FerryStorage/FerryPlugin_FileStore",["location"]=new JObject{["id"]=id}};
    var facts=new JObject{
        ["requestId"]=acquisitionId,["kind"]="packageArchive",["requestScoped"]=requestScoped,["source"]=source,
        ["sha256"]=digest,["byteLength"]=length,["state"]="opening"
    };
    contextFacts[key]=facts;if(!requestScoped)retainAcquisition(facts);
    using(var retention=CreatePackageRetention(entries=>
    {
        if(entries==null)throw new Ice.BLException("Package entry retention plan is missing.");
        var retained=new JArray();var paths=new HashSet<string>(StringComparer.Ordinal);var ids=new HashSet<Guid>();
        foreach(var entry in entries)
        {
            Guid snapshotId,parentId;
            if(entry==null||String.IsNullOrEmpty(entry.Item1)||!paths.Add(entry.Item1)||
               !Guid.TryParse(entry.Item2,out snapshotId)||!ids.Add(snapshotId)||entry.Item4<0)
                throw new Ice.BLException("Package entry retention identity differs.");
            var location=parseObject(entry.Item3);
            if(!Guid.TryParse((string)location["archiveId"],out parentId)||parentId!=Guid.Parse(acquisitionId)||
               (string)location["view"]!="entry"||(string)location["path"]!=entry.Item1)
                throw new Ice.BLException("Package entry retention belongs to another archive.");
            retained.Add(new JObject{["requestId"]=entry.Item2,["path"]=entry.Item1,["location"]=location,
                ["byteLength"]=entry.Item4,["state"]="planned"});
        }
        facts["entries"]=retained;if(!requestScoped)retainAcquisition(facts);
    },requestScoped,ferryDiscovery))
    {
    var acquired=this.ThisLib.AcquirePackage(json(source),length,digest,acquisitionId,retention);
    if(!acquired.oSuccess){
        facts["state"]="failed";
        facts["cleanup"]=JToken.FromObject(acquired.oCleanup);
        facts["cleanupPending"]=acquired.oCleanup.Tables["CleanupErrors"]?.Rows.Count>0;
        if(!requestScoped)retainAcquisition(facts);
        if((bool?)facts["cleanupPending"]==true)packageCleanup.Add(facts.DeepClone());
        throw new Ice.BLException(acquired.oMessage);
    }
    // Central carrier check before handing it to any private consumer.
    UsePackageContext(acquired.oContext);facts["state"]="ready";if(!requestScoped)retainAcquisition(facts);
    return contexts[key]=acquired.oContext;
    }
};
