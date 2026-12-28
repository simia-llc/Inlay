oSuccess = false; oBindings = ""; oMessage = "";
try {
    if (!new[]{"plan","install","verify","delete","enable","disable"}.Contains(iMode)) throw new Ice.BLException("Invalid native application operation.");
    var packageContext=UsePackageContext(iContext);
    var manifest = JObject.Parse(packageContext.Manifest);
    var declared = manifest["inlay"]?["nativeApps"];
    if (declared != null && !(declared is JArray)) throw new Ice.BLException("Invalid native application declarations.");
    var apps = declared as JArray ?? new JArray();
    var owned = JArray.Parse(string.IsNullOrEmpty(iOwned) ? "[]" : iOwned);
    if (apps.Count > 0 && iMode != "verify") {
        var user = Session.User;
        if (user == null || user.UserDisabled || !Session.SecurityManager)
            throw new Ice.BLException("Security administrator access is required to provision native applications.");
    }
    Func<byte[],string> hash = b => {
        using(var sha=System.Security.Cryptography.SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(b)).Replace("-", "").ToLowerInvariant();
    };
    Func<string,string> digest = s => hash(System.Text.Encoding.UTF8.GetBytes(s));
    Func<JToken,JToken> canonical = null;
    canonical = t => t is JObject
        ? new JObject(((JObject)t).Properties()
            .OrderBy(p=>p.Name,StringComparer.Ordinal)
            .Select(p=>new JProperty(p.Name,canonical(p.Value))))
        : t is JArray
        ? new JArray(((JArray)t).Select(canonical))
        : t.DeepClone();
    // Packages always carry patch.jsonc. Native readback (ExportApp) can add an
    // empty patch.json, as layer import does on some Epicor builds
    // (src/layer-package.mjs); only that exact empty document is ignored.
    var nativeEmptyPatch=JObject.Parse(
        "{\"$schema\":\"https://schemas.developer.epicor.com/schemas/v2.0/patch.json\",\"contentVersion\":\"2.0\",\"imports\":[],\"patch\":[]}"
    );
    Func<IDictionary<string,string>,string> fingerprint = f => digest(new JObject(f.Where(x=>x.Key!="patch.json"
        ||!JToken.DeepEquals(canonical(JToken.Parse(x.Value)),canonical(nativeEmptyPatch)))
        .OrderBy(x=>x.Key,StringComparer.Ordinal)
        .Select(x=>new JProperty(x.Key,canonical(JToken.Parse(x.Value))))).ToString(Newtonsoft.Json.Formatting.None));
    var sections = new[]{"layout.jsonc","events.jsonc","dataviews.jsonc","rules.jsonc","tools.jsonc","strings.jsonc","patch.jsonc"};
    var bindings = new JArray(); var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    // A host entry declared by contract alone (no templateDigest, no file) uses
    // Inlay's active template: its own release-pinned company file, installed
    // by FrameworkSetup (fwEntryRead). It is read once, only when a declaration
    // needs it, and never by GetContent.
//#include framework-assets.cs
    JObject activeHostEntry=null;
    Func<JObject> readActiveHostEntry=()=>{
        if(activeHostEntry!=null)return activeHostEntry;
        var expectedEntry=fwDescriptor["hostEntry"] as JObject;
        if(expectedEntry==null)
            throw new Ice.BLException(
                "This Inlay release carries no host entry template. Install a release that does, or package a supported template with its templateDigest."
            );
        var entry=fwEntryRead(Session.CompanyID);
        if((string)entry.Item1["state"]!="verified")
            throw new Ice.BLException("Inlay's host entry template is not verified for this company (state: "
                +(string)entry.Item1["state"]
                +"). Run Simia Setup for this company before provisioning a host entry that uses Inlay's template.");
        return activeHostEntry=entry.Item2;
    };
    // Receipts of contract-only entries name Inlay as the template source.
    // A receipt for a native app without a host entry stores hostEntry as JSON
    // null; indexing that JValue throws, so read it only as an object.
    Func<JToken,bool> inlayTemplate=b=>(string)(b["hostEntry"] as JObject)?["templateSource"]=="inlay";
    // Every template Inlay has supplied stays registered (build-host-entry-template.mjs).
    var hostEntryTemplates=(JObject.Parse(@"__HOST_ENTRY_TEMPLATES__")["templates"] as JArray)??new JArray();
    // A retired template calls a host library no installed Inlay has (InlayV2Host, removed in 1.0.0), so a view built
    // from it cannot start. A package that carries one is given Inlay's active template instead, as if it had declared
    // the contract alone; activation and Repair update its existing view in place, and Inspect reports it outdated.
    Func<string,string,bool> retiredTemplate=(id,templateDigest)=>templateDigest!=null&&hostEntryTemplates.Any(t=>
        (string)t["id"]==id&&(string)t["digest"]==templateDigest&&(bool?)t["retired"]==true);
    // A receipt of such a carried template: Inlay's own content, so it is matched like a contract-only receipt.
    Func<JToken,bool> retiredReceipt=b=>{var e=b["hostEntry"] as JObject;return e!=null&&e["templateSource"]==null
        &&retiredTemplate((string)b["id"],(string)e["templateDigest"]);};
    Func<JToken,bool> inlayOwnedEntry=b=>inlayTemplate(b)||retiredReceipt(b);
    // The route a retired copy owns is found as the carried rule always found it: the packaged template, rendered
    // into the receipt's view, reproduces the receipt's packaged fingerprint (kept as carriedFingerprint once the
    // content is Inlay's). So each version keeps its own view and menu, and none adopts another version's route.
    Func<JToken,string> carriedPrint=b=>retiredReceipt(b)?(string)b["fingerprint"]
        :inlayTemplate(b)?(string)b["hostEntry"]["carriedFingerprint"]:null;
    // Recognises an installed view as one of Inlay's own registered templates,
    // rendered for this app: undo the render (view identity, layout name and
    // the quoted app ID) and compare with each registered digest. A view that
    // matches no digest is not Inlay's content and is treated as customized.
    // Unlike a single receipt, this does not depend on which version last
    // updated a shared view, or on the active template being readable.
    Func<IDictionary<string,string>,string,string> registeredTemplateOf=(observed,identity)=>{
        string appId=(string)manifest["appId"];
        foreach(var t in hostEntryTemplates){
            string id=(string)t["id"],source="Ice.UIDbd."+id;
            var restored=new Dictionary<string,string>();
            try{foreach(var f in observed){
                string text=f.Value.Replace(identity,source).Replace("'"+appId+"'","'__INLAY_APP_ID__'");
                if(f.Key=="layout.jsonc"){
                    var l=JObject.Parse(text);
                    if(l["layout"] is JObject lo)lo["name"]=id;
                    text=l.ToString(Newtonsoft.Json.Formatting.None);
                }
                restored[f.Key]=text;
            }}catch(Newtonsoft.Json.JsonException){return null;}
            if(fingerprint(restored)==(string)t["digest"])return (string)t["digest"];
        }
        return null;
    };
    foreach(var app in apps) {
        string logical=(string)app["id"],path=(string)app["path"],title=(string)app["title"];
        var hostEntry=app["hostEntry"] as JObject;
        if(app["hostEntry"]!=null
            &&(hostEntry==null
                ||(string)hostEntry["contract"]!="inlay/native-editor-entry/1"
                ||(string)hostEntry["selector"]!="active"
                ||hostEntry.Properties().Any(p=>p.Name!="contract"&&p.Name!="selector"&&p.Name!="templateDigest")))
            throw new Ice.BLException(
                "Native host entry must declare contract inlay/native-editor-entry/1 and selector active, with an optional templateDigest only."
            );
        bool retiredCopy=hostEntry!=null&&retiredTemplate(logical,(string)hostEntry["templateDigest"]);
        bool contractOnly=hostEntry!=null&&(hostEntry["templateDigest"]==null||retiredCopy);
        // Native services enforce their actual target schema. The former 50
        // character host cap had no target-field evidence and disagreed with
        // the JavaScript manifest validator; it is not an Epicor limit.
        if(!System.Text.RegularExpressions.Regex.IsMatch(logical??"","^[A-Za-z][A-Za-z0-9]*\\z")
            || !names.Add(logical)
            || (contractOnly&&!retiredCopy
                ?app["path"]!=null
                :!System.Text.RegularExpressions.Regex.IsMatch(path??"","^native/[A-Za-z0-9][A-Za-z0-9._-]*\\.json\\z"))
            || string.IsNullOrWhiteSpace(title))
            throw new Ice.BLException(contractOnly&&!retiredCopy&&app["path"]!=null
                ?"A host entry that uses Inlay's template declares no path. Remove path (and the template file), or add the templateDigest of the packaged template."
                :"Invalid native application declaration.");
        // Creating or updating a contract-only view needs Inlay's active
        // template. Checking, enabling, disabling and deleting one do not:
        // receipts and the registered digests below prove ownership, so they
        // keep working before per-company setup finishes or after a rollback.
        JObject source=null,active=null;string sourceId,templateProblem=null;
        if(contractOnly){
            try{active=readActiveHostEntry();}catch(Ice.BLException ex){if(iMode=="plan"||iMode=="install")throw;templateProblem=ex.Message;}
            sourceId="Ice.UIDbd."+((string)active?["id"]??"InlayHostEntry");
            if(active!=null)source=new JObject{["ViewId"]=sourceId,["Files"]=active["files"].DeepClone()};
        }
        else{
            if(manifest["files"]?[path]==null)throw new Ice.BLException("Native application is missing.");
            source=JObject.Parse(new System.Text.UTF8Encoding(false,true).GetString(packageContext.Read(path)));
            sourceId="Ice.UIDbd."+logical;
        }
        var sourceFiles=source?["Files"] as JObject;
        if(source!=null){
        if((string)source["ViewId"]!=sourceId||sourceFiles==null||sourceFiles.Count!=7||sections.Any(k=>
            sourceFiles[k]?.Type!=JTokenType.String))
            throw new Ice.BLException("Native application identity or section set is invalid.");
        foreach(var p in sourceFiles.Properties()){
            var parsed=JToken.Parse((string)p.Value);
            if(!(parsed is JObject)||(parsed["imports"] as JArray)?.Count>0)
                throw new Ice.BLException("Native applications must contain self-contained JSON sections.");
        }
        var layout=JObject.Parse((string)sourceFiles["layout.jsonc"]);
        if((string)layout["layout"]?["namespace"]!=sourceId
            ||(string)layout["layout"]?["name"]!=sourceId.Substring("Ice.UIDbd.".Length))
            throw new Ice.BLException("Native layout identity does not match its declaration.");
        }
        // A retired copy's packaged template still decides which route is its own (carriedPrint above).
        Dictionary<string,string> packagedFiles=null;
        if(retiredCopy){
            if(manifest["files"]?[path]==null)throw new Ice.BLException("Native application is missing.");
            var packaged=JObject.Parse(new System.Text.UTF8Encoding(false,true).GetString(packageContext.Read(path)));
            if((string)packaged["ViewId"]!="Ice.UIDbd."+logical||!(packaged["Files"] is JObject)
                ||((JObject)packaged["Files"]).Properties().Any(p=>p.Value.Type!=JTokenType.String))
                throw new Ice.BLException("Native application identity or section set is invalid.");
            packagedFiles=((JObject)packaged["Files"]).Properties().ToDictionary(p=>p.Name,p=>(string)p.Value);
            if(fingerprint(packagedFiles)!=(string)hostEntry["templateDigest"])
                throw new Ice.BLException("The packaged host entry template does not match its declared templateDigest.");
        }
        string templateDigest=null;
        if(hostEntry!=null&&source!=null){
            templateDigest=fingerprint(sourceFiles.Properties().ToDictionary(p=>p.Name,p=>(string)p.Value));
            if(contractOnly){
                if(templateDigest!=(string)fwDescriptor["hostEntry"]?["digest"])
                    throw new Ice.BLException(
                        "Inlay's active host entry template failed its digest check. Run Simia Setup to repair Inlay for this company before activating."
                    );
            }
            else if((string)hostEntry["templateDigest"]!=templateDigest)
                throw new Ice.BLException("The packaged host entry template does not match its declared templateDigest.");
            else if(!hostEntryTemplates.Any(t=>(string)t["id"]==logical&&(string)t["digest"]==templateDigest))
                throw new Ice.BLException(
                    "The packaged host entry is not a template this Inlay release supports. Remove the template file, path and templateDigest to use Inlay's active template."
                );
        }
        // Effective content includes app/revision substitution. Reuse an old
        // receipt only when rendering into its exact native identity reproduces
        // the recorded fingerprint. This also reads legacy revision receipts.
        Func<IDictionary<string,string>,string,string,Dictionary<string,string>> renderFrom=(fromFiles,fromId,identity)=>{
            var rendered=fromFiles.ToDictionary(
                p=>p.Key,
                p=>p.Value.Replace(fromId,identity)
                    .Replace("__INLAY_APP_ID__",(string)manifest["appId"])
                    .Replace("__INLAY_REVISION__",(string)manifest["revision"])
            );
            var renderedLayout=JObject.Parse(rendered["layout.jsonc"]);
            renderedLayout["layout"]["name"]=identity.Substring("Ice.UIDbd.".Length);
            rendered["layout.jsonc"]=renderedLayout.ToString(Newtonsoft.Json.Formatting.None);
            return rendered;
        };
        Func<string,Dictionary<string,string>> render=identity=>renderFrom(
            sourceFiles.Properties().ToDictionary(p=>p.Name,p=>(string)p.Value),sourceId,identity);
        Func<string,string> packagedPrint=identity=>fingerprint(renderFrom(packagedFiles,"Ice.UIDbd."+logical,identity));
        string effective=source!=null?fingerprint(render(sourceId)):null;
        // A contract-only entry keeps one view and launch menu per app and
        // logical ID across Inlay template changes: its identity omits the
        // template content, and a later activation updates the view in place.
        // A retired copy updated by an Inlay that did not yet record carriedFingerprint names Inlay as its template
        // source like a contract-only receipt. Its token still shows its origin: the carried identity is a hash of
        // this package's own template (or, for older receipts, of this revision and template).
        string carriedToken=null,revisionToken=null;
        if(retiredCopy){
            carriedToken=digest(Session.CompanyID+"\n"+(string)manifest["appId"]+"\n"+logical+"\n"+packagedPrint("Ice.UIDbd."+logical));
            revisionToken=digest(Session.CompanyID+"\n"+(string)manifest["appId"]+"\n"+logical+"\n"+(string)manifest["revision"]
                +"\n"+fingerprint(packagedFiles));
        }
        // A plan tags each receipt with whether this version wrote it; other modes pass only this version's own.
        Func<JToken,bool> ownVersion=b=>b["planVersion"]==null||b["planVersion"].Type!=JTokenType.Boolean||(bool)b["planVersion"];
        Func<JToken,bool> tokenRoute=b=>System.Text.RegularExpressions.Regex.IsMatch((string)b["ownershipToken"]??"","^[a-f0-9]{64}\\z")
            &&(string)b["installedView"]=="Ice.UIDbd.InlayA"+((string)b["ownershipToken"]).Substring(0,24)
            &&(string)b["installedMenu"]=="IA"+((string)b["ownershipToken"]).Substring(0,6).ToUpperInvariant();
        string contractToken=digest(Session.CompanyID+"\n"+(string)manifest["appId"]+"\n"+logical+"\n"+"inlay/native-editor-entry/1");
        var reusable=retiredCopy
            ? owned.FirstOrDefault(b=>(string)b["kind"]=="native-app"
                &&(string)b["id"]==logical
                &&(string)b["company"]==Session.CompanyID
                &&System.Text.RegularExpressions.Regex.IsMatch((string)b["installedView"]??"","^Ice\\.UIDbd\\.InlayA[a-f0-9]{24}\\z")
                &&System.Text.RegularExpressions.Regex.IsMatch((string)b["installedMenu"]??"","^IA[A-F0-9]{6}\\z")
                &&(carriedPrint(b)!=null
                    ?packagedPrint((string)b["installedView"])==carriedPrint(b)
                    // Its token may also be a contract or collision identity (a first install, or a route
                    // that had moved aside); then only this version's own receipt is accepted.
                    :inlayTemplate(b)&&((string)b["ownershipToken"]==carriedToken||(string)b["ownershipToken"]==revisionToken
                        ||ownVersion(b)&&tokenRoute(b))))
            : contractOnly
            // This version's own receipt first, then the contract identity, so a retired copy's updated
            // receipt never takes their place.
            ? owned.Where(b=>(string)b["kind"]=="native-app"
                &&(string)b["id"]==logical
                &&(string)b["company"]==Session.CompanyID
                &&inlayTemplate(b)&&carriedPrint(b)==null&&tokenRoute(b))
                .OrderBy(b=>ownVersion(b)?0:1).ThenBy(b=>(string)b["ownershipToken"]==contractToken?0:1).FirstOrDefault()
            : owned.FirstOrDefault(b=>(string)b["kind"]=="native-app"
                &&(string)b["id"]==logical
                &&(string)b["company"]==Session.CompanyID
                &&!inlayTemplate(b)
                &&System.Text.RegularExpressions.Regex.IsMatch((string)b["installedView"]??"","^Ice\\.UIDbd\\.InlayA[a-f0-9]{24}\\z")
                &&System.Text.RegularExpressions.Regex.IsMatch((string)b["installedMenu"]??"","^IA[A-F0-9]{6}\\z")
                &&fingerprint(render((string)b["installedView"]))==(string)b["fingerprint"]);
        // Without the active template only an owned, recorded entry can be checked.
        if(templateProblem!=null&&reusable==null){if(iMode=="delete"||iMode=="disable")continue;throw new Ice.BLException("This host entry is not installed, and Inlay's template is unavailable: "+templateProblem);}
        if(effective==null)effective=(string)reusable["effectiveFingerprint"];
        // A new retired copy takes its packaged identity, as a carried copy always did, so two versions carrying
        // different templates never contend for one identity and replanning gives the same route.
        string token=reusable==null
            ?retiredCopy?carriedToken:digest(Session.CompanyID+"\n"+(string)manifest["appId"]+"\n"+logical+"\n"
                +(contractOnly?"inlay/native-editor-entry/1":effective))
            :(string)reusable["ownershipToken"];
        // Old receipts did not retain the full token. Reconstruct their original
        // revision identity; they remain valid without rewriting menu ownership.
        if(reusable!=null&&String.IsNullOrEmpty(token)){
            token=digest(Session.CompanyID+"\n"+(string)manifest["appId"]+"\n"+logical+"\n"+(string)manifest["revision"]
                +"\n"+fingerprint(retiredCopy?packagedFiles:sourceFiles.Properties().ToDictionary(p=>p.Name,p=>(string)p.Value)));
            if(!((string)reusable["installedView"]).EndsWith(token.Substring(0,24),StringComparison.Ordinal)){
                // A legacy receipt from another revision needs its original
                // ownership token. Read the native marker, then verify its full
                // company/app/view/menu relationship before accepting it below.
                this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
                    var oldMenu=svc.GetByID(Session.CompanyID,(string)reusable["installedMenu"]).Menu.Single();
                    string prefix="Inlay:"+(string)manifest["appId"]+":";
                    if(!oldMenu.Comment.StartsWith(prefix,StringComparison.Ordinal))
                        throw new Ice.BLException("Legacy component marker differs.");
                    token=oldMenu.Comment.Substring(prefix.Length);
                });
                if(!System.Text.RegularExpressions.Regex.IsMatch(token??"","^[a-f0-9]{64}\\z")
                    ||!((string)reusable["installedView"]).EndsWith(token.Substring(0,24),StringComparison.Ordinal)
                    ||(string)reusable["installedMenu"]!="IA"+token.Substring(0,6).ToUpperInvariant())
                    throw new Ice.BLException("Legacy component ownership token differs.");
            }
        }
        string target="Ice.UIDbd.InlayA"+token.Substring(0,24),menu="IA"+token.Substring(0,6).ToUpperInvariant();
        // Eight-character IA IDs already have installed/readback evidence. A
        // collision selects the next digest in a fixed sequence, without a guessed
        // retry cap, so planning again against the same objects gives the same route.
        if(reusable==null){while(true){bool occupied=false;
            this.CallService<Ice.Contracts.MetaFXSvcContract>(svc=>{occupied=svc.ApplicationExists(target);});
            this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
                try{
                    occupied=svc.GetByID(Session.CompanyID,menu).Menu.Count>0||occupied;
                }catch(Ice.Common.RecordNotFoundException){}
            });
            if(!occupied)break;
            token=digest(token+"\ninlay/native-route-collision/1");
            target="Ice.UIDbd.InlayA"+token.Substring(0,24);
            menu="IA"+token.Substring(0,6).ToUpperInvariant();
        }}
        // expected is null only when a contract-only entry is checked without
        // the active template (templateProblem).
        var files=source!=null?render(target):null;string expected=files!=null?fingerprint(files):null;
        // A contract-only receipt may record an earlier Inlay template: same
        // identity, older content. Prefer a receipt already at the current one.
        var candidates=owned.Where(b=>(string)b["kind"]=="native-app"
            &&(string)b["installedView"]==target
            &&(string)b["company"]==Session.CompanyID
            &&(string)b["installedMenu"]==menu).ToList();
        var prior=contractOnly
            ?candidates.Where(inlayOwnedEntry).OrderBy(b=>expected!=null&&(string)b["fingerprint"]==expected?0:1).FirstOrDefault()
            :candidates.FirstOrDefault(b=>(string)b["fingerprint"]==expected);
        // The Inlay template that produced installed content, or null when it is
        // not Inlay's: any candidate receipt's recorded content, else a
        // registered template rendered for this app.
        Func<string,IDictionary<string,string>,string> inlayContentTemplate=(observedFingerprint,observedFiles)=>{
            if(!contractOnly)return null;
            foreach(var b in candidates.Where(inlayOwnedEntry)){
                if(observedFingerprint==(string)b["fingerprint"])return (string)(b["hostEntry"] as JObject)?["templateDigest"]??"(unrecorded)";
                var recordedTemplateUpdate=b["templateUpdate"] as JObject;
                if(recordedTemplateUpdate!=null&&observedFingerprint==(string)recordedTemplateUpdate["fromFingerprint"])
                    return (string)recordedTemplateUpdate["fromTemplate"]??"(unrecorded)";
            }
            return registeredTemplateOf(observedFiles,target);
        };
        if((iMode=="delete"||iMode=="disable") && prior==null)continue;
        // The launch route is the app's shortcut in the All apps folder (INLAYALL, inside the Inlay folder, created by
        // Simia Setup): shown in the menu, with that folder's code, for administrators. It never decides who may use the
        // app (authorizeAppItems does not count it). An existing route keeps its code; one still hidden, as Inlay made
        // routes before the folder existed, moves into the folder and is shown. Inspecting, disabling and deleting need
        // the folder neither, so an app can still be taken down; creating and enabling routes refuses without it.
        string sec=(string)prior?["secCode"]??"",parent=(string)prior?["parentMenu"]??"";string routeProblem=null;
        this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
            Ice.Tablesets.MenuRow access=null;try{access=svc.GetByID(Session.CompanyID,"INLAYALL").Menu.FirstOrDefault();}catch(Ice.Common.RecordNotFoundException){}
            if(access==null||access.Company!=Session.CompanyID||!access.Enabled||access.OptionType!="S"||string.IsNullOrEmpty(access.SecCode))
                routeProblem="An app's shortcut goes in the All apps folder INLAYALL, and that folder is missing, disabled, not a folder or has no security code in company "
                    +Session.CompanyID+". Run Inlay's setup for this company (Simia Setup), then retry.";
            else {sec=access.SecCode;parent=access.MenuID;}});
        bool changing=iMode=="plan"||iMode=="install"||iMode=="enable";
        if(routeProblem!=null&&changing)throw new Ice.BLException(routeProblem);
        string comment="Inlay:"+(string)manifest["appId"]+":"+token;
        // Identity only (see above): the route's code and folder are not compared.
        Action<Ice.Tablesets.MenuRow> checkMenu = row=>{
            if(row.Company!=Session.CompanyID
                ||row.MenuID!=menu
                ||row.Comment!=comment
                ||row.WebResourceURL!="metafx/#/view/"+target
                ||row.OptionType!="K"
                ||row.DefaultFormType!="Url")
                throw new Ice.BLException("Native launch menu differs from the owned receipt. Nothing was overwritten.");
        };
        string component="Native dashboard "+names.Count+" of "+apps.Count+" - "+title;
        activity("Checking "+component,"running",target);
        bool exists=false,menuExists=false,menuEnabled=false,shortcutMove=false;
        // installedTemplate/installedFingerprint describe an existing view built
        // from an earlier Inlay template (contract-only entries only).
        string installedTemplate=null,installedFingerprint=null;
        this.CallService<Ice.Contracts.MetaFXSvcContract>(svc=>{
            exists=svc.ApplicationExists(target);
            if(exists){
                if(prior==null)
                    throw new Ice.BLException(
                        "Native dashboard already exists without an Inlay ownership receipt. Nothing was overwritten."
                    );
                var actual=svc.ExportApp(target);
                if(actual.ViewId!=target||(!string.IsNullOrEmpty(actual.CompanyId)&&actual.CompanyId!=Session.CompanyID))
                    throw new Ice.BLException("Owned native dashboard has changed. Nothing was overwritten or deleted.");
            string observed=fingerprint(actual.Files);
            if(observed!=expected){
                // Accept only content that is Inlay's own template; anything
                // else is a customization.
                installedTemplate=inlayContentTemplate(observed,actual.Files);
                if(installedTemplate==null)throw new Ice.BLException("Owned native dashboard has changed. Nothing was overwritten or deleted.");
                installedFingerprint=observed;
            }}});
        // Outdated is known only when the active template is readable.
        bool templateOutdated=installedFingerprint!=null&&expected!=null;
        this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
            Ice.Tablesets.MenuTableset ds=null;
            try{ds=svc.GetByID(Session.CompanyID,menu);}catch(Ice.Common.RecordNotFoundException){}
            if(ds?.Menu.Count>0){
                menuExists=true;
                if(prior==null)throw new Ice.BLException("Native launch menu is not owned by this app.");
                checkMenu(ds.Menu[0]);
                menuEnabled=ds.Menu[0].Enabled;
                // A hidden route becomes the shortcut: planned here, so the plan and the job agree, and written below.
                shortcutMove=ds.Menu[0].DoNotDisplayInMenu&&routeProblem==null&&(iMode=="plan"||iMode=="install");
                sec=ds.Menu[0].SecCode;if(!shortcutMove)parent=ds.Menu[0].ParentMenuID;
            }
        });
        // The receipt records which template digest built the view.
        // Without the active template the receipt keeps what was recorded.
        var receiptEntry=hostEntry==null?null:templateProblem!=null?prior?["hostEntry"]?.DeepClone():contractOnly?new JObject{
            ["contract"]=hostEntry["contract"],["selector"]=hostEntry["selector"],["templateSource"]="inlay",
            ["templateDigest"]=templateDigest
        }:hostEntry.DeepClone();
        if(retiredCopy&&templateProblem==null)receiptEntry["carriedFingerprint"]=packagedPrint(target);
        var receipt=new JObject{
            ["kind"]="native-app",
            ["id"]=logical,
            ["receiptVersion"]=2,
            ["ownershipToken"]=token,
            ["effectiveFingerprint"]=effective,
            ["hostEntry"]=receiptEntry,
            ["installedView"]=target,
            ["installedMenu"]=menu,
            ["fingerprint"]=expected??(string)prior?["fingerprint"],
            ["company"]=Session.CompanyID,
            ["observedState"]=exists&&menuExists?"present":"missing",
            ["viewPresent"]=exists,
            ["menuPresent"]=menuExists,
            ["observedEnabled"]=menuEnabled,
            ["enabledIntent"]=true,
            ["secCode"]=sec,
            ["parentMenu"]=parent
        };
        // Activation updates the view to the current template. Until then the
        // receipt keeps the installed content so a retry or deletion still
        // recognises it as Inlay's own.
        if(templateOutdated)
            receipt["templateUpdate"]=new JObject{
                ["fromTemplate"]=installedTemplate,
                ["fromFingerprint"]=installedFingerprint,
                ["toTemplate"]=templateDigest
            };
        // The plan says when it would move a hidden route into All apps, so a caller (Simia Setup's upgrade) can tell
        // which apps still need a Repair for their shortcut. Not kept on the stored receipt (removed once moved).
        if(shortcutMove)receipt["shortcutMove"]=true;
        // Ownership was checked; whether the view is current was not.
        if(templateProblem!=null)receipt["templateCheck"]=new JObject{["state"]="unavailable",["message"]=templateProblem};
        bindings.Add(receipt);
        if(iMode=="plan")continue;
        if(prior==null)throw new Ice.BLException("Native application ownership was not recorded before provisioning.");
        if(iMode=="enable"||iMode=="disable"){
            // Inactive repair may share this exact route with the selected
            // revision. The worker supplies this intent from active receipts.
            bool enabled=iMode=="enable"||(bool?)prior["preserveEnabled"]==true;
            if(enabled&&(!exists||!menuExists))throw new Ice.BLException("Native dashboard or launch route is missing. Repair before enabling.");
            if(menuExists)this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
                var ds=svc.GetByID(Session.CompanyID,menu);var row=ds.Menu.Single();checkMenu(row);
                if(row.Enabled!=enabled){
                    var changed=JObject.FromObject(row).ToObject<Ice.Tablesets.MenuRow>();
                    changed.Enabled=enabled;
                    changed.RowMod="U";
                    ds.Menu.Add(changed);
                    svc.Update(ref ds);
                }
                var actual=svc.GetByID(Session.CompanyID,menu).Menu.Single();
                checkMenu(actual);
                if(actual.Enabled!=enabled)throw new Ice.BLException("Native launch enabled-state readback failed.");
            });
            receipt["observedEnabled"]=enabled;receipt["enabledIntent"]=enabled;continue;
        }
        if(iMode=="delete") {
            // Drift is checked before either object is deleted; do not remove customized content.
            if(menuExists)
                this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
                    svc.DeleteByID(Session.CompanyID,menu);
                    bool absent=false;
                    try{
                        absent=svc.GetByID(Session.CompanyID,menu).Menu.Count==0;
                    }catch(Ice.Common.RecordNotFoundException){
                        absent=true;
                    }
                    if(!absent)throw new Ice.BLException("Native launch menu is still present.");
                });
            if(exists)
                this.CallService<Ice.Contracts.MetaFXSvcContract>(svc=>{
                    svc.BulkDeleteLayers(new List<Epicor.MetaFX.Core.Models.Layers.EpMetaFxLayerForApplication>{
                        new Epicor.MetaFX.Core.Models.Layers.EpMetaFxLayerForApplication{
                            Id=target,SubType="Dashboard",IsPublished=false,SystemFlag=false
                        }
                    });
                    if(svc.ApplicationExists(target))
                        throw new Ice.BLException("Native dashboard is still present after deletion.");
                });
            activity(component+" - deleted and verified","complete",target);continue;
        }
        if(iMode=="verify"&&templateOutdated)
            throw new Ice.BLException("Host entry template outdated: this view was built from Inlay template "
                +(installedTemplate??"(unrecorded)")+"; Inlay's active template is now "+templateDigest
                +". Activate or repair this version to update the view. The view itself has not been customized.");
        if(iMode=="verify"&&(!exists||!menuExists))throw new Ice.BLException("Native dashboard or launch menu is missing. Activate the application first.");
        bool updated=false;
        if(exists&&templateOutdated){
            // Remove the outdated view, then import the current template below.
            // These are the same native calls as deletion and first install;
            // an overwriting import of an existing view has no readback
            // evidence here. The receipt was persisted with templateUpdate, so
            // an interrupted update is retried by repair or deleted as owned.
            activity("Updating "+component+" to Inlay's current host entry template","running",target);
            this.CallService<Ice.Contracts.MetaFXSvcContract>(svc=>{
                svc.BulkDeleteLayers(new List<Epicor.MetaFX.Core.Models.Layers.EpMetaFxLayerForApplication>{
                    new Epicor.MetaFX.Core.Models.Layers.EpMetaFxLayerForApplication{
                        Id=target,SubType="Dashboard",IsPublished=false,SystemFlag=false
                    }
                });
                if(svc.ApplicationExists(target))
                    throw new Ice.BLException("The outdated host entry view is still present after removal. Nothing else was changed.");
            });
            exists=false;updated=true;
        }
        if(!exists){
            activity("Importing "+component,"running",target);
            byte[] archive;
            using(var output=new System.IO.MemoryStream()) {
                using(var nativeZip=new System.IO.Compression.ZipArchive(output,System.IO.Compression.ZipArchiveMode.Create,true)) foreach(var file in files) {
                    var part=nativeZip.CreateEntry("Apps/"+target+"/"+file.Key);
                    using(var writer=new System.IO.StreamWriter(part.Open(),new System.Text.UTF8Encoding(false)))writer.Write(file.Value);
                }
                archive=output.ToArray();
            }
            this.CallService<Ice.Contracts.MetaFXSvcContract>(svc=>
                svc.ImportLayers(new Epicor.MetaFX.Core.Models.ImportLayerRequest{
                    content=Convert.ToBase64String(archive),overwrite=false,overrideCompanyId=Session.CompanyID
                }));
        }
        this.CallService<Ice.Contracts.MetaFXSvcContract>(svc=>{
            if(!svc.ApplicationExists(target))throw new Ice.BLException("Native dashboard import was not confirmed.");
            var actual=svc.ExportApp(target);
            if(actual.ViewId!=target||(!string.IsNullOrEmpty(actual.CompanyId)&&actual.CompanyId!=Session.CompanyID))
                throw new Ice.BLException("Native dashboard readback differs from its package.");
            // Without the active template (verify only) the view must still be Inlay's own.
            string back=fingerprint(actual.Files);
            if(expected!=null?back!=expected:inlayContentTemplate(back,actual.Files)==null)
                throw new Ice.BLException("Native dashboard readback differs from its package.");
            });
        if(!menuExists){
            activity("Creating launch route for "+component,"running",menu);
            this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
                var ds=new Ice.Tablesets.MenuTableset();
                svc.GetNewMenu(ref ds,Session.CompanyID);
                var row=ds.Menu.First();
                row.MenuID=menu;
                row.MenuDesc=title;
                row.ParentMenuID=parent;
                row.Sequence=90;
                row.OptionType="K";
                row.OptionSubType="E";
                row.Module="UD";
                row.MenuType="MAINMENU";
                row.SecCode=sec;
                row.Enabled=false;
                row.DoNotDisplayInMenu=false;
                row.WebResourceURL="metafx/#/view/"+target;
                row.DefaultFormType="Url";
                row.Comment=comment;
                row.RunOnClassic=false;
                row.RowMod="A";
                svc.Update(ref ds);
            });
        }
        else if(shortcutMove){
            activity("Moving the launch route for "+component+" into All apps","running",menu);
            this.CallService<Ice.Contracts.MenuSvcContract>(svc=>{
                var ds=svc.GetByID(Session.CompanyID,menu);var row=ds.Menu.Single();checkMenu(row);
                var changed=JObject.FromObject(row).ToObject<Ice.Tablesets.MenuRow>();
                changed.ParentMenuID=parent;changed.DoNotDisplayInMenu=false;changed.RowMod="U";
                ds.Menu.Add(changed);svc.Update(ref ds);
                var actual=svc.GetByID(Session.CompanyID,menu).Menu.Single();
                if(actual.ParentMenuID!=parent||actual.DoNotDisplayInMenu)throw new Ice.BLException("Native launch route move readback failed.");
            });
        }
        this.CallService<Ice.Contracts.MenuSvcContract>(svc=>checkMenu(svc.GetByID(Session.CompanyID,menu).Menu.First()));
        // The receipt now describes the verified result; Execute stores the
        // install result, so a finished update keeps no pending templateUpdate.
        receipt.Remove("templateUpdate");receipt.Remove("shortcutMove");receipt["observedState"]="present";receipt["viewPresent"]=true;receipt["menuPresent"]=true;
        activity(
            component
                +(updated
                    ?" - updated to the current host entry template and verified"
                    :exists&&menuExists
                    ?" - verified and reused"
                    :" - imported and verified"),
            exists&&menuExists?"reused":"complete",
            target
        );
    }
    var launch=manifest["inlay"]?["launch"];
    if(iMode!="delete"&&launch!=null&&launch.Type!=JTokenType.Null){
        string kind=(string)launch["kind"],id=(string)launch["id"];
        bool valid=kind=="native-app"&&bindings.Any(b=>(string)b["id"]==id)
            ||kind=="menu"&&(manifest["inlay"]?["menus"] as JArray??new JArray()).Any(m=>(string)m["id"]==id);
        if(!valid)throw new Ice.BLException("Native launch must reference a packaged dashboard or menu.");
    }
    oBindings=bindings.ToString(Newtonsoft.Json.Formatting.None);oSuccess=true;
}catch(Exception ex){
    if(!(ex is Ice.BLException))Ice.Diagnostics.Log.WriteEntry("Inlay native applications: "+ex.ToString());
    oMessage=ex is Ice.BLException
        ?ex.Message
        :"Native dashboard provisioning failed. Inspect native diagnostics before retrying; the active app is unchanged.";
}
