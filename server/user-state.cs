// Private transactional helper. Execute authorizes the installed app first;
// company/user always come from the authenticated native Session, except that
// a security administrator may read (never write) another user's record.
oResponse="";
if(Session.User==null||Session.User.UserDisabled||String.IsNullOrWhiteSpace(Session.UserID))
    throw new Ice.BLException("An active authenticated user is required.");
JObject request;
using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(iRequest))){
    reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;
    request=JObject.Load(reader);
}
string mode=(string)request["mode"],kind=(string)request["kind"],ns=(string)request["namespace"],key=(string)request["key"];
Action<string,string> fail=(code,message)=>{var error=new Ice.BLException(message);error.Data["Inlay.Code"]=code;throw error;};
// read-user: one record of another user, read only, for security administrators (the Home Tiles preview of a user's
// Home). It reads exactly as "read" does, with that user in place of the signed-in one. The user's ID may be spelled
// with other letter case than the session that saved the record, so the user is compared without case there.
string stateUser=Session.UserID;var stateUserCompare=StringComparison.Ordinal;
if(mode=="read-user"){
    stateUserCompare=StringComparison.OrdinalIgnoreCase;
    if(!Session.SecurityManager)
        fail("USER_STATE_ADMIN","Security administrator access is required to read another user's saved state.");
    stateUser=(string)request["user"];
    if(String.IsNullOrWhiteSpace(stateUser))fail("INVALID_USER_STATE","User state identity is incomplete.");
    mode="read";
}
// purge-list and purge: every user's saved state for this app in this company, for Applications' "Also remove this
// app's saved data" on delete. Security administrators only; purge removes exactly the rows it is given, each still
// owned by this app and company.
bool purging=mode=="purge-list"||mode=="purge";
if(purging){
    if(!Session.SecurityManager)
        fail("USER_STATE_ADMIN","Security administrator access is required to remove saved user state.");
    if(String.IsNullOrEmpty(iAppId))fail("INVALID_USER_STATE","User state identity is incomplete.");
}
else if(!new[]{"read","list","write"}.Contains(mode)
    ||!new[]{"preferences","drafts"}.Contains(kind)
    ||String.IsNullOrEmpty(ns)
    ||String.IsNullOrEmpty(iAppId)
    ||mode!="list"&&String.IsNullOrEmpty(key))
    fail("INVALID_USER_STATE","User state identity is incomplete.");
Func<string,string> digest=text=>{
    using(var hash=System.Security.Cryptography.SHA256.Create())
        return Convert.ToBase64String(hash.ComputeHash(System.Text.Encoding.UTF8.GetBytes(text)))
            .TrimEnd('=')
            .Replace('+','-')
            .Replace('/','_');
};
Func<JToken,JToken> canonical=null;
canonical=value=>value is JObject
    ?new JObject(((JObject)value).Properties()
        .OrderBy(p=>p.Name,StringComparer.Ordinal)
        .Select(p=>new JProperty(p.Name,canonical(p.Value))))
    :value is JArray
    ?new JArray(((JArray)value).Select(canonical))
    :value.DeepClone();
Func<JToken,string> json=value=>value.ToString(Newtonsoft.Json.Formatting.None);
// EP is the native ProductID enum.
// SHA-256 base64url is 43 characters, inside the 50/100-character key fields;
// it imposes no limit on application namespace/key strings. Full identity is
// checked in the document, so a digest collision cannot take over a row.
string product="EP",
    type="InlayUserState",
    cgc="",
    key1=digest(json(new JArray("inlay/user-state/1",iAppId,kind,ns))),
    key2=stateUser,
    key3=mode=="list"||purging?"":digest(key);
Func<Ice.Tablesets.XXXDefRow,JObject> decode=row=>{
    JObject doc;
    using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(row.Content))){
        reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;
        doc=JObject.Load(reader);
    }
    if(row.Company!=Session.CompanyID
        ||row.ProductID!=product
        ||row.TypeCode!=type
        ||row.CGCCode!=cgc
        ||row.Key1!=key1
        ||!String.Equals(row.Key2,key2,stateUserCompare)
        ||(string)doc["contract"]!="inlay/user-state/1"
        ||(string)doc["company"]!=Session.CompanyID
        ||!String.Equals((string)doc["user"],stateUser,stateUserCompare)
        ||(string)doc["appId"]!=iAppId
        ||(string)doc["kind"]!=kind
        ||(string)doc["namespace"]!=ns
        ||digest((string)doc["key"]??"")!=row.Key3
        ||!(doc["operations"] is JObject))
        fail("USER_STATE_OWNERSHIP","Native user state ownership differs.");
    return doc;
};
this.CallService<Ice.Contracts.GenXDataSvcContract>(svc=>{
    if(purging){
        Func<string,string> purgeQuote=value=>"'"+value.Replace("'","''")+"'";
        // Each row of this app and company: its keys, user and kind. The page size of 100 only paces the reads.
        Func<List<JObject>> purgeRows=()=>{
            var found=new List<JObject>();int purgePage=1;bool purgeMore=true;
            while(purgeMore){
                // As "list" does, each row is read again by its keys for its full content.
                foreach(dynamic purgeListed in (System.Collections.IEnumerable)svc.GetRows(
                    "Company="+purgeQuote(Session.CompanyID)+" and ProductID='EP' and TypeCode='InlayUserState' and CGCCode=''",
                    100,
                    purgePage,
                    out purgeMore
                ).XXXDef){
                    string purgeContent="";
                    foreach(dynamic purgeFull in (System.Collections.IEnumerable)svc.GetByID(
                        Session.CompanyID,product,type,cgc,(string)purgeListed.Key1,(string)purgeListed.Key2,
                        (string)purgeListed.Key3
                    ).XXXDef)
                        purgeContent=(string)purgeFull.Content??"";
                    JObject purgeDoc=null;
                    try{
                        using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(purgeContent))){
                            reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;
                            purgeDoc=JObject.Load(reader);
                        }
                    }catch(Newtonsoft.Json.JsonException){}
                    if(purgeDoc==null
                        ||(string)purgeDoc["contract"]!="inlay/user-state/1"
                        ||(string)purgeDoc["company"]!=Session.CompanyID
                        ||(string)purgeDoc["appId"]!=iAppId)
                        continue;
                    found.Add(new JObject{
                        ["key1"]=(string)purgeListed.Key1,["key2"]=(string)purgeListed.Key2,
                        ["key3"]=(string)purgeListed.Key3,["user"]=(string)purgeDoc["user"],
                        ["kind"]=(string)purgeDoc["kind"]
                    });
                }
                purgePage++;
            }
            return found;
        };
        if(mode=="purge"){
            var purgeWanted=request["rows"] as JArray??new JArray();var purgeOwned=purgeRows();
            // Every requested row must still be this app's, exactly as reviewed, before any is removed.
            if(purgeWanted.Any(t=>!(t is JObject)||!purgeOwned.Any(r=>JToken.DeepEquals(r,t))))
                fail("USER_STATE_CHANGED","Saved user state changed since the review; nothing was removed.");
            foreach(var purgeTarget in purgeWanted.OfType<JObject>()){
                Ice.Tablesets.GenXDataTableset purgeSet=svc.GetByID(
                    Session.CompanyID,product,type,cgc,(string)purgeTarget["key1"],(string)purgeTarget["key2"],
                    (string)purgeTarget["key3"]
                );
                foreach(dynamic purgeRow in (System.Collections.IEnumerable)purgeSet.XXXDef)purgeRow.RowMod="D";
                svc.Update(ref purgeSet);
            }
        }
        oResponse=json(new JObject{["rows"]=new JArray(purgeRows())});return;
    }
    if(mode=="list"){
        int page=1,size=0;
        if(request["page"]!=null&&(!Int32.TryParse((string)request["page"],out page)||page<1)
            ||request["pageSize"]!=null&&(!Int32.TryParse((string)request["pageSize"],out size)||size<1))
            fail("INVALID_PAGING","Use positive native Int32 paging values when supplied.");
        Func<string,string> quote=value=>"'"+value.Replace("'","''")+"'";bool more;
        var rows=svc.GetRows(
            "Company="+quote(Session.CompanyID)
                +" and ProductID='EP' and TypeCode='InlayUserState' and CGCCode='' and Key1="+quote(key1)+" and Key2="
                +quote(key2),
            size,
            page,
            out more
        ).XXXDef;
        var records=new JArray();
        foreach(var listed in rows){
            var row=svc.GetByID(Session.CompanyID,product,type,cgc,key1,key2,listed.Key3).XXXDef.Single();
            var doc=decode(row);
            records.Add(new JObject{
                ["key"]=doc["key"],
                ["record"]=doc["record"],
                ["nativeRevision"]=row.SysRevID.ToString(System.Globalization.CultureInfo.InvariantCulture)
            });
        }
        oResponse=json(new JObject{["records"]=records,["morePages"]=more,["page"]=page});return;
    }
    Ice.Tablesets.GenXDataTableset ds=null;try{ds=svc.GetByID(Session.CompanyID,product,type,cgc,key1,key2,key3);}catch(Ice.Common.RecordNotFoundException){}
    var current=ds==null?null:ds.XXXDef.SingleOrDefault();var document=current==null?null:decode(current);
    if(document!=null&&(string)document["key"]!=key)fail("USER_STATE_OWNERSHIP","Native user-state key collision.");
    string operationId=(string)request["operationId"],
        nativeRevision=current==null?"0":current.SysRevID.ToString(System.Globalization.CultureInfo.InvariantCulture);
    Func<string,JObject> snapshot=status=>new JObject{
        ["status"]=status,
        ["record"]=document?["record"]?.DeepClone(),
        ["nativeRevision"]=nativeRevision,
        ["operation"]=String.IsNullOrEmpty(operationId)?null:document?["operations"]?[operationId]?.DeepClone()
    };
    if(mode=="read"){oResponse=json(snapshot("observed"));return;}
    Guid operation;var intent=request["intent"] as JObject;
    if(!Guid.TryParse(operationId,out operation)||intent==null)fail("INVALID_USER_STATE","Original operation UUID and intent are required.");
    // Hash the original serialized intent bytes. Re-serializing floating point
    // JSON across JavaScript/.NET can change exponent spelling without changing
    // its value; that must not break original-operation reconciliation.
    string intentJson=(string)request["intentJson"];
    if(intentJson!=null){
        JObject original;
        using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(intentJson))){
            reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;
            original=JObject.Load(reader);
        }
        if(!JToken.DeepEquals(original,intent))
            fail("INVALID_USER_STATE","Serialized intent differs from its JSON record.");
    }
    string fingerprint=digest(intentJson??json(canonical(intent)));var known=document?["operations"]?[operationId];
    if(known!=null){
        if((string)known["fingerprint"]!=fingerprint)
            fail("USER_STATE_OPERATION_REUSE","Original operation ID belongs to different content.");
        oResponse=json(snapshot("already-accepted"));
        return;
    }
    if((string)request["expectedNativeRevision"]!=nativeRevision)
        fail("USER_STATE_CHANGED","Native user state changed; reconcile the original operation before rebasing.");
    var previous=document?["record"] as JObject;var candidate=intent["record"] as JObject;string action=(string)intent["action"];
    if(candidate==null)fail("INVALID_USER_STATE","A JSON record is required.");candidate=(JObject)candidate.DeepClone();
    if(kind=="preferences"){
        if(action!="set"
            ||(string)candidate["key"]!=key
            ||candidate["schemaVersion"]?.Type!=JTokenType.Integer
            ||(long)candidate["schemaVersion"]<1
            ||candidate["reset"]?.Type!=JTokenType.Boolean
            ||candidate.Property("value")==null)
            fail("INVALID_PREFERENCE","Preference record differs from its declaration.");
        if(intent["policy"]!=null&&!new[]{"ordinary","strict"}.Contains((string)intent["policy"]))
            fail("INVALID_PREFERENCE","Unsupported preference conflict policy.");
        if(previous!=null&&!JToken.DeepEquals(candidate["schemaVersion"],previous["schemaVersion"])){
            var migration=candidate["migration"] as JObject;var preserved=migration?["previous"] as JObject;
            if((string)intent["policy"]!="strict"
                ||migration==null
                ||!JToken.DeepEquals(migration["from"],previous["schemaVersion"])
                ||preserved==null
                ||!JToken.DeepEquals(preserved["value"],previous["value"])
                ||!JToken.DeepEquals(preserved["revision"],previous["revision"])
                ||!JToken.DeepEquals(preserved["schemaVersion"],previous["schemaVersion"]))
                fail("PREFERENCE_SCHEMA_MISMATCH","Preserve the observed old schema/value/revision and use a strict migration.");
        }
        if((string)intent["policy"]=="strict"
            &&!JToken.DeepEquals(intent["expectedRevision"]??new JValue(0),previous?["revision"]??new JValue(0)))
            fail("PREFERENCE_CONFLICT","Committed preference changed; retain the proposed value.");
        candidate["revision"]=operationId;
    }else{
        Guid branch,checkpoint;
        if(!Guid.TryParse(key,out branch)
            ||(string)candidate["branchId"]!=key
            ||!Guid.TryParse((string)candidate["checkpointId"],out checkpoint)
            ||candidate["sequence"]?.Type!=JTokenType.Integer
            ||(long)candidate["sequence"]<1
            ||candidate["schemaVersion"]?.Type!=JTokenType.Integer
            ||(long)candidate["schemaVersion"]<1
            ||String.IsNullOrEmpty((string)candidate["documentKey"])
            ||String.IsNullOrEmpty((string)candidate["sessionId"])
            ||candidate["changeGeneration"]==null
            ||!new[]{JTokenType.String,JTokenType.Integer}.Contains(candidate["changeGeneration"].Type))
            fail("INVALID_DRAFT","Draft branch/checkpoint identity differs.");
        var terminals=document?["terminals"] as JObject??new JObject();
        string generationKey=digest(json(candidate["changeGeneration"]));
        long sequence=(long)candidate["sequence"],previousSequence=(long?)previous?["sequence"]??0;
        if(action=="checkpoint"){
            if(terminals[generationKey]!=null||previousSequence>=sequence){
                oResponse=json(snapshot(terminals[generationKey]!=null?"retired":"newer-preserved"));
                return;
            }
            if(candidate.Property("payload")==null)fail("INVALID_DRAFT","Checkpoint payload is required.");
        }else if(action=="retire"){
            if(candidate["terminal"]==null
                ||(string)candidate["terminal"]["action"]=="saved"
                    &&String.IsNullOrEmpty((string)candidate["terminal"]["saveOperationId"])
                ||!new[]{"saved","discarded"}.Contains((string)candidate["terminal"]["action"])
                ||(string)candidate["terminal"]["checkpointId"]!=(string)candidate["checkpointId"]
                ||!JToken.DeepEquals(candidate["terminal"]["changeGeneration"],candidate["changeGeneration"]))
                fail("INVALID_DRAFT","Exact terminal checkpoint is required.");
            candidate.Remove("payload");terminals[generationKey]=candidate["terminal"].DeepClone();
            if(previousSequence>sequence)candidate=(JObject)previous.DeepClone();
            else if(previousSequence==sequence&&previous!=null&&(string)previous["checkpointId"]!=(string)candidate["checkpointId"])
                fail("DRAFT_CHANGED","The terminal sequence belongs to a different checkpoint.");
        }else fail("INVALID_DRAFT","Unsupported draft action.");
        if(document==null)document=new JObject();document["terminals"]=terminals;
    }
    if(document==null)document=new JObject();
    document["contract"]="inlay/user-state/1";
    document["company"]=Session.CompanyID;
    document["user"]=Session.UserID;
    document["appId"]=iAppId;
    document["namespace"]=ns;
    document["kind"]=kind;
    document["key"]=key;
    document["record"]=candidate;
    if(document["operations"]==null)document["operations"]=new JObject();
    document["operations"][operationId]=new JObject{["fingerprint"]=fingerprint,["acceptedRevision"]=operationId};
    if(current==null){
        ds=new Ice.Tablesets.GenXDataTableset();
        svc.GetNewXXXDef(ref ds,Session.CompanyID,product,type,cgc,key1,key2);
        current=ds.XXXDef.Single();
        current.Key3=key3;
        current.RowMod="A";
    }
    else {var before=JObject.FromObject(current).ToObject<Ice.Tablesets.XXXDefRow>();before.RowMod="";ds.XXXDef.Add(before);current.RowMod="U";}
    current.Content=json(document);svc.Update(ref ds);
    // A separate call after this private transaction confirms the commit.
    // Never report an in-context revision as durable remote acceptance.
    oResponse=json(new JObject{["status"]="write-returned",["operationId"]=operationId});
});
