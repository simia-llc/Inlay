oSuccess = false; oBindings = ""; oMessage = "";
var bindings = new JArray();
try {
    if(!new[]{"plan","install","verify","delete"}.Contains(iMode))throw new Ice.BLException("Invalid query operation.");
    bool planning=iMode=="plan",deleting=iMode=="delete";var owned=JArray.Parse(iOwned??"[]");
    var packageContext = UsePackageContext(iContext);
    var manifest = JObject.Parse(packageContext.Manifest);
    var declared = manifest["inlay"]?["queries"];
    if (declared != null && !(declared is JArray)) throw new Ice.BLException("Invalid query declarations.");
    var queries = declared as JArray ?? new JArray();
    if ((iInstall||deleting) && queries.Count > 0) {
        var user = Session.User;
        if (user == null || user.UserDisabled || !Session.SecurityManager)
            throw new Ice.BLException("Security administrator access is required to install queries.");
    }
    Func<byte[], string> hash = bytes => {
        using (var sha = System.Security.Cryptography.SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
    };
    // The native name for the directives of a query: these characters of "Company/QueryID" become '_', and an ID that starts with
    // neither a letter nor '_' gets '_' in front (company 100: _100/Orders).
    Func<string,string,string> queryObject=(company,queryId)=>{
        string id=new string((company+"/"+queryId).Select(c=>" \t.,;|=~@#%^&*+-<>?[](){}\"'`:!\\".IndexOf(c)>=0?'_':c).ToArray());
        return id.Length>0&&(char.IsLetter(id[0])||id[0]=='_')?id:"_"+id;
    };
    //#include query-fingerprint.cs
    Func<byte[], string, string, bool, string> queryBpmFingerprint = (packageBytes, company, queryId, requireCompiled) => {
        using (var zip = new System.IO.Compression.ZipArchive(new System.IO.MemoryStream(packageBytes), System.IO.Compression.ZipArchiveMode.Read)) {
            var part = zip.GetEntry("BpMethodDataset");
            if (part == null || zip.GetEntry("version") == null) throw new Ice.BLException("UBAQ package is missing its native update directives.");
            var document = new System.Xml.XmlDocument { XmlResolver = null };
            using (var input = part.Open())
                using (var reader = System.Xml.XmlReader.Create(
                    input,
                    new System.Xml.XmlReaderSettings {
                        DtdProcessing = System.Xml.DtdProcessing.Prohibit,
                        XmlResolver = null,
                        MaxCharactersInDocument = 0
                    }
                ))
                    document.Load(reader);
            var rows = new JArray(); bool hasUpdate = false;
            foreach (System.Xml.XmlNode node in document.DocumentElement.ChildNodes) {
                if (node.NodeType != System.Xml.XmlNodeType.Element || node.LocalName == "schema") continue;
                if (!new [] { "BpMethod", "BpArgument", "BpDirective" }.Contains(node.LocalName)) throw new Ice.BLException("Unsupported UBAQ component.");
                var row = new JObject();
                foreach (System.Xml.XmlNode field in node.ChildNodes)
                    if (field.NodeType == System.Xml.XmlNodeType.Element) row[field.LocalName] = field.InnerText;
                var method = (string)row["BpMethodCode"] ?? "";
                var prefix = "Ice." + queryObject(company, queryId) + ".";
                if ((string)row["Source"] != "DQ" || !method.StartsWith(prefix, StringComparison.Ordinal) || !new [] {
                    "GetList", "GetNew", "Update", "FieldUpdate", "FieldValidate", "RunCustomAction"
                }.Contains(method.Substring(prefix.Length)))
                    throw new Ice.BLException("A UBAQ package may contain only its own native query methods.");
                row["BpMethodCode"] = method.Substring(prefix.Length);
                if (row["BusinessObject"] != null) {
                    if ((string)row["BusinessObject"] != queryObject(company, queryId))
                        throw new Ice.BLException("UBAQ method identity mismatch.");
                    row["BusinessObject"] = "query";
                }
                if (row["TypeInfo"] != null && !string.IsNullOrEmpty((string)row["TypeInfo"])) {
                    var info = JObject.Parse((string)row["TypeInfo"]);
                    if (info["query"] != null) {
                        if ((string)info["query"] != queryId || (string)info["company"] != company)
                            throw new Ice.BLException("UBAQ signature identity mismatch.");
                        info["query"] = "query";
                        info["company"] = "company";
                    }
                    row["TypeInfo"] = canonical(info);
                }
                if (node.LocalName == "BpDirective") {
                    if (requireCompiled
                        && ((string)row["IsEnabled"] != "true"
                            || (string)row["IsUpToDate"] != "true"
                            || !string.IsNullOrEmpty((string)row["CompilerDiagnostics"])))
                        throw new Ice.BLException("UBAQ directives must be enabled, compiled and current.");
                    if(!requireCompiled){row.Remove("IsEnabled");row.Remove("IsUpToDate");row.Remove("CompilerDiagnostics");}
                    if ((string)row["BpMethodCode"] == "Update" && (string)row["DirectiveType"] == "2") hasUpdate = true;
                    // Native BAQ import narrows source scope to this company's query.
                    if (!new [] { "0", "2" }.Contains((string)row["VisibilityScope"])) throw new Ice.BLException("Unsupported UBAQ directive visibility.");
                    row["VisibilityScope"] = "2"; row.Remove("DirectiveID");
                }
                row["table"] = node.LocalName; rows.Add(row);
            }
            if (!hasUpdate) throw new Ice.BLException("UBAQ package requires a complete enabled base Update implementation.");
            return fingerprint(rows);
        }
    };
    Func<byte[],string,string,string> bpmFingerprint=(bytes,company,queryId)=>queryBpmFingerprint(bytes,company,queryId,true);
    //#include query-bpm.cs
    var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    {
        foreach (var query in queries) {
            string logical = (string)query["id"], path = (string)query["path"];
            bool updatable = (string)query["kind"] == "ubaq";
            if (!new [] { "baq", "ubaq" }.Contains((string)query["kind"])
                || !System.Text.RegularExpressions.Regex.IsMatch(logical ?? "", "^[A-Za-z][A-Za-z0-9_-]*\\z")
                || !ids.Add(logical)
                || !System.Text.RegularExpressions.Regex.IsMatch(path ?? "", "^queries/[A-Za-z0-9][A-Za-z0-9._-]*\\.baq\\z"))
                throw new Ice.BLException("Invalid query declaration.");
            if (manifest["files"]?[path] == null) throw new Ice.BLException("Declared query package is missing.");
            var bytes = packageContext.Read(path);
            using (var inner = new System.IO.Compression.ZipArchive(new System.IO.MemoryStream(bytes), System.IO.Compression.ZipArchiveMode.Read)) {
                var names = new HashSet<string>(StringComparer.Ordinal);
                foreach (var part in inner.Entries) {
                    if (!names.Add(part.FullName) || !new [] {
                        "BAQVersion", "DynamicQuery", "DynamicQueryDesign", "QueryDependencies", "version",
                        "BpMethodDataset"
                    }.Contains(part.FullName)
                        || (!updatable && (part.FullName == "version" || part.FullName == "BpMethodDataset")))
                        throw new Ice.BLException("Unsupported native BAQ component.");
                    if (part.FullName == "QueryDependencies" && part.Length != 0)
                        throw new Ice.BLException(
                            "Packaged query dependencies must be declared separately; automatic dependency rewriting is not supported."
                        );
                    if (part.FullName == "DynamicQuery") {
                        using (var input = part.Open())
                            using (var reader = System.Xml.XmlReader.Create(
                                input,
                                new System.Xml.XmlReaderSettings {
                                    DtdProcessing = System.Xml.DtdProcessing.Prohibit,
                                    XmlResolver = null,
                                    MaxCharactersInDocument = 0
                                }
                            ))
                                while (reader.Read()) { }
                    }
                }
                if (!names.Contains("BAQVersion") || !names.Contains("DynamicQuery") || !names.Contains("DynamicQueryDesign"))
                    throw new Ice.BLException("Incomplete native BAQ package.");
            }
            string target = "InlayQ"
                + hash(System.Text.Encoding.UTF8.GetBytes(Session.CompanyID + "\n" + (string)manifest["appId"] + "\n"
                    + logical + "\n" + hash(bytes))).Substring(0,24);
            string component = (updatable ? "Updatable query " : "Query ") + ids.Count + " of " + queries.Count + " - " + logical;
            bool imported = false,attemptedImport=false,missing=false;int parameterCount=0;
            string nativeImportFailure=null;
            List<string> nativeImportLog=null,nativeExportLog=null;
            var matchingOwners=owned.Where(b=>(string)b["installedQuery"]==target
                &&(string)b["id"]==logical
                &&(string)b["kind"]==(string)query["kind"]).ToArray();
            var prior=matchingOwners.FirstOrDefault();
            if(deleting&&prior==null)continue;
            if((iInstall||deleting)&&prior==null)throw new Ice.BLException("Persist query ownership before changing native queries.");
            activity("Checking " + component, "running", target);
            string expectedQuery = "", legacyQuery = "", expectedBpm = "", sourceCompany="";
            this.CallService<Ice.Contracts.BAQDesignerSvcContract>(svc => {
                var expected = svc.GetBAQDataSetByContent(bytes);
                var header = expected.DynamicQueryDesigner.Count == 0 ? null : expected.DynamicQueryDesigner[0];
                if (header == null
                    || header.QueryID != logical
                    || header.Updatable != updatable
                    || header.ExtQuery
                    || header.XCompany
                    || expected.QueryReferenceDesigner.Count > 0
                    || (!updatable && expected.QueryUpdateSettingsDesigner.Count > 0))
                    throw new Ice.BLException(
                        "Only complete self-contained, current-company BAQ/UBAQ exports matching their declaration are supported."
                    );
                expectedQuery = fingerprint(expected);
                legacyQuery = legacyFingerprint(expected);
                sourceCompany=header.Company;
                expectedBpm = updatable ? bpmFingerprint(bytes, header.Company, logical) : "";
                parameterCount=expected.QueryParameterDesigner.Count;
                // A receipt from before table field formats left the comparison holds the legacy fingerprint.
                if(prior?["fingerprint"]!=null
                    &&(!queryReceiptMatches((string)prior["fingerprint"],expectedQuery,legacyQuery)
                        ||(string)prior["bpmFingerprint"]!=expectedBpm))
                    throw new Ice.BLException("Query ownership receipt differs from its package.");
                Ice.Tablesets.BAQDesignerTableset current = null;
                try { current = svc.GetByID(target); } catch (Ice.Common.RecordNotFoundException) { }
                missing=current==null||current.DynamicQueryDesigner.Count==0;
                if(!missing&&prior==null)throw new Ice.BLException("Query exists without an ownership receipt. Nothing was claimed or overwritten.");
                if (missing) {
                    if(planning||deleting)return;
                    if (!iInstall) throw new Ice.BLException("Query is not installed. Activate this version first.");
                    activity(
                        "Importing " + component
                            + (updatable ? " and compiling update directives - waiting for Epicor" : " - waiting for Epicor"),
                        "running",
                        target
                    );
                    var options = new Dictionary<string,string>(); List<string> log;
                    // Native UBAQ compilation closes its connection. Give import
                    // its own context so it cannot close the calling Function's.
                    try{
                        using (var importContext = Ice.Services.ContextFactory.CreateContext<Ice.IceContext>())
                        using (var importer = Ice.Assemblies.ServiceRenderer.GetService<Ice.Contracts.BAQDesignerSvcContract>(importContext)) {
                            attemptedImport=true;
                            bool accepted=importer.ImportBaq(target, bytes, ref options, out log);
                            nativeImportLog=log;
                            if (!accepted) throw new Ice.BLException("Epicor rejected query import: "+string.Join("; ",log??new List<string>()));
                        }
                        imported = true;
                    }catch(Exception ex){nativeImportFailure=ex.Message;}
                }
            });
            activity("Verifying " + component, "running", target);
            // UBAQ import compiles directives and can close its BO connection.
            // Verify through a fresh service context; never replay the import.
            JObject binding=null;
            if(!missing||(iInstall&&!deleting))this.CallService<Ice.Contracts.BAQDesignerSvcContract>(svc => {
                Ice.Tablesets.BAQDesignerTableset current;
                try{
                    current=svc.GetByID(target);
                }catch(Ice.Common.RecordNotFoundException){
                    if(nativeImportFailure!=null)
                        throw new Ice.BLException("Query import failed and no query was found: "+nativeImportFailure);
                    throw;
                }
                var actual = current.DynamicQueryDesigner.FirstOrDefault();
                var exportOptions = new Dictionary<string,string>(); List<string> exportLog;
                var exportedBytes = svc.ExportBaq(target, ref exportOptions, out exportLog);
                nativeExportLog=exportLog;
                var exported = svc.GetBAQDataSetByContent(exportedBytes);
                if (actual == null || actual.QueryID != target || actual.Company != Session.CompanyID || expectedQuery != fingerprint(exported))
                    throw new Ice.BLException("Query readback differs from the package. No existing query was overwritten or deleted.");
                string observed=queryNativeSnapshot(exportedBytes,exported);bool complete=!updatable;
                if(updatable)try{complete=bpmFingerprint(exportedBytes,Session.CompanyID,target)==expectedBpm;}catch(Ice.BLException){complete=false;}
                if(updatable&&!complete){
                    var expectedRows=queryBpmRows(bytes);
                    string targetPrefix="Ice."+queryObject(Session.CompanyID,target)+".",
                        sourcePrefix="Ice."+queryObject(sourceCompany,logical)+".";
                    foreach(var row in queryBpmRows(exportedBytes).OfType<JObject>()){
                        string method=(string)row["BpMethodCode"]??"";
                        if((string)row["Source"]!="DQ"
                            ||!method.StartsWith(targetPrefix,StringComparison.Ordinal)
                            ||!new[]{"BpMethod","BpArgument","BpDirective"}.Contains((string)row["table"]))
                            throw new Ice.BLException(
                                "Partial UBAQ contains unrecognized native components. Nothing was adopted for cleanup."
                            );
                        if((string)row["table"]=="BpDirective"
                            &&!expectedRows.Any(r=>(string)r["table"]=="BpDirective"
                                &&(string)r["BpMethodCode"]==sourcePrefix+method.Substring(targetPrefix.Length)
                                &&(string)r["Name"]==(string)row["Name"]
                                &&(string)r["DirectiveType"]==(string)row["DirectiveType"]))
                            throw new Ice.BLException(
                                "Partial UBAQ contains an additional directive. Nothing was adopted for cleanup."
                            );
                    }
                }
                // Several app versions may share this immutable query. An older
                // absence plan must not hide a later exact partial observation.
                prior=matchingOwners.FirstOrDefault(b=>(string)b["observedNativeHash"]==observed)??prior;
                bool retainedPartial=(string)prior?["importState"]=="partial"&&(string)prior?["observedNativeHash"]==observed;
                // Legacy failed imports retained the absence-checked plan. Only
                // exact query data with no directives can use that old receipt.
                bool legacyMissingBpm=prior!=null
                    &&prior["observedNativeHash"]==null
                    &&(string)prior["observedState"]=="missing"
                    &&queryBpmRows(exportedBytes).Count==0;
                if(!complete&&!attemptedImport&&!retainedPartial&&!legacyMissingBpm)
                    throw new Ice.BLException(
                        "UBAQ update directives differ from the package and its retained import observation. No existing query was overwritten or deleted."
                    );
                binding=new JObject{
                    ["kind"]=(string)query["kind"],
                    ["id"]=logical,
                    ["installedQuery"]=target,
                    ["company"]=Session.CompanyID,
                    ["fingerprint"]=expectedQuery,
                    ["legacyFingerprint"]=legacyQuery,
                    ["bpmFingerprint"]=expectedBpm,
                    ["parameterCount"]=parameterCount,
                    ["observedState"]=complete?"present":"partial",
                    ["importState"]=complete?"verified":"partial",
                    ["observedNativeHash"]=observed,
                    ["nativeImportLog"]=nativeImportLog==null?prior?["nativeImportLog"]?.DeepClone()
                        ??new JArray():JArray.FromObject(nativeImportLog),
                    ["nativeExportLog"]=JArray.FromObject(exportLog??new List<string>())
                };
                bindings.Add(binding);
                if(nativeImportFailure!=null)
                    throw new Ice.BLException(
                        "Query import failed after native state was created. Its observation was retained; review repair or owned cleanup before retrying. "
                            +nativeImportFailure
                    );
                if(!complete&&iInstall&&!deleting){
                    // Only this import or an exact retained partial footprint may
                    // be repaired. Do not replay BAQ import or claim foreign BPMs.
                    var options=new Dictionary<string,string>();List<string> freshLog;var fresh=svc.ExportBaq(target,ref options,out freshLog);
                    if(queryNativeSnapshot(fresh,svc.GetBAQDataSetByContent(fresh))!=observed)
                        throw new Ice.BLException("Partial UBAQ changed before repair. Review a fresh plan.");
                    try{restoreQueryBpm(bytes,sourceCompany,logical,target);}
                    finally{
                        // A failed compiler can leave the exact requested body.
                        // Retain that state only when content matches; an arbitrary
                        // observed edit is never adopted as an owned partial import.
                        options=new Dictionary<string,string>();
                        var after=svc.ExportBaq(target,ref options,out freshLog);
                        var afterData=svc.GetBAQDataSetByContent(after);
                        bool ownedContent=false;
                        try{
                            ownedContent=expectedQuery==fingerprint(afterData)
                                &&queryBpmFingerprint(
                                    after,Session.CompanyID,target,false
                                )==queryBpmFingerprint(bytes,sourceCompany,logical,false);
                        }catch(Ice.BLException){}
                        if(ownedContent)binding["observedNativeHash"]=queryNativeSnapshot(after,afterData);
                    }
                    options=new Dictionary<string,string>();
                    var repaired=svc.ExportBaq(target,ref options,out freshLog);
                    var repairedData=svc.GetBAQDataSetByContent(repaired);
                    if(fingerprint(repairedData)!=expectedQuery||bpmFingerprint(repaired,Session.CompanyID,target)!=expectedBpm)
                        throw new Ice.BLException(
                            "Repaired UBAQ readback differs from the complete package. The partial import was retained for inspection."
                        );
                    binding["importState"]="verified";
                    binding["observedState"]="present";
                    binding["observedNativeHash"]=queryNativeSnapshot(repaired,repairedData);
                    binding["directiveRepair"]=true;
                    complete=true;
                }
                if(!complete&&!planning&&!deleting)throw new Ice.BLException("UBAQ directives require a reviewed repair before use.");
                if(!complete&&planning)binding["willRepairDirectives"]=true;
                if(deleting){
                    svc.DeleteByID(target);
                    bool absent=false;
                    try{
                        absent=svc.GetByID(target).DynamicQueryDesigner.Count==0;
                    }catch(Ice.Common.RecordNotFoundException){
                        absent=true;
                    }
                    if(!absent)throw new Ice.BLException("Query remains after deletion.");
                }
            });
            // A query that imports and reads back can still fail when it runs (Epicor builds its SQL only then), so
            // activation runs it for one row. A query with parameters is not run: left empty, a parameter can make
            // SQL that fails although the query is sound. An updatable query is not run either: running it can start
            // the app's own directives, and some servers refuse updatable queries in a Task Agent session
            // ("cannot be executed by this user") although the user's rights and the query's security allow it. Epicor reports some SQL errors in the
            // Errors table, not as an exception.
            bool ran=false;
            if(iInstall&&!planning&&!deleting&&binding!=null&&parameterCount==0&&!updatable){
                string runFailure=null;
                try{
                    this.CallService<Ice.Contracts.DynamicQuerySvcContract>(svc=>{
                        var runExecution=svc.GetQueryExecutionParametersByID(target);
                        Ice.BO.DynamicQuery.QueryResultDatasetHelper.PrepareForPaging(runExecution.ExecutionSetting,1,1);
                        var runData=svc.ExecuteByID(target,runExecution);
                        if(runData.Tables.Contains("Errors")&&runData.Tables["Errors"].Columns.Contains("ErrorText"))
                            runFailure=String.Join("; ",runData.Tables["Errors"].Rows.Cast<System.Data.DataRow>()
                                .Select(runRow=>Convert.ToString(runRow["ErrorText"])).Where(runText=>!String.IsNullOrWhiteSpace(runText)));
                        if(String.IsNullOrEmpty(runFailure)&&!runData.Tables.Contains("Results"))runFailure="it returned no Results table";
                    });
                }catch(Exception runError){runFailure=runError.Message;}
                if(!String.IsNullOrEmpty(runFailure))
                    throw new Ice.BLException(component+" was "+(imported?"imported":"found")+" but does not run: "+runFailure
                        +" It stays installed and owned by this app, so deleting this version removes it. Fix the query in the package.");
                ran=true;
            }
            string runNote=ran?", ran":!(iInstall&&!planning&&!deleting)?"":updatable?", not run (it is updatable)":parameterCount>0?", not run (it has parameters)":"";
            activity(
                component
                    + (deleting
                        ? " - deleted and verified"
                        : planning&&missing
                        ? " - planned import"
                        : imported
                        ? " - imported and verified" + runNote
                        : " - verified and reused" + runNote),
                deleting||imported ? "complete" : planning ? "info" : "reused",
                target
            );
            if(binding==null)
                bindings.Add(new JObject {
                    ["kind"]=(string)query["kind"],
                    ["id"]=logical,
                    ["installedQuery"]=target,
                    ["company"]=Session.CompanyID,
                    ["fingerprint"]=expectedQuery,
                    ["legacyFingerprint"]=legacyQuery,
                    ["bpmFingerprint"]=expectedBpm,
                    ["parameterCount"]=parameterCount,
                    ["observedState"]=missing?"missing":"present",
                    ["nativeImportLog"]=nativeImportLog==null?prior?["nativeImportLog"]?.DeepClone()
                        ??new JArray():JArray.FromObject(nativeImportLog),
                    ["nativeExportLog"]=nativeExportLog==null?prior?["nativeExportLog"]?.DeepClone()
                        ??new JArray():JArray.FromObject(nativeExportLog)
                });
        }
    }
    oBindings = bindings.ToString(Newtonsoft.Json.Formatting.None); oSuccess = true;
} catch (Exception ex) {
    oBindings=bindings.ToString(Newtonsoft.Json.Formatting.None);
    if (!(ex is Ice.BLException)) Ice.Diagnostics.Log.WriteEntry("Inlay query installation/verification: " + ex.ToString());
    oMessage = ex is Ice.BLException
        ? ex.Message
        : "Query installation/verification failed. Inspect native diagnostics before retrying; the active app is unchanged.";
}
