// The JS resource-contract.mjs and this native contract must stay in parity.
Func<JObject,string> validateResourceManifest=manifest=>{
    Action<string> invalid=message=>{var ex=new Ice.BLException(message);ex.Data["Inlay.Code"]="INVALID_PACKAGE_DECLARATION";throw ex;};
    if(manifest["inlay"]!=null&&!(manifest["inlay"] is JObject))invalid("inlay must be an object.");
    string kind=(string)manifest["kind"]??"app";
    if(kind!="app"&&kind!="resources")invalid("Unsupported package kind.");
    var packages=manifest["packages"] as JObject;
    if(manifest["packages"]!=null&&packages==null)invalid("packages must be an object.");
    foreach(var alias in packages?.Properties()??Enumerable.Empty<JProperty>()){
        var target=alias.Value as JObject;string targetId=(string)target?["appId"];
        if(!System.Text.RegularExpressions.Regex.IsMatch(alias.Name,"^[A-Za-z0-9][A-Za-z0-9._-]*\\z")
            ||new[]{"__proto__","prototype","constructor"}.Contains(alias.Name)
            ||target==null
            ||target.Properties().Any(p=>!new[]{"appId","revision","selection","optional"}.Contains(p.Name)))
            invalid("Invalid package alias declaration.");
        if(target?["appId"]?.Type!=JTokenType.String
            ||!System.Text.RegularExpressions.Regex.IsMatch(targetId??"","^[a-z0-9][a-z0-9.-]*\\z")
            ||targetId.StartsWith("inlay."))
            invalid("Invalid resource identity.");
        bool pinned=target.Property("revision")!=null,active=target.Property("selection")!=null;
        if(pinned==active||pinned&&(target["revision"].Type!=JTokenType.String
            ||!System.Text.RegularExpressions.Regex.IsMatch((string)target["revision"],"^[A-Za-z0-9][A-Za-z0-9._-]*\\z"))
            ||active&&(string)target["selection"]!="active"
            ||target["optional"]!=null&&target["optional"].Type!=JTokenType.Boolean)
            invalid("Select one exact revision or selection active.");
    }
    // Extension points: apps declare points, resource packages contribute.
    {
        var meta=manifest["inlay"] as JObject??new JObject();
        Func<JToken,bool> positive=v=>v!=null&&v.Type==JTokenType.Integer&&(long)v>=1&&(long)v<=9007199254740991L;
        Func<string,string,bool> matches=(v,p)=>v!=null&&System.Text.RegularExpressions.Regex.IsMatch(v,p);
        // \z, not $: .NET's $ also matches before a final newline, which JavaScript refuses.
        const string pointPattern="^[a-z][a-z0-9-]*(\\.[a-z][a-z0-9-]*)+\\z";
        if(meta["extensionPoints"]!=null){
            var points=meta["extensionPoints"] as JObject;
            if(kind!="app"||points==null)invalid("Only apps declare extensionPoints, as an object.");
            foreach(var p in points.Properties()){
                var d=p.Value as JObject;
                if(!matches(p.Name,pointPattern)||d==null||d.Properties().Any(x=>x.Name!="version")||!positive(d["version"]))
                    invalid("Invalid extension point: "+p.Name);
            }
        }
        if(meta["contributes"]!=null){
            var items=meta["contributes"] as JArray;
            if(kind!="resources"||items==null)invalid("Only resource packages contribute, as an array.");
            var seen=new HashSet<string>();
            foreach(var token in items){
                var item=token as JObject;string point=item?["point"]?.Type==JTokenType.String?(string)item["point"]:null;
                if(item==null
                    ||item.Properties().Any(x=>!new[]{"point","version","provider"}.Contains(x.Name))
                    ||!matches(point,pointPattern)
                    ||!positive(item["version"])
                    ||seen.Contains(point))
                    invalid("Invalid contribution.");
                var provider=item["provider"] as JObject;
                if(provider==null
                    ||provider.Properties().Any(x=>x.Name!="root"&&x.Name!="contract")
                    ||provider["root"]?.Type!=JTokenType.String
                    ||!matches((string)provider["root"],"^/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*/)*\\z")
                    ||provider["contract"]?.Type!=JTokenType.String
                    ||!matches((string)provider["contract"],"^[a-z0-9][a-z0-9./-]*\\z"))
                    invalid("Invalid contribution provider: "+point);
                seen.Add(point);
            }
        }
    }
    if(kind=="resources"){
        if((int?)manifest["format"]!=2||manifest["entrypoint"]?.Type!=JTokenType.Null)invalid("Resources require format 2 and entrypoint null.");
        foreach(var key in new[]{"slots","data"})
            if(manifest[key]!=null&&(!(manifest[key] is JArray)||manifest[key].HasValues))
                invalid("Resources cannot declare "+key+".");
        var meta=manifest["inlay"] as JObject??new JObject();
        foreach(var key in new[]{
            "dependencies","backends","queries","reports","searches","nativeApps","layers","menus","schedules","bpm"
        })
            if(meta[key]!=null&&(!(meta[key] is JArray)||meta[key].HasValues))
                invalid("Resources cannot declare "+key+".");
        foreach(var key in new[]{"configuration","seedData"})
            if(meta[key]!=null&&(!(meta[key] is JObject)||meta[key].HasValues))
                invalid("Resources cannot declare "+key+".");
        if(meta["launch"]!=null&&meta["launch"].Type!=JTokenType.Null)invalid("Resources cannot declare launch.");
    }else if((string)manifest["entrypoint"]!="index.html")invalid("Executable apps require index.html.");
    return kind;
};
