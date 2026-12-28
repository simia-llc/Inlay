// Persist only server-derived facts from a fully verified package context.
// Launch reads this index; it never mutates the registry or trusts a client digest.
Func<JToken,JObject> buildStartupIndex = version => {
    var files=UsePackageContext(acquireVersion(version));
    var raw=files.Read("manifest.json");var manifest=parseObject(System.Text.Encoding.UTF8.GetString(raw));
    long entryBytes=raw.LongLength;
    foreach(var entry in ((JObject)manifest["files"]).Properties())entryBytes=checked(entryBytes+(long)entry.Value["bytes"]);
    bool? inlineZipSnapshotCopy=null;
    // A legacy cache hit must not gain a provider-discovery round trip merely
    // because it has not been prepared yet. Cold legacy delivery discovers below.
    // The request-scoped discovery is shared with package acquisition; never dispose it here.
    if(operation!="resolve"&&operation!="resource.resolve"){var discovery=ferryDiscovery();
        var provider=discovery.Tables["Plugins"]?.Rows.Cast<System.Data.DataRow>().SingleOrDefault(r=>(string)r[
            "PluginId"
        ]=="FerryStorage/FerryPlugin_FileStore");
        var operations=discovery.Tables["Operations"];
        inlineZipSnapshotCopy=provider!=null
            &&Convert.ToInt64(provider["ContractVersion"])==1
            &&operations!=null
            &&new[]{"read.begin","read.acquire","read.close"}.All(required=>operations.Rows.Cast<System.Data.DataRow>().Any(r=>
                (string)r["PluginId"]=="FerryStorage/FerryPlugin_FileStore"&&(string)r["Value"]==required));
    }
    return new JObject{["schema"]=1,["packageSha256"]=version["sha256"],["byteLength"]=version["byteLength"],
        ["appId"]=manifest["appId"],["revision"]=manifest["revision"],["kind"]=(string)manifest["kind"]??"app",
        ["manifestSha256"]=hash(raw),["entryBytes"]=entryBytes,["inlineZipSnapshotCopy"]=inlineZipSnapshotCopy};
};
Func<JToken,string,string,JObject> readStartupIndex = (version,id,rev) => {
    var index=version["startupIndex"] as JObject;
    if(index==null)return null; // Existing installations retain the verified archive path until prepared.
    if((int?)index["schema"]!=1||(string)index["packageSha256"]!=(string)version["sha256"]||
       (long?)index["byteLength"]!=(long?)version["byteLength"]||(string)index["appId"]!=id||
       (string)index["revision"]!=rev||(string)index["kind"]!=packageKind(version)||
       !System.Text.RegularExpressions.Regex.IsMatch((string)index["manifestSha256"]??"","^[a-f0-9]{64}\\z")||
       index["entryBytes"]?.Type!=JTokenType.Integer||(long)index["entryBytes"]<1)
        throw new Ice.BLException("Retained startup index differs from the installed package. Prepare its index again.");
    return index;
};
