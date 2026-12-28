oContext = null; oSuccess = false; oMessage = ""; oCleanup = new System.Data.DataSet();
string archiveRequestId = iRequestId, archivePlugin = "FerryZip/FerryPlugin_Zip";
var snapshots = new Dictionary<string,Tuple<JObject,string,long,string,Func<System.IO.Stream,Action<long>,long>>>(StringComparer.Ordinal);
var cache = new Dictionary<string,byte[]>(StringComparer.Ordinal);
var expectedEntryHashes = new Dictionary<string,string>(StringComparer.Ordinal);
bool closed = false, opened = false;
bool archiveBoundEntries = false, requestScoped = false;
(
    Func<string,
    Guid,
    (long ByteLength,string Sha256,Func<System.IO.Stream,Action<long>,long> Copy)> Open,
    Action<string,Guid> Close,
    Action Release
) snapshotSession=default;
int entryAcquisitions = 0; long copyCalls = 0;
long entryOpenMs = 0, entryCopyMs = 0, entryCloseMs = 0;
var packageClock = System.Diagnostics.Stopwatch.StartNew();
string ownerUser = Session.UserID, ownerCompany = Session.CompanyID;
Action requirePackageOwner = () => {
    if (closed || Session.UserID != ownerUser || Session.CompanyID != ownerCompany)
        throw new Ice.BLException("Package context is closed or belongs to another owner.");
};
Func<System.Data.DataSet> closePackage = () => {
    var receipt = new System.Data.DataSet("InlayPackageCleanup");
    var failures = receipt.Tables.Add("CleanupErrors");
    foreach (var name in new[]{"Action","RequestId","Location","Message","Code","Details"}) failures.Columns.Add(name,typeof(string));
    foreach (var entry in snapshots.Values.ToArray()) {
        var entryCloseClock=System.Diagnostics.Stopwatch.StartNew();
        try { snapshotSession.Close((string)entry.Item1["path"],Guid.Parse(entry.Item2));
            snapshots.Remove(snapshots.First(p=>p.Value==entry).Key); }
        catch(Exception ex) {
            failures.Rows.Add(
                "read.close",
                entry.Item2,
                entry.Item1.ToString(Newtonsoft.Json.Formatting.None),
                ex.Message,
                Convert.ToString(ex.Data["Ferry.Code"]),
                Convert.ToString(ex.Data["Ferry.ErrorData"])
            );
        }
        finally { entryCloseMs+=entryCloseClock.ElapsedMilliseconds; }
    }
    // Keep the archive if an entry close is unresolved. Retry exact cleanup only.
    if (snapshots.Count == 0 && snapshotSession.Release != null) { snapshotSession.Release(); snapshotSession=default; }
    if (opened && snapshots.Count == 0) {
        try { PackageFerry("plugin.call",archivePlugin,new JObject{["pluginOperation"]="archive.close",["requestId"]=archiveRequestId}); opened=false; }
        catch(Exception ex) {
            failures.Rows.Add(
                "archive.close",
                archiveRequestId,
                "",
                ex.Message,
                Convert.ToString(ex.Data["Ferry.Code"]),
                Convert.ToString(ex.Data["Ferry.ErrorData"])
            );
        }
    }
    closed=true; cache.Clear();
    var metrics=receipt.Tables.Add("AcquisitionMetrics");
    metrics.Columns.Add("FerryDispatchCalls",typeof(int));
    metrics.Columns.Add("EntryAcquisitions",typeof(int));
    metrics.Columns.Add("CopyCalls",typeof(long));
    metrics.Columns.Add("ElapsedMs",typeof(long));
    foreach(var name in new[]{"EntryOpenMs","EntryCopyMs","EntryCloseMs"})metrics.Columns.Add(name,typeof(long));
    metrics.Columns.Add("RequestScoped",typeof(bool));
    metrics.Columns.Add("IndependentSnapshots",typeof(int));metrics.Columns.Add("ArchiveBoundEntries",typeof(int));
    metrics.Rows.Add(
        packageFerryCalls,entryAcquisitions,copyCalls,packageClock.ElapsedMilliseconds,entryOpenMs,entryCopyMs,
        entryCloseMs,requestScoped,archiveBoundEntries?0:entryAcquisitions,archiveBoundEntries?entryAcquisitions:0
    );
    var timings=receipt.Tables.Add("DispatchTimings");
    timings.Columns.Add("Operation",typeof(string));
    timings.Columns.Add("PluginOperation",typeof(string));
    timings.Columns.Add("ElapsedMs",typeof(long));
    timings.Columns.Add("Succeeded",typeof(bool));
    foreach(var timing in packageFerryTimings)timings.Rows.Add(timing.Item1,timing.Item2,timing.Item3,timing.Item4);
    return receipt;
};
try {
    Guid.Parse(archiveRequestId);
    var recordEntries=UsePackageRetention(iRetention);
    var retentionTable=iRetention.Tables["InlayPackageRetention"];
    requestScoped=retentionTable.Columns.Contains("RequestScoped")&&(bool)retentionTable.Rows[0]["RequestScoped"];
    JObject source;
    using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(iSource))){
        reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;
        source=JObject.Load(reader);
    }
    if ((string)source["plugin"] != "FerryStorage/FerryPlugin_FileStore" || !(source["location"] is JObject) || iByteLength < 1 ||
        !System.Text.RegularExpressions.Regex.IsMatch(iSha256??"","^[a-f0-9]{64}\\z")) throw new Ice.BLException(
            "Invalid registered package source or immutable facts."
        );
    // One plugins.list per caller request when the carrier supplies it; the checks below run every time.
    var discover=UsePackageDiscovery(iRetention);
    var discovery = discover!=null?discover():PackageFerry("plugins.list",null,new JObject());
    if (discovery == null) throw new Ice.BLException("Ferry discovery returned no DataSet.");
    var providers=discovery.Tables["Plugins"];
    var provider=providers?.Rows.Cast<System.Data.DataRow>().SingleOrDefault(r=>(string)r["PluginId"]==archivePlugin);
    if (provider == null || !provider.Table.Columns.Contains("Capabilities__Zip64") || !(provider["Capabilities__Zip64"] is bool zip64) || !zip64 ||
        !(provider["ContractVersion"] is long || provider["ContractVersion"] is int)
            || Convert.ToInt64(provider["ContractVersion"]) != 1) throw new Ice.BLException(
                "Inlay requires the installed FerryZip contract 1 with ZIP64 support."
            );
    var operations=discovery.Tables["Operations"];
    foreach(string required in requestScoped?new[]{"archive.read.acquire"}:new[]{"archive.open","archive.close","list","read.session.acquire","read.close"})
        if(operations==null
            || !operations.Rows.Cast<System.Data.DataRow>().Any(r=>(string)r["PluginId"]==archivePlugin
                && (string)r["Value"]==required))
            throw new Ice.BLException("FerryZip operation is unavailable: "+required);
    JObject archive=null;System.Data.DataSet requestInventory=null;
    if(requestScoped){
        requestInventory=PackageFerry(
            "plugin.call",
            archivePlugin,
            new JObject{
                ["pluginOperation"]="archive.read.acquire",
                ["requestId"]=archiveRequestId,
                ["source"]=source,
                ["expectedByteLength"]=iByteLength,
                ["expectedSha256"]=iSha256
            }
        );
        if(requestInventory.Tables.Count!=2
            ||!requestInventory.Tables.Contains("ArchiveEntryReader")
            ||!requestInventory.Tables.Contains("Files"))
            throw new Ice.BLException("Ferry request archive carrier is incompatible.");
        using(var carrier=new System.Data.DataSet()){
            carrier.Tables.Add(requestInventory.Tables["ArchiveEntryReader"].Copy());
            snapshotSession=PackageSnapshotSession(carrier,archiveRequestId,true);
        }
        archiveBoundEntries=true;
    }else{
    // The caller must durably retain this identity before dispatch. An uncertain
    // open is reconciled by the same identity, never by rerunning native imports.
    opened=true;
    archive=PackageFerryResult(PackageFerry(
        "plugin.call",
        archivePlugin,
        new JObject{["pluginOperation"]="archive.open",["requestId"]=archiveRequestId,["source"]=source}
    ));
    if((string)archive["phase"]!="ready"
        || (long?)archive["byteLength"]!=iByteLength
        || (string)archive["sha256"]!=iSha256
        || !(archive["rootLocation"] is JObject))
        throw new Ice.BLException("Registered package differs from verified Ferry archive.");
    }
    var files = new Dictionary<string,JObject>(StringComparer.Ordinal);
    var regularNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    var directories = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    var cursors=new HashSet<string>(); string cursor=null;
    do {
        // Ferry requires a positive page size. Its documented 100-row recipe
        // bounds individual metadata responses; cursors exhaust the full set.
        var options=new JObject{["location"]=archive?["rootLocation"],["recursive"]=true,["kind"]="both",["pageSize"]=__ARCHIVE_PAGE_SIZE__};
        if(cursor!=null)options["cursor"]=cursor;
        var page=requestScoped?requestInventory:PackageFerry("list",archivePlugin,options);
        var rows=page.Tables["Files"];if(rows==null)throw new Ice.BLException("Ferry returned no inventory.");
        foreach(System.Data.DataRow row in rows.Rows) {
            var file=PackageFerryRow(row);string kind=(string)file["kind"], path=(string)file["location"]?["path"];
            if(kind!="file"&&kind!="directory" || String.IsNullOrEmpty(path))throw new Ice.BLException("Invalid Ferry entry inventory.");
            string name=kind=="directory"?path.TrimEnd('/'):path;
            if(!System.Text.RegularExpressions.Regex.IsMatch(name,"^[A-Za-z0-9][A-Za-z0-9._/-]*\\z")
                || name.Split('/').Any(p=>p==""||p=="."||p=="..")
                || !names.Add(name.Normalize()))
                throw new Ice.BLException("Unsafe or duplicate Inlay package path.");
            if(kind=="directory")directories.Add(name);else { files.Add(path,file);regularNames.Add(name.Normalize()); }
        }
        // Dispatch also supplies oNextCursor; the typed Result retains it.
        var result=page.Tables["Result"];
        cursor=result?.Rows.Count==1?(string)PackageFerryRow(result.Rows[0])["nextCursor"]:null;
        if(!String.IsNullOrEmpty(cursor)&&!cursors.Add(cursor))throw new Ice.BLException("Ferry inventory cursor repeated.");
    } while(!String.IsNullOrEmpty(cursor));
    if(!files.ContainsKey("manifest.json"))throw new Ice.BLException("Package manifest and index.html are required.");
    foreach(string name in names){
        var parts=name.Split('/');
        for(int i=1;i<parts.Length;i++)
            if(regularNames.Contains(String.Join("/",parts.Take(i))))
                throw new Ice.BLException("Package file/directory collision.");
    }
    // Persist the complete metadata plan once, before the first read.begin.
    // Planned IDs are not claims that a snapshot exists. They remain recoverable
    // if execution disappears before its normal cleanup receipt can be returned.
    var plannedEntries=files.Select(file=>Tuple.Create(file.Key,Guid.NewGuid().ToString("D"),
        file.Value["location"].ToString(Newtonsoft.Json.Formatting.None),(long)file.Value["byteLength"])).ToArray();
    recordEntries(plannedEntries);
    if(!requestScoped){
    archiveBoundEntries=operations.Rows.Cast<System.Data.DataRow>().Any(r=>(string)r["PluginId"]==archivePlugin && (string)r["Value"]=="read.entries.acquire");
    snapshotSession=PackageSnapshotSession(
        PackageFerry(
            "plugin.call",
            archivePlugin,
            new JObject{["pluginOperation"]=archiveBoundEntries?"read.entries.acquire":"read.session.acquire",["archiveId"]=archiveRequestId}
        ),
        archiveRequestId,
        archiveBoundEntries
    );
    }
    var entryIdentities=plannedEntries.ToDictionary(entry=>entry.Item1,entry=>entry.Item2,StringComparer.Ordinal);
    Func<string,Tuple<JObject,string,long,string,Func<System.IO.Stream,Action<long>,long>>> acquire = path => {
        requirePackageOwner(); if(snapshots.ContainsKey(path))return snapshots[path];
        if(!files.ContainsKey(path))throw new Ice.BLException("Package entry is undeclared or absent: "+path);
        var location=(JObject)files[path]["location"].DeepClone();string id=entryIdentities[path];
        // Retain the in-memory cleanup obligation before dispatch as well.
        snapshots[path]=Tuple.Create(location,id,0L,"",(Func<System.IO.Stream,Action<long>,long>)null);
        var entryOpenClock=System.Diagnostics.Stopwatch.StartNew();
        (long ByteLength,string Sha256,Func<System.IO.Stream,Action<long>,long> Copy) begun;
        try { begun=snapshotSession.Open(path,Guid.Parse(id)); }
        finally { entryOpenMs+=entryOpenClock.ElapsedMilliseconds; }
        long length=begun.ByteLength;string digest=begun.Sha256;
        if(length<0
            || length!=(long?)files[path]["byteLength"]
            || !System.Text.RegularExpressions.Regex.IsMatch(digest??"","^[a-f0-9]{64}\\z")
            || begun.Copy==null)
            throw new Ice.BLException("Ferry entry snapshot facts differ.");
        if(expectedEntryHashes.TryGetValue(path,out var expectedHash)&&digest!=expectedHash)
            throw new Ice.BLException("Package entry hash or length differs from manifest.");
        var nativeCopy=begun.Copy;
        entryAcquisitions++;
        Func<System.IO.Stream,Action<long>,long> copy=(destination,progress)=>{
            copyCalls++;
            var clock=System.Diagnostics.Stopwatch.StartNew();
            try{return nativeCopy(destination,progress);}finally{entryCopyMs+=clock.ElapsedMilliseconds;}
        };
        return snapshots[path]=Tuple.Create(location,id,length,digest,copy);
    };
    Func<string,byte[]> read = path => {
        requirePackageOwner();if(cache.ContainsKey(path))return cache[path];var entry=acquire(path);
        // This is a real byte[]/MemoryStream component boundary, not an archive cap.
        if(entry.Item3>Int32.MaxValue)throw new Ice.BLException("This component requires a CLR byte array; its length exceeds Int32 representation.");
        using(var output=new System.IO.MemoryStream()){
            if(entry.Item5(output,null)!=entry.Item3 || output.Length!=entry.Item3)
                throw new Ice.BLException("Package entry copy length mismatch.");
            return cache[path]=output.ToArray();
        }
    };
    JObject manifest;
    using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(
        new System.Text.UTF8Encoding(false,true).GetString(read("manifest.json"))
    ))){
        reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;
        manifest=JObject.Load(reader);
    }
    if((int?)manifest["format"]!=2 || (int?)manifest["loader"]!=2 || (int?)manifest["protocol"]!=1
        || (int?)manifest["backend"]!=1)
        throw new Ice.BLException("Unsupported package format. Use Inlay format 2.");
    bool resourceKind=validateResourceManifest(manifest)=="resources";
    var declared=manifest["files"] as JObject;
    if(declared==null || declared.Properties().Count()+1!=files.Count || declared["manifest.json"]!=null)
        throw new Ice.BLException("Package asset set differs from manifest.");
    foreach(var item in declared.Properties()){
        if(!files.ContainsKey(item.Name)
            || !(item.Value is JObject)
            || item.Value["bytes"]?.Type!=JTokenType.Integer
            || item.Value["sha256"]?.Type!=JTokenType.String)
            throw new Ice.BLException("Declared package entry is missing or malformed.");
        expectedEntryHashes.Add(item.Name,(string)item.Value["sha256"]);
        var indexed=files[item.Name];string indexedHash=(string)indexed["provider"]?["contentSha256"];
        if(indexedHash!=null){
            if((bool?)indexed["provider"]?["verified"]!=true || !System.Text.RegularExpressions.Regex.IsMatch(indexedHash,"^[a-f0-9]{64}\\z") ||
                (long?)item.Value["bytes"]!=(long?)indexed["byteLength"]
                    || (string)item.Value["sha256"]!=indexedHash)throw new Ice.BLException(
                        "Package entry hash or length differs from manifest."
                    );
        }else{
            // Compatible with older providers that do not expose verified index hashes.
            var entry=acquire(item.Name);
            if((long?)item.Value["bytes"]!=entry.Item3 || (string)item.Value["sha256"]!=entry.Item4)
                throw new Ice.BLException("Package entry hash or length differs from manifest.");
        }
        // FerryZip Open has already extracted and verified this snapshot. Compare
        // those verified facts here; Copy verifies the bytes again on actual use.
        // Reading into Stream.Null adds a full read without protecting later use.
    }
    if(!resourceKind){
    var html=new System.Text.UTF8Encoding(false,true).GetString(read("index.html"));
    if(html.Split(new[]{"<!--PACKAGE_DATA-->"},StringSplitOptions.None).Length!=2
        || !System.Text.RegularExpressions.Regex.IsMatch(
            html,"<head(?:\\s[^>]*)?>",System.Text.RegularExpressions.RegexOptions.IgnoreCase
        ))
        throw new Ice.BLException("Invalid package HTML bootstrap.");
    var slots=manifest["slots"] as JArray;if(slots==null)throw new Ice.BLException("Package slots required.");
    var used=new HashSet<string>(StringComparer.Ordinal){"index.html"};var slotNames=new HashSet<string>();
    foreach(var slot in slots){string name=(string)slot["name"]??"",type=(string)slot["type"]??"";var members=slot["files"] as JArray;
        if(!System.Text.RegularExpressions.Regex.IsMatch(name,"^HOST_[A-Z0-9_]+\\z")
            ||!slotNames.Add(name)
            ||(type!="script"&&type!="style")
            ||members==null
            ||members.Count==0
            ||html.Split(new[]{"<!--"+name+"-->"},StringSplitOptions.None).Length!=2)
            throw new Ice.BLException("Invalid startup slot.");
        foreach(var member in members){
            string path=(string)member;
            if(path==null||declared[path]==null||!used.Add(path)||!path.EndsWith(type=="script"?".js":".css",StringComparison.Ordinal))
                throw new Ice.BLException("Invalid startup asset.");
        }
        }
    }
    Func<string,System.IO.Stream,Action<long>,long> copyEntry=(path,destination,progress)=>{
        requirePackageOwner();
        if(path!="manifest.json"&&declared[path]==null)throw new Ice.BLException("Entry is not declared.");
        var entry=acquire(path);
        return entry.Item5(destination,progress);
    };
    var context=new System.Data.DataSet("InlayNativePackage");var table=context.Tables.Add("InlayPackage");
    table.Columns.Add("ContractVersion",typeof(int));
    table.Columns.Add("Manifest",typeof(string));
    foreach(var name in new[]{"Read","Copy","Close"})table.Columns.Add(name,typeof(object));
    table.Rows.Add(1,manifest.ToString(Newtonsoft.Json.Formatting.None),read,copyEntry,closePackage);
    oContext=context;oSuccess=true;
} catch(Exception ex) { oMessage=ex.Message;oCleanup=closePackage(); }
