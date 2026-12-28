Action<string,string> packageFailure=(code,message)=>{var ex=new Ice.BLException(message);ex.Data["Inlay.Code"]=code;throw ex;};
// One build of each shared component per Inlay: an app names Inlay's shared providers and About media with
// selection "active", never an exact revision (packages) or content hash (providers). Checked when a version is
// installed and when another version is activated; versions already active keep running and can be re-enabled.
// runtime/src/providers/resource-contract.mjs sharedComponentPinProblem applies the same rule in the browser.
Action<string,JToken,JToken> refuseSharedComponentPins=(appName,packages,providers)=>{
    var reserved=new[]{"inlay-provider-monaco","inlay-provider-axe","inlay-provider-html","inlay-about","inlay-provider-charts"};
    // Values are read only when they are strings, so a malformed block never fails here; its own validation reports it.
    Func<JToken,string,string> text=(holder,key)=>holder is JObject&&holder[key]?.Type==JTokenType.String?(string)holder[key]:null;
    var aliases=packages as JObject;bool pinned=false;
    foreach(var alias in aliases?.Properties()??Enumerable.Empty<JProperty>()){
        var target=alias.Value as JObject;
        if(target!=null&&reserved.Contains(text(target,"appId"))&&target.Property("revision")!=null)pinned=true;
    }
    foreach(var entry in (providers as JObject)?.Properties()??Enumerable.Empty<JProperty>()){
        var provider=entry.Value as JObject;
        if(provider==null||text(provider,"source")!="shared"||provider.Property("artifactDigest")==null)continue;
        string aliasName=text(provider,"alias");
        var target=aliasName==null?null:aliases?.Property(aliasName)?.Value as JObject;
        if(target!=null&&reserved.Contains(text(target,"appId")))pinned=true;
    }
    if(pinned)packageFailure("SHARED_COMPONENT_PINNED",appName+" does not work with this version of Inlay because it was built for a different one. Get an updated "+appName+" from its publisher and install that.");
};
Func<JToken,string> packageKind=version=>(string)version?["kind"]??"app";
Func<JToken,string> catalogPackageKind=app=>packageKind(app["versions"]?[(string)app["active"]??""]
    ??(app["versions"] as JObject)?.Properties().FirstOrDefault()?.Value);
// Legacy backfill is an authenticated read, never a silent registry write.
Func<JToken,JObject> resourceDeclarations=version=>{
    if(version["kind"]==null&&version["packages"]==null)return new JObject(); // pre-feature records default to app/no aliases
    if(version["packages"] is JObject)return (JObject)version["packages"].DeepClone();
    var manifest=parseObject(UsePackageContext(acquireVersion(version)).Manifest);
    return manifest["packages"] as JObject??new JObject();
};
// accessChecked: the caller already confirmed the user may open the target (selectContribution).
Func<JObject,bool,JObject> selectResourceVersion=(declaration,accessChecked)=>{
    string target=(string)declaration["appId"];var resource=apps[target] as JObject;
    if(resource==null)packageFailure("RESOURCE_MISSING","Declared resource is not installed.");
    if((bool?)resource["enabled"]!=true)packageFailure("RESOURCE_DISABLED","Declared resource is disabled.");
    if((bool?)resource["deletionPending"]==true||resource["recoveryRequired"]!=null)
        packageFailure("RESOURCE_RECOVERY_REQUIRED","Declared resource requires recovery or deletion reconciliation.");
    if(!accessChecked)checkApp(resource);
    string selected=declaration["revision"]!=null?(string)declaration["revision"]:(string)resource["active"];
    var version=resource["versions"]?[selected??""] as JObject;
    if(version==null)packageFailure("RESOURCE_MISSING","Declared resource revision is not installed.");
    if((bool?)version["deletionPending"]==true)packageFailure("RESOURCE_RECOVERY_REQUIRED","Declared resource revision is pending deletion.");
    if(packageKind(version)!="resources"||((int?)version["metadata"]?["framework"]??1)!=2)
        packageFailure("PACKAGE_INCOMPATIBLE","Declared target is not a compatible resource package.");
    return new JObject{["appId"]=target,["revision"]=selected,["sha256"]=version["sha256"],["kind"]="resources"};
};
Func<JObject,JObject> selectResource=declaration=>selectResourceVersion(declaration,false);
// The host-bound consumer of a resource request: enabled, healthy, openable by
// this user, and the exact revision that is running.
Func<JObject> boundConsumerVersion=()=>{
    var consumer=apps[appId] as JObject;
    if(consumer==null||(bool?)consumer["enabled"]!=true||(bool?)consumer["deletionPending"]==true||consumer["recoveryRequired"]!=null)
        packageFailure("PACKAGE_NOT_AVAILABLE","Consumer is unavailable.");
    checkApp(consumer);validateIdentity();
    var consumerVersion=consumer["versions"]?[revision] as JObject;
    if(consumerVersion==null||(bool?)consumerVersion["deletionPending"]==true)packageFailure("PACKAGE_NOT_AVAILABLE","Consumer revision is unavailable.");
    return consumerVersion;
};
// Extension points. A consumer names a point in
// inlay.extensionPoints; a resource package joins it with inlay.contributes.
// Contributors always follow their active revision and are never required, so
// they add nothing to resourceImpact: removing one only removes a feature.
Func<JToken,string,JObject> contributionTo=(version,point)=>
    ((version?["metadata"]?["contributes"] as JArray)??new JArray()).OfType<JObject>().FirstOrDefault(c=>(string)c["point"]==point);
// For Applications: the points an app's active revision offers, or the points a
// package's active revision joins, each with its version. Only apps offer and only
// resource packages join (resource-manifest-contract.cs), so one map per entry is enough.
Func<JToken,JObject> catalogPointVersions=app=>{
    var meta=app["versions"]?[(string)app["active"]??""]?["metadata"];
    var points=new JObject();
    foreach(var p in (meta?["extensionPoints"] as JObject)?.Properties()??Enumerable.Empty<JProperty>())points[p.Name]=p.Value?["version"]?.DeepClone();
    foreach(var c in ((meta?["contributes"] as JArray)??new JArray()).OfType<JObject>())
        if(c["point"]?.Type==JTokenType.String&&points[(string)c["point"]]==null)
            points[(string)c["point"]]=c["version"]?.DeepClone();
    return points;
};
Func<JToken,JArray> catalogPoints=app=>new JArray(catalogPointVersions(app).Properties().Select(p=>p.Name));
Func<JObject,string,JObject> declaredPoint=(consumerVersion,point)=>{
    var declared=point==null?null:consumerVersion["metadata"]?["extensionPoints"]?[point] as JObject;
    if(declared==null)packageFailure("ACCESS_DENIED","Extension point is not declared.");
    return declared;
};
// A point request may name any package, so nothing about the target (whether it
// exists, is enabled, or is healthy) is reported until the user may open it. A
// missing package and one the user cannot open fail the same way.
Func<JObject,string,string,JObject> selectContribution=(consumerVersion,point,target)=>{
    var declared=declaredPoint(consumerVersion,point);
    bool openable=false;
    if(target!=null&&apps[target] is JObject resource){try{checkApp(resource);openable=true;}catch(Exception){}}
    if(!openable)packageFailure("ACCESS_DENIED","Package is not available at this extension point.");
    var selected=selectResourceVersion(new JObject{["appId"]=target,["selection"]="active"},true);
    var contribution=contributionTo(apps[target]["versions"][(string)selected["revision"]],point);
    if(contribution==null)packageFailure("ACCESS_DENIED","Package does not contribute to this extension point.");
    if((int?)contribution["version"]!=(int?)declared["version"])packageFailure("PACKAGE_INCOMPATIBLE","Contribution version differs from the extension point.");
    return selected;
};
// extensions.list: the contributors the calling app can open now, ordered by name.
// A package that fails any check is left out without saying why. Every exception
// is caught, not only BLException: an access check can fail with another type
// (for example a deleted access menu), and one bad package must not hide the rest.
Func<JObject,string,JObject> listContributions=(consumerVersion,point)=>{
    var declared=declaredPoint(consumerVersion,point);
    var contributors=new List<JObject>();
    foreach(var entry in apps.Properties()){
        if(entry.Name==appId||!(entry.Value is JObject)||contributionTo(entry.Value["versions"]?[(string)entry.Value["active"]??""],point)==null)continue;
        JObject selected;
        try{selected=selectContribution(consumerVersion,point,entry.Name);}catch(Exception){continue;}
        var version=entry.Value["versions"][(string)selected["revision"]];
        var contribution=contributionTo(version,point);
        contributors.Add(new JObject{["appId"]=entry.Name,["revision"]=selected["revision"],["sha256"]=selected["sha256"],
            ["name"]=entry.Value["name"]??version["metadata"]?["name"]??entry.Name, // the name Applications shows
            ["version"]=contribution["version"],["provider"]=contribution["provider"]?.DeepClone()});
    }
    var ordered=contributors.OrderBy(c=>(string)c["name"],StringComparer.OrdinalIgnoreCase).ThenBy(c=>(string)c["appId"],StringComparer.Ordinal);
    return new JObject{["point"]=point,["version"]=declared["version"],["contributors"]=new JArray(ordered)};
};
Func<JToken,JArray> requiredResourcePlan=version=>{
    var resourcePlanItems=new JArray();
    foreach(var alias in resourceDeclarations(version).Properties()){
        var declaration=(JObject)alias.Value;
        if((bool?)declaration["optional"]==true)continue;
        var selected=selectResource(declaration);selected["alias"]=alias.Name;resourcePlanItems.Add(selected);
    }
    return resourcePlanItems;
};
Func<string,string,JArray> resourceImpact=(target,removedRevision)=>{
    var resourcePlanItems=new JArray();
    foreach(var consumer in apps.Properties())foreach(var retained in ((JObject)consumer.Value["versions"]).Properties()){
        foreach(var alias in resourceDeclarations(retained.Value).Properties()){
            var declaration=(JObject)alias.Value;if((string)declaration["appId"]!=target)continue;
            string selected=declaration["revision"]!=null?(string)declaration["revision"]:(string)apps[target]?["active"];
            if(removedRevision!=null&&selected!=removedRevision)continue;
            bool enabled=(bool?)consumer.Value["enabled"]==true&&(bool?)consumer.Value["deletionPending"]!=true;
            bool active=(string)consumer.Value["active"]==retained.Name;
            string effect=enabled&&active?((bool?)declaration["optional"]==true?"optional-feature":"required-dependency"):"rollback-reference";
            resourcePlanItems.Add(new JObject{
                ["consumerAppId"]=consumer.Name,["consumerRevision"]=retained.Name,["alias"]=alias.Name,
                ["resourceAppId"]=target,["resourceRevision"]=selected,["effect"]=effect
            });
        }
    }
    return resourcePlanItems;
};
Action<JArray> protectRequired=impact=>{
    if(impact.Any(i=>(string)i["effect"]=="required-dependency"))
        packageFailure(
            "PACKAGE_DEPENDENCY_CONFLICT",
            "An enabled consumer requires this resource. Disable or change the consumer before removing it."
        );
};
Func<string,string,JArray> resourceActivationImpact=(target,nextRevision)=>{
    var resource=apps[target] as JObject;var candidate=resource?["versions"]?[nextRevision] as JObject;
    var resourcePlanItems=new JArray();
    if(candidate==null)return resourcePlanItems; // activationPlan validates the installed identity
    string previousRevision=(string)resource["active"];
    bool changingSelection=(bool?)resource["enabled"]!=true||previousRevision!=nextRevision;
    bool compatible=packageKind(candidate)=="resources"&&((int?)candidate["metadata"]?["framework"]??1)==2&&(bool?)candidate["deletionPending"]!=true;
    foreach(var consumer in apps.Properties())foreach(var retained in ((JObject)consumer.Value["versions"]).Properties()){
        foreach(var alias in resourceDeclarations(retained.Value).Properties()){
            var declaration=(JObject)alias.Value;
            if((string)declaration["appId"]!=target||(string)declaration["selection"]!="active")continue;
            bool enabled=(bool?)consumer.Value["enabled"]==true&&(bool?)consumer.Value["deletionPending"]!=true;
            bool active=(string)consumer.Value["active"]==retained.Name;
            bool required=(bool?)declaration["optional"]!=true;
            if(enabled&&active&&required&&!compatible)
                packageFailure(
                    "PACKAGE_DEPENDENCY_CONFLICT",
                    "An enabled consumer requires the active resource selection. Activate a compatible resource revision, or disable or change that consumer first."
                );
            if(!changingSelection)continue; // still validate a required selector in legacy/drifted state
            resourcePlanItems.Add(new JObject{
                ["consumerAppId"]=consumer.Name,
                ["consumerRevision"]=retained.Name,
                ["alias"]=alias.Name,
                ["resourceAppId"]=target,
                ["previousResourceRevision"]=previousRevision,
                ["resourceRevision"]=nextRevision,
                ["selection"]="active",
                ["operation"]="activate",
                ["availableAfterActivation"]=compatible,
                ["effect"]=enabled&&active?(required?"required-dependency":"optional-feature"):"rollback-reference"
            });
        }
    }
    return resourcePlanItems;
};
Func<JObject> disablePlan=()=>{
    var app=apps[appId] as JObject;if(app==null)throw new Ice.BLException("Application is not installed.");
    var impact=resourceImpact(appId,null);protectRequired(impact);
    var plan=new JObject{["appId"]=appId,["registryHash"]=registryHash,["resourceImpact"]=impact};
    plan["planHash"]=hash(utf8(json(plan)));return plan;
};
