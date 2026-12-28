// Two public Functions are built from this file (scripts/shared-backend-build.mjs sets statusMode):
// - LicenceStatus(iAppId) -> oStatus: the licence result (contract inlay/licence/1) for the session user and an
//   installed app, verified against the roots the app declares.
// - LicenceKeys(iAppId) -> oStatus: the stored key texts the app verifies itself with its own roots (contract
//   inlay/licence-keys/1). Inlay decides no trust; an app's own server gate uses this.
// - AppAccess(iAppId) -> oStatus: the server-side access check for an app's own Functions (contract
//   inlay/app-access/1). It applies the rule Inlay's runtime applies (authorizeAppItems, server/app-access.cs) to
//   the session user and answers {contract, appId, allowed: true}. Anything else throws an Ice.BLException with
//   Inlay.Code in its Data, so a Function that calls it as its first line stops before doing any work.
// Apps call all three inside their own requests, so they are local reads: no locks, no waiting on other requests, no
// network, no job queue. LicenceStatus and LicenceKeys never throw: anything that stops them answers their
// contract's empty shape with an error.
oStatus="";
string statusMode="__LICENCE_MODE__";
string statusAppId=iAppId??"";
// licence.cs is composed by the build from licence-verify.cs, licence-genx.cs and licence-store.cs.
//#include licence.cs
//#include app-access.cs
//#include inlay-store.cs
// Inlay's own refusals, written for users; they pass to the app unchanged.
var statusOwnMessages=new HashSet<string>(StringComparer.Ordinal){
    "User is unavailable.",
    "Inlay has no applications in this company.",
    "Installed application is unavailable.",
    "The system task agent is unavailable, so this database's license identity cannot be read."
};
try{
    var statusUser=Session.User;
    if(statusUser==null||statusUser.UserDisabled)throw new Ice.BLException("User is unavailable.");
    string statusRegistryName="Inlay.registry.v1."+lsHash(System.Text.Encoding.UTF8.GetBytes(Session.CompanyID)).Substring(0,16)+".json";
    // The same registry record Execute reads (inlay-store.cs): the protected row once the company is secured.
    byte[] statusRegistryBytes=storeLoad(statusRegistryName,"Inlay found more than one application registry in this company.").Item2;
    if(statusRegistryBytes==null)throw new Ice.BLException("Inlay has no applications in this company.");
    // Only this app's record is loaded: the registry is read as a stream, every other
    // app's record is skipped without building it, and only apps.<this app> is materialised. The work is one pass over
    // the file's bytes; memory is this app's record plus the reader's nesting stack. Reading has no depth limit because
    // it is iterative and nothing here copies or writes what it read (which is what recurses; server/execute.cs), so a
    // registry Execute refuses as too deep still answers status. The last record of a repeated app id counts, as a
    // whole-document load would take it.
    Newtonsoft.Json.Linq.JObject statusApp=null;
    // @@app-read-begin (a test harness runs the region between these markers on its own)
    using(var statusReader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(System.Text.Encoding.UTF8.GetString(statusRegistryBytes)))){
        statusReader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;statusReader.MaxDepth=null;
        while(statusReader.Read()){
            if(statusReader.TokenType!=Newtonsoft.Json.JsonToken.PropertyName||statusReader.Depth!=1)continue;
            bool statusIsApps=(string)statusReader.Value=="apps";
            if(!statusReader.Read())break;
            if(!statusIsApps||statusReader.TokenType!=Newtonsoft.Json.JsonToken.StartObject){statusReader.Skip();continue;}
            while(statusReader.Read()&&statusReader.TokenType==Newtonsoft.Json.JsonToken.PropertyName){
                bool statusIsThis=(string)statusReader.Value==statusAppId;
                if(!statusReader.Read())break;
                if(statusIsThis)statusApp=Newtonsoft.Json.Linq.JToken.ReadFrom(statusReader) as Newtonsoft.Json.Linq.JObject;
                else statusReader.Skip();
            }
        }
    }
    // @@app-read-end
    if(statusApp==null||(bool?)statusApp["enabled"]!=true||String.IsNullOrEmpty((string)statusApp["active"]))
        throw new Ice.BLException("Installed application is unavailable.");
    authorizeAppItems(statusApp);
    Newtonsoft.Json.Linq.JObject statusResult;
    if(statusMode=="access"){
        statusResult=new Newtonsoft.Json.Linq.JObject{
            ["contract"]="inlay/app-access/1",["appId"]=statusAppId,["allowed"]=true
        };
    }else if(statusMode=="keys"){
        var statusDeclared=lsDeclared(statusApp);
        // An app that declares no entitlements has no keys to see, without reading the licence store.
        statusResult=statusDeclared.Count==0
            ?lsKeysFree(statusAppId,null,null)
            :lsKeyTexts(
                statusAppId,statusDeclared,lsSiteLoad().Item2,lsPartnerLoad(Session.UserID).Item2,Session.UserID,
                lsSiteId(),licToday(DateTime.UtcNow)
            );
    }else{
        var statusDeclared=lsDeclared(statusApp);
        var statusTrust=lsAppTrust(statusApp);
        // An app that declares no entitlements, or no roots to verify keys with, is Free without reading the licence store.
        statusResult=statusDeclared.Count==0||((Newtonsoft.Json.Linq.JArray)statusTrust["roots"]).Count==0
            ?lsFree(statusAppId,null,null)
            :lsStatus(
                statusAppId,statusDeclared,statusTrust,lsSiteLoad().Item2,lsPartnerLoad(Session.UserID).Item2,
                Session.UserID,lsSiteId(),licToday(DateTime.UtcNow)
            );
    }
    oStatus=statusResult.ToString(Newtonsoft.Json.Formatting.None);
}catch(Exception statusError){
    string statusCode=statusError.Data.Contains("Inlay.Code")?(string)statusError.Data["Inlay.Code"]:"LICENCE_UNAVAILABLE";
    // Only Inlay's own coded messages pass through. Any other failure's text, including another component's business
    // exception, can name server internals, so callers get a fixed message instead.
    // An access refusal carries Inlay's code on the Epicor exception, so its text is replaced too.
    string statusMessage=statusCode=="ACCESS_DENIED"
        ?"You do not have access to this app."
        :statusError.Data.Contains("Inlay.Code")||statusOwnMessages.Contains(statusError.Message)
        ?statusError.Message
        :statusMode=="access"?"The access check could not complete.":"The license check could not complete.";
    // The access check fails closed: every failure, including one it cannot explain, stops the caller.
    if(statusMode=="access"){
        var statusDenied=new Ice.BLException(statusMessage);
        statusDenied.Data["Inlay.Code"]=statusError.Data.Contains("Inlay.Code")?statusCode:"ACCESS_UNAVAILABLE";
        throw statusDenied;
    }
    oStatus=(
        statusMode=="keys"?lsKeysFree(statusAppId,statusCode,statusMessage):lsFree(statusAppId,statusCode,statusMessage)
    ).ToString(Newtonsoft.Json.Formatting.None);
}
