// Included inside Execute: one production classifier.
Func<string,string,JObject> nativeIssue=(reason,message)=>new JObject{
    ["state"]="unverified",["identityVerified"]=false,["canReconcile"]=false,
    ["reason"]=reason,["issues"]=new JArray(),["observedAt"]=DateTime.UtcNow,["message"]=message};
Func<JObject,JObject,JObject> classifyNativeJob=(job,history)=>{
    var state=nativeIssue("IDENTITY_UNAVAILABLE","This job has no usable recorded native execution identity.");
    string marker=(string)job["nativeMarker"],parametersHash=(string)job["nativeParametersHash"];
    if(!System.Text.RegularExpressions.Regex.IsMatch(marker??"","^InlayJob:[a-f0-9]{32}\\z")
        ||!System.Text.RegularExpressions.Regex.IsMatch(parametersHash??"","^[a-f0-9]{64}\\z"))
        return state;
    Action<string,string,string> issue=(code,field,message)=>{
        ((JArray)state["issues"]).Add(new JObject{["code"]=code,["field"]=field});
        state["reason"]=code;
        state["message"]=message;
    };
    if(marker!="InlayJob:"+(string)job["id"]){
        state["state"]="inconsistent";
        issue("IDENTITY_MISMATCH","nativeMarker","Native marker differs from the journal ID.");
        return state;
    }
    if(history==null)return nativeIssue("HISTORY_UNAVAILABLE","Native history is unavailable. Absence does not authorize recovery or replay.");
    if((bool?)history["more"]==true)return nativeIssue("HISTORY_TRUNCATED","Native history is truncated; identity cannot be verified.");
    var tasks=history["tasks"] as JArray;var parameters=history["parameters"] as JArray;
    if(tasks==null||parameters==null)return nativeIssue("HISTORY_INCOMPLETE","Native history datasets are incomplete.");
    if(tasks.Count!=1){
        state["state"]=tasks.Count==0?"unverified":"inconsistent";
        issue(tasks.Count==0?"HISTORY_UNAVAILABLE":"TASK_MULTIPLE","SysTask","Expected one matching native task; observed "+tasks.Count+".");
        return state;
    }
    var task=(JObject)tasks[0];state["sysTaskNum"]=task["SysTaskNum"];state["taskStatus"]=task["TaskStatus"];state["endedOn"]=task["EndedOn"];
    // Older journals did not store an agent. Their unique task still has to
    // match the complete marker, submitter, Function and parameter identity.
    string expectedAgent=(string)job["agentId"]??(string)tasks[0]["AgentID"];
    if(string.IsNullOrWhiteSpace(expectedAgent))return nativeIssue("TASK_IDENTITY_MISMATCH","Native Task Agent identity is missing.");
    var expected=new JObject{
        ["Company"]=company,
        ["TaskNote"]=marker,
        ["SubmitUser"]=job["by"],
        ["AgentID"]=expectedAgent,
        ["RunProcedure"]="Ice.Internal.Task.ScheduledFunction",
        ["IsSystemTask"]=false
    };
    foreach(var field in expected.Properties())
        if(!JToken.DeepEquals(task[field.Name],field.Value))
            issue("IDENTITY_MISMATCH",field.Name,"Native identity differs from its journal.");
    if(!string.IsNullOrEmpty((string)task["ProcessID"]))issue("IDENTITY_MISMATCH","ProcessID","Native identity differs from its journal.");
    if(((JArray)state["issues"]).Count>0){state["state"]="inconsistent";return state;}
    var values=new Dictionary<string,string>();bool missing=false,invalid=false;
    foreach(string name in new[]{"LibraryId","FunctionId","TaskNote","ParameterValues"}){
        var rows=parameters.OfType<JObject>().Where(p=>JToken.DeepEquals(p["SysTaskNum"],task["SysTaskNum"])&&(string)p["ParamName"]==name).ToList();
        if(rows.Count!=1){
            ((JArray)state["issues"]).Add(new JObject{
                ["code"]=rows.Count==0?"PARAMETER_MISSING":"PARAMETER_MULTIPLE",["field"]=name,["count"]=rows.Count
            });
            if(rows.Count==0)missing=true;
            else invalid=true;
            continue;
        }
        var value=rows[0]["ParamCharacter"];
        if(value==null||value.Type!=JTokenType.String){
            invalid=true;
            ((JArray)state["issues"]).Add(new JObject{["code"]="PARAMETER_INVALID",["field"]=name,["count"]=1});
        }else values[name]=(string)value;
    }
    if(missing||invalid){
        state["state"]=invalid?"inconsistent":"unverified";
        state["reason"]=invalid?(((JArray)state["issues"]).Any(i=>(string)i["code"]=="PARAMETER_MULTIPLE")
            ?"PARAMETER_MULTIPLE"
            :"PARAMETERS_INVALID"):"PARAMETERS_INCOMPLETE";
        state["message"]="Native parameter identity is not verified. The recorded operation state is retained.";
        return state;
    }
    string observedHash;
    try{observedHash=hash(utf8(json(parseObject(values["ParameterValues"]))));}
    catch{state["state"]="inconsistent";issue("PARAMETERS_INVALID","ParameterValues","Native parameters are malformed.");return state;}
    if(values["LibraryId"]!="Inlay"||values["FunctionId"]!="Execute"||values["TaskNote"]!=marker||observedHash!=parametersHash){
        state["state"]="inconsistent";
        issue("PARAMETERS_MISMATCH","parameters","Native parameters differ from the submitted job.");
        return state;
    }
    DateTime endedTime;
    bool ended=task["EndedOn"]!=null
        &&task["EndedOn"].Type!=JTokenType.Null
        &&DateTime.TryParse((string)task["EndedOn"],out endedTime)
        &&new[]{"COMPLETE","ERROR","CANCELLED"}.Contains((string)task["TaskStatus"]);
    state["identityVerified"]=true;
    state["state"]=ended?"terminal":"active";
    state["canReconcile"]=ended;
    state["reason"]=ended?"TERMINAL_VERIFIED":"EXECUTION_ACTIVE";
    state["message"]=ended
        ?"Native task ended. Review the recorded journal and component state before recovery."
        :"Native identity verified; terminal execution is not confirmed.";
    return state;
};
// Refresh once after terminal native evidence; never fabricate an atomic cross-service snapshot.
Func<JObject,JObject,Func<JObject>,JObject> observedJobView=(job,state,reload)=>{
    var view=(JObject)job.DeepClone();
    view.Remove("payload");
    view["recoveryAvailable"]=false;
    view["journalSnapshot"]="initial";
    view["observedAt"]=DateTime.UtcNow;
    if(state==null)return view;
    view["nativeExecution"]=state;
    if((bool?)state["canReconcile"]!=true)return view;
    try{
        var fresh=reload();
        if(fresh==null
            ||new[]{"id","nativeMarker","nativeParametersHash","by","kind","appId","revision"}.Any(f=>!JToken.DeepEquals(job[f],fresh[f])))
            throw new InvalidOperationException();
        view=(JObject)fresh.DeepClone();view.Remove("payload");view["observedAt"]=DateTime.UtcNow;view["nativeExecution"]=state;
        view["recoveryAvailable"]=new[]{"queued","running"}.Contains((string)fresh["status"]);view["journalSnapshot"]="refreshed";
    }catch{view["snapshotUncertain"]=true;view["journalSnapshot"]="initial";view["snapshotReason"]="JOURNAL_REFRESH_UNAVAILABLE";state["canReconcile"]=false;}
    return view;
};
