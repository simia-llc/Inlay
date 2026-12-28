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
    // Verify report/style/RDL through an independently disposed context, just
    // as query import does. Its company-selection rows can still include
    // inactive options; validate their active scope separately below.
    Action<Action<Ice.Contracts.ReportSvcContract>> callReport = action => {
        using (var context = Ice.Services.ContextFactory.CreateContext<Ice.IceContext>())
        using (var service = Ice.Assemblies.ServiceRenderer.GetService<Ice.Contracts.ReportSvcContract>(context)) action(service);
    };
    if(!new[]{"plan","plan-definition","verify-definition","install","verify","delete","repair-plan","repair"}.Contains(iMode))
        throw inlayMessage("Invalid report operation.");
    bool definitionOnly=iMode=="plan-definition"||iMode=="verify-definition";
    bool planning=
        iMode=="plan"||iMode=="plan-definition"||iMode=="repair-plan",deleting=iMode=="delete",repairing=iMode=="repair";
    var owned=JArray.Parse(iOwned??"[]");
    var packageContext = UsePackageContext(iContext);
    var manifest = JObject.Parse(packageContext.Manifest);
    var declared = manifest["inlay"]?["reports"];
    if (declared != null && !(declared is JArray)) throw inlayMessage("Invalid report declarations.");
    var reports = declared as JArray ?? new JArray(); var queries = JArray.Parse(iBindings);
    if ((iInstall||deleting) && reports.Count > 0) {
        var user = Session.User;
        if (user == null || user.UserDisabled || !Session.SecurityManager) throw inlayMessage("Security administrator access is required to install reports.");
    }
    Func<byte[], string> hash = bytes => {
        using (var sha = System.Security.Cryptography.SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
    };
    string reportRoot = "";
    if (reports.Count > 0)
        this.CallService<Ice.Contracts.DynamicReportSvcContract>(svc => {
            string serviceUrl, portalUrl;
            svc.GetSsrsConfigurationInformation(out serviceUrl, out reportRoot, out portalUrl);
        });
    string sharedSource = "/reports/SharedReportDataSource", installedSource = "/" + reportRoot.Trim('/') + "/reports/SharedReportDataSource";
    Func<byte[], System.Xml.XmlDocument> parse = bytes => {
        var document = new System.Xml.XmlDocument { XmlResolver = null };
        using (var input = new System.IO.MemoryStream(bytes))
            using (var reader = System.Xml.XmlReader.Create(
                input,
                new System.Xml.XmlReaderSettings {
                    DtdProcessing = System.Xml.DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = 0
                }
            ))
                document.Load(reader);
        if (document.DocumentElement.LocalName != "Report") throw inlayMessage("Expected an SSRS RDL document.");
        foreach (System.Xml.XmlNode node in document.SelectNodes("//*")) {
            if (new [] { "Subreport", "ConnectionProperties", "CodeModules", "SharedDataSet" }.Contains(node.LocalName))
                throw inlayMessage("This report installer supports one self-contained BAQ RDL with the native shared data source.");
            if (node.LocalName == "DataSourceReference" && node.InnerText != sharedSource && node.InnerText != installedSource)
                throw inlayMessage("Report must use the native shared report data source.");
            if (node.LocalName == "Source" && node.ParentNode.LocalName == "Image" && node.InnerText == "External")
                throw inlayMessage("External report image dependencies are unsupported.");
        }
        return document;
    };
    Func<System.Xml.XmlNode, JToken> canonical = null;
    canonical = node => {
        if (node.NodeType != System.Xml.XmlNodeType.Element) return new JValue(node.Value.Replace("\r\n", "\n"));
        var attributes = new JObject();
        foreach (System.Xml.XmlAttribute attribute in node.Attributes.Cast<System.Xml.XmlAttribute>()
            .Where(a => a.NamespaceURI != "http://www.w3.org/2000/xmlns/")
            .OrderBy(a => a.NamespaceURI + ":" + a.LocalName, StringComparer.Ordinal))
            attributes[attribute.NamespaceURI + ":" + attribute.LocalName] = attribute.Value;
        var children = new JArray();
        if (node.LocalName == "DataSourceReference") children.Add(sharedSource);
        else
            foreach (System.Xml.XmlNode child in node.ChildNodes)
                if (child.NodeType == System.Xml.XmlNodeType.Element
                    || child.NodeType == System.Xml.XmlNodeType.Text
                    || child.NodeType == System.Xml.XmlNodeType.CDATA)
                    children.Add(canonical(child));
        return new JObject { ["name"] = node.NamespaceURI + ":" + node.LocalName, ["attributes"] = attributes, ["children"] = children };
    };
    Func<byte[], string> fingerprint = bytes => hash(System.Text.Encoding.UTF8.GetBytes(
        canonical(parse(bytes).DocumentElement).ToString(Newtonsoft.Json.Formatting.None)
    ));
    var bindings = new JArray(); var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    {
        foreach (var report in reports) {
            string logical = (string)report["id"], path = (string)report["path"], title = (string)report["title"];
            if ((string)report["kind"] != "baq-report"
                || !System.Text.RegularExpressions.Regex.IsMatch(logical ?? "", "^[A-Za-z][A-Za-z0-9_-]*\\z")
                || !ids.Add(logical)
                || !System.Text.RegularExpressions.Regex.IsMatch(path ?? "", "^reports/[A-Za-z0-9][A-Za-z0-9._-]*\\.rdl\\z")
                || string.IsNullOrWhiteSpace(title))
                throw inlayMessage("Invalid report declaration.");
            var query = queries.FirstOrDefault(q => (string)q["kind"] == "baq" && (string)q["id"] == (string)report["query"]);
            if (query == null) throw inlayMessage("Report requires a packaged read-only BAQ binding.");
            if(planning&&query["parameterCount"]!=null){
                if((int)query["parameterCount"]!=0)
                    throw inlayMessage("This report format supports BAQs without input parameters.");
            }
            else if(!deleting)
                this.CallService<Ice.Contracts.BAQDesignerSvcContract>(svc => {
                    if (svc.GetByID((string)query["installedQuery"]).QueryParameterDesigner.Count != 0)
                        throw inlayMessage("This report format supports BAQs without input parameters.");
                });
            if (manifest["files"]?[path] == null) throw inlayMessage("Declared report RDL is missing.");
            var bytes = packageContext.Read(path);
            var expected = fingerprint(bytes);
            string digest = hash(System.Text.Encoding.UTF8.GetBytes(Session.CompanyID + "\n" + (string)manifest["appId"]
                + "\n" + logical + "\n" + title + "\n" + (string)query["installedQuery"] + "\n" + hash(bytes))).Substring(0,24);
            // Native BAQ report IDs allow 15 characters. Keep the full digest in the ownership marker.
            string target = "InR" + digest.Substring(0,12), printProgram = "reports/CustomReports/" + target, marker = "Inlay " + digest;
            // Native report deletion leaves SSRS's published RDL cache. Keep an
            // immutable ownership receipt so an identical reinstall can reuse
            // that cache, while changed or unowned bytes still fail closed.
            var cacheReceipt=new JObject{
                ["schema"]=1,["company"]=Session.CompanyID,["appId"]=manifest["appId"],["installedReport"]=target,
                ["marker"]=marker,["fingerprint"]=expected,["queryId"]=query["installedQuery"]
            };
            var cacheBytes=System.Text.Encoding.UTF8.GetBytes(cacheReceipt.ToString(Newtonsoft.Json.Formatting.None));
            string cacheName="Inlay.report-cache.v1."+hash(System.Text.Encoding.UTF8.GetBytes(Session.CompanyID+"\n"+target))+".json";
            // Cache and recovery receipts are Inlay's own records (inlay-store.cs): protected rows once the company is secured.
            Func<bool,bool> cacheOwnership=save=>{
                var cacheStored=storeLoad(cacheName,"Ambiguous report cache ownership. Nothing was changed.");
                if(cacheStored.Item1!=Guid.Empty){
                    if(hash(cacheStored.Item2??new byte[0])!=hash(cacheBytes))
                        throw inlayMessage("Report cache ownership receipt differs from this package.");
                    return true;
                }
                if(!save)return false;
                // storeSave reads the receipt back and refuses when it differs.
                storeSave(cacheName,cacheBytes,Guid.Empty);
                return true;
            };
            string component = "Report " + ids.Count + " of " + reports.Count + " - " + title;
            activity("Checking " + component, "running", target);
            bool created = false,missing=false,layoutChanged=false,layoutMissing=false,companyless=false,
                scopePending=false,incompletePending=false,ownLayoutStored=false,hasDefinition=false,
                leftoverPending=false;
            string observedFingerprint="",observedBytesHash="",recoveryFile="",leftLayout=null;
            var prior=owned.FirstOrDefault(b=>(string)b["installedReport"]==target&&(string)b["id"]==logical&&(string)b["kind"]=="baq-report");
            var recoveryFiles=new JArray(owned.Where(b=>(string)b["installedReport"]==target)
                .SelectMany(b=>(b["recoveryFiles"] as JArray??new JArray()).Select(x=>(string)x))
                .Distinct());
            foreach(var savedName in owned.Where(b=>(string)b["installedReport"]==target)
                .Select(b=>(string)b["recoveryFile"])
                .Where(n=>!string.IsNullOrEmpty(n))
                .Distinct()){
                if(!System.Text.RegularExpressions.Regex.IsMatch(savedName,"^Inlay\\.report-recovery\\.v1\\.[a-f0-9]{64}\\.json\\z"))
                    throw inlayMessage("Invalid report recovery snapshot identity.");
                if(storeLoad(savedName,"Ambiguous report recovery snapshots. Inspect before repair.").Item1!=Guid.Empty
                    &&!recoveryFiles.Any(f=>(string)f==savedName))
                    recoveryFiles.Add(savedName);
            }
            if(deleting&&prior==null)continue;
            if(prior?["fingerprint"]!=null&&((string)prior["fingerprint"]!=expected||(string)prior["marker"]!=marker))
                throw inlayMessage("Report ownership receipt differs from its package.");
            if(iInstall&&prior==null)throw inlayMessage("Persist report ownership before creating native reports.");
            // Inlay writes or removes a stored layout only when it is this package's own layout (same fingerprint, whatever
            // bytes SSRS stored), or a BAQ report layout for this report's query (the kind the Epicor template step
            // produces). It replaces the second kind only after saving it to a recovery snapshot, except right after its
            // own template step. Any other layout is never claimed. No Epicor call deletes an SSRS item, so messages name
            // only steps a site without SSRS access can take: Activate, Repair, or Epicor Support.
            Func<byte[],bool> packageLayout=layout=>{
                try{
                    return fingerprint(layout)==expected;
                }catch(Ice.BLException){
                    return false;
                }catch(System.Xml.XmlException){
                    return false;
                }
            };
            // A layout's fingerprint, or its byte hash when it is not a readable report layout.
            Func<byte[],string> fingerprintOrHash=layout=>{
                try{
                    return fingerprint(layout);
                }catch(Ice.BLException){
                    return hash(layout);
                }catch(System.Xml.XmlException){
                    return hash(layout);
                }
            };
            string reportPath="/"+(reportRoot.Trim('/')+"/"+printProgram).Trim('/');
            Func<Exception,bool> ssrsAbsent=ex=>ex.GetType().FullName=="Ice.Core.SsrsReporting.SsrsCaller.SsrsException"
                &&object.Equals(ex.GetType().GetProperty("IsItemNotFoundException")?.GetValue(ex),true);
            // The layout stored at a report path, or null when there is none.
            Func<Ice.Contracts.ReportSvcContract,string,byte[]> storedAt=(reportsSvc,program)=>{
                try{
                    var rdls=reportsSvc.ExportSsrsReports(program).Tables["Reports"];
                    if(rdls==null||rdls.Rows.Count==0)return null;
                    if(rdls.Rows.Count>1)
                        throw inlayMessage("More than one layout is stored at the report's path "+reportPath
                            +". Inlay does not choose between them. Ask Epicor Support to remove the extra items, then try again. Nothing was changed.");
                    return (byte[])rdls.Rows[0]["ReportBytes"];
                }
                catch(Ice.Common.RecordNotFoundException){return null;}
                catch(Exception ex) when(ssrsAbsent(ex)){return null;}
            };
            // The data fields of a layout's BAQReportResult data set, or null when it has none.
            Func<System.Xml.XmlDocument,HashSet<string>> resultFields=document=>{
                var dataSet=document.SelectNodes("//*[local-name()='DataSet']")
                    .Cast<System.Xml.XmlNode>()
                    .FirstOrDefault(n=>n.Attributes?["Name"]?.Value=="BAQReportResult");
                return dataSet==null
                    ?null
                    :new HashSet<string>(
                        dataSet.SelectNodes(".//*[local-name()='DataField']").Cast<System.Xml.XmlNode>().Select(n=>
                            n.InnerText.Trim()),
                        StringComparer.Ordinal
                    );
            };
            var packageFields=resultFields(parse(bytes))??new HashSet<string>(StringComparer.Ordinal);
            // The Epicor template step builds the layout's BAQReportResult data set from the BAQ. A layout it produced for
            // this report is therefore an RDL whose BAQReportResult data set carries every field the package layout reads
            // from it. Anything else (unreadable XML, no such data set, a missing field) is not claimed.
            Func<byte[],bool> producedByTemplateStep=layout=>{
                try{
                    var document=new System.Xml.XmlDocument{XmlResolver=null};
                    using(var input=new System.IO.MemoryStream(layout))
                        using(var reader=System.Xml.XmlReader.Create(
                            input,
                            new System.Xml.XmlReaderSettings{DtdProcessing=System.Xml.DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=0}
                        ))
                            document.Load(reader);
                    if(document.DocumentElement==null||document.DocumentElement.LocalName!="Report")return false;
                    var fields=resultFields(document);
                    return fields!=null&&packageFields.IsSubsetOf(fields);
                }catch(System.Xml.XmlException){return false;}
            };
            // Saves a layout Inlay is about to replace to its recovery snapshot (one per company, report and layout bytes),
            // reads it back, and returns its FileStore name.
            Func<byte[],string> saveRecovery=original=>{
                string originalHash=hash(original),originalFingerprint=fingerprintOrHash(original);
                string name="Inlay.report-recovery.v1."+hash(System.Text.Encoding.UTF8.GetBytes(Session.CompanyID+"\n"+target+"\n"+originalHash))+".json";
                var recovery=new JObject{
                    ["schema"]=1,
                    ["company"]=Session.CompanyID,
                    ["appId"]=manifest["appId"],
                    ["installedReport"]=target,
                    ["marker"]=marker,
                    ["originalSha256"]=originalHash,
                    ["originalFingerprint"]=originalFingerprint,
                    ["replacementFingerprint"]=expected,
                    ["rdlBase64"]=Convert.ToBase64String(original)
                };
                var recoveryBytes=System.Text.Encoding.UTF8.GetBytes(recovery.ToString(Newtonsoft.Json.Formatting.None));
                var savedRecovery=storeLoad(name,"Ambiguous report recovery snapshots. Inspect before repair.");
                if(savedRecovery.Item1==Guid.Empty)storeSave(name,recoveryBytes,Guid.Empty);
                else if(hash(savedRecovery.Item2??new byte[0])!=hash(recoveryBytes))
                    throw inlayMessage("Report recovery snapshot could not be verified. Nothing was replaced.");
                return name;
            };
            // Before the Epicor template step: the path must be empty, hold this package's own layout (with a receipt, or
            // the cache receipt an earlier owned deletion left), or hold a BAQ report layout for this report's query. The
            // last is what an interrupted creation leaves, and what an owned deletion leaves when the stored layout was not
            // the package's (a produced or edited layout). The path is this install's own (it is derived from the company,
            // app, report, query and package layout), so before writing, Inlay saves that layout to a recovery snapshot and
            // lets the template step and the package's layout replace it. Planning only reports it. Any other layout is
            // refused: Inlay never replaces a layout it cannot identify as this report's.
            Action<Ice.Contracts.ReportSvcContract,bool> checkPathBeforeCreation=(reportsSvc,writing)=>{
                var layout=storedAt(reportsSvc,printProgram);
                if(layout==null||packageLayout(layout)&&(prior!=null||cacheOwnership(false)))return;
                if(!producedByTemplateStep(layout))
                    throw inlayMessage("A report layout that Inlay did not create is stored at the report's path "
                        +reportPath
                        +" (it is not a BAQ report layout for this report's query). Inlay never replaces it. Ask Epicor Support to remove that item, then activate this version again. Nothing was changed.");
                if(packageLayout(layout))return;
                observedBytesHash=hash(layout);observedFingerprint=fingerprintOrHash(layout);
                if(!writing){leftoverPending=true;return;}
                recoveryFile=saveRecovery(layout);
                var again=storedAt(reportsSvc,printProgram);
                if(again==null||hash(again)!=observedBytesHash)
                    throw inlayMessage(
                        "The layout at the report's path changed while it was being saved. Nothing was replaced; try again."
                    );
                activity("Saved the layout left at the report's path to "+recoveryFile+"; replacing it for "+component,"running",target);
            };
            // What an owned deletion says about a layout it leaves at the report's path.
            Action<byte[]> leaveLayout=layout=>{leftLayout=producedByTemplateStep(layout)
                ?"A BAQ report layout for this report is left at the report's path "+reportPath
                    +". Activating this version again saves it to a recovery snapshot and replaces it."
                :"A report layout that Inlay did not create is left at the report's path "+reportPath
                    +". Inlay never changes it; Epicor Support can remove it.";
                };
            // The BAQ report must be exactly this install's.
            Action<Ice.Tablesets.DynamicReportTableset> checkBaq=current=>{
                var actual = current.BAQReport.FirstOrDefault();
                if (actual == null
                    || current.BAQReport.Count!=1
                    || actual.Company != Session.CompanyID && !(companyless&&actual.Company=="")
                    || actual.BAQRptID != target
                    || actual.Description != marker
                    || actual.ExportID != (string)query["installedQuery"]
                    || actual.ReportID != target
                    || actual.ReportTitle != title
                    || actual.FormTitle!=title
                    || actual.SSRSReportName != printProgram
                    || actual.GlobalReport
                    || actual.IsCrystalReport
                    || current.BAQRptOptionFld.Count!=0
                    || current.BAQRptFilter.Count!=0
                    || current.BAQRptSort.Count!=0
                    || current.BAQRptSortFld.Count!=0)
                    throw inlayMessage("Report definition or child rows differ from the package. Nothing was overwritten or deleted.");
            };
            // Checks the whole native definition. Returns true when style 1 has an empty company list that may be limited
            // to this company: right after this run's template step (Epicor can make the style valid in every company), or
            // when it is active in this company only (Epicor 12.1 before Inlay limited the list). An empty list active in
            // other companies, or another company's default, is refused.
            Func<Ice.Tablesets.ReportTableset,bool,bool> checkDefinition=(definition,justCreated)=>{
                var style=definition.ReportStyle.FirstOrDefault(s=>s.StyleNum==1);
                // The company-less report form is accepted only for deletion, and only after the BAQ report matched.
                if(definition.Report.Count!=1
                    ||definition.Report[0].ReportID!=target
                    ||definition.Report[0].Company!=(companyless?"":Session.CompanyID)
                    ||definition.Report[0].SystemRpt)
                    throw inlayMessage("Native report identity or company scope is incompatible. Nothing was changed.");
                if(definition.ReportStyle.Count!=1||style==null)
                    throw inlayMessage("Report must contain exactly its packaged style 1 (found "
                        +definition.ReportStyle.Count+"). Nothing was changed.");
                if(style.PrintProgram!=printProgram||style.RptTypeID!="SSRS"||style.RoutingRuleEnabled)
                    throw inlayMessage("Report style RDL path or routing differs from its package. Nothing was changed.");
                if(definition.RptStylePrinters.Count!=0||definition.ReportStyleImage.Count!=0||definition.ReportStyleRule.Count!=0)
                    throw inlayMessage("Report has additional printer, image or rule rows. Nothing was changed.");
                // GetByID can include inactive company-selection options after template creation (for example 000000 with
                // ValidStyle=false beside the valid receiving-company binding); they do not authorize another company.
                var active=definition.ReportComp.Where(c=>c.ValidStyle).ToList();
                if(definition.ReportComp.Any(c=>c.ReportID!=target
                    ||c.StyleNum!=1
                    ||c.IsDefault&&(!c.ValidStyle||c.Company!=Session.CompanyID)))
                    throw inlayMessage(
                        "Report company selections differ from its package (another company or an inactive selection is a default). Nothing was changed."
                    );
                if(style.CompanyList==Session.CompanyID&&(style.Company==Session.CompanyID||style.Company=="")){
                    if(active.Count!=1||active[0].Company!=Session.CompanyID)
                        throw inlayMessage("Report company selections differ from its company list. Nothing was changed.");
                    return false;
                }
                if(style.Company==""&&style.CompanyList==""&&active.Any(c=>c.Company==Session.CompanyID)&&(justCreated||active.Count==1))return true;
                throw inlayMessage(
                    "The report style is not limited to this company. Set its company list to this company in Report Style Maintenance, then retry. Nothing was changed."
                );
            };
            // Limits style 1 to this company; Epicor then marks the other companies' selection rows invalid. The row sent is
            // the row just read and checked. The original row stays in its own table; the changed row is a detached copy
            // whose type comes from the original, because the row type's name is ambiguous between the Epicor report
            // contracts, and a row from another read still belongs to that read's table. Only the style rows are sent.
            Action<Ice.Contracts.ReportSvcContract,bool> restrictStyle=(reportsSvc,justCreated)=>{
                var scoping=reportsSvc.GetByID(target);
                if(!checkDefinition(scoping,justCreated))return;
                var styleBefore=scoping.ReportStyle.First(s=>s.StyleNum==1);
                activity("Limiting the report style to this company for "+component,"running",target);
                scoping.Report.Clear();
                scoping.ReportComp.Clear();
                scoping.RptStylePrinters.Clear();
                scoping.ReportStyleImage.Clear();
                scoping.ReportStyleRule.Clear();
                styleBefore.RowMod="";
                var styleAfter=Newtonsoft.Json.JsonConvert.DeserializeAnonymousType(
                    JObject.FromObject(styleBefore).ToString(Newtonsoft.Json.Formatting.None),styleBefore
                );
                styleAfter.CompanyList=Session.CompanyID;styleAfter.RowMod="U";scoping.ReportStyle.Add(styleAfter);
                reportsSvc.Update(ref scoping);
                if(checkDefinition(reportsSvc.GetByID(target),false))
                    throw inlayMessage("The report style's company list did not change. Inspect the report before retrying.");
            };
            // The Epicor template step creates the report's layout (and its definition and style where they are missing).
            // The layout it produced is then replaced with the package's layout, read back, and the style is limited to this
            // company. Used for a new report and for an owned report whose layout is missing.
            Action recreateLayout=()=>{
                callReport(reportsSvc=>checkPathBeforeCreation(reportsSvc,true));
                this.CallService<Ice.Contracts.DynamicReportSvcContract>(svc=>{
                    checkBaq(svc.GetByID(target));
                    activity("Creating the report layout for "+component,"running",target);
                    svc.CreateReportFromTemplate(target);created=true;
                });
                callReport(reportsSvc=>{
                    bool openScope=checkDefinition(reportsSvc.GetByID(target),true);
                    activity("Uploading RDL for "+component+" - waiting for Epicor","running",target);
                    var layoutSet=reportsSvc.ExportSsrsReports(printProgram);var layouts=layoutSet.Tables["Reports"];
                    if(layouts==null||layouts.Rows.Count!=1)
                        throw inlayMessage("Epicor did not create exactly one layout for the report. Inspect it before retrying.");
                    var producedLayout=(byte[])layouts.Rows[0]["ReportBytes"];
                    if(!packageLayout(producedLayout)){
                        if(!producedByTemplateStep(producedLayout))
                            throw inlayMessage(
                                "The layout at the report's path is not a BAQ report layout for this report's query (it has no BAQReportResult data set with the package's fields). It was left in place. Repair this version to save it and put the package's layout in its place; if this happens again, contact the app's vendor."
                            );
                        layouts.Rows[0]["ReportBytes"]=bytes;reportsSvc.ImportCustomSsrsReports(layoutSet,printProgram);
                        var uploaded=storedAt(reportsSvc,printProgram);
                        if(uploaded==null||!packageLayout(uploaded))
                            throw inlayMessage("Report RDL readback differs after upload. Inspect the report before retrying.");
                    }
                    if(openScope)restrictStyle(reportsSvc,true);
                });
            };
            // Phase 1: read and check everything. Nothing is written in this phase.
            this.CallService<Ice.Contracts.DynamicReportSvcContract>(svc => {
                Ice.Tablesets.DynamicReportTableset current = null;
                try { current = svc.GetByID(target); } catch (Ice.Common.RecordNotFoundException) { }
                missing=current==null||current.BAQReport.Count==0;
                if(!missing&&prior==null)throw inlayMessage("Report exists without an ownership receipt. Nothing was claimed or overwritten.");
                // A report an earlier install created on Epicor 12.1 can be stored without a company. Deletion still removes
                // it when every other field matches this install's receipt and marker. Install, verify and repair never accept it.
                companyless=deleting&&!missing&&current.BAQReport[0].Company=="";
                if(!missing)checkBaq(current);
            });
            callReport(reportsSvc=>{
                Ice.Tablesets.ReportTableset definition=null;
                try{
                    definition=reportsSvc.GetByID(target);
                    if(definition.Report.Count==0)definition=null;
                }catch(Ice.Common.RecordNotFoundException){}
                hasDefinition=definition!=null;
                // Deletion that stopped after removing the BAQ report finishes the definition; anything else refuses it.
                if(missing&&hasDefinition&&!deleting)
                    throw inlayMessage(
                        "Report identity has an existing definition without its owned BAQ report. Inspect before repair."
                    );
                if(!hasDefinition){
                    if(deleting){
                        var leftover=storedAt(reportsSvc,printProgram);
                        if(leftover!=null){
                            if(packageLayout(leftover))ownLayoutStored=true;
                            else leaveLayout(leftover);
                        }
                        return;
                    }
                    // A new report, or a creation that stopped before the Epicor template step.
                    if(planning){
                        if(!missing)incompletePending=true;
                        // The activation review reads only the definition, because interactive RDL reads can fail on
                        // Epicor 12.1; activation checks the path before any write.
                        if(!definitionOnly)checkPathBeforeCreation(reportsSvc,false);
                        return;
                    }
                    if(!iInstall&&!repairing)
                        throw inlayMessage(missing
                            ?"Report is not installed. Activate this version first."
                            :"Report definition is missing. Activate or repair this version to create it.");
                    if(missing&&!iInstall)throw inlayMessage("Report is not installed. Activate this version first.");
                    if(!definitionOnly)checkPathBeforeCreation(reportsSvc,false);
                    return;
                }
                bool openScope=checkDefinition(definition,false);
                if(openScope){
                    if(planning)scopePending=true;
                    else if(!iInstall&&!repairing&&!deleting)
                        throw inlayMessage(
                            "The report style is not limited to this company. Activate or repair this version to limit it."
                        );
                }
                // Interactive Function calls on Epicor 12.1 can receive SSRS HTTP 500 for RDL export while native BO export and
                // Task Agent reads work. Runtime checks keep definition, style, company and receipt ownership; activation
                // performs full RDL verification on the Task Agent before effects.
                Func<Ice.BLException> noLayout=()=>inlayMessage(
                    "The report has no stored layout in SSRS. Activate or repair this version to recreate it. Nothing was changed."
                );
                if(definitionOnly){
                    // The activation review shows a layout SSRS reports absent as a planned recreation. Any other read
                    // failure leaves the check to activation.
                    if(iMode=="plan-definition"){
                        bool layoutAbsent=false;
                        try{layoutAbsent=storedAt(reportsSvc,printProgram)==null;}catch(Exception ex) when(!isInlayMessage(ex)){}
                        if(layoutAbsent){if(prior==null)throw noLayout();layoutMissing=true;}
                    }
                    return;
                }
                var layout=storedAt(reportsSvc,printProgram);
                if(deleting){if(layout!=null){if(packageLayout(layout))ownLayoutStored=true;else leaveLayout(layout);}return;}
                // No layout stored for an owned report: activation or a reviewed Repair recreates it in phase 2 (after
                // re-reading that the path is still empty). A verification refuses.
                if(layout==null){
                    if((planning||iInstall||repairing)&&prior!=null){layoutMissing=true;return;}
                    throw noLayout();
                }
                observedBytesHash=hash(layout);observedFingerprint=fingerprintOrHash(layout);
                layoutChanged=!packageLayout(layout);
                if(!layoutChanged)return;
                // A changed layout on an owned report: a reviewed Repair replaces it after saving it; anything else refuses.
                if(iMode=="repair-plan"||repairing){
                    if(prior==null)throw inlayMessage("Report layout repair requires recorded ownership.");
                    recoveryFile="Inlay.report-recovery.v1."
                        +hash(System.Text.Encoding.UTF8.GetBytes(Session.CompanyID+"\n"+target+"\n"+observedBytesHash))
                        +".json";
                    if(repairing
                        &&((string)prior["observedBytesHash"]!=observedBytesHash
                            ||(string)prior["observedFingerprint"]!=observedFingerprint))
                        throw inlayMessage("Report layout changed after repair planning. Review again; nothing was replaced.");
                    return;
                }
                if(!planning)
                    throw inlayMessage(
                        "The report layout stored in SSRS is not this package's. Repair this version to replace it (the current layout is saved first). Nothing was overwritten."
                    );
            });
            // Phase 2: writes, each after re-reading and re-checking exactly what it changes.
            if(iInstall&&missing){
                this.CallService<Ice.Contracts.DynamicReportSvcContract>(svc => {
                    try{
                        if(svc.GetByID(target).BAQReport.Count>0)
                            throw inlayMessage("A BAQ report appeared at this report's identity. Nothing was changed.");
                    }catch(Ice.Common.RecordNotFoundException){}
                    activity("Creating BAQ report for " + component, "running", target);
                    var current = new Ice.Tablesets.DynamicReportTableset(); svc.GetNewBAQReport(ref current);
                    // GetNewBAQReport returns an empty Company. Epicor 12.2 fills it from the session on save; 12.1 saves it
                    // empty, which leaves the report and its style without a company. Set it explicitly.
                    var row = current.BAQReport[0];
                    row.Company = Session.CompanyID;
                    row.BAQRptID = target;
                    row.Description = marker;
                    row.ExportID = (string)query["installedQuery"];
                    row.ReportID = target;
                    row.ReportTitle = title;
                    row.FormTitle = title;
                    row.SSRSReportName = printProgram;
                    svc.Update(ref current);
                    checkBaq(svc.GetByID(target));
                });
            }
            if((iInstall||repairing)&&!hasDefinition&&!definitionOnly)recreateLayout();
            else if((iInstall||repairing)&&hasDefinition)callReport(reportsSvc=>{
                restrictStyle(reportsSvc,false);
                if(repairing&&layoutChanged&&!definitionOnly){
                    var current=storedAt(reportsSvc,printProgram);
                    if(current==null||hash(current)!=observedBytesHash)
                        throw inlayMessage("Report layout changed after it was checked. Review again; nothing was replaced.");
                    if(saveRecovery(current)!=recoveryFile)
                        throw inlayMessage("Report recovery snapshot identity differs from its review. Nothing was replaced.");
                    var layoutSet=reportsSvc.ExportSsrsReports(printProgram);var layouts=layoutSet.Tables["Reports"];
                    if(layouts==null||layouts.Rows.Count!=1||hash((byte[])layouts.Rows[0]["ReportBytes"])!=observedBytesHash)
                        throw inlayMessage("Report changed while saving its recovery snapshot. Nothing was replaced.");
                    activity("Preserved existing RDL; applying reviewed layout for "+component,"running",target);
                    layouts.Rows[0]["ReportBytes"]=bytes;reportsSvc.ImportCustomSsrsReports(layoutSet,printProgram);
                }
            });
            if((iInstall||repairing)&&hasDefinition&&layoutMissing&&!definitionOnly){recreateLayout();layoutMissing=false;}
            // Phase 3: verify what an install or Repair leaves.
            if((iInstall||repairing)&&!definitionOnly)callReport(reportsSvc=>{
                if(checkDefinition(reportsSvc.GetByID(target),false))
                    throw inlayMessage("The report style is not limited to this company after installation. Inspect the report.");
                activity("Verifying RDL for " + component, "running", target);
                var layout=storedAt(reportsSvc,printProgram);
                if(layout==null||!packageLayout(layout))
                    throw inlayMessage(
                        "Report RDL readback differs. Activation stopped; inspect the new report before trying a corrected package."
                    );
                observedBytesHash=hash(layout);observedFingerprint=expected;layoutChanged=false;
            });
            if(deleting){
                // Each deletion re-reads and re-checks the object it removes. The cache receipt and SSRS deletion cover only
                // the package's own layout; any other layout stays in place and is named.
                if(ownLayoutStored)callReport(reportsSvc=>{
                    var layout=storedAt(reportsSvc,printProgram);
                    if(layout==null||!packageLayout(layout)){if(layout!=null)leaveLayout(layout);return;}
                    cacheOwnership(true);
                    var again=storedAt(reportsSvc,printProgram);
                    if(again==null||!packageLayout(again)){if(again!=null)leaveLayout(again);return;}
                    try{reportsSvc.DeleteCustomReport(printProgram);}catch(Ice.Common.RecordNotFoundException){}
                });
                this.CallService<Ice.Contracts.DynamicReportSvcContract>(svc=>{
                    Ice.Tablesets.DynamicReportTableset current=null;try{current=svc.GetByID(target);}catch(Ice.Common.RecordNotFoundException){}
                    if(current!=null&&current.BAQReport.Count>0){checkBaq(current);svc.DeleteByID(target);}
                    try{
                        if(svc.GetByID(target).BAQReport.Count>0)
                            throw inlayMessage("BAQ report remains after deletion.");
                    }catch(Ice.Common.RecordNotFoundException){}
                });
                callReport(reportsSvc=>{
                    Ice.Tablesets.ReportTableset definition=null;try{definition=reportsSvc.GetByID(target);}catch(Ice.Common.RecordNotFoundException){}
                    if(definition!=null&&definition.Report.Count>0){checkDefinition(definition,false);reportsSvc.DeleteByID(target);}
                    try{
                        if(reportsSvc.GetByID(target).Report.Count>0)
                            throw inlayMessage("Report definition remains after deletion.");
                    }catch(Ice.Common.RecordNotFoundException){}
                });
                if(leftLayout!=null)activity("Left in place for "+component+": "+leftLayout,"warning",target);
            }
            activity(
                component
                    + (planning&&missing ? " - planned creation" : created ? " - created and verified" : deleting ? " - deleted" : " - verified and reused"),
                created ? "complete" : planning ? "info" : "reused",
                target
            );
            if((repairing||iInstall)&&!string.IsNullOrEmpty(recoveryFile)&&!recoveryFiles.Any(f=>(string)f==recoveryFile))recoveryFiles.Add(recoveryFile);
            bindings.Add(new JObject {
                ["kind"]="baq-report",
                ["id"]=logical,
                ["installedReport"]=target,
                ["style"]=1,
                ["company"]=Session.CompanyID,
                ["fingerprint"]=expected,
                ["marker"]=marker,
                ["queryId"]=query["installedQuery"],
                ["observedState"]=leftoverPending&&planning
                    ?"layout-leftover"
                    :missing
                    ?"missing"
                    :layoutMissing&&planning
                    ?"layout-missing"
                    :incompletePending
                    ?"incomplete"
                    :scopePending
                    ?"scope-differs"
                    :layoutChanged&&planning
                    ?"layout-differs"
                    :"present",
                ["verification"]=definitionOnly?"native-definition":"rdl",
                ["observedFingerprint"]=observedFingerprint,
                ["observedBytesHash"]=observedBytesHash,
                ["recoveryFile"]=recoveryFile,
                ["recoveryFiles"]=recoveryFiles,
                ["leftLayout"]=leftLayout??""
            });
        }
    }
    oBindings = bindings.ToString(Newtonsoft.Json.Formatting.None); oSuccess = true;
} catch (Exception ex) {
    if (!(ex is Ice.BLException)) Ice.Diagnostics.Log.WriteEntry("Inlay report installation/verification: " + ex.ToString());
    oMessage = !iInstall&&iMode!="delete"&&ex.GetType().FullName=="Ice.Core.SsrsReporting.SsrsCaller.SsrsException"
        ? "SSRS_RDL_READ_UNAVAILABLE: Epicor could not read the installed report layout. This is not a verified layout mismatch. Other component checks can continue; report changes require working SSRS."
        : isInlayMessage(ex) ? ex.Message : ex is Ice.BLException ? redact(ex.Message) :(iInstall || Session.SecurityManager) ? "Report operation: " + ex.GetType().FullName + ": " + redact(ex.Message) : "Report verification failed. Ask an administrator to inspect native diagnostics.";
}
