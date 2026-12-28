// Retention is an explicit activation policy, not a successful RDL read.
// Compare with the active package and its verified receipt, never an inactive
// revision or client-supplied report bytes. Native definition checks follow.
Func<JObject,JObject,JArray,JArray,Func<string,bool>,JArray> unchangedReportReceipts = (candidate,active,activeBindings,queries,equalBytes) => {
    var wanted=candidate["inlay"]?["reports"] as JArray??new JArray();
    var previous=active["inlay"]?["reports"] as JArray??new JArray();
    if(wanted.Count==0||wanted.Count!=previous.Count||(string)candidate["appId"]!=(string)active["appId"])
        throw new Ice.BLException("Preserving reports requires the same report declarations as the active app.");
    var retained=new JArray();
    foreach(var declaration in wanted){
        string id=(string)declaration["id"],path=(string)declaration["path"];
        var old=previous.SingleOrDefault(r=>(string)r["id"]==id);
        if(old==null||!JToken.DeepEquals(declaration,old)||!equalBytes(path))
            throw new Ice.BLException("Report "+id+" changed. Use full report verification to activate it.");
        var prior=activeBindings.SingleOrDefault(b=>(string)b["kind"]=="baq-report"&&(string)b["id"]==id) as JObject;
        var query=queries.SingleOrDefault(q=>(string)q["kind"]=="baq"&&(string)q["id"]==(string)declaration["query"]);
        var oldQuery=activeBindings.SingleOrDefault(q=>(string)q["kind"]=="baq"&&(string)q["id"]==(string)declaration["query"]);
        if(prior==null||query==null||oldQuery==null||(string)query["installedQuery"]!=(string)prior["queryId"]||
            (string)query["installedQuery"]!=(string)oldQuery["installedQuery"]||
            // The active version's receipt may hold the older fingerprint form (with table field formats).
            string.IsNullOrEmpty((string)query["fingerprint"])||string.IsNullOrEmpty((string)oldQuery["fingerprint"])||
            (string)query["fingerprint"]!=(string)oldQuery["fingerprint"]&&(string)query["legacyFingerprint"]!=(string)oldQuery["fingerprint"]||
            (string)query["observedState"]!="present")
            throw new Ice.BLException("Report "+id+" requires its unchanged installed query. Use full report verification.");
        var proof=(string)prior["verification"]=="rdl"?prior:((string)prior["verification"]=="retained-rdl"?prior["lastRdlVerification"] as JObject:null);
        if(proof==null||(string)proof["verification"]!="rdl"||
            new[]{"installedReport","company","marker","fingerprint","queryId"}.Any(k=>
                string.IsNullOrEmpty((string)prior[k])||(string)prior[k]!=(string)proof[k])||
            (string)proof["observedFingerprint"]!=(string)prior["fingerprint"]||
            !System.Text.RegularExpressions.Regex.IsMatch((string)proof["observedBytesHash"]??"","^[a-f0-9]{64}\\z"))
            throw new Ice.BLException("Report "+id+" has no matching full RDL verification receipt to retain.");
        var receipt=(JObject)prior.DeepClone();
        receipt["lastRdlVerification"]=new JObject(new[]{
            "verification","installedReport","company","marker","fingerprint","queryId","observedFingerprint",
            "observedBytesHash"
        }.Select(k=>new JProperty(k,proof[k].DeepClone())));
        receipt["verification"]="retained-rdl";receipt["rdlVerifiedNow"]=false;
        receipt["observedFingerprint"]="";receipt["observedBytesHash"]="";
        receipt["retainedFromRevision"]=active["revision"];
        retained.Add(receipt);
    }
    return retained;
};
