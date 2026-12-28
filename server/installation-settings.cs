// Shared by FrameworkSetup and Execute. Receiving-system settings are separate
// from immutable release assets. Read from the FileStore table (read-only database
// access, as server/inlay-store.cs), scoped to Session.TenantID and the session company:
// a row on the protected code INLAYADM (limited to security managers) wins, and rows of
// the same name on other codes are then ignored. Without one, the single row of that
// name is read as before. FrameworkSetup writes the row (saveInstallationSettings).
Func<byte[],string> installationHash=bytes=>{
    using(var sha=System.Security.Cryptography.SHA256.Create())
        return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();
};
string installationName="Inlay.installation.v1."+installationHash(System.Text.Encoding.UTF8.GetBytes(Session.CompanyID))+".json";
Func<JObject> readInstallationSettings=()=>{
    var installationRecord=new JObject{
        ["id"]="",
        ["hash"]="",
        ["protected"]=false,
        ["settings"]=new JObject{["schema"]=1,["tenant"]=Session.TenantID,["company"]=Session.CompanyID,["taskAgentId"]=""}
    };
    var installationTenant=Session.TenantID??"";
    var installationRows=Db.FileStore
        .Where(installationRow=>installationRow.TenantID==installationTenant&&installationRow.Company==Session.CompanyID&&installationRow.FileName==installationName)
        .Select(installationRow=>new{installationRow.SysRowID,installationRow.SecCode,installationRow.FileName})
        .ToList()
        .Where(installationRow=>installationRow.FileName==installationName)
        .ToList();
    var installationProtected=installationRows.Where(installationRow=>string.Equals(installationRow.SecCode,"INLAYADM",StringComparison.OrdinalIgnoreCase)).ToList();
    var installationPick=installationProtected.Count>0?installationProtected:installationRows;
    if(installationPick.Count>1)throw new Ice.BLException("Multiple Inlay installation settings records exist. Inspect them before changing setup.");
    if(installationPick.Count==0)return installationRecord;
    var installationId=installationPick[0].SysRowID;
    var installationBytes=Db.FileStore.Where(installationRow=>installationRow.SysRowID==installationId).Select(installationRow=>installationRow.Content).FirstOrDefault();
    if(installationBytes==null)throw new Ice.BLException("Inlay installation settings readback differs.");
    var installationSettings=JObject.Parse(System.Text.Encoding.UTF8.GetString(installationBytes));
    if((int?)installationSettings["schema"]!=1
        ||(string)installationSettings["tenant"]!=Session.TenantID
        ||(string)installationSettings["company"]!=Session.CompanyID
        ||installationSettings["taskAgentId"]?.Type!=JTokenType.String)
        throw new Ice.BLException("Inlay installation settings belong to a different context or have an invalid format.");
    installationRecord["id"]=installationId.ToString();installationRecord["hash"]=installationHash(installationBytes);
    installationRecord["protected"]=installationProtected.Count==1;installationRecord["settings"]=installationSettings;
    return installationRecord;
};
Func<JArray> readInstallationAgents=()=>{
    var agents=new JArray();
    this.CallService<Ice.Contracts.SysAgentSvcContract>(svc=>{
        bool more;var ds=svc.GetRows("","AgentSchedNum = -1","AgentSchedNum = -1","AgentSchedNum = -1",0,0,out more);
        if(more)throw new Ice.BLException("Task Agent inventory is incomplete; no agent was selected.");
        foreach(var row in ds.SysAgent.OrderBy(r=>r.AgentID,StringComparer.Ordinal))agents.Add(row.AgentID);
    });
    if(agents.Any(a=>string.IsNullOrWhiteSpace((string)a))
        ||agents.Select(a=>(string)a).Distinct(StringComparer.Ordinal).Count()!=agents.Count)
        throw new Ice.BLException("Task Agent inventory has ambiguous identities.");
    return agents;
};
Func<JObject> inspectInstallationAgent=()=>{
    var saved=readInstallationSettings();
    var agents=readInstallationAgents();
    string configured=(string)saved["settings"]["taskAgentId"],selected="",state="selection-required";
    if(!string.IsNullOrEmpty(configured)){
        if(agents.Any(a=>(string)a==configured)){
            selected=configured;
            state="configured";
        }else state="configured-agent-missing";
    }
    else if(agents.Count==1){selected=(string)agents[0];state="only-agent";}
    else if(agents.Count==0)state="no-agents";
    return new JObject{["configuredAgentId"]=configured,["selectedAgentId"]=selected,["state"]=state,["agents"]=agents,["settingsHash"]=saved["hash"]};
};
// Days a finished job (its journal entry and detail file) is kept. Default 90, a chosen retention period:
// an operating default, not a constraint. 0 keeps finished jobs forever. Set in Applications > Settings.
int installationDefaultJobRetentionDays=90;
Func<JObject,int> installationJobRetentionDays=installationSettingsDoc=>{
    var installationRetention=installationSettingsDoc?["jobRetentionDays"];
    if(installationRetention==null||installationRetention.Type==JTokenType.Null)return installationDefaultJobRetentionDays;
    if(installationRetention.Type!=JTokenType.Integer||(long)installationRetention<0||(long)installationRetention>int.MaxValue)
        throw new Ice.BLException("Inlay installation setting jobRetentionDays must be a whole number of days, 0 or more.");
    return (int)(long)installationRetention;
};
Func<string> requireInstallationAgent=()=>{
    var current=inspectInstallationAgent();string agent=(string)current["selectedAgentId"];
    if(string.IsNullOrEmpty(agent))
        throw new Ice.BLException(
            "Inlay has no Task Agent selected for this company. Select one in Simia Setup before starting application work ("
                +(string)current["state"]+"). No job was submitted."
        );
    return agent;
};
