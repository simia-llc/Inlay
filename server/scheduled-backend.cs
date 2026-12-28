// Keep the native Task Agent's error handling: Execute returns protocol errors,
// while this scheduled entry point raises them before the task can report success.
var parameters=Newtonsoft.Json.Linq.JObject.Parse(iParameters);
var request=new Newtonsoft.Json.Linq.JObject{
    ["id"]="scheduled-"+Guid.NewGuid().ToString("N"),
    ["generation"]="scheduled",
    ["operation"]="scheduled.backend.call",
    ["payload"]=new Newtonsoft.Json.Linq.JObject{["appId"]=iAppId,["library"]=iLibrary,["function"]=iFunction,["parameters"]=parameters}
};
var response=this.ThisLib.Execute(Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(request.ToString(Newtonsoft.Json.Formatting.None))));
var decoded=Newtonsoft.Json.Linq.JObject.Parse(System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(response)));
if(decoded["error"]!=null)throw new Ice.BLException((string)decoded["error"]["message"]);
oResponse=decoded["result"].ToString(Newtonsoft.Json.Formatting.None);
