oSuccess = false; oBindings = ""; oMessage = "";
// Native exception and compiler text can name server paths, hosts, addresses or connection settings. Text from Epicor
// passes through this filter before it is returned or stored: secrets, URLs, paths, addresses and host names are
// replaced with placeholders. Messages Inlay writes itself are marked (inlayMessage) and pass unchanged.
Func<string,string> redact=text=>{
    if(String.IsNullOrEmpty(text))return text;
    var rx=System.Text.RegularExpressions.RegexOptions.IgnoreCase;
    text=System.Text.RegularExpressions.Regex.Replace(text,"\\b[a-z][a-z0-9+.-]*://[^\\s\"'<>)]+","<url>",rx);
    text=System.Text.RegularExpressions.Regex.Replace(text,"(\\bInvalid\\s+API[\\s_-]*Key\\b\\s*[:=]?\\s*)(\"(?:[^\"\\\\]|\\\\.)*\"|'(?:[^'\\\\]|\\\\.)*'|[^\\s,;]+?)(?=[.,;]?(?:\\s|$))","$1<hidden>",rx);
    text=System.Text.RegularExpressions.Regex.Replace(text,"(\\b(?:password|pwd|passwd|token|access[_ -]?token|api[_ -]?key|apikey|secret|client[_ -]?secret|authorization|user id|uid|data source|server|host|initial catalog|database)\\s*[=:]\\s*)((?:Bearer|Basic)\\s+\\S+|\"(?:[^\"\\\\]|\\\\.)*\"|'(?:[^'\\\\]|\\\\.)*'|[^;,\\s]+)","$1<hidden>",rx);
    text=System.Text.RegularExpressions.Regex.Replace(text,"\\b(Bearer|Basic)\\s+[A-Za-z0-9._~+/=-]{8,}","$1 <hidden>",rx);
    text=System.Text.RegularExpressions.Regex.Replace(text,"(?:\\b[A-Za-z]:[\\\\/]|\\\\\\\\[^\\\\\\s]+\\\\|(?<![\\w.])/(?=[^\\s/]+/))(?:[^\\\\/\\r\\n\"'<>|*?():]+[\\\\/])*[^\\s\\\\/\"'<>|*?():]*","<path>");
    text=System.Text.RegularExpressions.Regex.Replace(text,"\\b(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d+)?\\b","<address>");
    text=System.Text.RegularExpressions.Regex.Replace(text,"\\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:local|lan|corp|internal|intra|intranet|test|example|localdomain|home|com|net|org|io|cloud|biz|info)\\b(?::\\d+)?","<host>",rx);
    return text;
};
// Marks a message Inlay wrote itself; only marked messages are returned unfiltered.
Func<string,Ice.BLException> inlayMessage=text=>{var e=new Ice.BLException(text);e.Data["Inlay.Message"]=true;return e;};
Func<Exception,bool> isInlayMessage=e=>e is Ice.BLException&&Equals(e.Data["Inlay.Message"],true);try {
    if (!new[]{"plan","install","verify","delete","restore","commit"}.Contains(iMode)) throw inlayMessage("Invalid backend operation.");
    bool planning=iMode=="plan",deleting=iMode=="delete";var owned=JArray.Parse(iOwned??"[]");
    // Validation is repeated on the server; browser checks are only early feedback.
    var packageContext = UsePackageContext(iContext);
    var manifest = JObject.Parse(packageContext.Manifest);
    var meta = manifest["inlay"] as JObject ?? new JObject();
    if (meta["backends"] != null && !(meta["backends"] is JArray)
        || meta["dependencies"] != null && !(meta["dependencies"] is JArray))
        throw inlayMessage("Invalid backend declarations.");
    var backends = meta["backends"] as JArray ?? new JArray();
    var dependencies = meta["dependencies"] as JArray ?? new JArray();
    if (iInstall||deleting||iMode=="restore"||iMode=="commit") {
        var user = Session.User;
        if (user == null || user.UserDisabled || !Session.SecurityManager) throw inlayMessage("Security administrator access is required to install backends.");
    }
    Func<byte[], string> hash = b => {
        using (var sha = System.Security.Cryptography.SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(b)).Replace("-", "").ToLowerInvariant();
    };
    Func<string, byte[]> utf8 = value => System.Text.Encoding.UTF8.GetBytes(value);
    Func<byte[], JObject> parse = b => JObject.Parse(new System.Text.UTF8Encoding(false, true).GetString(b).TrimStart('\ufeff'));
    Func<string, bool> identifier = value => value != null && System.Text.RegularExpressions.Regex.IsMatch(value, "^[A-Za-z][A-Za-z0-9]*\\z");
    Func<JToken, JToken> canonical = null;
    canonical = value => value is JObject
        ? new JObject(((JObject)value).Properties()
            .OrderBy(p => p.Name, StringComparer.Ordinal)
            .Select(p => new JProperty(p.Name, canonical(p.Value))))
        : value is JArray
        ? new JArray(((JArray)value).Select(canonical))
        : value.DeepClone();
    Func<JObject, string> fingerprint = package => {
        var library = (JObject)package["Library"];
        var functions = new JArray();
        foreach (var f in ((JArray)library["Functions"]).OrderBy(x => (string)x["FunctionID"], StringComparer.Ordinal)) {
            var body = JObject.Parse((string)f["Body"]);
            foreach (var p in body.Properties().ToList()) if (p.Value.Type == JTokenType.String) p.Value = ((string)p.Value).Replace("\r\n", "\n").TrimEnd();
            var signature = new JArray((f["FunctionSignature"] as JArray ?? new JArray()).OrderBy(x => (bool)x["Response"])
                .ThenBy(x => (int)x["Order"])
                .Select(x => new JObject {
                    ["response"]=(bool)x["Response"],
                    ["order"]=(int)x["Order"],
                    ["name"]=(string)x["ArgumentName"],
                    ["type"]=(string)x["DataType"],
                    ["typeInfo"]=(string)x["DataTypeInfo"] ?? "",
                    ["optional"]=(bool?)x["Optional"] ?? false
                }));
            foreach(var arg in f["FunctionSignature"] as JArray??new JArray())if(!string.IsNullOrEmpty((string)arg["DefaultValue"])){
                var normalized=
                    signature.First(x=>(bool)x["response"]==(bool)arg["Response"]&&(int)x["order"]==(int)arg["Order"]);
                normalized["defaultValue"]=(string)arg["DefaultValue"];
            }
            functions.Add(new JObject {
                ["id"]=(string)f["FunctionID"],
                ["kind"]=(int)f["Kind"],
                ["transaction"]=(bool?)f["RequireTransaction"] ?? false,
                ["singleRow"]=(bool?)f["SingleRowMode"] ?? false,
                ["private"]=(bool?)f["Private"] ?? false,
                ["body"]=body,
                ["notes"]=(string)f["Notes"] ?? "",
                ["signature"]=signature
            });
        }
        var references =
            new JArray((library["LibraryReferences"] as JArray ?? new JArray()).OrderBy(x => (int)x["ReferenceType"])
                .ThenBy(x => (string)x["ReferenceID"], StringComparer.Ordinal)
                .Select(x => new JObject {
                    ["type"]=(int)x["ReferenceType"],
                    ["id"]=(string)x["ReferenceID"],
                    ["updatable"]=(bool?)x["Updatable"] ?? false
                }));
        return hash(utf8(canonical(new JObject {
            ["functions"]=functions,
            ["references"]=references,
            ["directDB"]=(int?)library["DirectDBAccess"] ?? 0,
            ["customCode"]=(bool?)library["AllowCustomCodeFunctions"] ?? false,
            ["widgets"]=(bool?)library["AllowCustomCodeWidgets"] ?? false
        }).ToString(Newtonsoft.Json.Formatting.None)));
    };
    //#include backend-archives.cs
    var prepared = new List<JObject>();
    var logicalIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    // Reserve persisted identities before allocating new names, including an
    // absent native library that another declaration will restore later.
    var reservedIds = new HashSet<string>(
        owned.Where(b=>(bool?)b["owned"]==true&&b["installedLibrary"]!=null).Select(b=>(string)b["installedLibrary"]),
        StringComparer.OrdinalIgnoreCase
    );
    // Inlay's own libraries, current and earlier names: an app backend never takes one, even while it is absent
    // (an upgrade imports the new names before it deletes the old ones).
    foreach(var inlayLibrary in new[]{"Inlay","InlayHost","InlayCarrier","InlayV2Host","InlayV2Carrier"})reservedIds.Add(inlayLibrary);
    {
        foreach (var b in backends) {
            var logical = (string)b["library"]; var path = (string)b["path"];
            if (!identifier(logical)
                || logical.Equals("Inlay", StringComparison.OrdinalIgnoreCase)
                || !logicalIds.Add(logical)
                || path == null
                || !path.StartsWith("backend/", StringComparison.Ordinal)
                || !path.EndsWith(".efxj", StringComparison.Ordinal))
                throw inlayMessage("Invalid backend library or package path.");
            if (manifest["files"][path] == null) throw inlayMessage("Declared backend package is missing.");
            var original = packageContext.Read(path);
            var package = parse(original); var library = package["Library"] as JObject;
            if ((string)package["Mode"] != "Backup"
                || (string)package["LibraryId"] != logical
                || library == null
                || (string)library["OriginalID"] != logical
                || !(library["Functions"] is JArray)
                || !(library["LibraryReferences"] is JArray))
                throw inlayMessage("Backend must be a complete EFXJ backup matching its declared library.");
            if ((bool?)library["Private"] == true || (bool?)library["Disabled"] == true) throw inlayMessage("Packaged backend must be public and enabled.");
            if (((JArray)library["Functions"]).Count == 0) throw inlayMessage("Invalid backend Function count.");
            var functionIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var f in (JArray)library["Functions"]) {
                if (!identifier((string)f["FunctionID"])
                    || !functionIds.Add((string)f["FunctionID"])
                    || (int?)f["Kind"] != 2
                    || (bool?)f["Disabled"] == true
                    || (bool?)f["Invalid"] == true
                    || !(f["FunctionSignature"] is JArray))
                    throw inlayMessage("Backend requires valid enabled custom-code Functions with unique names.");
                var body = JObject.Parse((string)f["Body"]);
                if (body["Code"]?.Type != JTokenType.String || body["Usings"]?.Type != JTokenType.String)
                    throw inlayMessage("Invalid backend Function body.");
                var slots = new HashSet<string>(); var parameterIds = new HashSet<string>(); var args = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var arg in (JArray)f["FunctionSignature"]) {
                    var name = (string)arg["ArgumentName"]; var response = (bool?)arg["Response"];
                    if (!response.HasValue
                        || !identifier(name)
                        || !args.Add(name)
                        || ((int?)arg["Order"] ?? 0) < 1
                        || ((int?)arg["ParameterID"] ?? 0) < 1
                        || !slots.Add(response + ":" + (string)arg["Order"])
                        || !parameterIds.Add(response + ":" + (string)arg["ParameterID"])
                        || string.IsNullOrEmpty((string)arg["DataType"]))
                        throw inlayMessage("Invalid backend Function signature.");
                }
            }
            // Shared library identities remain unchanged. Only this app-owned backend is renamed.
            var referenceIds=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach(var reference in ((JArray)library["LibraryReferences"]).Where(x=>(int?)x["ReferenceType"]==3)){
                string id=(string)reference["ReferenceID"];
                if(!identifier(id)||!referenceIds.Add(id))throw inlayMessage("Invalid or duplicate backend library reference.");
                if(backends.Any(candidateBinding=>string.Equals(
                    (string)candidateBinding["library"],id,StringComparison.OrdinalIgnoreCase
                )))
                    throw inlayMessage(
                        "Backend library references must name existing shared libraries; references to app-owned libraries require identity remapping."
                    );
            }
            string scope=hash(utf8(Session.CompanyID+"\n"+(string)manifest["appId"]+"\n"+logical));
            string legacyDigest=hash(utf8(Session.CompanyID+"\n"+(string)manifest["appId"]+"\n"+logical+"\n"+hash(original)));
            var stable=owned.Where(candidateBinding=>(bool?)candidateBinding["owned"]==true
                &&(string)candidateBinding["backendScope"]==scope
                &&(string)candidateBinding["library"]==logical).ToList();
            if(stable.Select(candidateBinding=>(string)candidateBinding["installedLibrary"])
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .Count()>1
                ||stable.Select(candidateBinding=>(string)candidateBinding["globalId"])
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .Count()>1)
                throw inlayMessage("Stable backend ownership is ambiguous.");
            var prior=stable.FirstOrDefault()
                ??owned.FirstOrDefault(candidateBinding=>(string)candidateBinding["installedLibrary"]=="InlayB"
                    +legacyDigest.Substring(0,24)
                    &&(string)candidateBinding["library"]==logical
                    &&(string)candidateBinding["company"]==Session.CompanyID);
            // Native EfxLibrary.LibraryID is limited to 30 characters. Fit the
            // readable name and collision suffix to that platform field; do not
            // limit apps.
            string readable="Inlay"+logical;
            string target=prior==null?readable.Substring(0,Math.Min(30,readable.Length)):(string)prior["installedLibrary"];
            Guid globalId=prior?["backendScope"]!=null?new Guid((string)prior["globalId"]):new Guid((prior==null?scope:legacyDigest).Substring(0,32));
            if(prior==null){
                // Readable allocation is absence checked, never adoption by name.
                // The selected identity is persisted in the plan before import.
                this.CallService<Ice.Contracts.EfxLibraryDesignerSvcContract>(svc=>{
                    string baseId=target;decimal suffix=1;
                    while(true){
                        bool present=reservedIds.Contains(target);
                        try{
                            present=svc.GetLibrary(target).EfxLibrary.Count>0||present;
                        }catch(Ice.Common.RecordNotFoundException){}
                        if(!present)break;
                        string digits=(++suffix).ToString(System.Globalization.CultureInfo.InvariantCulture);
                        target=baseId.Substring(0,Math.Min(baseId.Length,30-digits.Length))+digits;
                    }
                });
            }
            if(prepared.Any(p=>string.Equals((string)p["target"],target,StringComparison.OrdinalIgnoreCase)))
                throw inlayMessage("Backend ownership receipts assign one native library to different logical libraries.");
            reservedIds.Add(target);
            package["LibraryId"] = target; library["OriginalID"] = target; library["GlobalID"] = globalId.ToString();
            library["OwnedByCompany"] = Session.CompanyID; library["Owner"] = Session.UserID;
            library["Published"] = false; library["Private"] = false; library["Disabled"] = false;
            library["LibraryMappings"] = new JArray(new JObject { ["Company"]=Session.CompanyID, ["Allowed"]=true });
            string sourceFingerprint=fingerprint(package);var endpoints=new JObject();
            foreach(var originalFunction in ((JArray)library["Functions"]).OfType<JObject>()
                .Where(f=>(bool?)f["Private"]!=true&&!(stable.Count==0&&(iMode=="verify"||deleting)))
                .ToList()){
                string function=(string)originalFunction["FunctionID"];
                // One current endpoint per public Function; overwriting the
                // library removes old endpoints. No per-release libraries or
                // accumulated historical Functions. The full generation digest
                // remains in the receipt; the identifier uses 128 bits and is
                // collision checked against every packaged Function identity.
                string endpoint="InlayG"+hash(utf8(sourceFingerprint+"\n"+function)).Substring(0,32);
                if(((JArray)library["Functions"]).Any(f=>string.Equals(
                    (string)f["FunctionID"],endpoint,StringComparison.OrdinalIgnoreCase
                )))
                    throw inlayMessage("Generated Function endpoint collides with a packaged identity.");
                var copy=(JObject)originalFunction.DeepClone();copy["FunctionID"]=endpoint;copy["Description"]="Inlay generation endpoint for "+function;
                ((JArray)library["Functions"]).Add(copy);endpoints[function]=endpoint;
                // Older bootstraps have no endpoint remapping. Make their
                // original REST entry points unavailable too; internal ThisLib
                // calls keep the original names and private implementation.
                originalFunction["Private"]=true;
            }
            prepared.Add(new JObject {
                ["logical"]=logical,
                ["target"]=target,
                ["guid"]=globalId.ToString(),
                ["scope"]=scope,
                ["sourceFingerprint"]=sourceFingerprint,
                ["endpoints"]=endpoints,
                ["prior"]=prior?.DeepClone(),
                ["package"]=package,
                ["fingerprint"]=fingerprint(package),
                ["libraryReferences"]=new JArray(referenceIds.OrderBy(x=>x,StringComparer.Ordinal))
            });
        }
    }
    var bindings = new JArray();
    foreach (var d in dependencies) {
        if ((string)d["kind"] != "function"
            || !identifier((string)d["library"])
            || !identifier((string)d["function"])
            || !System.Text.RegularExpressions.Regex.IsMatch((string)d["contract"] ?? "", "^[a-z][a-z0-9.-]*\\z"))
            throw inlayMessage("Invalid backend dependency.");
        var p = prepared.FirstOrDefault(x => (string)x["logical"] == (string)d["library"]);
        if (p != null) {
            var f = ((JArray)p["package"]["Library"]["Functions"]).FirstOrDefault(x => (string)x["FunctionID"] == (
                (string)p["endpoints"]?[(string)d["function"]]??(string)d["function"]
            ));
            if (f == null || (bool?)f["Private"] == true || (string)f["Notes"] != (string)d["contract"])
                throw inlayMessage("Packaged backend does not provide the declared public contract.");
        }
        bindings.Add(new JObject {
            ["kind"]="function",
            ["library"]=d["library"],
            ["function"]=d["function"],
            ["contract"]=d["contract"],
            ["installedLibrary"]=p == null ? (string)d["library"] : (string)p["target"],
            ["installedFunction"]=p?["endpoints"]?[(string)d["function"]],
            ["company"]=Session.CompanyID,
            ["fingerprint"]=p?["fingerprint"],
            ["sourceFingerprint"]=p?["sourceFingerprint"],
            ["backendScope"]=p?["scope"],
            ["globalId"]=p?["guid"]
        });
    }
    if (prepared.Any(p => !bindings.Any(b => (string)b["library"] == (string)p["logical"])))
        throw inlayMessage("Each backend must provide a declared dependency.");
    foreach(var p in prepared){
        var first=bindings.First(candidateBinding=>(string)candidateBinding["library"]==(string)p["logical"]);
        if(((JObject)p["endpoints"]).Count>0)first["functionEndpoints"]=p["endpoints"].DeepClone();
    }
    int index = 0;
    this.CallService<Ice.Contracts.EfxLibraryDesignerSvcContract>(svc => {
        // App-owned implementations are private; only generation endpoints are
        // public. Never break a foreign library's static reference while moving
        // an existing library to that contract or removing a retired backend.
        if(prepared.Count>0&&(planning||iInstall||deleting)){
            //#include backend-reference-guard.cs
        }
        // Validate every external prerequisite before importing any backend. Never import,
        // change mappings, publish, or delete a referenced shared library on the app's behalf.
        // A referenced library need not be published: a published caller reaches an unpublished
        // library through its reference (Ferry's plugin libraries, for example, are normally
        // left unpublished).
        if(!deleting&&iMode!="restore"&&iMode!="commit")foreach(var p in prepared){
            var observations=new JArray();
            foreach(string id in (JArray)p["libraryReferences"]){
                Ice.Tablesets.EfxLibraryTableset dependency=null;
                try{dependency=svc.GetLibrary(id);}catch(Ice.Common.RecordNotFoundException){}
                var row=dependency?.EfxLibrary.FirstOrDefault();
                if(row==null||row.Disabled||row.Private||!dependency.EfxLibraryMapping.Any(m=>
                    m.Company==Session.CompanyID&&m.Allowed))
                    throw inlayMessage("Shared library dependency "+id
                        +" is missing, disabled, private, or unavailable to this company. Import and enable the prerequisite before activating this app.");
                observations.Add(new JObject{
                    ["kind"]="library-reference",
                    ["library"]=id,
                    ["installedLibrary"]=id,
                    ["globalId"]=row.GlobalID.ToString(),
                    ["revision"]=row.SysRevID.ToString(),
                    ["owned"]=false,
                    ["observedState"]=row.Published?"published":"unpublished"
                });
            }
            foreach(var binding in bindings.Where(candidateBinding=>
                (string)candidateBinding["installedLibrary"]==(string)p["target"]))
                binding["libraryReferences"]=observations.DeepClone();
        }
        // Epicor imports a library that does not compile as disabled, and on some versions ImportLibrary throws
        // without saying why. Compiling the owned, unpublished library again returns the compiler's own lines.
        // Installed Function IDs in those lines are replaced with the package's Library.Function names.
        Func<string,IEnumerable<string>,string[]> named=(lib,found)=>(found??Enumerable.Empty<string>()).Where(line=>
            !String.IsNullOrWhiteSpace(line)).Select(line=>{
            foreach(var binding in bindings.Where(b=>(string)b["installedLibrary"]==lib&&!String.IsNullOrEmpty((string)b["installedFunction"])))line=line.Replace((string)binding["installedFunction"],(string)binding["library"]+"."+(string)binding["function"]);
            return redact(line.Trim());
        }).ToArray();
        // Only the candidate itself is compiled: where Epicor rolls a failed import back (12.1), the library in place is
        // the previous one, and compiling that would report nothing about the candidate.
        Func<string,string,string,string> compileReport=(lib,guid,candidateFingerprint)=>{
            try{
                var ts=svc.GetLibrary(lib);var r=ts.EfxLibrary.FirstOrDefault();
                if(r==null||r.GlobalID!=new Guid(guid)||r.OwnedByCompany!=Session.CompanyID||r.Published)return "";
                if(fingerprint(parse(svc.ExportLibrary(lib,new Ice.Lib.EfxLibraryDesigner.ExportOptions{Mode=Ice.Lib.EfxLibraryDesigner.ExportMode.Backup,Format=Ice.Lib.EfxLibraryDesigner.ExportFileFormat.PlainText})))!=candidateFingerprint)return "";
                foreach(var f in ts.EfxFunction)f.RowMod="U";
                IEnumerable<string> found;svc.ApplyChangesWithDiagnostics(ref ts,out found);
                var lines=named(lib,found);
                if(lines.Length==0)return "";
                activityLines("Backend "+lib+": "+lines.Length+" compiler "+(lines.Length==1?"error":"errors"),"warning",lib,lines);
                return " Compiler: "+String.Join(" | ",lines);
            }catch(Exception ex){Ice.Diagnostics.Log.WriteEntry("Inlay backend compile report "+lib+": "+ex);return "";}
        };
        foreach (var p in prepared) {
            index++;
            string component = "Library " + index + " of " + prepared.Count + " - " + (string)p["logical"];
            activity("Checking " + component, "running", (string)p["target"]);
            var target = (string)p["target"]; bool exists = true;
            var prior=p["prior"] as JObject;
            if(iMode=="restore"||iMode=="commit"){
                var recorded=backendJournalRead((string)p["scope"]);
                if(recorded==null){
                    if(iMode=="restore"){
                        var untouched=svc.GetLibrary(target);var untouchedRow=untouched.EfxLibrary.FirstOrDefault();
                        if(untouchedRow==null){
                            if((string)prior?["observedState"]!="missing")
                                throw inlayMessage("Backend recovery journal is missing and prior state cannot be verified.");
                        }
                        else{
                            var snapshot=parse(svc.ExportLibrary(
                                target,
                                new Ice.Lib.EfxLibraryDesigner.ExportOptions{
                                    Mode=Ice.Lib.EfxLibraryDesigner.ExportMode.Backup,
                                    Format=Ice.Lib.EfxLibraryDesigner.ExportFileFormat.PlainText
                                }
                            ));
                            if(untouchedRow.GlobalID!=new Guid((string)p["guid"])
                                ||untouchedRow.OwnedByCompany!=Session.CompanyID
                                ||fingerprint(snapshot)!=((string)prior?["previousFingerprint"]??(string)prior?["fingerprint"]))
                                throw inlayMessage("Backend recovery journal is missing; no restoration was performed.");
                        }
                    }
                    continue;
                }
                if((string)recorded["target"]!=target
                    ||(string)recorded["globalId"]!=(string)p["guid"]
                    ||(string)recorded["scope"]!=(string)p["scope"])
                    throw inlayMessage("Backend deployment journal identity differs.");
                if(iMode=="restore"){backendRestore(svc,recorded);if((string)recorded["state"]=="restored")backendJobForget((string)p["scope"],recorded);}
                else{
                    if((string)recorded["state"]!="published")throw inlayMessage("Backend is not ready to commit.");
                    recorded["state"]="committed";
                    recorded["committedAt"]=DateTime.UtcNow;
                    backendJournalSave((string)p["scope"],recorded);
                    backendJobForget((string)p["scope"],recorded);
                }
                continue;
            }
            if(deleting&&prior==null)continue;
            Ice.Tablesets.EfxLibraryTableset current = null;
            try { current = svc.GetLibrary(target); exists = current.EfxLibrary.Count > 0; }
            catch (Ice.Common.RecordNotFoundException) { exists = false; }
            if(exists&&prior==null)throw inlayMessage("Backend exists without an ownership receipt. No existing library was claimed.");
            if(iInstall&&prior==null)throw inlayMessage("Persist backend ownership before importing.");
            p["exists"]=exists;
            foreach(var binding in bindings.Where(candidateBinding=>(string)candidateBinding["installedLibrary"]==target)){
                binding["owned"]=true;
                binding["observedState"]=exists?(current.EfxLibrary[0].Published?"published":"unpublished"):"missing";
                if(prior?["diagnosticsVerified"]!=null)
                    binding["diagnosticsVerified"]=prior["diagnosticsVerified"].DeepClone();
                if(prior?["diagnosticsRevision"]!=null)
                    binding["diagnosticsRevision"]=prior["diagnosticsRevision"].DeepClone();
            }
            JObject journal=null;byte[] beforeBytes=null;JObject before=null;bool replaceBackend=iInstall;
            if(exists){
                var ownedRow=current.EfxLibrary.FirstOrDefault();
                if(ownedRow==null
                    ||ownedRow.GlobalID!=new Guid((string)p["guid"])
                    ||ownedRow.OwnedByCompany!=Session.CompanyID
                    ||ownedRow.Private
                    ||!current.EfxLibraryMapping.Any(m=>m.Company==Session.CompanyID&&m.Allowed))
                    throw inlayMessage("Backend ownership or permissions changed. No update was started.");
                beforeBytes=svc.ExportLibrary(
                    target,
                    new Ice.Lib.EfxLibraryDesigner.ExportOptions{
                        Mode=Ice.Lib.EfxLibraryDesigner.ExportMode.Backup,
                        Format=Ice.Lib.EfxLibraryDesigner.ExportFileFormat.PlainText
                    }
                );
                before=parse(beforeBytes);
                string observed=fingerprint(before);
                // Compiler diagnostics belong to the library content they were compiled from. A reused library is not
                // recompiled, so carry diagnostics only from a receipt compiled from this exact content: another version's
                // receipt for the same library can hold that version's lines.
                var compiledFrom=owned.OfType<JObject>().LastOrDefault(candidateBinding=>(string)candidateBinding[
                    "installedLibrary"
                ]==target
                    &&(string)candidateBinding["diagnosticsFingerprint"]==observed
                    &&candidateBinding["compilerDiagnostics"] is JArray);
                if(compiledFrom!=null)foreach(var binding in bindings.Where(candidateBinding=>(string)candidateBinding[
                    "installedLibrary"
                ]==target)){
                    binding["compilerDiagnostics"]=new JArray(((JArray)compiledFrom["compilerDiagnostics"]).Select(d=>
                        redact((string)d)));
                    binding["diagnosticsFingerprint"]=observed;
                }
                // A frontend-only release must reuse an unchanged published
                // backend without demotion, import or recompilation.
                replaceBackend=iInstall&&(observed!=(string)p["fingerprint"]||!ownedRow.Published);
                bool receipted=owned.Any(candidateBinding=>(string)candidateBinding["installedLibrary"]==target
                    &&(string)candidateBinding["library"]==(string)p["logical"]
                    &&((string)candidateBinding["fingerprint"]==observed
                        ||(string)candidateBinding["previousFingerprint"]==observed));
                // Legacy adoption is permitted only for the package-derived
                // native identity and exact original Function content.
                bool legacy=prior?["backendScope"]==null&&observed==(string)p["sourceFingerprint"];
                if(!receipted&&!legacy)throw inlayMessage("Backend content differs from every retained ownership receipt. No update was started.");
                foreach(var binding in bindings.Where(candidateBinding=>(string)candidateBinding["installedLibrary"]==target))
                    binding["previousFingerprint"]=observed;
                if(planning){
                    foreach(var binding in bindings.Where(candidateBinding=>(string)candidateBinding["installedLibrary"]==target))
                        binding["willUpdate"]=observed!=(string)p["fingerprint"];
                    continue;
                }
                if(deleting)p["fingerprint"]=observed;
                if(!iInstall&&!deleting&&observed!=(string)p["fingerprint"])
                    throw inlayMessage(
                        "This backend generation is no longer installed. Reopen the current app or activate this revision to restore its backend."
                    );
                if(iInstall){
                    // Preserve current native policy rather than importing the
                    // package author's owner, groups or company mappings.
                    var candidate=(JObject)p["package"];var lib=(JObject)candidate["Library"];
                    foreach(string key in new[]{
                        "OwnedByCompany","Owner","SharedWithGroup","Private","Disabled","IsProtected","LibraryMappings"
                    }){
                        if(before["Library"][key]!=null)lib[key]=before["Library"][key].DeepClone();
                        else lib.Remove(key);
                    }
                }
            }else{
                if(planning||deleting)continue;
                if(!iInstall)throw inlayMessage("Backend is not installed. Activate this version first.");
            }
            if(replaceBackend){
                string scope=(string)p["scope"];journal=backendJournalRead(scope);
                if(journal!=null)
                    throw inlayMessage(
                        "This backend job already has a deployment journal. Inspect or restore its recorded attempt; it cannot be replayed."
                    );
                var candidateBytes=utf8("\ufeff"+p["package"].ToString(Newtonsoft.Json.Formatting.None));
                journal=new JObject{
                    ["schema"]=1,
                    ["jobId"]=iJobId,
                    ["company"]=Session.CompanyID,
                    ["appId"]=manifest["appId"],
                    ["revision"]=manifest["revision"],
                    ["scope"]=scope,
                    ["target"]=target,
                    ["globalId"]=p["guid"],
                    ["candidateFingerprint"]=p["fingerprint"],
                    ["previous"]=beforeBytes==null?null:backendArchive(beforeBytes,scope),
                    ["previousFingerprint"]=before==null?null:fingerprint(before),
                    ["previousPolicy"]=before==null?null:backendPolicy(before),
                    ["previousPublished"]=exists&&current.EfxLibrary[0].Published,
                    ["state"]="prepared",
                    ["at"]=DateTime.UtcNow
                };
                backendJournalSave(scope,journal);
                // The archive and journal are independently verified before
                // maintenance begins. Overwrite only this exact owned identity.
                if(exists&&current.EfxLibrary[0].Published)svc.DemoteFromProduction(target);
                journal["state"]="importing";backendJournalSave(scope,journal);
                try{
                    svc.ImportLibrary(
                        candidateBytes,
                        new Ice.Lib.EfxLibraryDesigner.ImportOptions{
                            NewLibraryId=target,
                            OverwriteMode=exists
                                ?Ice.Lib.EfxLibraryDesigner.OverwriteOnImportMode.Force
                                :Ice.Lib.EfxLibraryDesigner.OverwriteOnImportMode.None
                        }
                    );
                }
                catch(Exception importFailure){
                    if(importFailure is Ice.BLException)throw;
                    Ice.Diagnostics.Log.WriteEntry("Inlay backend import "+target+": "+importFailure);
                    throw inlayMessage("Backend "+(string)p["logical"]+" did not import: "+redact(importFailure.GetBaseException().Message)+compileReport(target,(string)p["guid"],(string)p["fingerprint"]));
                }
                current=svc.GetLibrary(target);
            }
            activity("Verifying " + component, "running", target);
            var row = current.EfxLibrary.FirstOrDefault();
            if (row == null || row.GlobalID != new Guid((string)p["guid"]) || row.OwnedByCompany != Session.CompanyID || !deleting&&row.Disabled || row.Private || !current.EfxLibraryMapping.Any(m=>m.Company==Session.CompanyID&&m.Allowed) || !deleting&&current.EfxFunction.Any(f => f.Disabled || f.Invalid)) throw inlayMessage("Backend " + target + " is incomplete or incompatible. No existing library was overwritten or deleted; inspect it before retrying." + (replaceBackend&&row!=null&&(row.Disabled||current.EfxFunction.Any(f=>f.Disabled||f.Invalid))?compileReport(target,(string)p["guid"],(string)p["fingerprint"]):""));
            // ImportLibrary does not return its compiler diagnostics. A valid flag
            // does not mean compilation succeeded. Compile the owned unpublished backend,
            // expose diagnostics, and let native invalid state/errors block publication.
            if(iInstall&&!planning&&!deleting&&!row.Published){
                foreach(var function in current.EfxFunction)function.RowMod="U";
                IEnumerable<string> compilationDiagnostics;
                svc.ApplyChangesWithDiagnostics(ref current,out compilationDiagnostics);
                current=svc.GetLibrary(target);row=current.EfxLibrary.FirstOrDefault();
                var reportedDiagnostics=(compilationDiagnostics??Enumerable.Empty<string>()).Select(redact).ToArray();
                // One journal write per library: each activity line rewrites the whole job journal.
                if(reportedDiagnostics.Length>0)
                    activityLines(
                        "Backend "+target+": "+reportedDiagnostics.Length+" compiler "
                            +(reportedDiagnostics.Length==1?"diagnostic":"diagnostics"),
                        "warning",
                        target,
                        reportedDiagnostics
                    );
                foreach(var binding in bindings.Where(candidateBinding=>(string)candidateBinding["installedLibrary"]==target)){
                    binding["compilerDiagnostics"]=JArray.FromObject(reportedDiagnostics);
                    binding["diagnosticsFingerprint"]=p["fingerprint"];
                }
                if(row==null||row.Published||row.GlobalID!=new Guid((string)p["guid"])||row.OwnedByCompany!=Session.CompanyID||current.EfxFunction.Any(f=>f.Invalid||f.Disabled)){var failedLines=named(target,reportedDiagnostics);throw inlayMessage("Backend changed or failed compilation. Inspect the owned unpublished library before retrying."+(failedLines.Length>0?" Compiler: "+String.Join(" | ",failedLines):""));}
            }
            var exported = parse(svc.ExportLibrary(
                libraryID: target,
                options: new Ice.Lib.EfxLibraryDesigner.ExportOptions {
                    Mode = Ice.Lib.EfxLibraryDesigner.ExportMode.Backup,
                    Format = Ice.Lib.EfxLibraryDesigner.ExportFileFormat.PlainText
                }
            ));
            if (fingerprint(exported) != (string)p["fingerprint"])
                throw inlayMessage("Backend readback differs from the candidate. Restoration or inspection is required.");
            if(iInstall&&before!=null&&backendPolicy(exported)!=backendPolicy(before))
                throw inlayMessage("Backend permissions or mappings changed during update. Restoration is required.");
            if(deleting){
                backendArchive(
                    svc.ExportLibrary(
                        target,
                        new Ice.Lib.EfxLibraryDesigner.ExportOptions{
                            Mode=Ice.Lib.EfxLibraryDesigner.ExportMode.Backup,
                            Format=Ice.Lib.EfxLibraryDesigner.ExportFileFormat.PlainText
                        }
                    ),
                    (string)p["scope"]
                );
                if(row.Published){svc.DemoteFromProduction(target);current=svc.GetLibrary(target);row=current.EfxLibrary.First();}
                if(row.Published||row.GlobalID!=new Guid((string)p["guid"])||row.OwnedByCompany!=Session.CompanyID)
                    throw inlayMessage("Backend changed during deletion. Inspect before retrying.");
                var demoted=parse(svc.ExportLibrary(
                    target,
                    new Ice.Lib.EfxLibraryDesigner.ExportOptions{
                        Mode=Ice.Lib.EfxLibraryDesigner.ExportMode.Backup,
                        Format=Ice.Lib.EfxLibraryDesigner.ExportFileFormat.PlainText
                    }
                ));
                if(fingerprint(demoted)!=(string)p["fingerprint"]||backendPolicy(demoted)!=backendPolicy(before))
                    throw inlayMessage("Backend content or policy changed during deletion. Inspect before retrying.");
                row.RowMod="D";IEnumerable<string> diagnostics;svc.ApplyChangesWithDiagnostics(ref current,out diagnostics);
                bool absent=false;
                try{
                    absent=svc.GetLibrary(target).EfxLibrary.Count==0;
                }catch(Ice.Common.RecordNotFoundException){
                    absent=true;
                }
                if(!absent)throw inlayMessage("Backend remains after deletion.");
                var deletionDiagnostics=(diagnostics??Enumerable.Empty<string>()).ToArray();
                if(deletionDiagnostics.Length>0)
                    activityLines(
                        "Backend deletion: "+deletionDiagnostics.Length+" "
                            +(deletionDiagnostics.Length==1?"diagnostic":"diagnostics"),
                        "warning",
                        target,
                        deletionDiagnostics
                    );
                activity(component+" - deleted and verified","complete",target);continue;
            }
            if (!row.Published) {
                if(planning)continue;
                if (!iInstall) throw inlayMessage("Backend is not published. Activate this version to finish installation.");
                activity("Publishing " + component, "running", target);
                svc.PromoteToProduction(libraryID: target);
                current=svc.GetLibrary(target);row=current.EfxLibrary.FirstOrDefault();
                if(row==null||!row.Published||row.GlobalID!=new Guid((string)p["guid"])||row.OwnedByCompany!=Session.CompanyID)
                    throw inlayMessage(
                        "Backend publication could not be independently verified. Inspect the exact library before retrying."
                    );
            }
            if(!planning)foreach(var binding in bindings.Where(candidateBinding=>
                (string)candidateBinding["installedLibrary"]==target)){
                binding["diagnosticsVerified"]=true;
                binding["diagnosticsRevision"]=row.SysRevID.ToString();
            }
            // The candidate is the package's own library and the published library matches its fingerprint (checked above),
            // so neither is archived; only the previous library is, for restoration.
            if(journal!=null){
                journal["state"]="published";
                journal["publishedAt"]=DateTime.UtcNow;
                journal["nativeRevision"]=row.SysRevID.ToString();
                backendJournalSave((string)p["scope"],journal);
            }
            // An existing library is "reused" only when its content was left as it was.
            bool reused=exists&&!replaceBackend;
            activity(
                component + (!exists ? " - imported, verified and published" : reused ? " - verified and reused" : " - updated, verified and published"),
                reused ? "reused" : "complete",
                target
            );
        }
        // Request-local grouping avoids reloading an entire library for each Function.
        // Every launch still reads current designer state and checks every contract.
        foreach (var group in bindings.GroupBy(binding => (string)binding["installedLibrary"], StringComparer.Ordinal)) {
            if(deleting||iMode=="restore"||iMode=="commit")continue;
            var packaged=prepared.FirstOrDefault(p=>(string)p["target"]==group.Key);
            // Packaged signatures were checked above. An absent or unpublished
            // owned library is a planned import/publication, never a write here.
            if(planning&&packaged!=null)continue;
            var lib = svc.GetLibrary(group.Key);
            var row = lib.EfxLibrary.FirstOrDefault();
            // The checks below are in memory against this one read; one progress line per library.
            activityLines(
                "Checking " + group.Count() + " Function " + (group.Count() == 1 ? "contract" : "contracts") + " in "
                    + group.Key,
                "running",
                group.Key,
                group.Select(binding => (string)binding["library"] + "." + (string)binding["function"])
            );
            foreach (var binding in group) {
                var fn = lib.EfxFunction.FirstOrDefault(f => f.FunctionID == ((string)binding["installedFunction"]??(string)binding["function"]));
                if (row == null
                    || row.Disabled
                    || row.Private
                    || !row.Published
                    || fn == null
                    || fn.Disabled
                    || fn.Invalid
                    || fn.Private
                    || fn.Notes != (string)binding["contract"]
                    || !lib.EfxLibraryMapping.Any(m => m.Company == Session.CompanyID && m.Allowed))
                    throw inlayMessage("Backend contract " + (string)binding["library"] + "."
                        + (string)binding["function"]
                        + " is missing, disabled, unpublished, or unavailable to this company.");
                binding["owned"]=packaged!=null;binding["observedState"]="published";
            }
        }
    });
    activity("Backend libraries and Function contracts verified", "info", "");
    oBindings = bindings.ToString(Newtonsoft.Json.Formatting.None); oSuccess = true;
} catch (Exception ex) {
    if (!(ex is Ice.BLException)) Ice.Diagnostics.Log.WriteEntry("Inlay backends: " + ex);
    // The Epicor reason reaches only installation, which is administrator-gated, and only after redaction. Ordinary
    // requests that verify backends get the generic message; the full exception is in the server log.
    oMessage = isInlayMessage(ex) ? ex.Message : ex is Ice.BLException ? redact(ex.Message) : "Backend import/verification failed" + (iInstall ? " (" + redact(ex.GetBaseException().Message) + ")" : "") + ". The active app was not changed. Inspect server diagnostics before retrying; a new disabled library may remain.";
}
