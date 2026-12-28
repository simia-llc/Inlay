// Release-pinned framework assets. Company names use full SHA-256, as does
// immutable payload identity; these are identities, not workload limits.
// This file is included into GetContent, FrameworkSetup and NativeApps. The Epicor EF6
// compilers (2024.2, 2025.2) reject a lambda local or parameter that reuses a name
// declared in an enclosing scope (CS0136). So the shared Funcs keep their
// fw names, and every local and parameter inside them starts with "fa", a prefix no
// including Function uses. Keep both rules when you change this file.
var fwDescriptor = Newtonsoft.Json.Linq.JObject.Parse(__DESCRIPTOR__);
Func<byte[],string> fwHash = faHashBytes => {
    using(var faSha=System.Security.Cryptography.SHA256.Create())
        return BitConverter.ToString(faSha.ComputeHash(faHashBytes)).Replace("-","").ToLowerInvariant();
};
// Framework files are read from the FileStore table (read-only database access, the same columns as
// server/inlay-store.cs). GetContent runs for every user, and FileStoreSvc hides rows on a manager-only code from
// users who are not security managers, so only the table lets every user read a protected row. A row on
// fwTrustedCode (limited to security managers, so no other user can create, change or delete it) wins over rows of
// the same name on any other code, which are then ignored. Without one, the single row of that name is read as
// before. Either way the bytes must match this release's pin. Nothing here writes the table.
string fwTrustedCode="INLAYADM";
// (SysRowID, SecCode) of every row of that exact name in that company.
Func<string,string,List<Tuple<Guid,string>>> fwRows = (faRowsCompany,faRowsName) => {
    var faRowsTenant=Session.TenantID??"";
    return Db.FileStore
        .Where(faRow=>faRow.TenantID==faRowsTenant&&faRow.Company==faRowsCompany&&faRow.FileName==faRowsName)
        .Select(faRow=>new{faRow.SysRowID,faRow.SecCode,faRow.FileName})
        .ToList()
        .Where(faRow=>faRow.FileName==faRowsName)
        .Select(faRow=>Tuple.Create(faRow.SysRowID,faRow.SecCode))
        .ToList();
};
Func<Guid,byte[]> fwContent = faContentId => Db.FileStore
    .Where(faRow=>faRow.SysRowID==faContentId)
    .Select(faRow=>faRow.Content)
    .FirstOrDefault();
// Reads one release-pinned company file: exact name, byte count and SHA-256,
// strict UTF-8 and JSON, then the caller's schema check. State is missing,
// invalid (with error) or verified; protected says the row is on fwTrustedCode.
Func<string,string,long,string,Action<Newtonsoft.Json.Linq.JObject>,string,Tuple<Newtonsoft.Json.Linq.JObject,Newtonsoft.Json.Linq.JObject>> fwReadPinned =
    (faCompany,faFileName,faExpectedBytes,faExpectedSha,faSchema,faLabel) => {
    if(string.IsNullOrEmpty(faCompany))throw new Ice.BLException("Framework company context is missing.");
    Guid faId=Guid.Empty;byte[] faBytes=null;
    var faAll=fwRows(faCompany,faFileName);
    var faProtected=faAll.Where(faPair=>string.Equals(faPair.Item2,fwTrustedCode,StringComparison.OrdinalIgnoreCase)).ToList();
    var faPick=faProtected.Count>0?faProtected:faAll;
    if(faPick.Count>1)throw new Ice.BLException(faLabel+" identity is ambiguous.");
    if(faPick.Count==1){
        faId=faPick[0].Item1;
        faBytes=fwContent(faId)??new byte[0];
    }
    var faMeta=new Newtonsoft.Json.Linq.JObject{
        ["company"]=faCompany,
        ["name"]=faFileName,
        ["id"]=faId.ToString(),
        ["state"]=faId==Guid.Empty?"missing":"invalid",
        ["protected"]=faProtected.Count==1,
        ["sha256"]=faBytes==null?null:fwHash(faBytes),
        ["bytes"]=faBytes==null?0:faBytes.LongLength
    };
    Newtonsoft.Json.Linq.JObject faDocument=null;
    if(faId!=Guid.Empty){
        if(faBytes.LongLength!=faExpectedBytes||(string)faMeta["sha256"]!=faExpectedSha)faMeta["error"]=faLabel+" bytes differ from this release.";
        else try{
            faDocument=Newtonsoft.Json.Linq.JObject.Parse(new System.Text.UTF8Encoding(false,true).GetString(faBytes));
            faSchema(faDocument);
            faMeta["state"]="verified";
        }catch(Newtonsoft.Json.JsonException){faMeta["error"]=faLabel+" JSON is invalid.";faDocument=null;}
         catch(System.Text.DecoderFallbackException){faMeta["error"]=faLabel+" UTF-8 is invalid.";faDocument=null;}
         catch(Exception faEx){faMeta["error"]=faEx.Message;faDocument=null;}
    }
    return Tuple.Create(faMeta,faDocument);
};
Func<string,string> fwName = faNameCompany => "Inlay.framework."+(string)fwDescriptor["profile"]+"."
    +fwHash(System.Text.Encoding.UTF8.GetBytes(faNameCompany))+"."+(string)fwDescriptor["sha256"]+".json";
// The launch asset GetContent reads on every app start: loader and content only.
Func<string,Tuple<Newtonsoft.Json.Linq.JObject,Newtonsoft.Json.Linq.JObject>> fwRead = faReadCompany => fwReadPinned(
    faReadCompany,fwName(faReadCompany),(long)fwDescriptor["bytes"],(string)fwDescriptor["sha256"],faAssets=>{
    if(faAssets["loader"]?.Type!=Newtonsoft.Json.Linq.JTokenType.String
        ||string.IsNullOrEmpty((string)faAssets["loader"])
        ||faAssets["content"]?.Type!=Newtonsoft.Json.Linq.JTokenType.String)
        throw new Exception("Framework asset schema differs.");
    var faConfig=Newtonsoft.Json.Linq.JObject.Parse((string)faAssets["content"]);
    if(!(faConfig["release"] is Newtonsoft.Json.Linq.JObject)||!(faConfig["transport"] is Newtonsoft.Json.Linq.JObject))
        throw new Exception("Framework content schema differs.");
},"Framework");
// Inlay's active host entry template is its own company file, pinned by the
// descriptor's hostEntry (bytes, sha256, digest). Only FrameworkSetup and
// NativeApps read it, so it never adds to the launch asset. A release without
// a template reports state "not-in-release".
Func<string,string> fwEntryName = faEntryNameCompany => "Inlay.hostentry."+(string)fwDescriptor["profile"]+"."
    +fwHash(System.Text.Encoding.UTF8.GetBytes(faEntryNameCompany))+"."+(string)fwDescriptor["hostEntry"]?["sha256"]
    +".json";
Func<string,Tuple<Newtonsoft.Json.Linq.JObject,Newtonsoft.Json.Linq.JObject>> fwEntryRead = faEntryCompany => {
    var faEntryPin=fwDescriptor["hostEntry"] as Newtonsoft.Json.Linq.JObject;
    if(faEntryPin==null)
        return Tuple.Create(
            new Newtonsoft.Json.Linq.JObject{["company"]=faEntryCompany,["state"]="not-in-release"},
            (Newtonsoft.Json.Linq.JObject)null
        );
    var faEntryResult=fwReadPinned(faEntryCompany,fwEntryName(faEntryCompany),(long)faEntryPin["bytes"],(string)faEntryPin["sha256"],faEntryDocument=>{
        if((string)faEntryDocument["contract"]!=(string)faEntryPin["contract"]
            ||(string)faEntryDocument["id"]!=(string)faEntryPin["id"]
            ||(string)faEntryDocument["digest"]!=(string)faEntryPin["digest"]
            ||!(faEntryDocument["files"] is Newtonsoft.Json.Linq.JObject))
            throw new Exception("Host entry template differs from this release.");
    },"Host entry template");
    faEntryResult.Item1["digest"]=faEntryPin["digest"];
    return faEntryResult;
};
