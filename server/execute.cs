oResponse = "";
string requestId = "", generation = "";
bool canDiagnose = false; string stage = "request";
Action closePackageContexts=null;var packageCleanup=new JArray();
Action<string> finishPackageAcquisitions=null;bool requestCompleted=false;
// Set before this request's first persistent write (FileStore, registry, jobs, task submission, app data,
// native stable entries). A failure after that may follow a committed change, so the error envelope says
// "uncertain": clients inspect instead of retrying. Acquisition journals are bookkeeping and do not count.
bool mayHaveCommitted=false;
// Set by commitEntry (stable-entries.cs) when a failed native switch reconciled to "not applied":
// its only writes were the pending transition and its removal, so the outcome is known. It counts
// only for the inline entry operations (entrySettledCounts), whose other writes are none.
bool entryCommitSettled=false,entrySettledCounts=false;
try
{
    // Depth limit 256. Loading
    // is iterative, but writing back and cloning recurse: on a 256 KiB thread (the
    // IIS worker default) a value nested 1,000 deep overflowed the stack when cloned
    // and 4,000 deep when written; 500 cloned and 3,000 wrote. A stack overflow ends
    // the worker process. Real registries are about 10 deep, even with 25 apps
    // installed, so 256 is far from any real one and about half the
    // smallest depth that overflowed. Requests and manifests are refused past it
    // while being read. The registry is read without a limit (loading cannot
    // overflow), then trimmed and measured before anything clones or writes it (see
    // loadRegistry), so an over-deep registry can still be inspected and repaired.
    const int jsonDepthLimit=256;
    Func<string,JObject> parseObject=jsonText=>{using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(jsonText))){reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;reader.MaxDepth=jsonDepthLimit;return JObject.Load(reader);}};
    // Nesting depth of a loaded value, counted as JsonTextReader counts it (objects, arrays and constructors such as
    // new Date(...), which Newtonsoft also reads), without recursion.
    Func<JToken,int> jsonDepth=depthRoot=>{
        int depthMax=0;var depthStack=new Stack<KeyValuePair<JToken,int>>();depthStack.Push(new KeyValuePair<JToken,int>(depthRoot,0));
        while(depthStack.Count>0){
            var depthItem=depthStack.Pop();
            int depthLevel=depthItem.Value
                +(depthItem.Key is JObject||depthItem.Key is JArray||depthItem.Key is JConstructor?1:0);
            if(depthLevel>depthMax)depthMax=depthLevel;
            var depthContainer=depthItem.Key as JContainer;
            if(depthContainer!=null)foreach(var depthChild in depthContainer.Children())depthStack.Push(new KeyValuePair<JToken,int>(depthChild,depthLevel));
        }
        return depthMax;
    };
    if (string.IsNullOrEmpty(iRequest)) throw new Ice.BLException("Invalid request size.");
    var request = parseObject(System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(iRequest)));
    requestId = (string)request["id"] ?? ""; generation = (string)request["generation"] ?? "";
    var operation = (string)request["operation"] ?? "";
    var payload = request["payload"] as Newtonsoft.Json.Linq.JObject ?? new Newtonsoft.Json.Linq.JObject();
    Func<byte[], string> hash = bytes => {
        using (var sha = System.Security.Cryptography.SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
    };
    Func<string, byte[]> utf8 = value => System.Text.Encoding.UTF8.GetBytes(value);
    Func<Newtonsoft.Json.Linq.JToken, string> json = value => value.ToString(Newtonsoft.Json.Formatting.None);
    var company = Session.CompanyID;
    bool admin = false;
    {
        var user = Session.User;
        if (user == null || user.UserDisabled) throw new Ice.BLException("User is unavailable.");
        admin = Session.SecurityManager;
        canDiagnose = admin;
    }
    Action requireAdmin = () => { if (!admin) throw new Ice.BLException("Security administrator access is required."); };
    // app-access.cs: declares appMenuCode and authorizeAppItems; its other local names start with "access".
    //#include app-access.cs
    // Runtime use of an installed app: one of its menu items and the folders above it (app-access.cs). Management
    // operations are for security managers (requireAdmin) and do not check items, so they work while a folder is broken.
    Action<JObject> checkApp = checkedApp => { authorizeAppItems(checkedApp); };
    // licence.cs is composed by the build from licence-verify.cs (local names start with "lic"), then
    // licence-genx.cs and licence-store.cs (local names start with "ls").
    //#include licence.cs
    // inlay-store.cs: Inlay's own records (registry, job journal and detail, registry backups) are protected rows once a
    // security manager has run storage.secure in the company; before that they are SEC000 rows as before. Its local
    // names start with "store".
    //#include inlay-store.cs
    string registryName = "Inlay.registry.v1." + hash(utf8(company)).Substring(0, 16) + ".json";
    Guid registryId = Guid.Empty;
    string registryHash = "";
    byte[] registryRawBytes = null; string registryText = null;
    var registry = new Newtonsoft.Json.Linq.JObject { ["schema"] = 1, ["company"] = company, ["apps"] = new Newtonsoft.Json.Linq.JObject() };
    Func<Guid, byte[]> readBytes = id => {
        byte[] bytes = null; string name;
        this.CallService<Ice.Contracts.FileStoreSvcContract>(svc => bytes = svc.ReadAllBytes(id, out name));
        return bytes;
    };
    string registryAmbiguous = "Multiple registry records found. Stop installation and request administrator recovery.";
    Action loadRegistry = () => {
        {
            var registryStored = storeLoad(registryName, registryAmbiguous);
            if (registryStored.Item1 != Guid.Empty) {
                registryId = registryStored.Item1;
                var bytes = registryStored.Item2;
                if (bytes == null) throw new Ice.BLException("Registry data is unavailable.");
                registryHash = hash(bytes);
                registryRawBytes = bytes;
                registryText = System.Text.Encoding.UTF8.GetString(bytes);
                // Read without a depth limit: loading is iterative. Nothing clones or writes it before the depth check below.
                using (var registryReader = new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(registryText))) {
                    registryReader.DateParseHandling = Newtonsoft.Json.DateParseHandling.None;
                    registryReader.MaxDepth = null;
                    registry = JObject.Load(registryReader);
                }
                if ((int?)registry["schema"] != 1
                    || (string)registry["company"] != company
                    || !(registry["apps"] is Newtonsoft.Json.Linq.JObject))
                    throw new Ice.BLException("Registry identity mismatch.");
            }
        }
    };
    loadRegistry();
    var apps = (Newtonsoft.Json.Linq.JObject)registry["apps"];
    // Stable entry receipts keep one level of inverse (stable-entries.cs). Trim
    // any deeper chain found in the stored registry; the next registry save persists it, and
    // registryHash still names the stored bytes, so stale-page checks hold.
    foreach (var storedApp in apps.Properties().Select(p => p.Value).OfType<Newtonsoft.Json.Linq.JObject>())
        foreach (var storedEntry in ((storedApp["entries"] as Newtonsoft.Json.Linq.JObject)?.Properties()
            ?? Enumerable.Empty<Newtonsoft.Json.Linq.JProperty>()).Select(p => p.Value).OfType<Newtonsoft.Json.Linq.JObject>())
            ((storedEntry["inverse"] as Newtonsoft.Json.Linq.JObject)?["restoreReceipt"] as Newtonsoft.Json.Linq.JObject)?.Remove("inverse");
    // A registry still deeper than the limit after that trim stops every operation except the two that look at and
    // repair it (registry.depth.inspect and registry.depth.repair, administrators only), so nothing can overflow while
    // cloning or writing it, and an administrator has a way out short of restoring files by hand.
    // The depth is measured on the loaded tree, after the trim, never on the stored text:
    // Newtonsoft accepts comments and single-quoted strings, which can hide brackets from any text scan, and the tree
    // is what later code clones and writes. The walk is iterative, linear in the tree's size, and measured at 0.7 ms
    // for a 950 KB registry; the whole-registry load it follows already
    // costs more. The file's size is the bound, written only by Inlay or a direct FileStore writer.
    int registryDepth = jsonDepth(registry);
    if (registryDepth > jsonDepthLimit && operation != "registry.depth.inspect" && operation != "registry.depth.repair") {
        var deepRegistry = new Ice.BLException("Inlay's application registry for this company is nested "
            + registryDepth + " levels deep, past the " + jsonDepthLimit
            + " it can safely use, so nothing was done. An administrator can repair it: Applications offers Repair registry when this happens.");
        deepRegistry.Data["Inlay.Code"] = "REGISTRY_TOO_DEEP"; throw deepRegistry;
    }
    Func<byte[], string, Guid> store = (bytes, name) => {
        Guid id = Guid.Empty;
        mayHaveCommitted = true;
        this.CallService<Ice.Contracts.FileStoreSvcContract>(svc => id = svc.Create(bytes: bytes, companyID: company, fileName: name, foreignSysRowID: Guid.Empty, relatedToSchemaName: "", relatedToTable: "", secCode: "SEC000", tenantID: Session.TenantID));
        if (id == Guid.Empty || hash(readBytes(id)) != hash(bytes))
            throw new Ice.BLException("FileStore readback failed; outcome may be unknown. Do not retry automatically.");
        return id;
    };
    bool registryWriteStarted = false;
    // Last change: each app's registry entry keeps its newest change as
    // lastChange {kind, revision, status, at, jobId}, which the catalog returns, so
    // Applications need not read the job journal. When an operation sets
    // registryChange, saveRegistry stamps that app in the write it already makes.
    // Inline operations set it below; a job sets it once when it finishes
    // (recordJobChange), because only then is its outcome known.
    Func<JObject> registryChange = null;
    Action saveRegistry = () => {
        // FileStore has no CAS. This deliberately supports one installer at a time.
        // The supplied hash detects stale pages, not simultaneous distributed writes.
        var expected = (string)payload["expectedHash"] ?? "";
        if (expected != registryHash) throw new Ice.BLException("The registry changed. Refresh before making another change.");
        if (registryId != Guid.Empty) {
            var registryCurrent = storeLoad(registryName, registryAmbiguous);
            if (registryCurrent.Item1 != registryId || hash(registryCurrent.Item2 ?? new byte[0]) != registryHash)
                throw new Ice.BLException("The registry changed during this operation. Refresh and inspect before retrying.");
        }
        var change = registryChange?.Invoke();
        if (change != null && ((JObject)registry["apps"])[(string)change["appId"] ?? ""] is JObject changedApp) {
            changedApp["lastChange"] = new JObject {
                ["kind"] = change["kind"], ["revision"] = change["revision"], ["status"] = change["status"],
                ["at"] = DateTime.UtcNow.ToString("o"), ["jobId"] = change["jobId"]
            };
        }
        // Nothing is stored that Inlay could not read back safely: a package nested just under the limit passes its own
        // read but sits four levels deeper once stored, so the whole registry is measured before the write.
        int savedDepth = jsonDepth(registry);
        if (savedDepth > jsonDepthLimit) {
            var deepSave = new Ice.BLException("This change would nest Inlay's application registry " + savedDepth
                + " levels deep, past the " + jsonDepthLimit + " it can safely read. Nothing was saved.");
            deepSave.Data["Inlay.Code"] = "REGISTRY_TOO_DEEP";
            throw deepSave;
        }
        var bytes = utf8(json(registry));
        mayHaveCommitted = true; registryWriteStarted = true;
        // storeSave reads the saved bytes back and refuses when they differ.
        registryId = storeSave(registryName, bytes, registryId);
        registryHash = hash(bytes);
    };
    // registry.depth.repair's work (administrators; the operation checks that). Needs the hash of the registry the
    // administrator inspected (payload expectedHash). It first stores the registry's exact bytes as a backup file
    // (Inlay.registry.v1.<company>.depth-backup.<UTC time>.json), then replaces every object or array nested past the
    // limit with the text "inlay:trimmed-depth", and saves. Real registries are 10 deep, so only content nested
    // absurdly deep is cut; an app whose stored metadata was cut must be reinstalled from a flatter package (its stored
    // metadata no longer matches its package). The backup keeps everything; restoring it is a manual step.
    Func<JObject> repairRegistryDepth = () => {
        if ((string)payload["expectedHash"] != registryHash) throw new Ice.BLException("The registry changed. Inspect it again before repairing.");
        if (registryDepth <= jsonDepthLimit)
            return new JObject {
                ["status"] = "unchanged", ["depth"] = registryDepth, ["limit"] = jsonDepthLimit, ["hash"] = registryHash
            };
        var fixApps = new JArray(apps.Properties().Where(fixApp => jsonDepth(fixApp.Value) + 2 > jsonDepthLimit).Select(fixApp => fixApp.Name).ToArray());
        string fixBackup = registryName.Substring(0, registryName.Length - ".json".Length) + ".depth-backup."
            + DateTime.UtcNow.ToString("yyyyMMddHHmmss", System.Globalization.CultureInfo.InvariantCulture) + ".json";
        mayHaveCommitted = true;
        storeSave(fixBackup, registryRawBytes, Guid.Empty);
        var fixCut = new List<JToken>(); var fixWalk = new Stack<KeyValuePair<JToken, int>>(); fixWalk.Push(new KeyValuePair<JToken, int>(registry, 0));
        while (fixWalk.Count > 0) {
            var fixNode = fixWalk.Pop();
            bool fixBox = fixNode.Key is JObject || fixNode.Key is JArray || fixNode.Key is JConstructor;
            int fixLevel = fixNode.Value + (fixBox ? 1 : 0);
            if (fixBox && fixLevel > jsonDepthLimit) { fixCut.Add(fixNode.Key); continue; }
            var fixContainer = fixNode.Key as JContainer;
            if (fixContainer != null) foreach (var fixChild in fixContainer.Children()) fixWalk.Push(new KeyValuePair<JToken, int>(fixChild, fixLevel));
        }
        foreach (var fixToken in fixCut) fixToken.Replace(new JValue("inlay:trimmed-depth"));
        saveRegistry();
        registryDepth = jsonDepth(registry);
        return new JObject {
            ["status"] = "repaired", ["backup"] = fixBackup, ["replaced"] = fixCut.Count, ["apps"] = fixApps,
            ["depth"] = registryDepth, ["limit"] = jsonDepthLimit, ["hash"] = registryHash
        };
    };
    var appId = (string)payload["appId"] ?? "";
    var revision = (string)payload["revision"] ?? "";
    // Inline operations that change an app's registry entry. Installing (inline
    // bytes) records the stored revision; the others record the active one.
    // backend.recover and job.recover set their own (below).
    // Only an operation's final save records "done"; its earlier saves record
    // "incomplete", so one that fails part way never shows a success. Inline
    // install saves once. An entry change is final once its pending transition
    // is cleared (stable-entries.cs commitEntry). Disable marks its last save.
    // menu.apply (Applications > Menu) records kind "menu" and, like an entry change, is
    // final once its pending transition is cleared.
    // entry.reconcile records the outcome it found: done when the switch had applied,
    // failed when it had not (kind menu when the switch was a menu change).
    string inlineChangeKind = operation == "install" || operation == "disable" ? operation : operation == "entry.apply" || operation == "entry.rollback" ? "entry" : operation == "menu.apply" ? "menu" : operation == "entry.reconcile" ? "reconcile" : null;
    bool inlineFinal = operation == "install";
    entrySettledCounts = operation == "menu.apply" || operation == "entry.apply" || operation == "entry.rollback";
    // Set by commitEntry (stable-entries.cs) when the native switch fails; its
    // reconciliation save then records the change as failed, not done.
    bool entryCommitRefused = false;
    // Set by reconcileEntry (stable-entries.cs) before its save: {status, menu}.
    JObject entryReconciled = null;
    if (inlineChangeKind == "reconcile")
        registryChange = () => new JObject {
            ["appId"] = appId,
            ["kind"] = (bool?)entryReconciled?["menu"] == true ? "menu" : "entry",
            ["revision"] = (string)apps[appId]?["active"] ?? "",
            ["status"] = (string)entryReconciled?["status"] == "applied" ? "done" : "failed",
            ["jobId"] = null
        };
    else if (inlineChangeKind != null) registryChange = () => {
        bool complete = inlineFinal || (inlineChangeKind == "entry" || inlineChangeKind == "menu") && apps[appId]?["entryTransition"] == null;
        return new JObject {
            ["appId"] = appId,
            ["kind"] = inlineChangeKind,
            ["revision"] = inlineChangeKind == "install" ? revision : (string)apps[appId]?["active"] ?? "",
            ["status"] = entryCommitRefused ? "failed" : complete ? "done" : "incomplete",
            ["jobId"] = null
        };
    };
    // A job's outcome is known only after its last registry write, so recording it
    // costs one more registry write per job (a hash read, the write, its readback).
    // The stored registry is reloaded first: a failed job may hold unsaved partial
    // changes in memory, and those must never be written. Nothing is recorded for
    // an app that is not in the stored registry (deleted, or never registered).
    Action<string, string, string> recordJobChange = (kind, status, jobId) => {
        string owner = appId ?? "", changedRevision = revision ?? "";
        registry = new JObject { ["schema"] = 1, ["company"] = company, ["apps"] = new JObject() }; registryId = Guid.Empty; registryHash = "";
        loadRegistry(); apps = (JObject)registry["apps"];
        if (!(apps[owner] is JObject)) return;
        payload["expectedHash"] = registryHash;
        var previous = registryChange;
        registryChange = () => new JObject { ["appId"] = owner, ["kind"] = kind, ["revision"] = changedRevision, ["status"] = status, ["jobId"] = jobId };
        try { saveRegistry(); } finally { registryChange = previous; }
    };
    Action validateIdentity = () => {
        if (!System.Text.RegularExpressions.Regex.IsMatch(appId, "^[a-z0-9][a-z0-9.-]*\\z")
            || appId.StartsWith("inlay.")
            || !System.Text.RegularExpressions.Regex.IsMatch(revision, "^[A-Za-z0-9][A-Za-z0-9._-]*\\z"))
            throw new Ice.BLException("Invalid application/version identity.");
    };
    // Ferry owns file transport. Inlay owns package validation and installation.
    var transferCleanupWarnings = new Newtonsoft.Json.Linq.JArray();
    // Activation jobs run on the task agent (no web request waits on library imports); their state lives in FileStore.
    string jobsName = "Inlay.jobs.v1." + hash(utf8(company)).Substring(0, 16) + ".json";
    // The shared journal holds job summaries. Each job's growing detail (activity
    // and package acquisition receipts) lives in its own FileStore file, so a
    // progress write costs this job, not the whole history. Detail arrays found
    // on a loaded job are not yet in its detail file (new events, or detail
    // stored inline in the journal); saveJobs moves them
    // there, appending by event id and replacing receipts by requestId.
    // server/job-progress.cs writes the same detail file; keep the names identical.
    string jobDetailPrefix = "Inlay.jobdetail.v1." + hash(utf8(company)).Substring(0, 16) + ".";
    string[] jobDetailFields = { "activity", "packageAcquisitions" };
    Func<string, Tuple<Guid, JObject>> loadJobDetail = jobId => {
        if (!System.Text.RegularExpressions.Regex.IsMatch(jobId ?? "", "^[a-f0-9]{32}\\z")) throw new Ice.BLException("Invalid job identity.");
        string name = jobDetailPrefix + jobId + ".json"; Guid id = Guid.Empty; JObject detail = null;
        var storedDetail = storeLoad(name, "Multiple job detail records found. Inspect before continuing.");
        if (storedDetail.Item1 != Guid.Empty) { id = storedDetail.Item1; detail = parseObject(System.Text.Encoding.UTF8.GetString(storedDetail.Item2 ?? new byte[0])); }
        if (detail != null && ((int?)detail["schema"] != 1 || (string)detail["jobId"] != jobId)) throw new Ice.BLException("Job detail identity differs.");
        detail = detail ?? new JObject { ["schema"] = 1, ["jobId"] = jobId };
        foreach (var field in jobDetailFields) if (!(detail[field] is JArray)) detail[field] = new JArray();
        return Tuple.Create(id, detail);
    };
    // Merge a job's not-yet-stored detail into its stored detail: events append by
    // id (stored order first), receipts replace by requestId.
    Action<JObject, JObject> mergeJobDetail = (detail, job) => {
        var events = (JArray)detail["activity"];
        int position = 0;
        foreach (var e in (job["activity"] as JArray ?? new JArray()).OfType<JObject>()) {
            var copy = (JObject)e.DeepClone();
            // An event written before ids existed gets a stable id from its job,
            // position and content, so a repeated migration matches it and two
            // distinct id-less events are never merged into one.
            if (String.IsNullOrEmpty((string)copy["id"]))
                copy["id"] = "legacy-" + hash(utf8((string)job["id"] + "\n" + position + "\n" + json(e))).Substring(0, 32);
            position++;
            if (!events.OfType<JObject>().Any(x => (string)x["id"] == (string)copy["id"])) events.Add(copy);
        }
        var receipts = (JArray)detail["packageAcquisitions"];
        foreach (var r in (job["packageAcquisitions"] as JArray ?? new JArray()).OfType<JObject>()) {
            var prior = receipts.OfType<JObject>().SingleOrDefault(x => (string)x["requestId"] == (string)r["requestId"]);
            if (prior == null) receipts.Add(r.DeepClone()); else prior.Replace(r.DeepClone());
        }
    };
    Action<JObject> flushJobDetail = job => {
        if (!jobDetailFields.Any(field => job[field] is JArray)) return;
        string jobId = (string)job["id"]; var stored = loadJobDetail(jobId); var detail = stored.Item2;
        mergeJobDetail(detail, job);
        var bytes = utf8(json(detail));
        mayHaveCommitted = true;
        storeSave(jobDetailPrefix + jobId + ".json", bytes, stored.Item1);
        foreach (var field in jobDetailFields) job.Remove(field);
        job["detail"] = "file";
        // recordActivity's duplicate check reads this once the events live in the detail file.
        var lastEvent = ((JArray)detail["activity"]).LastOrDefault();
        if (lastEvent != null) job["lastActivity"] = lastEvent["text"];
    };
    // A read-only view of one job with its detail, from both places it can be.
    Func<JObject, JObject> withJobDetail = job => {
        if (job == null) return null;
        var view = (JObject)job.DeepClone(); var detail = loadJobDetail((string)job["id"]).Item2;
        mergeJobDetail(detail, job);
        view["activity"] = detail["activity"]; view["packageAcquisitions"] = detail["packageAcquisitions"]; return view;
    };
    // The unpaged job list: one unreadable detail file flags its job and never hides the others.
    Func<JObject, JObject> listedJobWithDetail = item => {
        JObject view;
        try { view = withJobDetail(item); }
        catch (Exception detailFailure) {
            view = (JObject)item.DeepClone();
            view["detailUnavailable"] =
                detailFailure is Ice.BLException ? detailFailure.Message : "Job detail could not be read.";
        }
        view.Remove("payload"); return view;
    };
    Func<Tuple<Guid, Newtonsoft.Json.Linq.JObject>> loadJobs = () => {
        Guid id = Guid.Empty; var doc = new Newtonsoft.Json.Linq.JObject { ["jobs"] = new Newtonsoft.Json.Linq.JArray() };
        var storedJobs = storeLoad(jobsName, "Multiple job journals found. Inspect before continuing.");
        if (storedJobs.Item1 != Guid.Empty) { id = storedJobs.Item1; doc = parseObject(System.Text.Encoding.UTF8.GetString(storedJobs.Item2 ?? new byte[0])); }
        return Tuple.Create(id, doc);
    };
    // Job progress (percent, step and its activity line) is buffered here and
    // written with the next journal write, or after progressWriteIntervalMs.
    // That default matches the Applications poll (web/job-watcher.mjs
    // DEFAULT_WATCHER_DELAY_MS, 2 s): writing progress more often than it is read
    // only costs journal writes. Receipts and outcomes are never buffered; every
    // journal write carries the buffered progress, so order is kept. A Task Agent
    // process that dies loses at most that interval of progress lines.
    double progressWriteIntervalMs = 2000; DateTime progressWrittenAt = DateTime.MinValue;
    string pendingProgressJob = null; JObject pendingProgress = null;
    Action<Guid, Newtonsoft.Json.Linq.JObject> saveJobs = (id, doc) => {
        if (pendingProgress != null) {
            var target = (doc["jobs"] as JArray ?? new JArray()).OfType<JObject>().FirstOrDefault(j => (string)j["id"] == pendingProgressJob);
            if (target != null) {
                // A terminal journal state set by the caller wins over buffered progress.
                if ((string)target["status"] == "running") {
                    target["percent"] = pendingProgress["percent"];
                    // A library may have written a newer step straight into the summary
                    // (server/job-progress.cs); never move step or stepAt backwards.
                    var storedStepAt = ((DateTime?)target["stepAt"])?.ToUniversalTime();
                    var bufferedStepAt = ((DateTime?)pendingProgress["stepAt"])?.ToUniversalTime();
                    if (pendingProgress["step"] != null && (storedStepAt == null || bufferedStepAt > storedStepAt)) {
                        target["step"] = pendingProgress["step"];
                        target["stepAt"] = pendingProgress["stepAt"];
                    }
                }
                // Buffered lines join this save's lines in time order (stable for equal times).
                var unsaved = (target["activity"] as JArray ?? new JArray()).Concat((JArray)pendingProgress["events"]).Select(e => e.DeepClone()).ToList();
                target["activity"] = new JArray(unsaved.Select((e, n) => new { e, n })
                    .OrderBy(x => ((DateTime?)x.e["at"])?.ToUniversalTime() ?? DateTime.MinValue)
                    .ThenBy(x => x.n)
                    .Select(x => x.e));
            }
            pendingProgress = null;
        }
        // Detail first: the summary never claims detail that is not stored.
        foreach (var pending in (doc["jobs"] as JArray ?? new JArray()).OfType<JObject>().ToList()) flushJobDetail(pending);
        var bytes = utf8(json(doc));
        mayHaveCommitted = true;
        storeSave(jobsName, bytes, id);
        progressWrittenAt = DateTime.UtcNow;
    };
    Func<Tuple<Guid,JObject>,string,JObject> findJob=(jobs,jobId)=>{
        if(!(jobs.Item2["jobs"] is JArray))throw new Ice.BLException("Invalid job journal.");
        var matches=((JArray)jobs.Item2["jobs"]).OfType<JObject>().Where(j=>(string)j["id"]==jobId).ToList();
        if(matches.Count>1)throw new Ice.BLException("Job journal identity is ambiguous.");
        var job=matches.FirstOrDefault();
        if(job!=null&&!new[]{"queued","running","done","failed","interrupted"}.Contains((string)job["status"]))
            throw new Ice.BLException("Invalid job journal status.");
        return job;
    };
    Action requireNoUnfinished=()=>{if(((JArray)loadJobs().Item2["jobs"]).Any(j=>new[]{"queued","running"}.Contains((string)j["status"])))throw new Ice.BLException("Another Inlay operation is unfinished. Inspect its native execution before changing applications.");};
    Action<Newtonsoft.Json.Linq.JObject, string, string> recordActivity = (j, text, state) => {
        if (!(j["activity"] is Newtonsoft.Json.Linq.JArray)) j["activity"] = new Newtonsoft.Json.Linq.JArray();
        var events = (Newtonsoft.Json.Linq.JArray)j["activity"];
        if (state == "info" && (string)(events.LastOrDefault()?["text"] ?? j["lastActivity"]) == text) return;
        events.Add(new Newtonsoft.Json.Linq.JObject { ["id"] = Guid.NewGuid().ToString("N"), ["at"] = DateTime.UtcNow, ["text"] = text, ["state"] = state });
    };
    // native-job-observation.cs: declares nativeIssue and classifyNativeJob; no shared prefix.
    //#include native-job-observation.cs
    Func<JObject,JObject> nativeJobState=job=>{
        try{
            string marker=(string)job["nativeMarker"];
            if(!System.Text.RegularExpressions.Regex.IsMatch(marker??"","^InlayJob:[a-f0-9]{32}\\z"))return classifyNativeJob(job,null);
            JObject history=null;
            this.CallService<Ice.Contracts.SysTaskSvcContract>(svc=>{
                bool more;var rows=svc.GetRows("TaskNote = '"+marker+"' AND Company = '"+company.Replace("'","''")+"'","",0,0,out more);
                history=new JObject{["more"]=more,["tasks"]=JArray.FromObject(rows.SysTask),["parameters"]=JArray.FromObject(rows.SysTaskParam)};
            });
            return classifyNativeJob(job,history);
        }catch(Exception ex){
            Ice.Diagnostics.Log.WriteEntry("Inlay native job observation: "+ex);
            return nativeIssue(
                ex is UnauthorizedAccessException||ex is System.Security.SecurityException?"HISTORY_DENIED":"INSPECTION_UNAVAILABLE",
                "Native execution could not be inspected. The recorded operation state is retained."
            );
        }
    };
    Func<string,JObject> jobRecoveryPlan=id=>{
        var job=findJob(loadJobs(),id);if(job==null)throw new Ice.BLException("No such job.");
        var state=nativeJobState(job);var app=apps[(string)job["appId"]] as JObject;
        var plan=new JObject{
            ["jobId"]=id,
            ["kind"]=job["kind"],
            ["appId"]=job["appId"],
            ["revision"]=job["revision"],
            ["journalStatus"]=job["status"],
            ["step"]=job["step"],
            ["native"]=state,
            ["registryHash"]=registryHash,
            ["jobHash"]=hash(utf8(json(job))),
            ["activeRevision"]=app?["active"],
            ["appEnabled"]=app?["enabled"],
            ["canReconcile"]=(bool?)state["canReconcile"]==true&&new[]{"queued","running"}.Contains((string)job["status"])
        };
        var confirmation=(JObject)plan.DeepClone();
        ((JObject)confirmation["native"]).Remove("observedAt");
        plan["planHash"]=hash(utf8(json(confirmation)));
        return plan;
    };
    // installation-settings.cs: local names start with "installation" (plus readInstallationSettings and similar).
    //#include installation-settings.cs
    // Queue work on the Epicor task agent (schedule 0 = run once, now). The browser only watches the job; nothing waits on it.
    Func<string, Newtonsoft.Json.Linq.JObject, string> queueJob = (kind, jobPayload) => {
        var jobs = loadJobs(); string jobId = Guid.NewGuid().ToString("N");
        requireNoUnfinished();
        // Reject a missing/ambiguous receiving agent before retaining a job.
        string selectedAgent=requireInstallationAgent();
        var runRequest = Convert.ToBase64String(utf8(json(new Newtonsoft.Json.Linq.JObject {
            ["id"] = "job-" + jobId,
            ["generation"] = "",
            ["operation"] = kind + ".run",
            ["payload"] = new Newtonsoft.Json.Linq.JObject { ["jobId"] = jobId }
        })));
        var nativeParameters=new JObject{["iRequest"]=runRequest};string nativeMarker="InlayJob:"+jobId;
        this.CallService<Ice.Contracts.ScheduledFunctionSvcContract>(svc => {
            var ds = svc.GetNewParameters(); var p = ds.ScheduledFunctionParam[0];
            p.LibraryId = "Inlay"; p.FunctionId = "Execute"; p.ParameterValues = json(nativeParameters);p.TaskNote=nativeMarker;
            p.RecurringTask = false; p.AgentID = selectedAgent; p.AgentSchedNum = 0;
            ((JArray)jobs.Item2["jobs"]).Insert(0,new JObject{["id"]=jobId,["kind"]=kind,["appId"]=appId,["revision"]=revision,["status"]="queued",["by"]=Session.UserID,["at"]=DateTime.UtcNow,
                ["percent"]=0,
                    ["step"]="Preparing task submission",
                    ["payload"]=jobPayload,
                    ["message"]="",
                    ["nativeMarker"]=nativeMarker,
                    ["nativeParametersHash"]=hash(utf8(json(nativeParameters))),
                    ["agentId"]=selectedAgent,
                    ["submission"]=new JObject{["state"]="prepared"}});
            bool submitted=false;
            try{
                saveJobs(jobs.Item1,jobs.Item2);
                // Recheck the selected agent after preparation, before dispatch.
                if(!readInstallationAgents().Any(a=>(string)a==selectedAgent))
                    throw new Ice.BLException("The selected Task Agent disappeared before submission.");
                var ready=loadJobs();
                var pending=findJob(ready,jobId);
                pending["submission"]=new JObject{["state"]="submitting",["at"]=DateTime.UtcNow};
                pending["step"]="Waiting for the task agent";
                recordActivity(pending,"Submitting to Task Agent "+selectedAgent,"info");
                saveJobs(ready.Item1,ready.Item2);
                submitted=true;
                svc.SubmitToAgent(ds,selectedAgent,0,0,"Ice.UIProc.ScheduledFunction");
            }catch(Exception ex){
                // A thrown SubmitToAgent can follow a committed native task.
                // Only this invocation's proven absence of dispatch closes a job.
                try{if(!submitted){var failed=loadJobs();var pending=findJob(failed,jobId);if(pending!=null&&(string)pending["status"]=="queued"){
                    pending["submission"]=new JObject{["state"]=submitted?"unknown":"not-submitted",["at"]=DateTime.UtcNow,["error"]=ex.Message};
                    pending["message"]=submitted
                        ?"Task submission outcome is unknown. Inspect this same job; do not submit it again."
                        :"Task was not submitted: "+ex.Message;
                    pending["step"]=submitted?"Submission requires inspection":"Not submitted";
                    if(!submitted){pending["status"]="failed";pending["finishedAt"]=DateTime.UtcNow;}
                    recordActivity(pending,(string)pending["message"],submitted?"warning":"failed");saveJobs(failed.Item1,failed.Item2);
                }}}catch(Exception recording){Ice.Diagnostics.Log.WriteEntry("Inlay submission journal "+jobId+": "+recording);}
                var failure=new Ice.BLException((submitted?"Task submission could not be confirmed":"Task was not submitted")
                    +". Job "+jobId+": "+ex.Message);
                failure.Data["Inlay.Code"]=submitted?"JOB_SUBMISSION_UNCERTAIN":"JOB_NOT_SUBMITTED";
                throw failure;
            }
            // The worker can already be writing its journal. The submitting
            // request must never overwrite that newer state after dispatch.
        });
        return jobId;
    };
    Action rollbackBackends=null;
    // Anything compensation could not finish without failing (for example a
    // schedule that could not be enabled again) is added to the job message.
    string rollbackNote="";
    // Finished-job retention (installation setting jobRetentionDays; default 90; 0 keeps all).
    // A job is removed only when it is done or failed, finished before the cutoff, has no cleanup pending, and
    // the registry does not name it (last change, recovery or maintenance records). Queued, running and
    // interrupted jobs are never removed. The journal entry goes first; a detail file left by a failed
    // removal is unreferenced and harmless. Runs after a job's terminal save and never changes its outcome.
    // Every local below starts with "pj" so it cannot shadow a name in Execute (CS0136 on the EF6 compilers).
    Action pruneFinishedJobs = () => {
        int pjKeepDays = installationJobRetentionDays(readInstallationSettings()["settings"] as JObject);
        if (pjKeepDays <= 0) return;
        DateTime pjCutoff = DateTime.UtcNow.AddDays(-pjKeepDays);
        var pjJobs = loadJobs(); var pjList = pjJobs.Item2["jobs"] as JArray; if (pjList == null) return;
        string pjRegistryText = json(registry);
        var pjExpired = pjList.OfType<JObject>().Where(pjJob =>
            new[] { "done", "failed" }.Contains((string)pjJob["status"]) && (bool?)pjJob["cleanupPending"] != true
            && ((DateTime?)pjJob["finishedAt"])?.ToUniversalTime() < pjCutoff
                && !String.IsNullOrEmpty((string)pjJob["id"])
                && !pjRegistryText.Contains((string)pjJob["id"])).ToList();
        if (pjExpired.Count == 0) return;
        foreach (var pjGone in pjExpired) pjGone.Remove();
        saveJobs(pjJobs.Item1, pjJobs.Item2);
        foreach (var pjGone in pjExpired) {
            string pjDetailName = jobDetailPrefix + (string)pjGone["id"] + ".json";
            try { storeRemove(pjDetailName); }
            catch (Exception pjFailure) { Ice.Diagnostics.Log.WriteEntry("Inlay finished-job detail not removed: " + pjFailure.Message); }
        }
    };
    // Run a queued job on the task agent: its body gets step(percent, text), saved as it goes; the outcome is recorded either way.
    Func<string, string, Func<Newtonsoft.Json.Linq.JObject, Action<int, string>, Newtonsoft.Json.Linq.JToken>, Newtonsoft.Json.Linq.JObject> runJob =
        (jobId, expectedKind, body) => {
        Newtonsoft.Json.Linq.JToken outcome = null; string status = "done", message = "";
        var jobs = loadJobs(); var job = findJob(jobs, jobId);
        if (job == null || (string)job["status"] != "queued") throw new Ice.BLException("That job is missing or already handled.");
        if ((string)job["kind"] != expectedKind) throw new Ice.BLException("Queued job kind does not match the requested operation.");
        appId = (string)job["appId"] ?? ""; revision = (string)job["revision"] ?? "";
        job["previousActive"] = (string)apps[appId]?["active"] ?? ""; job["previousEnabled"] = (bool?)apps[appId]?["enabled"] ?? false;
        recordActivity(job, "Task agent started", "info");
        if(job["submission"] is JObject)job["submission"]["state"]="observed";
        job["status"] = "running";
        job["startedAt"] = DateTime.UtcNow;
        job["step"] = "Starting";
        job["stepAt"] = DateTime.UtcNow;
        saveJobs(jobs.Item1, jobs.Item2);
        var clock = System.Diagnostics.Stopwatch.StartNew();
        // Progress is buffered (see progressWriteIntervalMs) and written by the next journal write.
        string lastStep = (string)job["step"];
        Action flushProgress = () => { if (pendingProgress == null) return; var js = loadJobs(); saveJobs(js.Item1, js.Item2); };
        Action<int, string> step = (percent, text) => {
            var now = DateTime.UtcNow;
            if (pendingProgress == null) pendingProgress = new JObject { ["events"] = new JArray() };
            pendingProgressJob = jobId; pendingProgress["percent"] = percent;
            if (lastStep != text) {
                ((JArray)pendingProgress["events"]).Add(new JObject {
                    ["id"] = Guid.NewGuid().ToString("N"), ["at"] = now, ["text"] = text, ["state"] = "info"
                });
                pendingProgress["step"] = text;
                pendingProgress["stepAt"] = now;
                lastStep = text;
            }
            if ((now - progressWrittenAt).TotalMilliseconds >= progressWriteIntervalMs) flushProgress();
        };
        try { outcome = body(job, step); }
        catch (Exception ex) {
            status = "failed";
            message = ex is Ice.BLException ? ex.Message : "Failed: " + ex.GetBaseException().Message;
            if(rollbackBackends!=null){
                try{
                    rollbackBackends();
                    message+=
                        " Backend compensation completed. Failed first-install components may be retained for owned cleanup; inspect this version before retrying."
                        +rollbackNote;
                }catch(Exception recovery){
                    message+=" Backend recovery requires inspection: "+recovery.Message;
                }
            }
        }
        rollbackBackends=null;rollbackNote="";
        if (status == "failed") {
            try {
                flushProgress();
            } catch (Exception progressFailure) {
                Ice.Diagnostics.Log.WriteEntry("Inlay job progress not recorded: " + progressFailure.Message);
            }
        }
        string failedStep = status == "failed" ? (string)findJob(loadJobs(), jobId)?["step"] : "";
        // Terminal publication follows cleanup, so polling cannot admit another
        // operation while this task is still updating acquisition receipts.
        if (closePackageContexts != null) {
            step(99, "Closing verified package acquisitions");
            try { closePackageContexts(); }
            catch (Exception ex) { packageCleanup.Add(new JObject { ["cleanupPending"] = true, ["cleanupError"] = ex.Message }); }
            closePackageContexts = null;
        }
        if (packageCleanup.Count > 0 && outcome is JObject completedOutcome) {
            completedOutcome["cleanupPending"] = true;
            completedOutcome["cleanupReceipts"] = packageCleanup.DeepClone();
        }
        // Last change, before the terminal journal write, so a page that sees the job
        // finish and refreshes finds it. A failure here never changes the job outcome.
        // An install that found the identical version already stored changed nothing,
        // so it records nothing and the registry hash stays as it was.
        bool changedNothing = status == "done" && (string)(outcome as JObject)?["status"] == "unchanged";
        if (!changedNothing) try { recordJobChange(expectedKind, status, jobId); } catch (Exception ex) { Ice.Diagnostics.Log.WriteEntry("Inlay last change not recorded for job " + jobId + ": " + ex.Message); }
        // The final save below carries any buffered progress lines; its terminal step wins.
        var fin = loadJobs(); var f = findJob(fin, jobId);
        f["status"] = status; f["message"] = message; f["result"] = outcome; f["finishedAt"] = DateTime.UtcNow; f["ms"] = clock.ElapsedMilliseconds;
        f["failedStep"] = failedStep;
        if (packageCleanup.Count > 0) { f["cleanupPending"] = true; f["cleanupReceipts"] = packageCleanup.DeepClone(); }
        recordActivity(f, status == "done" ? "Server operation completed" : message, status == "done" ? "done" : "failed");
        if (status == "done") { f["percent"] = 100; f["step"] = "Done"; }
        saveJobs(fin.Item1, fin.Item2);
        try {
            pruneFinishedJobs();
        } catch (Exception pjPruneFailure) {
            Ice.Diagnostics.Log.WriteEntry("Inlay finished-job retention not applied: " + pjPruneFailure.Message);
        }
        return f;
    };
__PACKAGE_CONTEXT_SCOPE__
    // resource-lifecycle.cs: package and resource helpers (packageKind, selectResource...); no shared prefix.
    //#include resource-lifecycle.cs
    // package-startup-index.cs: declares buildStartupIndex and readStartupIndex.
    //#include package-startup-index.cs
    // loading-brand.cs: local names start with "brand" (plus checkLoadingBrand).
    //#include loading-brand.cs
    // Validate, store and register a package version (the install job's work; tiny {bytes} installs run it inline).
    // inlay.tiles (docs/HOME-TILES.md): what is wrong with a tile's refresh or with one tile declaration, or null.
    // src/tile-contract.mjs checks the same rules and more when a package is built. Fields this Inlay does not know are
    // ignored. A browser timer holds at most 2147483647 ms, so an interval is at most 2147483 seconds.
    Func<JToken,string> tileRefreshProblem = tileRefresh => {
        string tileMode = tileRefresh is JObject && tileRefresh["mode"]?.Type == JTokenType.String ? (string)tileRefresh["mode"] : null; long tileSeconds;
        if (tileMode == "load" || tileMode == "manual") return null;
        return tileMode == "interval" && tileRefresh["seconds"]?.Type == JTokenType.Integer
            && Int64.TryParse((string)tileRefresh["seconds"], out tileSeconds) && tileSeconds >= 1 && tileSeconds <= 2147483
            ? null : "A tile refreshes on load, manually, or at an interval of 1 to 2147483 seconds.";
    };
    Func<JToken,string> tileProblem = tileInput => {
        var tile = tileInput as JObject;
        Func<JToken,string,bool> tileMatches = (tileValue, tilePattern) => tileValue?.Type == JTokenType.String
            && System.Text.RegularExpressions.Regex.IsMatch((string)tileValue, tilePattern);
        if (tile == null || !tileMatches(tile["id"], "^[A-Za-z][A-Za-z0-9_-]*\\z")) return "Each tile needs an id.";
        string tileName = "Tile " + (string)tile["id"] + ": ";
        if (tile["title"]?.Type != JTokenType.String || string.IsNullOrWhiteSpace((string)tile["title"])) return tileName + "give it a title.";
        var tileSize = tile["size"] as JObject;
        foreach (string tileField in new[] { "width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight" }) {
            var tileNumber = tileSize?[tileField]; int tileUnits;
            if (tileNumber == null && tileSize != null && tileField.StartsWith("m", StringComparison.Ordinal)) continue;
            if (tileNumber?.Type != JTokenType.Integer || !Int32.TryParse((string)tileNumber, out tileUnits) || tileUnits < 1
                || tileField.EndsWith("idth", StringComparison.Ordinal) && tileUnits > 12)
                return tileName + "its size needs a width from 1 to 12 and a height, in Home grid units.";
        }
        string tileView = (tile["view"] as JObject)?["kind"]?.Type == JTokenType.String ? (string)tile["view"]["kind"] : null;
        if (!new[] { "adaptive", "chart", "kpi", "list", "custom" }.Contains(tileView)) return tileName + "this Inlay does not know its view.";
        if (tileView == "custom" && !tileMatches(tile["view"]["module"], "^tiles/[A-Za-z0-9][A-Za-z0-9._-]*\\.js\\z")) return tileName + "its view module is tiles/<name>.js.";
        if (tileView == "custom" && tile["view"]["providers"] != null && !(tile["view"]["providers"] is JArray
            && ((JArray)tile["view"]["providers"]).All(tileAlias => tileMatches(tileAlias, "^[A-Za-z][A-Za-z0-9_-]*\\z"))))
            return tileName + "its providers are names the app declares.";
        if (tileView == "adaptive" && !(tile["view"]["kpi"] is JObject)) return tileName + "an adaptive view always has its kpi part.";
        // The parts a view draws: a list needs columns, a chart its label field, and thresholds put the alarm level on
        // the worse side of the warning level. An adaptive view's sizes name parts it has, in Home grid units.
        foreach (string tilePartName in tileView == "adaptive" ? new[] { "kpi", "chart", "list" } : new[] { tileView }) {
            var tilePart = tileView == "adaptive" ? tile["view"][tilePartName] : tile["view"];
            if (tilePart == null) continue;
            if (!(tilePart is JObject) || tileView == "adaptive" && tilePart["kind"] != null) return tileName + "an adaptive view's " + tilePartName + " part is an object without a kind.";
            if (tilePartName == "list" && !(tilePart["columns"] is JArray && ((JArray)tilePart["columns"]).Count > 0
                && ((JArray)tilePart["columns"]).All(tileColumn => tileColumn["field"]?.Type == JTokenType.String)))
                return tileName + "a list needs columns, each with a field.";
            if (tilePartName == "chart" && tilePart["label"]?.Type != JTokenType.String) return tileName + "a chart names its label field.";
            var tileLimits = tilePart["thresholds"];
            if (tilePartName != "kpi" || tileLimits == null) continue;
            string tileBetter = tileLimits["better"]?.Type == JTokenType.String ? (string)tileLimits["better"] : null;
            bool tileNumbers = new[] { tileLimits["warning"], tileLimits["alarm"] }.All(tileLimit => tileLimit?.Type == JTokenType.Integer || tileLimit?.Type == JTokenType.Float);
            if ((tileBetter != "higher" && tileBetter != "lower") || !tileNumbers
                || (tileBetter == "higher" ? (double)tileLimits["alarm"] > (double)tileLimits["warning"] : (double)tileLimits["alarm"] < (double)tileLimits["warning"]))
                return tileName + "its thresholds say whether higher or lower is better, with the alarm level on the worse side of the warning level.";
        }
        if (tileView == "adaptive" && tile["view"]["at"] != null) {
            var tileAt = tile["view"]["at"] as JObject;
            if (tileAt == null || tileAt.Properties().Any(tileAtPart => (tileAtPart.Name != "chart" && tileAtPart.Name != "list") || tile["view"][tileAtPart.Name] == null
                || !(tileAtPart.Value is JObject) || new[] { "width", "height" }.Any(tileSide => {
                    // A height is any whole number from 1; only the width has a bound, the 12 grid columns.
                    int tileUnits; var tileGiven = tileAtPart.Value[tileSide];
                    if (tileGiven?.Type != JTokenType.Integer) return true;
                    string tileDigits = tileGiven.ToString(Newtonsoft.Json.Formatting.None);
                    if (tileDigits.StartsWith("-", StringComparison.Ordinal) || tileDigits == "0") return true;
                    return tileSide == "width" && (!Int32.TryParse(tileDigits, out tileUnits) || tileUnits > 12);
                })))
                return tileName + "its sizes name the chart or list part it has, with a width from 1 to 12 and a height, in Home grid units.";
        }
        var tileData = tile["data"] as JObject; string tileSource = tileData?["source"]?.Type == JTokenType.String ? (string)tileData["source"] : null;
        if ((tile["data"] != null || tileView != "custom") && !new[] { "baq", "query", "function", "bo", "content" }.Contains(tileSource)) return tileName + "this Inlay does not know its data source.";
        // Content fields are what an administrator may store for the tile (tiles.content.put checks the values).
        var tileContent = tile["content"]?["fields"] as JObject;
        if (tile["content"] != null && (tileContent == null || !tileContent.Properties().Any() || tileContent.Properties().Any(tileField =>
            !System.Text.RegularExpressions.Regex.IsMatch(tileField.Name, "^[A-Za-z][A-Za-z0-9_-]*\\z")
            || !tileMatches((tileField.Value as JObject)?["type"], "^(number|text|date|messages|links)\\z"))))
            return tileName + "its content fields need names and a type of number, text, date, messages or links.";
        if (tileSource == "content" && tileContent == null) return tileName + "content data needs the tile's content fields.";
        if (tile["refresh"] != null && tileRefreshProblem(tile["refresh"]) != null) return tileName + tileRefreshProblem(tile["refresh"]);
        if (tile["open"] != null) {
            // open: { app, parameters } or { menuId, value }. A value is a constant, or { field } on a tile that shows a
            // list (a list, or an adaptive view with a list part), where the clicked row supplies it (docs/HOME-TILES.md
            // "Open on a record").
            var tileOpen = tile["open"] as JObject;
            bool tileOpensByRow = tileView == "list" || tileView == "adaptive" && tile["view"]?["list"] is JObject;
            Func<JToken,bool> tileOpenFromRow = tileValue => tileOpensByRow && tileValue is JObject && ((JObject)tileValue).Count == 1
                && tileMatches(tileValue["field"], "^[A-Za-z_][A-Za-z0-9_]*(?:\\.[A-Za-z_][A-Za-z0-9_]*)*\\z");
            Func<JToken,bool> tileOpenValue = tileValue => tileValue != null && (tileValue.Type == JTokenType.String || tileValue.Type == JTokenType.Boolean
                || tileValue.Type == JTokenType.Integer || tileValue.Type == JTokenType.Float && !Double.IsNaN((double)tileValue) && !Double.IsInfinity((double)tileValue)
                || tileOpenFromRow(tileValue));
            // As elsewhere, fields this Inlay does not know are ignored; with both forms, app is used (tiles.open).
            bool tileOpenApp = tileOpen != null && tileMatches(tileOpen["app"], "^[a-z0-9][a-z0-9.-]*\\z")
                && (tileOpen["parameters"] == null || tileOpen["parameters"] is JObject && ((JObject)tileOpen["parameters"]).Properties().All(tileOpenField =>
                    System.Text.RegularExpressions.Regex.IsMatch(tileOpenField.Name, "^[A-Za-z][A-Za-z0-9_-]*\\z") && tileOpenValue(tileOpenField.Value)));
            // The menu item too may come from the clicked row, so one list can open quotes and orders each on its own screen.
            bool tileOpenMenu = tileOpen != null && tileOpen["app"] == null && (tileMatches(tileOpen["menuId"], "^[A-Za-z0-9_.-]+\\z") || tileOpenFromRow(tileOpen["menuId"]))
                && (tileOpen["value"] == null || tileOpenValue(tileOpen["value"]));
            if (!tileOpenApp && !tileOpenMenu)
                return tileName + "it opens an app with parameters or a menu item with a value; a value is a constant, or { field } on a tile that shows a list.";
        }
        return null;
    };
    Func<JObject, JObject, string, Action<int, string>, Newtonsoft.Json.Linq.JObject> installPackage = (verified, original, menuOverride, step) => {
        step(75, "Validating the package");
        var checkedPackage = this.ThisLib.ValidatePackage(acquireVersion(verified));
        if (!checkedPackage.oSuccess) throw new Ice.BLException(checkedPackage.oMessage);
        var manifest = parseObject(checkedPackage.oManifest);
        // The registry keeps this manifest's inlay and packages blocks four levels below the manifest's own top
        // (apps / <app> / versions / <revision>), so a manifest is refused when that stored depth would pass the limit.
        int manifestDepth = jsonDepth(manifest);
        if (manifestDepth + 4 > jsonDepthLimit)
            throw new Ice.BLException("This package's manifest is nested " + manifestDepth
                + " levels deep; Inlay would store it " + (manifestDepth + 4) + " levels deep, past the "
                + jsonDepthLimit + " it can safely read. Rebuild the package with a flatter manifest.");
        appId = (string)manifest["appId"]; revision = (string)manifest["revision"]; validateIdentity();
        var metadata = manifest["inlay"] as Newtonsoft.Json.Linq.JObject ?? new Newtonsoft.Json.Linq.JObject();
        var menu = menuOverride ?? (string)metadata["accessMenu"] ?? "";
        var name = (string)metadata["name"] ?? appId;
        if (string.IsNullOrWhiteSpace(name)) throw new Ice.BLException("Invalid app name.");
        metadata["name"] = name; metadata["dependencies"] = metadata["dependencies"] ?? new Newtonsoft.Json.Linq.JArray();
        if (!(metadata["dependencies"] is Newtonsoft.Json.Linq.JArray)) throw new Ice.BLException("Invalid dependency contract.");
        if (((int?)metadata["framework"] ?? 2) != 2)
            throw new Ice.BLException(
                "This app version was built for an older Inlay. Install a version of the app built for Inlay 1.0 or later."
            );
        metadata["framework"] = 2;
        // inlay.target names the Epicor build lane the package was built for (src/package-target.mjs). The build
        // replaces the placeholder below with this Inlay's own lane; an unreplaced placeholder checks nothing.
        if (metadata["target"] != null) {
            string packageTarget = metadata["target"].Type == JTokenType.String ? (string)metadata["target"] : "";
            if (!System.Text.RegularExpressions.Regex.IsMatch(packageTarget, "^[a-z0-9][a-z0-9.-]*\\z"))
                throw new Ice.BLException("Invalid inlay.target: name the Epicor build lane, for example epicor-12.1-ef6.");
            string installedTarget = "__NATIVE_TARGET__";
            Func<string, string> targetRelease = lane => lane == "epicor-11.3.200-ef6"
                ? "2024.2"
                : lane == "epicor-12.1-ef6"
                ? "2025.2"
                : lane == "epicor-12.2-efcore"
                ? "2026.100"
                : lane;
            if (!installedTarget.StartsWith("__") && packageTarget != installedTarget)
                throw new Ice.BLException("This package was built for Epicor Kinetic " + targetRelease(packageTarget)
                    + "; this system runs Kinetic " + targetRelease(installedTarget)
                    + ". Use the package built for this version.");
        }
        // inlay.builtWith records the Inlay checkout the package was built with (sdk/built-with.mjs): its full Git
        // commit and Inlay version. Optional; when present it is exactly those two fields, checked as in
        // src/built-with.mjs. It is stored with the rest of the metadata, and Inspect compares it with the running Inlay.
        if (metadata["builtWith"] != null) {
            var builtWith = metadata["builtWith"] as JObject;
            if (builtWith == null || builtWith.Count != 2
                || builtWith["commit"]?.Type != JTokenType.String || builtWith["sdk"]?.Type != JTokenType.String
                || !System.Text.RegularExpressions.Regex.IsMatch((string)builtWith["commit"], "^[a-f0-9]{40}\\z")
                || !System.Text.RegularExpressions.Regex.IsMatch((string)builtWith["sdk"], "^[0-9]+\\.[0-9]+\\.[0-9]+([-+][0-9A-Za-z.-]+)?\\z"))
                throw new Ice.BLException("Invalid inlay.builtWith: it records the Inlay the package was built with as { commit, sdk }, a full 40-character Git commit in lower case and an Inlay version such as 1.0.0. Rebuild the package with Inlay's sdk/built-with.mjs.");
        }
        // After the Epicor version check, as in Applications (src/hosted-package-input.mjs).
        refuseSharedComponentPins(name, manifest["packages"], manifest["providers"]);
        // inlay.menu is a builder shorthand (src/menu-contract.mjs expandAppMenu). A package that
        // still carries it was not expanded; installing it would silently give the app no menu.
        if(metadata["menu"]!=null)throw new Ice.BLException("This package carries the inlay.menu shorthand unexpanded. Rebuild it with Inlay's expandAppMenu so manifest.json declares the full nativeApps and menus.");
        // Forward compatibility (developer guide, "Fields from a newer Inlay"): in the optional blocks below
        // (transport, licence, brand, dataHistory), a field this Inlay does not know is ignored, kept in the stored
        // manifest so a later Inlay reads it without a reinstall, and listed in manifestWarnings. The fields it knows
        // stay strictly checked. A field an app needs understood is declared through inlay.requires, which an older
        // Inlay installs but refuses to start. Native component contracts and everything else stay strict.
        var manifestWarnings=new JArray();
        Func<string,JObject,string[],JObject> knownFieldsOf=(manifestBlock,manifestObject,manifestKnown)=>{
            var manifestKept=new JObject();
            foreach(var manifestField in manifestObject.Properties()){
                if(manifestKnown.Contains(manifestField.Name))manifestKept[manifestField.Name]=manifestField.Value.DeepClone();
                else
                    manifestWarnings.Add(new JObject{
                        ["field"]="inlay."+manifestBlock+"."+manifestField.Name,
                        ["message"]="inlay."+manifestBlock+"."+manifestField.Name
                            +" is not known to this Inlay, so it is ignored. A newer Inlay may use it."
                    });
            }
            return manifestKept;
        };
        // The brand as this Inlay reads it: unknown fields, palette themes and colours left out (and warned about).
        JToken brandForThisInlay=metadata["brand"];
        if(brandForThisInlay is JObject){
            var brandKnown=knownFieldsOf("brand",(JObject)brandForThisInlay,new[]{"mark","motion","palette","tagline"});
            if(brandKnown["palette"] is JObject){
                var paletteKnown=knownFieldsOf("brand.palette",(JObject)brandKnown["palette"],new[]{"light","dark"});
                foreach(var paletteTheme in paletteKnown.Properties().ToList())
                    if(paletteTheme.Value is JObject)paletteKnown[paletteTheme.Name]=knownFieldsOf("brand.palette."+paletteTheme.Name,(JObject)paletteTheme.Value,new[]{"background","text","muted","accent","track"});
                brandKnown["palette"]=paletteKnown;
            }
            brandForThisInlay=brandKnown;
        }
        if(metadata["transport"]!=null){
            var transport=metadata["transport"] as JObject;var chunks=transport?["requestedChunkBytes"];
            if(transport!=null)knownFieldsOf("transport",transport,new[]{"requestedChunkBytes"});
            if(transport==null||chunks==null||chunks.Type!=JTokenType.Integer||(long)chunks<1||(long)chunks>9007199254740991L)
                throw new Ice.BLException("Package transport requires positive safe-integer requestedChunkBytes.");
        }
        // inlay.licence (developer guide, "Licences for paid apps"): default free|required, the entitlement names the app is told
        // about, and the trust the app accepts: its vendor's roots ([{id, publicKey}], publicKey the base64 of a P-256
        // point X||Y) and an optional deny list of key and certificate ids. Inlay has no trust of its own.
        if(metadata["licence"]!=null){
            var licenceRule=metadata["licence"] as JObject;var licenceNames=licenceRule?["entitlements"];
            if(licenceRule!=null)knownFieldsOf("licence",licenceRule,new[]{"default","entitlements","roots","deny","trialUrl","renewUrl"});
            if(licenceRule==null||licenceRule["default"]!=null&&!new[]{"free","required"}.Contains((string)licenceRule["default"])
                ||licenceNames!=null
                    &&(!(licenceNames is JArray)
                        ||((JArray)licenceNames).Any(licenceName=>licenceName.Type!=JTokenType.String
                            ||!System.Text.RegularExpressions.Regex.IsMatch(
                                (string)licenceName,"^[a-z][a-z0-9-]*(\\.[a-z][a-z0-9-]*)+\\z"
                            ))
                        ||((JArray)licenceNames).Select(licenceName=>(string)licenceName)
                            .Distinct(StringComparer.Ordinal)
                            .Count()!=((JArray)licenceNames).Count))
                throw new Ice.BLException("Invalid inlay.licence: default is free or required, and entitlements is a list of unique names such as easel.pro.");
            var licenceRoots=licenceRule["roots"];var licenceDenied=licenceRule["deny"];
            Func<JToken,bool> licenceRootUsable=licenceRoot=>{
                var licenceRootObject=licenceRoot as JObject;
                if(licenceRootObject==null
                    ||licenceRootObject.Properties().Any(p=>p.Name!="id"&&p.Name!="publicKey")
                    ||licenceRootObject["id"]?.Type!=JTokenType.String
                    ||!System.Text.RegularExpressions.Regex.IsMatch((string)licenceRootObject["id"],"^[A-Za-z0-9._-]+\\z"))
                    return false;
                var licenceRootKey=licRootKey(licenceRootObject);
                if(licenceRootKey==null)return false;
                // On the curve: a key ECDsa cannot import is refused here, at install, rather than verifying nothing later.
                try{
                    using(System.Security.Cryptography.ECDsa.Create(new System.Security.Cryptography.ECParameters{
                        Curve=System.Security.Cryptography.ECCurve.NamedCurves.nistP256,
                        Q=new System.Security.Cryptography.ECPoint{
                            X=licenceRootKey.Take(32).ToArray(),Y=licenceRootKey.Skip(32).ToArray()
                        }
                    }))
                        return true;
                }catch(Exception){
                    return false;
                }
            };
            if(licenceRoots!=null
                &&(!(licenceRoots is JArray)
                    ||!((JArray)licenceRoots).All(licenceRootUsable)
                    ||((JArray)licenceRoots).Select(licenceRoot=>(string)licenceRoot["id"])
                        .Distinct(StringComparer.Ordinal)
                        .Count()!=((JArray)licenceRoots).Count)
                ||licenceDenied!=null
                    &&(!(licenceDenied is JArray)
                        ||((JArray)licenceDenied).Any(licenceId=>licenceId.Type!=JTokenType.String
                            ||!System.Text.RegularExpressions.Regex.IsMatch((string)licenceId,"^[A-Za-z0-9._-]+\\z"))))
                throw new Ice.BLException(
                    "Invalid inlay.licence: roots is a list of {id, publicKey} with unique ids and P-256 public keys (base64 of X and Y, 64 bytes), and deny is a list of key ids."
                );
            // trialUrl: the publisher's page where an administrator starts a trial. Applications > Licences links to it
            // exactly as written and sends it nothing. An absolute https address with no spaces or control characters, and
            // no user name or password before the host, which would let the visible text pass for another site.
            // renewUrl: the publisher's renewal endpoint. Inlay posts a key there when an administrator (site key) or the
            // key's owner (Partner key) presses Get renewed key in Applications > Licences, and, only after an
            // administrator turns on Renew keys automatically, for site keys near their end. Same address rules as trialUrl
            // (the licence operations check stored addresses with the same rules, licenceUrlOf).
            foreach(var licenceUrlField in new[]{"trialUrl","renewUrl"}){
                var licenceUrl=licenceRule[licenceUrlField];Uri licenceUrlParsed;
                if(licenceUrl!=null
                    &&(licenceUrl.Type!=JTokenType.String
                        ||((string)licenceUrl).Any(licenceUrlChar=>char.IsControl(licenceUrlChar)
                            ||char.IsWhiteSpace(licenceUrlChar))
                    ||!Uri.TryCreate((string)licenceUrl,UriKind.Absolute,out licenceUrlParsed)
                        ||licenceUrlParsed.Scheme!="https"
                        ||licenceUrlParsed.UserInfo.Length>0
                        ||licenceUrlParsed.Host.Length==0))
                    throw new Ice.BLException("Invalid inlay.licence: "+licenceUrlField
                        +" is an https address with no spaces and no user name or password in it.");
            }
        }
        // inlay.brand (developer guide, "Loading screen and About card"): checked here for form; its mark is read from the package once it is stored.
        if (metadata["brand"] != null) checkLoadingBrand(brandForThisInlay, false, null, false);
        var configuration = metadata["configuration"] as Newtonsoft.Json.Linq.JObject ?? new Newtonsoft.Json.Linq.JObject();
        if (metadata["configuration"] != null && !(metadata["configuration"] is Newtonsoft.Json.Linq.JObject)
            || configuration.Properties().Any(p =>
                !System.Text.RegularExpressions.Regex.IsMatch(p.Name,"^[A-Za-z][A-Za-z0-9_-]*\\z") || !new [] {
                    Newtonsoft.Json.Linq.JTokenType.String, Newtonsoft.Json.Linq.JTokenType.Boolean,
                    Newtonsoft.Json.Linq.JTokenType.Integer, Newtonsoft.Json.Linq.JTokenType.Float
                }.Contains(p.Value.Type)))
            throw new Ice.BLException("Invalid scalar application configuration.");
        if(metadata["seedData"]!=null&&!(metadata["seedData"] is JObject))throw new Ice.BLException("Invalid seed data.");
        if(metadata["dataHistory"]!=null){var dataHistoryRule=metadata["dataHistory"] as JObject;var keepRevisionsRule=dataHistoryRule?["keepRevisions"];if(dataHistoryRule!=null)knownFieldsOf("dataHistory",dataHistoryRule,new[]{"keepRevisions"});if(dataHistoryRule==null||keepRevisionsRule==null||keepRevisionsRule.Type!=JTokenType.Integer||(long)keepRevisionsRule<0||(long)keepRevisionsRule>int.MaxValue)throw new Ice.BLException("Package dataHistory requires a keepRevisions integer (0 keeps every revision).");}
        var dataValidation=this.ThisLib.Data(appId,"validate",json(configuration),json(metadata["seedData"] as JObject??new JObject()),"{}",menu);
        if(!dataValidation.oSuccess)throw new Ice.BLException(dataValidation.oMessage);
        // Legacy capability labels remain descriptive metadata; native Epicor permissions govern calls.
        var capabilities = metadata["capabilities"];
        if (capabilities != null
            && (!(capabilities is Newtonsoft.Json.Linq.JArray)
                || ((Newtonsoft.Json.Linq.JArray)capabilities).Any(c => c.Type != Newtonsoft.Json.Linq.JTokenType.String
                    || String.IsNullOrWhiteSpace((string)c))
                || ((Newtonsoft.Json.Linq.JArray)capabilities).Select(c => (string)c)
                    .Distinct()
                    .Count() != ((Newtonsoft.Json.Linq.JArray)capabilities).Count))
            throw new Ice.BLException("Invalid application capabilities.");
        // Host requirements (src/launch-requirements.mjs): unique tokens; known kinds must be well formed, unknown kinds are kept for newer hosts.
        var hostRequirements = metadata["requires"];
        if (hostRequirements != null
            && (!(hostRequirements is JArray) || ((JArray)hostRequirements).Any(hr => hr.Type != JTokenType.String
                || !System.Text.RegularExpressions.Regex.IsMatch((string)hr, "^[a-z][a-z0-9-]*(?::[\\x21-\\x7e]+)?\\z")
                || ((string)hr).StartsWith("kinetic-client:", StringComparison.Ordinal)
                || ((string)hr).StartsWith("local:", StringComparison.Ordinal)
                    && !System.Text.RegularExpressions.Regex.IsMatch(
                        (string)hr, "^local:[a-z][a-z0-9-]*(?:\\.[a-z][a-z0-9-]*)+@[1-9][0-9]{0,14}\\z"
                    ))
                || ((JArray)hostRequirements).Select(hr => (string)hr)
                    .Distinct(StringComparer.Ordinal)
                    .Count() != ((JArray)hostRequirements).Count))
            throw new Ice.BLException("Invalid application host requirements (inlay.requires).");
        if (metadata["tiles"] != null) {
            var declaredTiles = metadata["tiles"] as JArray;
            if (declaredTiles == null) throw new Ice.BLException("inlay.tiles must be a list.");
            string tilesRefused = declaredTiles.Select(tileProblem).FirstOrDefault(problem => problem != null);
            if (tilesRefused != null) throw new Ice.BLException(tilesRefused);
            if (declaredTiles.Select(t => (string)t["id"]).Distinct(StringComparer.OrdinalIgnoreCase).Count() != declaredTiles.Count)
                throw new Ice.BLException("Each tile needs its own id.");
            var missingModule = declaredTiles.FirstOrDefault(t => (string)t["view"]["kind"] == "custom" && manifest["files"]?[(string)t["view"]["module"]] == null);
            if (missingModule != null) throw new Ice.BLException("Tile " + (string)missingModule["id"] + ": its view module is not in the package.");
        }
        var app = apps[appId] as Newtonsoft.Json.Linq.JObject;
        if ((bool?)app?["deletionPending"] == true) throw new Ice.BLException("Finish deleting this app before uploading another version.");
        if (app == null) {
            app = new Newtonsoft.Json.Linq.JObject {
                ["name"] = name,
                ["accessMenu"] = menu,
                ["active"] = "",
                ["enabled"] = false,
                ["versions"] = new Newtonsoft.Json.Linq.JObject()
            };
            apps[appId] = app;
        }
        var versions = (Newtonsoft.Json.Linq.JObject)app["versions"];
        string installedKind=(string)manifest["kind"]??"app";
        if(versions.Properties().Any(v=>packageKind(v.Value)!=installedKind))
            packageFailure("PACKAGE_INCOMPATIBLE","Package kind cannot change across retained revisions.");
        var packageHash = (string)verified["sha256"]; var originalHash = (string)original["sha256"];
        if (versions[revision] != null) {
            if ((string)versions[revision]["sha256"] != packageHash
                || (string)versions[revision]["originalHash"] != originalHash)
                throw new Ice.BLException("This app/version already exists with different bytes. Choose a new version.");
            step(100, "Identical package already stored - reused without replacement");
            return new Newtonsoft.Json.Linq.JObject { ["status"] = "unchanged", ["appId"] = appId, ["revision"] = revision, ["hash"] = registryHash, ["manifestWarnings"] = manifestWarnings };
        }
        step(85, "Storing the package");
        var id = Guid.Parse((string)verified["id"]);
        var originalId = Guid.Parse((string)original["id"]);
        step(95, "Registering the version");
        versions[revision] = new Newtonsoft.Json.Linq.JObject {
            ["id"] = id.ToString(),
            ["sha256"] = packageHash,
            ["byteLength"] = verified["byteLength"],
            ["originalId"] = originalId.ToString(),
            ["originalHash"] = originalHash,
            ["metadata"] = metadata,
            ["kind"] = installedKind,
            ["packages"] = manifest["packages"]?.DeepClone()??new JObject()
        };
        // Kept so activating this version later can apply the shared-component rule to its providers too.
        if (manifest["providers"] is JObject) versions[revision]["providers"] = manifest["providers"].DeepClone();
        versions[revision]["startupIndex"]=buildStartupIndex(versions[revision]);
        // The loading screen shows the brand before the package downloads, so its mark is kept with the version as text.
        if (metadata["brand"] != null) { var brandPackageFiles = UsePackageContext(acquireVersion(versions[revision])); versions[revision]["brand"] = checkLoadingBrand(brandForThisInlay, false, brandPath => brandPackageFiles.Read(brandPath), true); }
        if (manifestWarnings.Count > 0) versions[revision]["manifestWarnings"] = manifestWarnings;
        saveRegistry();
        return new Newtonsoft.Json.Linq.JObject { ["status"] = "staged", ["appId"] = appId, ["revision"] = revision, ["hash"] = registryHash, ["manifestWarnings"] = manifestWarnings };
    };
    // The same server-built inventory is reviewed, queued and checked again before deletion.
    Func<JObject,JObject,string,string,string> scheduleOperation=(app,version,mode,jobId)=>{
        var packageContext = acquireVersion(version);
        var response=this.ThisLib.Schedules(
            packageContext,
            mode,
            json(version["bindings"] as JArray??new JArray()),
            json(version["bindings"] as JArray??new JArray()),
            (string)app["accessMenu"],
            jobId
        );
        if(!response.oSuccess)throw new Ice.BLException(response.oMessage);return response.oBindings;
    };
    Func<JObject,string,string> bpmOperation=(version,mode)=>{
        var packageContext = acquireVersion(version);
        var response=this.ThisLib.Bpm(
            packageContext,mode,json(version["bindings"] as JArray??new JArray()),(string)payload["jobId"]??""
        );
        if(!response.oSuccess)throw new Ice.BLException(response.oMessage);
        return response.oBindings;
    };
    // stable-entries.cs: menu entry receipt helpers (withoutInverse, readEntryMenu, entryReceipts...); no shared prefix.
    //#include stable-entries.cs
    // Menu IDs an app's entries had when it was last deleted (registry formerMenus, written by whole-app delete), as
    // "menu-former" hints for menus.cs, which tries them first so a reinstall keeps the same menu ID.
    Func<JArray> formerMenuHints=()=>{
        var hints=new JArray();
        foreach(var former in ((registry["formerMenus"] as JObject)?[appId] as JObject??new JObject()).Properties())
            if(former.Value.Type==JTokenType.String)hints.Add(new JObject{["kind"]="menu-former",["id"]=former.Name,["installedMenu"]=(string)former.Value,["company"]=company});
        return hints;
    };
    // Menu IDs that any version of the app records in its receipts, as "menu-held" hints: menus.cs never gives a new
    // menu one of them. Otherwise, after an administrator deletes a version's item, the next version could create its
    // item under the same ID, and the earlier version's receipt would then name a row that is not its own.
    Func<JObject,JArray> heldMenuHints=app=>{
        var hints=new JArray();
        foreach(var held in ((app["versions"] as JObject)??new JObject()).Properties())
            foreach(var heldBinding in held.Value["bindings"] as JArray??new JArray())
                if((string)heldBinding["kind"]=="menu"&&(string)heldBinding["company"]==company)
                    hints.Add(new JObject{["kind"]="menu-held",["id"]=heldBinding["id"],["installedMenu"]=heldBinding["installedMenu"],["company"]=company});
        return hints;
    };
    // A Repair (its review and its job) marks the entry receipts adoptRecreated: menus.cs then takes over a menu item
    // whose only difference from its receipt is a new row ID, as Kinetic gives a re-created row (adoptEntryRows).
    // Activations, Inspect and opening the app still treat that as drift.
    bool adoptRecreatedEntries=false;
    Func<JObject,JObject,bool,JArray> menuEntryReceipts=(app,version,adopt)=>{
        var menuReceipts=candidateEntryReceipts(app,version);
        if(adopt)foreach(var menuReceipt in menuReceipts.OfType<JObject>())menuReceipt["adoptRecreated"]=true;
        return menuReceipts;
    };
    Func<JObject,JObject,string,string> menuOperation=(app,version,mode)=>{
        var packageContext = acquireVersion(version);
        var response=this.ThisLib.Menus(packageContext,mode,json(new JArray((version["bindings"] as JArray??new JArray()).Concat(menuEntryReceipts(app,version,adoptRecreatedEntries)).Concat(formerMenuHints()).Concat(heldMenuHints(app)))),json(version["bindings"] as JArray??new JArray()),(string)app["accessMenu"],(string)payload["jobId"]??"");
        // A menu item this stage re-created, or a Repair took over, has a new row ID (menus.cs adoptedRow): record it on
        // the receipt and save at once, also when the stage then failed on another entry, so the receipt never names
        // a row that is gone (adoptEntryRows).
        if(mode=="stage"&&!String.IsNullOrEmpty(response.oBindings)){
            var stagedMenus=JArray.Parse(response.oBindings);
            if(stagedMenus.Any(stagedBinding=>stagedBinding["adoptedRow"]?.Type==JTokenType.String)){
                // After a refused stage the stage's own message is the one reported; a receipt that cannot take the
                // new ID is left for the next Repair, which takes the row over after review.
                if(response.oSuccess){adoptEntryRows(app,stagedMenus);payload["expectedHash"]=registryHash;saveRegistry();}
                else try{adoptEntryRows(app,stagedMenus);payload["expectedHash"]=registryHash;saveRegistry();}catch(Exception){}
            }
            foreach(var stagedMenu in stagedMenus.OfType<JObject>())stagedMenu.Remove("adoptedRow");
            if(response.oSuccess)return json(stagedMenus);
        }
        if(!response.oSuccess)throw new Ice.BLException(response.oMessage);return response.oBindings;
    };
    // Two versions' receipts name the same launch route when they own the same
    // view and menu. Host entry receipts can differ in fingerprint when one of
    // them names Inlay's template: another version's activation may already have
    // updated the shared view to Inlay's current template, including a view first
    // built from a carried copy of a retired template (that receipt names the
    // carried digest and no template source).
    // A receipt without a host entry stores hostEntry as JSON null; read it only as an object.
    Func<JToken,JToken,bool> sameNativeRoute=
        (a,b)=>new[]{"company","installedView","installedMenu"}.All(key=>(string)a[key]==(string)b[key])
        &&((string)a["fingerprint"]==(string)b["fingerprint"]
            ||a["hostEntry"] is JObject&&b["hostEntry"] is JObject
                &&new[]{a,b}.Any(r=>(string)r["hostEntry"]["templateSource"]=="inlay"));
    Func<JObject,JObject,string,string> nativeOperation=(app,version,mode)=>{
        var packageContext = acquireVersion(version);
        var receipts=(JArray)(version["bindings"] as JArray??new JArray()).DeepClone();
        if(operation=="repair.run"
            &&mode=="disable"
            &&(bool?)app["enabled"]==true
            &&app["versions"]?[(string)app["active"]??""] is JObject activeVersion
            &&!Object.ReferenceEquals(version,activeVersion)){
            var activeReceipts=activeVersion["bindings"] as JArray??new JArray();
            foreach(var receipt in receipts.Where(b=>(string)b["kind"]=="native-app"))
                if(activeReceipts.Any(b=>(string)b["kind"]=="native-app"&&sameNativeRoute(b,receipt)))receipt["preserveEnabled"]=true;
        }
        var response=
            this.ThisLib.NativeApps(packageContext,mode,json(receipts),(string)app["accessMenu"],(string)payload["jobId"]??"");
        if(!response.oSuccess)throw new Ice.BLException(response.oMessage);
        return response.oBindings;
    };
    // Menus, NativeApps, Bpm and Schedules act only on the package's own
    // declarations (and the menu entry receipts derived from them), so a version
    // that declares none of a kind needs neither the call nor its package
    // acquisition, each of which is slow enough to matter in a job.
    Func<JObject,string,bool> declares=(version,key)=>(version?["metadata"]?[key] as JArray??new JArray()).HasValues;
    // A rollback: the selected version is older than the active one. Labels are ordered by their leading dotted
    // numbers ("1.4.19-rpt" before "1.4.22"), each number compared as a digit string (leading zeros ignored, then
    // length, then digits, so no size limit), and when those are equal or missing, by the order the versions were
    // stored in. When neither decides (a version missing from the stored order), it counts as a rollback, so it is
    // confirmed. web/review-text.mjs compareVersions orders labels the same way.
    Func<JObject,string,bool> isRollback=(app,selected)=>{
        string active=(string)app?["active"]??"";
        if(active.Length==0||active==selected)return false;
        Func<string,string[]> numbers=label=>{
            string text=label??"";int end=0;Func<int,bool> digitAt=at=>at>=0&&at<text.Length&&text[at]>='0'&&text[at]<='9';
            while(end<text.Length){
                if(digitAt(end)){end++;continue;}
                if(text[end]=='.'&&digitAt(end-1)&&digitAt(end+1)){end++;continue;}
                break;
            }
            return end==0?null:text.Substring(0,end).Split('.');
        };
        Func<string,string> plain=digits=>{string t=(digits??"").TrimStart('0');return t.Length==0?"0":t;};
        string[] x=numbers(selected),y=numbers(active);int order=0;
        if(x!=null&&y!=null)for(int at=0;at<Math.Max(x.Length,y.Length)&&order==0;at++){
            string a=plain(at<x.Length?x[at]:"0"),b=plain(at<y.Length?y[at]:"0");
            order=a.Length!=b.Length?Math.Sign(a.Length-b.Length):Math.Sign(string.CompareOrdinal(a,b));
        }
        if(order!=0)return order<0;
        var stored=(app["versions"] as JObject)?.Properties().Select(p=>p.Name).ToList()??new List<string>();
        int i=stored.IndexOf(selected),j=stored.IndexOf(active);
        return i<0||j<0||i<j;
    };
    // An activation with any native or resource effect, and every rollback to an older version, needs the
    // application ID typed as confirmation of that exact reviewed plan (web/home.mjs mirrors it).
    Func<JObject,bool> activationNeedsConfirmation=reviewed=>(bool?)reviewed["rollback"]==true||((JArray)reviewed["resourceImpact"]).Count>0||((JArray)reviewed["components"]).Any(g=>((JArray)g["bindings"]).Count>0)||((JArray)reviewed["schedules"]).Count>0||((JArray)reviewed["previousSchedules"]).Count>0||((JArray)reviewed["bpm"]).Count>0||((JArray)reviewed["previousBpm"]).Count>0||((JArray)reviewed["menus"]).Count>0||((JArray)reviewed["previousMenus"]).Count>0;
    Action<JObject,JArray> protectActiveBackends=(app,candidate)=>{
        if((string)app["active"]==revision)return;
        var active=app["versions"]?[(string)app["active"]??""]?["bindings"] as JArray??new JArray();
        foreach(var binding in candidate.Where(b=>(bool?)b["owned"]==true))
            if(active.Any(b=>(string)b["installedLibrary"]==(string)binding["installedLibrary"]&&(string)b["fingerprint"]!=(string)binding["fingerprint"]))
                throw new Ice.BLException(
                    "This inactive revision requires a different shared backend generation. Activate this revision to replace the backend; repair preserves the selected revision."
                );
    };
    // True while any owned schedule of the app is dispatching or has a run in
    // progress. Callers refuse rather than change components under a live run.
    // Durable "schedules need repair" on the version, so it survives a reload:
    // set with the messages of a failed enable, cleared once that version's
    // schedules are enabled and verified. The caller saves the registry.
    Action<JObject,IEnumerable<string>,string> recordScheduleAttention=(attentionVersion,messages,jobId)=>{
        var list=new JArray((messages??new string[0]).Select(m=>(JToken)m));
        if(list.Count==0)attentionVersion.Remove("scheduleAttention");
        else attentionVersion["scheduleAttention"]=new JObject{["jobId"]=jobId,["at"]=DateTime.UtcNow,["messages"]=list};
    };
    Func<JObject,string,bool> appScheduledRunActive=(app,jobId)=>((JObject)app["versions"]).Properties()
        .Where(v=>(v.Value["bindings"] as JArray??new JArray()).Any(b=>(string)b["kind"]=="schedule"&&(long?)b["agentSchedNum"]>0))
        .Any(v=>JArray.Parse(scheduleOperation(app,(JObject)v.Value,"plan",jobId)).Any(b=>(bool?)b["processing"]==true));
    bool deletingVersion = operation.StartsWith("version.delete", StringComparison.Ordinal);
    // The FileStore files holding one data store (one per saved revision; data.cs names them).
    Func<string,JArray> storeFiles=storeName=>{
        var found=new JArray();
        this.CallService<Ice.Contracts.FileStoreSvcContract>(svc=>{
            foreach(var row in svc.ReadAllFilesByKey(searchFieldKey:"FileName",value:storeName).Where(r=>r.FileName==storeName))
                found.Add(new JObject{["id"]=row.SysRowID.ToString(),["name"]=storeName});
        });
        return found;
    };
    Func<JArray> appUserStates=()=>(JArray)parseObject(this.ThisLib.UserState(appId,json(new JObject{["mode"]="purge-list"})))["rows"];
    Func<string,JObject> dataRemovalPlan=storeName=>{
        var userStates=appUserStates();
        var references=new JArray();
        foreach(var other in apps.Properties().Where(p=>p.Name!=appId)){
            string otherStore="Inlay.data.v1."+hash(utf8(company+"\n"+other.Name))+".json";
            var where=new SortedSet<string>(StringComparer.Ordinal);
            this.CallService<Ice.Contracts.FileStoreSvcContract>(svc=>{
                foreach(var row in svc.ReadAllFilesByKey(searchFieldKey:"FileName",value:otherStore).Where(r=>r.FileName==otherStore)){
                    byte[] bytes=null;
                    string ignoredName;
                    try{
                        bytes=svc.ReadAllBytes(row.SysRowID,out ignoredName);
                    }catch(Ice.Common.RecordNotFoundException){}
                    if(bytes==null)continue;
                    JObject doc;try{doc=parseObject(System.Text.Encoding.UTF8.GetString(bytes));}catch(Exception){continue;}
                    // A saved value equal to this app's ID: its collection, or "settings".
                    foreach(var named in doc.Descendants().OfType<JValue>().Where(v=>v.Type==JTokenType.String&&(string)v==appId)){
                        string path=named.Path;
                        where.Add(path.StartsWith("collections.",StringComparison.Ordinal)
                            ?path.Substring(12).Split('[','.')[0]
                            :path.StartsWith("settings.",StringComparison.Ordinal)
                            ?"settings"
                            :path);
                    }
                }
            });
            if(where.Count>0)references.Add(new JObject{["appId"]=other.Name,["name"]=other.Value["name"],["where"]=new JArray(where)});
        }
        // The app's protected settings row (data.cs names it), when there is one: removed with the data.
        string settingsRowName="Inlay.settings.v1."+hash(utf8(company+"\n"+appId))+".json";
        return new JObject{
            ["store"]=storeName,
            ["files"]=storeFiles(storeName),
            ["settings"]=storeFind(settingsRowName).Item1!=Guid.Empty?settingsRowName:null,
            ["userStates"]=userStates,
            ["users"]=userStates.Select(s=>(string)s["user"]).Distinct(StringComparer.OrdinalIgnoreCase).Count(),
            ["references"]=references,
            ["browserNote"]="Data an app keeps in each user's browser is not on the server; Browser storage on the app's card clears it for one browser."};
    };
    Func<Newtonsoft.Json.Linq.JObject> deletionPlan = () => {
        var app = apps[appId] as JObject;
        if (app == null) throw new Ice.BLException("Application is not installed.");
        var versions = (JObject)app["versions"];
        if (deletingVersion) {
            validateIdentity();
            if (versions[revision] == null) throw new Ice.BLException("Version is not installed.");
            if ((string)app["active"] == revision)
                throw new Ice.BLException(
                    "Activate another version before deleting the active version, even when the app is disabled."
                );
            if ((bool?)app["deletionPending"] == true || app["recoveryRequired"] != null)
                throw new Ice.BLException("Resolve app deletion or recovery before deleting a version.");
        }
        var selected = versions.Properties().Where(v => !deletingVersion || v.Name == revision).ToList();
        var resources = new JArray(); var retained = new JArray();
        var dataRetention=this.ThisLib.Data(appId,"inspect","{}","{}","{}",(string)app["accessMenu"]);
        if(!dataRetention.oSuccess)throw new Ice.BLException(dataRetention.oMessage);
        var retainedData=parseObject(dataRetention.oData);
        bool removingData=!deletingVersion&&(bool?)payload["removeData"]==true;
        if((int?)retainedData["revisionCount"]>0&&!removingData)
            retained.Add(new JObject{["kind"]="app-data",["id"]=retainedData["storeName"],["reason"]="Settings and records are kept for reinstallation"});
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var cleanupOwner = deletingVersion ? (JObject)versions[revision] : app;
        var completed = new HashSet<string>((cleanupOwner["deletedResources"] as JArray ?? new JArray()).Values<string>(), StringComparer.OrdinalIgnoreCase);
        foreach (var selectedVersion in selected)
            foreach (var receipt in (selectedVersion.Value["deletedResources"] as JArray ?? new JArray()).Values<string>())
                completed.Add(receipt);
        var remaining = apps.Properties()
            .SelectMany(p => ((JObject)p.Value["versions"]).Properties().Where(v => p.Name != appId
                || (deletingVersion && v.Name != revision)))
            .ToList();
        var otherBindings = remaining.SelectMany(v => (v.Value["bindings"] as JArray ?? new JArray()).Descendants().OfType<JObject>()).ToList();
        // A retained/disabled bookmark can outlive its declaration. Its sole
        // implementation package is still ownership and repair evidence; do not
        // start destructive cleanup and then discover the composite menu orphan.
        // Identical implementations owned by another version remain prunable.
        if(deletingVersion)foreach(var entry in (app["entries"] as JObject??new JObject()).Properties())foreach(
            var binding in (versions[revision]["bindings"] as JArray??new JArray()).OfType<JObject>()
        ){
            string field=(string)binding["kind"]=="native-app"?"installedView":(string)binding["kind"]=="layer"?"installedLayer":null;
            string target=field=="installedView"?(string)entry.Value["implementation"]?["target"]:(string)entry.Value["implementation"]?["layer"];
            if(field!=null
                &&!String.IsNullOrEmpty(target)
                &&String.Equals((string)binding[field],target,StringComparison.OrdinalIgnoreCase)
                &&!otherBindings.Any(b=>String.Equals((string)b[field],target,StringComparison.OrdinalIgnoreCase)))
                throw new Ice.BLException("Retained stable entry "+entry.Name
                    +" still needs this version's sole implementation receipt. Migrate that entry to a retained version before pruning, or use reviewed whole-app deletion.");
        }
        foreach(var owner in apps.Properties())if(owner.Name!=appId||deletingVersion)foreach(var entry in (owner.Value[
            "entries"
        ] as JObject
            ??new JObject()).Properties()){
            var retainedEntry=new JObject{
                ["installedMenu"]=entry.Value["installedMenu"],
                ["installedView"]=entry.Value["implementation"]?["target"],
                ["installedLayer"]=entry.Value["implementation"]?["layer"]
            };
            otherBindings.Add(retainedEntry);
        }
        var otherFiles = new HashSet<string>(
            remaining.SelectMany(v => new[] { (string)v.Value["id"], (string)v.Value["originalId"] }),
            StringComparer.OrdinalIgnoreCase
        );
        Action<string, string, bool, string> add = (kind, id, owned, field) => {
            if (string.IsNullOrEmpty(id)) return;
            var key = kind + ":" + id; if (!seen.Add(key) || completed.Contains(key)) return;
            bool shared = kind == "package"
                ? otherFiles.Contains(id)
                : otherBindings.Any(b => string.Equals((string)b[field], id, StringComparison.OrdinalIgnoreCase));
            var item = new JObject { ["kind"] = kind, ["id"] = id };
            if (!owned || shared) { item["reason"] = shared ? "Used by a remaining app version" : "External dependency"; retained.Add(item); }
            else resources.Add(item);
        };
        foreach (var version in selected) {
            var meta = version.Value["metadata"] as JObject ?? new JObject();
            foreach (var b in (version.Value["bindings"] as JArray ?? new JArray()).OfType<JObject>()) {
                string lib = (string)b["installedLibrary"], query = (string)b["installedQuery"], report = (string)b["installedReport"];
                bool ownLib = (meta["backends"] as JArray ?? new JArray()).Any(x => (string)x["library"] == (string)b["library"]);
                if (ownLib
                    && !System.Text.RegularExpressions.Regex.IsMatch(lib ?? "", "^InlayB[a-f0-9]{24}\\z")
                    && ((bool?)b["owned"]!=true
                        ||!System.Text.RegularExpressions.Regex.IsMatch((string)b["backendScope"]??"","^[a-f0-9]{64}\\z")
                        ||!Guid.TryParse((string)b["globalId"],out var backendGuid)
                        ||!System.Text.RegularExpressions.Regex.IsMatch(lib??"","^[A-Za-z][A-Za-z0-9]*\\z")))
                    throw new Ice.BLException("Invalid owned backend identity. Deletion stopped.");
                if (query != null && !System.Text.RegularExpressions.Regex.IsMatch(query, "^InlayQ[a-f0-9]{24}\\z"))
                    throw new Ice.BLException("Invalid owned query identity. Deletion stopped.");
                if (report != null && !System.Text.RegularExpressions.Regex.IsMatch(report, "^InR[a-f0-9]{12}\\z"))
                    throw new Ice.BLException("Invalid owned report identity. Deletion stopped.");
                add("library", lib, ownLib, "installedLibrary");
                foreach(var reference in b["libraryReferences"] as JArray??new JArray())
                    add("library",(string)reference["installedLibrary"],false,"installedLibrary");
                add("query", query, true, "installedQuery");
                add("report", report, true, "installedReport");
                foreach(var snapshot in b["recoveryFiles"] as JArray??new JArray()){
                    string name=(string)snapshot;
                    if(!System.Text.RegularExpressions.Regex.IsMatch(name??"","^Inlay\\.report-recovery\\.v1\\.[a-f0-9]{64}\\.json\\z"))
                        throw new Ice.BLException("Invalid report recovery snapshot receipt.");
                    if(!retained.Any(r=>(string)r["id"]==name))
                        retained.Add(new JObject{
                            ["kind"]="report-recovery",
                            ["id"]=name,
                            ["reason"]="Original report layout preserved before reviewed repair. Kept after app deletion."
                        });
                }
                if(report!=null&&!retained.Any(r=>(string)r["kind"]=="report-cache"&&(string)r["id"]==report))
                    retained.Add(new JObject{
                        ["kind"]="report-cache",
                        ["id"]=report,
                        [
                            "reason"
                        ]="SSRS retains its published report cache. An ownership receipt is kept so an identical reinstall can reuse it; changed cache content is refused."
                    });
                if ((string)b["kind"] == "named-search" || (string)b["kind"] == "quick-search") {
                    string id=(string)b["installedSearch"];
                    if ((string)b["company"]!=company
                        || !System.Text.RegularExpressions.Regex.IsMatch(id??"","^InlayS[a-f0-9]{24}\\z"))
                        throw new Ice.BLException("Invalid search ownership receipt.");
                    add("search",id,true,"installedSearch");
                }
                if ((string)b["kind"] == "menu") {
                    string id=(string)b["installedMenu"];
                    if((string)b["company"]!=company||!System.Text.RegularExpressions.Regex.IsMatch(id??"","^IM[A-F0-9]{6}\\z"))
                        throw new Ice.BLException("Invalid menu ownership receipt.");
                    add("menu",id,true,"installedMenu");
                }
                if ((string)b["kind"] == "bpm") {
                    Guid id;
                    if((string)b["company"]!=company||!Guid.TryParse((string)b["installedDirective"],out id))
                        throw new Ice.BLException("Invalid BPM ownership receipt.");
                    add("bpm",id.ToString(),true,"installedDirective");
                    foreach(var form in b["forms"] as JArray??new JArray()){
                        string formId=(string)form["installedForm"];
                        if((string)form["company"]!=company
                            ||!System.Text.RegularExpressions.Regex.IsMatch(formId??"","^IF[a-f0-9]{13}\\z"))
                            throw new Ice.BLException("Invalid BPM form ownership receipt.");
                        add("bpm-form",formId,true,"installedForm");
                    }
                    foreach(var hold in b["holds"] as JArray??new JArray()){
                        string holdId=(string)hold["installedHold"];
                        if((string)hold["company"]!=company
                            ||!System.Text.RegularExpressions.Regex.IsMatch(holdId??"","^IH[a-f0-9]{18}\\z"))
                            throw new Ice.BLException("Invalid BPM hold ownership receipt.");
                        add("bpm-hold",holdId,true,"installedHold");
                    }
                }
                if ((string)b["kind"] == "schedule") {
                    string id=(string)b["installedSchedule"];
                    if((string)b["company"]!=company
                        ||!System.Text.RegularExpressions.Regex.IsMatch(id??"","^InlayT[a-f0-9]{24}\\z"))
                        throw new Ice.BLException("Invalid schedule ownership receipt.");
                    add("schedule",id,true,"installedSchedule");
                }
                if ((string)b["kind"] == "layer") {
                    string id=(string)b["installedLayer"];
                    if ((string)b["company"]!=company
                        || !System.Text.RegularExpressions.Regex.IsMatch(id??"","^InlayL[a-f0-9]{24}\\z"))
                        throw new Ice.BLException("Invalid customization layer ownership receipt.");
                    add("layer",id,true,"installedLayer");
                }
                if ((string)b["kind"] == "native-app") {
                    string view = (string)b["installedView"], menu = (string)b["installedMenu"];
                    if ((string)b["company"] != company || !System.Text.RegularExpressions.Regex.IsMatch(
                        view ?? "", "^Ice\\.UIDbd\\.InlayA[a-f0-9]{24}\\z"
                    ) || !System.Text.RegularExpressions.Regex.IsMatch(menu ?? "", "^IA[A-F0-9]{6}\\z"))
                        throw new Ice.BLException("Invalid native ownership receipt.");
                    add("native-app", view, true, "installedView"); add("native-menu", menu, true, "installedMenu");
                }
            }
            foreach (var field in new[] { "id", "originalId" }) {
                var id = (string)version.Value[field];
                Guid parsed;
                if (id != null && !Guid.TryParse(id, out parsed))
                    throw new Ice.BLException("Invalid stored package identity.");
                add("package", id, true, "");
            }
        }
        var plan = new JObject {
            ["appId"] = appId,
            ["name"] = app["name"],
            ["versions"] = new JArray(selected.Select(p => p.Name)),
            ["resources"] = resources,
            ["retained"] = retained,
            ["registryHash"] = registryHash
        };
        if (deletingVersion) { plan["revision"] = revision; plan["activeRevision"] = app["active"]; }
        // "Also remove this app's saved data" (whole-app delete, payload removeData): exactly what would be removed, in
        // the plan so its hash covers it: the app's data store revisions and every user's saved state for the app.
        // Other installed apps whose saved records name this app are listed and never touched.
        if (removingData) plan["dataRemoval"] = dataRemovalPlan((string)retainedData["storeName"]);
        plan["resourceImpact"]=resourceImpact(appId,deletingVersion?revision:null);protectRequired((JArray)plan["resourceImpact"]);
        plan["planHash"] = hash(utf8(json(plan))); return plan;
    };
    // unchanged-reports.cs: declares unchangedReportReceipts.
    //#include unchanged-reports.cs
    Func<JObject,JObject,JArray,JArray> preserveReports=(app,version,queries)=>{
        var active=app["versions"]?[(string)app["active"]??""] as JObject;
        if(active==null||(bool?)app["enabled"]!=true||app["recoveryRequired"]!=null||app["entryTransition"]!=null)
            throw new Ice.BLException("Preserving reports requires an enabled active version without unresolved recovery.");
        var candidateContext=UsePackageContext(acquireVersion(version));
        var activeContext=UsePackageContext(acquireVersion(active));
        var retained=unchangedReportReceipts(
            parseObject(candidateContext.Manifest),
            parseObject(activeContext.Manifest),
            active["bindings"] as JArray??new JArray(),
            queries,
            path=>candidateContext.Read(path).SequenceEqual(activeContext.Read(path)));
        var check=this.ThisLib.Reports(acquireVersion(version),json(queries),"verify-definition",json(retained),"");
        if(!check.oSuccess)throw new Ice.BLException(check.oMessage);
        var definitions=JArray.Parse(check.oBindings);
        foreach(var receipt in retained){
            var definition=definitions.SingleOrDefault(b=>(string)b["id"]==(string)receipt["id"]);
            if(definition==null||(string)definition["observedState"]!="present"||new[]{
                "installedReport","company","marker","fingerprint","queryId"
            }.Any(k=>(string)definition[k]!=(string)receipt[k]))
                throw new Ice.BLException("Native report definition differs from the active report. Full verification is required.");
            receipt["observedState"]="present";
        }
        return retained;
    };
    // A schedule's run state changes with every run, so it is shown for review
    // but left out of plan hashes. Review blocks while a run is active; the
    // queued job checks again itself (activate.run, repair.run) and refuses
    // with a retryable message rather than "plan changed".
    Func<JToken,string> planDigest=reviewedPlan=>{
        var stablePlan=(JContainer)reviewedPlan.DeepClone();
        foreach(var scheduleNode in stablePlan.DescendantsAndSelf().OfType<JObject>().Where(node=>
            (string)node["kind"]=="schedule").ToList()){
            scheduleNode.Remove("processing");
            scheduleNode.Remove("runningTasks");
        }
        return hash(utf8(json(stablePlan)));
    };
    bool reviewingPlan=!operation.EndsWith(".run",StringComparison.Ordinal);
    Func<JObject,JObject,bool,JObject> componentPlan=(app,version,repairing)=>{
        if ((bool?)version["deletionPending"] == true) throw new Ice.BLException("Finish deleting this version before activating or repairing it.");
        var packageContext = acquireVersion(version);
        var encoded=packageContext;var validated=this.ThisLib.ValidatePackage(encoded);if(!validated.oSuccess)throw new Ice.BLException(validated.oMessage);
        var manifest=parseObject(validated.oManifest);var meta=manifest["inlay"] as JObject??new JObject();
        meta["name"]=meta["name"]??manifest["appId"];meta["dependencies"]=meta["dependencies"]??new JArray();meta["framework"]=2;
        if((string)manifest["appId"]!=appId
            ||packageKind(version)!=((string)manifest["kind"]??"app")
            ||!JToken.DeepEquals(manifest["packages"]??new JObject(),resourceDeclarations(version))
            ||!JToken.DeepEquals(meta,version["metadata"]))
            throw new Ice.BLException("Stored metadata differs from its immutable package. Nothing was changed.");
        // A plan sees every version's receipts. Each native receipt says whether the planned version
        // wrote it, so NativeApps can recognise its own route when the receipt alone cannot tell.
        // Other modes pass only the version's own receipts, untagged.
        var owned=new JArray(((JObject)app["versions"]).Properties().SelectMany(v=>(v.Value["bindings"] as JArray??new JArray())
            .Select(b=>{var c=b.DeepClone();if((string)c["kind"]=="native-app")c["planVersion"]=Object.ReferenceEquals(v.Value,version);return c;})));
        var current=version["bindings"] as JArray??new JArray();var planned=new JArray();var groups=new JArray();
        Action<string,string,bool,Func<string>> plan=(kind,title,present,readPlan)=>{
            if(!present)return;var group=new JObject{["kind"]=kind,["title"]=title,["state"]="ready",["bindings"]=new JArray()};
            try{
                var inspectedBindings=JArray.Parse(readPlan());
                group["bindings"]=inspectedBindings;
                if(kind=="schedule"&&reviewingPlan&&inspectedBindings.Any(b=>(bool?)b["processing"]==true))
                    throw new Ice.BLException(
                        "The Task Agent is dispatching a declared schedule. Wait for it to settle and review again."
                    );
                foreach(var binding in inspectedBindings)planned.Add(binding.DeepClone());
            }
            catch(Exception ex){
                group["state"]="blocked";
                group["message"]=ex is Ice.BLException
                    ?ex.Message
                    :"Native planning failed. Inspect server diagnostics before changing this component.";
                if(!(ex is Ice.BLException))Ice.Diagnostics.Log.WriteEntry("Inlay component plan "+kind+": "+ex);
            }
            groups.Add(group);
        };
        plan(
            "function",
            "Function libraries",
            meta["dependencies"]?.HasValues==true||meta["backends"]!=null,
            ()=>{
                var r=this.ThisLib.Backends(encoded,"plan",json(owned),"");
                if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
                if(repairing)protectActiveBackends(app,JArray.Parse(r.oBindings));
                return r.oBindings;
            }
        );
        plan("query","Queries",meta["queries"]!=null,()=>{
            var r=this.ThisLib.Queries(encoded,"plan",json(owned),"");
            if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
            return r.oBindings;
        });
        bool retainingReports=!repairing&&(string)payload["reportPolicy"]=="preserve-unchanged";
        plan("report","Reports",meta["reports"]!=null,()=>{
            if(retainingReports)return json(preserveReports(app,version,planned));
            var r=this.ThisLib.Reports(encoded,json(planned),repairing?"repair-plan":"plan-definition",json(owned),"");
            if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
            return r.oBindings;
        });
        if(!repairing)
            foreach(var reportGroup in groups.Where(g=>(string)g["kind"]=="report"&&(string)g["state"]=="ready"))
                reportGroup["message"]=retainingReports
                    ?"Preserve unchanged reports without writing them. Native definitions checked; RDL content is NOT freshly verified."
                    :"Native definition checked; full RDL verification runs on the Task Agent before changes.";
        plan("search","Named and Quick Searches",meta["searches"]!=null,()=>{
            var r=this.ThisLib.Searches(encoded,"plan",json(owned),json(planned),"");
            if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
            return r.oBindings;
        });
        plan("native-app","Native dashboards",meta["nativeApps"]!=null,()=>{
            var r=this.ThisLib.NativeApps(encoded,"plan",json(owned),(string)app["accessMenu"],"");
            if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
            return r.oBindings;
        });
        plan("layer","Customization layers",meta["layers"]!=null,()=>{
            var r=this.ThisLib.Layers(encoded,"plan",json(owned),"");
            if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
            return r.oBindings;
        });
        // The plan gets the same menu-former hints as the apply (menuOperation), so the review shows the menu ID a
        // reinstall after a whole-app delete will really reuse.
        plan("menu","Menu entries",meta["menus"]!=null,()=>{var r=this.ThisLib.Menus(encoded,"plan",json(new JArray(current.Concat(menuEntryReceipts(app,version,repairing)).Concat(formerMenuHints()).Concat(heldMenuHints(app)))),json(planned),(string)app["accessMenu"],"");if(!r.oSuccess)throw new Ice.BLException(r.oMessage);return r.oBindings;});
        plan("bpm","BPM directives",meta["bpm"]!=null,()=>{
            var r=this.ThisLib.Bpm(encoded,"plan",json(current),"");
            if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
            return r.oBindings;
        });
        plan("schedule","Scheduled Functions",meta["schedules"]!=null,()=>{
            var r=this.ThisLib.Schedules(encoded,"plan",json(current),json(planned),(string)app["accessMenu"],"");
            if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
            return r.oBindings;
        });
        if(packageKind(version)=="resources")return new JObject{["components"]=groups,["canApply"]=true,["nativePlanHash"]=planDigest(groups)};
        var data=this.ThisLib.Data(
            appId,
            "inspect",
            json(meta["configuration"] as JObject??new JObject()),
            json(meta["seedData"] as JObject??new JObject()),
            "{}",
            (string)app["accessMenu"]
        );
        var dataState=new JObject{
            ["kind"]="data",
            ["title"]="Saved settings and records",
            ["state"]="ready",
            ["bindings"]=new JArray(),
            ["message"]="Initialize missing defaults and seed records; retain saved values and deletions."
        };
        if(!data.oSuccess){
            dataState["state"]="blocked";
            dataState["message"]=data.oMessage;
        }else{
            var snapshot=parseObject(data.oData);
            dataState["dataPlanHash"]=snapshot["planHash"];
            if((bool?)snapshot["conflict"]==true){
                dataState["state"]="blocked";
                dataState["message"]="Saved-data revisions conflict. Reconcile saved data before activation.";
            }
        }
        groups.Add(dataState);
        var resultPlan=new JObject{["components"]=groups,["canApply"]=groups.All(g=>(string)g["state"]=="ready")};
        resultPlan["nativePlanHash"]=planDigest(resultPlan);
        return resultPlan;
    };
    Func<JObject> activationPlan=()=>{
        string reportPolicy=(string)payload["reportPolicy"]??"verify";
        if(reportPolicy!="verify"&&reportPolicy!="preserve-unchanged")throw new Ice.BLException("Unknown report activation policy.");
        validateIdentity();var app=apps[appId] as JObject;var version=app?["versions"]?[revision] as JObject;
        if(version==null)throw new Ice.BLException("Version is not installed.");
        // A version stored before Inlay checked inlay.target at install is checked here (see installPackage).
        string storedTarget=version["metadata"]?["target"]?.Type==JTokenType.String?(string)version["metadata"]["target"]:"",runningTarget="__NATIVE_TARGET__";
        Func<string,string> storedRelease=buildLane=>buildLane=="epicor-11.3.200-ef6"
            ?"2024.2"
            :buildLane=="epicor-12.1-ef6"
            ?"2025.2"
            :buildLane=="epicor-12.2-efcore"
            ?"2026.100"
            :buildLane;
        if(storedTarget.Length>0&&!runningTarget.StartsWith("__")&&storedTarget!=runningTarget)
            throw new Ice.BLException("This version was built for Epicor Kinetic "+storedRelease(storedTarget)
                +"; this system runs Kinetic "+storedRelease(runningTarget)
                +". Install and activate the package built for this version.");
        // Switching to another version must not pin a shared component build; the active version can be re-enabled.
        if(revision!=(string)app["active"])refuseSharedComponentPins((string)app["name"]??appId,resourceDeclarations(version),version["providers"]);
        var schedules=version["metadata"]?["schedules"] as JArray??new JArray();
        var previous=app["versions"]?[(string)app["active"]??""]?["metadata"]?["schedules"] as JArray??new JArray();
        var plan=new JObject{
            ["appId"]=appId,
            ["revision"]=revision,
            ["packageHash"]=version["sha256"],
            ["registryHash"]=registryHash,
            ["previousRevision"]=app["active"],
            ["schedules"]=schedules.DeepClone(),
            ["previousSchedules"]=previous.DeepClone(),
            ["dependencies"]=version["metadata"]?["dependencies"]?.DeepClone()??new JArray()
        };
        plan["reportPolicy"]=reportPolicy;
        var reviewedPlacement=activationPlacement(app,version);
        if(reviewedPlacement.Count>0)plan["menuPlacement"]=reviewedPlacement;
        // Every rollback is reviewed and confirmed, even when it changes no Kinetic component (isRollback).
        plan["rollback"]=isRollback(app,revision);
        plan["resourceDependencies"]=requiredResourcePlan(version);
        plan["resourceImpact"]=resourceActivationImpact(appId,revision);
        plan["bpm"]=version["metadata"]?["bpm"]?.DeepClone()??new JArray();
        plan["previousBpm"]=app["versions"]?[(string)app["active"]??""]?["metadata"]?["bpm"]?.DeepClone()??new JArray();
        plan["menus"]=version["metadata"]?["menus"]?.DeepClone()??new JArray();
        plan["previousMenus"]=app["versions"]?[(string)app["active"]??""]?["metadata"]?["menus"]?.DeepClone()??new JArray();
        plan["previousDependencies"]=app["versions"]?[(string)app["active"]??""]?["metadata"]?["dependencies"]?.DeepClone()??new JArray();
        var native=componentPlan(app,version,false);
        plan["components"]=native["components"];
        plan["canApply"]=native["canApply"];
        plan["nativePlanHash"]=native["nativePlanHash"];
        var previousEffects=new JArray();var previousRevision=(string)app["active"]??"";var previousVersion=app["versions"]?[previousRevision] as JObject;
        if(previousVersion!=null&&previousRevision!=revision){
            // Acquired only by a check that runs: checkPrevious returns before readPlan
            // when the previous version declares nothing of that kind.
            Func<System.Data.DataSet> oldPackage=()=>acquireVersion(previousVersion);var oldOwned=json(previousVersion["bindings"] as JArray??new JArray());
            Action<string,string,Func<string>> checkPrevious=(kind,title,readPlan)=>{
                if(!(previousVersion["metadata"]?[
                    kind=="bpm"?"bpm":kind=="menu"?"menus":kind=="native-app"?"nativeApps":"schedules"
                ] as JArray
                    ??new JArray()).HasValues)
                    return;
                var group=new JObject{["kind"]=kind,["title"]="Previous version: "+title,["state"]="ready",["bindings"]=new JArray()};
                try{
                    var bindings=JArray.Parse(readPlan());
                    foreach(var binding in bindings)binding["enabledIntent"]=false;
                    group["bindings"]=bindings;
                    if(reviewingPlan&&bindings.Any(b=>(bool?)b["processing"]==true))
                        throw new Ice.BLException(
                            "The Task Agent is dispatching a previous-version schedule. Wait for it to settle and review again."
                        );
                }
                catch(Exception ex){
                    group["state"]="blocked";
                    group["message"]=ex is Ice.BLException
                        ?ex.Message
                        :"Previous-version state could not be verified. Inspect before switching versions.";
                }
                previousEffects.Add(group);
            };
            checkPrevious("menu","menu entries",()=>{
                var r=this.ThisLib.Menus(
                    oldPackage(),
                    "plan-disable",
                    json(new JArray(JArray.Parse(oldOwned).Concat(entryReceipts(app)))),
                    oldOwned,
                    (string)app["accessMenu"],
                    ""
                );
                if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
                return r.oBindings;
            });
            checkPrevious("native-app","native launch routes",()=>nativeOperation(app,previousVersion,"plan"));
            checkPrevious("bpm","BPM directives",()=>{
                var r=this.ThisLib.Bpm(oldPackage(),"plan",oldOwned,"");
                if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
                return r.oBindings;
            });
            checkPrevious("schedule","scheduled Functions",()=>{
                var r=this.ThisLib.Schedules(oldPackage(),"plan",oldOwned,oldOwned,(string)app["accessMenu"],"");
                if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
                return r.oBindings;
            });
        }
        plan["previousEffects"]=previousEffects;plan["canApply"]=(bool)plan["canApply"]&&previousEffects.All(g=>(string)g["state"]=="ready");
        plan["planHash"]=planDigest(plan);return plan;
    };
    Func<JObject> repairPlan=()=>{
        validateIdentity();var app=apps[appId] as JObject;var version=app?["versions"]?[revision] as JObject;
        if(version==null)throw new Ice.BLException("Version is not installed.");
        var native=componentPlan(app,version,true);bool enabled=(bool?)app["enabled"]==true&&(string)app["active"]==revision;
        var activeBindings=app["versions"]?[(string)app["active"]??""]?["bindings"] as JArray??new JArray();
        foreach(var group in (JArray)native["components"])foreach(var binding in (JArray)group["bindings"])
            if(binding["enabledIntent"]!=null&&!enabled){
                bool sharedNative=(bool?)app["enabled"]==true
                    &&(string)binding["kind"]=="native-app"
                    &&activeBindings.Any(b=>(string)b["kind"]=="native-app"&&sameNativeRoute(b,binding));
                binding["enabledIntent"]=sharedNative;
            }
        var plan=new JObject{
            ["appId"]=appId,
            ["revision"]=revision,
            ["packageHash"]=version["sha256"],
            ["registryHash"]=registryHash,
            ["activeRevision"]=app["active"],
            ["appEnabled"]=app["enabled"],
            ["enableSelectedEffects"]=enabled,
            ["components"]=native["components"],
            ["canApply"]=native["canApply"],
            ["operation"]="repair",
            ["resourceDependencies"]=requiredResourcePlan(version)
        };
        plan["planHash"]=planDigest(plan);return plan;
    };
    // Inspection runs the same native readback used to open/activate a package,
    // but collects independent failures instead of hiding everything after one.
    Func<JObject> inspectVersion=()=>{
        requireAdmin();validateIdentity();var app=apps[appId] as JObject;var version=app?["versions"]?[revision] as JObject;
        if(version==null)throw new Ice.BLException("Version is not installed.");
        var packageContext = acquireVersion(version);
        var package=packageContext;var validated=this.ThisLib.ValidatePackage(package);if(!validated.oSuccess)throw new Ice.BLException(validated.oMessage);
        var meta=version["metadata"] as JObject??new JObject();
        var owned=version["bindings"] as JArray??new JArray();
        string receipt=json(owned);
        var checks=new JArray();
        Action<string,string,JArray,Func<string>> inspect=(kind,title,declaredItems,verify)=>{
            if(declaredItems.Count==0)return;
            var item=new JObject{
                ["kind"]=kind,
                ["title"]=title,
                ["declared"]=declaredItems.DeepClone(),
                ["state"]="verified",
                ["message"]="Native readback matches this package."
            };
            try{
                item["bindings"]=JArray.Parse(verify());
            }catch(Exception ex){
                item["state"]=kind=="report"&&ex.Message.StartsWith(
                    "SSRS_RDL_READ_UNAVAILABLE:",StringComparison.Ordinal
                )?"unavailable":"attention";
                item["message"]=ex is Ice.BLException
                    ?ex.Message
                    :"Native inspection failed. Review server diagnostics before changing this component.";
                if(!(ex is Ice.BLException))Ice.Diagnostics.Log.WriteEntry("Inlay inspection "+kind+": "+ex);
            }
            checks.Add(item);
        };
        Func<string,JArray> declared=key=>meta[key] as JArray??new JArray();
        inspect(
            "function",
            "Function libraries and contracts",
            declared("dependencies"),
            ()=>{
                var r=this.ThisLib.Backends(package,"verify",receipt,"");
                if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
                return r.oBindings;
            }
        );
        inspect("query","Queries and update directives",declared("queries"),()=>{
            var r=this.ThisLib.Queries(package,"verify",receipt,"");
            if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
            return r.oBindings;
        });
        inspect("report","Reports",declared("reports"),()=>{
            var r=this.ThisLib.Reports(package,receipt,"verify",receipt,"");
            if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
            return r.oBindings;
        });
        inspect("search","Named and Quick Searches",declared("searches"),()=>{
            var r=this.ThisLib.Searches(package,"verify",receipt,receipt,"");
            if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
            return r.oBindings;
        });
        // Only the active version of an enabled app may have enabled menus,
        // directives, schedules and launch routes. Another version's route may
        // stay enabled only when it is the active version's identical route.
        bool activeEnabled=(bool?)app["enabled"]==true&&(string)app["active"]==revision;
        var activeRoutes=(bool?)app["enabled"]==true
            ?(app["versions"]?[(string)app["active"]??""]?["bindings"] as JArray??new JArray()).Where(b=>
                (string)b["kind"]=="native-app").ToList()
            :new List<JToken>();
        Func<JToken,bool> routeExpectedEnabled=b=>activeEnabled||activeRoutes.Any(a=>sameNativeRoute(a,b));
        inspect("native-app","Native dashboards",declared("nativeApps"),()=>{
            var r=this.ThisLib.NativeApps(package,"verify",receipt,(string)app["accessMenu"],"");
            if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
            var route=JArray.Parse(r.oBindings).FirstOrDefault(b=>(bool?)b["observedEnabled"]!=routeExpectedEnabled(b));
            if(route!=null)
                throw new Ice.BLException(routeExpectedEnabled(route)
                    ?"Native launch route is disabled. Repair this version before opening it."
                    :"Native launch route is enabled, but this version is not the active enabled version. Disable it or repair the app.");
            return r.oBindings;
        });
        // Ownership and routes verified, but Inlay's active host entry template
        // was unreadable (setup incomplete or an older release): say so.
        var nativeCheck=checks.OfType<JObject>().LastOrDefault(c=>(string)c["kind"]=="native-app");
        var uncheckedEntry=
            (string)nativeCheck?["state"]=="verified"?(nativeCheck["bindings"] as JArray??new JArray()).FirstOrDefault(b=>
                b["templateCheck"]!=null):null;
        if(uncheckedEntry!=null){
            nativeCheck["state"]="unavailable";
            nativeCheck["message"]=
                "Ownership and launch routes verified. Whether the host entry view uses Inlay's current template could not be checked: "
                +(string)uncheckedEntry["templateCheck"]["message"];
        }
        inspect("layer","Customization layers",declared("layers"),()=>{
            var r=this.ThisLib.Layers(package,"verify",receipt,"");
            if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
            return r.oBindings;
        });
        inspect("menu","Menu entries",declared("menus"),()=>menuOperation(app,version,activeEnabled?"verify":"verify-disabled"));
        inspect("bpm","BPM directives",declared("bpm"),()=>bpmOperation(version,activeEnabled?"verify":"verify-disabled"));
        inspect("schedule","Scheduled Functions",declared("schedules"),()=>scheduleOperation(app,version,activeEnabled?"verify":"verify-disabled",""));
        // Who may use the app follows its menu items and the folders above them (app-access.cs). Inlay keeps
        // what the administrator set; Inspect reports items nobody can reach (missing or disabled item or
        // folder) and items whose own code differs from a folder's, since a user needs every one of them.
        var inspectItems=describeAppItems(app).OfType<JObject>().ToList();
        if(inspectItems.Count>0){
            Func<JObject,string> itemProblem=item=>{
                if((bool?)item["found"]!=true)return "missing";
                if((bool?)item["enabled"]!=true)return "disabled";
                if((bool?)item["loop"]==true)return "its folders form a loop";
                var bad=((JArray)item["folders"]).OfType<JObject>().FirstOrDefault(f=>(bool?)f["found"]!=true||(bool?)f["enabled"]!=true||(bool?)f["isFolder"]!=true);
                if(bad!=null)return "folder "+(string)bad["id"]+((bool?)bad["found"]!=true?" is missing":(bool?)bad["isFolder"]!=true?" is not a folder":" is disabled");
                if((bool?)item["hidden"]==true)return "it is marked \"do not display\" in Menu Maintenance, so the Kinetic menu leaves it out";
                if(!String.Equals((string)item["root"],"MAINMENU",StringComparison.OrdinalIgnoreCase))
                    return "its folders do not lead to the main menu (they end at "+((string)item["root"]??"no folder")+")";
                return null;
            };
            var unreachable=inspectItems.Where(i=>itemProblem(i)!=null).Select(i=>new JObject{["id"]=i["id"],["problem"]=itemProblem(i)}).ToList();
            var differing=inspectItems.Where(i=>itemProblem(i)==null)
                .Select(i=>new JObject{
                    ["id"]=i["id"],["securityCode"]=i["securityCode"],
                    // Every company folder above the item. System-wide folders (company "", such as MAINMENU with
                    // SEC000) are shared by all companies and left out, or every app would warn.
                    ["folders"]=new JArray(((JArray)i["folders"]).OfType<JObject>()
                        .Where(f=>!String.IsNullOrEmpty((string)f["company"]))
                        .Where(f=>!String.Equals((string)f["securityCode"],(string)i["securityCode"],StringComparison.OrdinalIgnoreCase))
                        .Select(f=>new JObject{["id"]=f["id"],["securityCode"]=f["securityCode"]}))
                })
                .Where(d=>((JArray)d["folders"]).Count>0).ToList();
            var placement=new JObject{
                ["kind"]="access-items",
                ["title"]="Menu items and folders",
                ["declared"]=new JArray(),
                ["state"]="verified",
                ["items"]=new JArray(inspectItems.Select(i=>i.DeepClone())),
                ["message"]="Users need the code of one of these items and of every folder above it."
            };
            var notes=new List<string>();
            // A disabled app's own menu items are switched off on purpose; the remedy is Enable, not Repair.
            bool appDisabled=(bool?)app["enabled"]!=true;
            var otherProblems=appDisabled?unreachable.Where(u=>(string)u["problem"]!="disabled").ToList():unreachable;
            if(unreachable.Count==inspectItems.Count&&appDisabled){
                placement["state"]="attention";
                notes.Add("This app is disabled, so its menu items are switched off and nobody can open it. Enable the app in Applications to let users open it again."
                    +(otherProblems.Count>0
                        ?" After enabling it, also check "+String.Join("; ",otherProblems.Select(u=>(string)u["id"]+" ("+(string)u["problem"]+")"))
                            +": Repair re-creates a missing item; restore or enable the folder in Menu Maintenance."
                        :""));
            }else if(unreachable.Count==inspectItems.Count){
                placement["state"]="attention";
                notes.Add("Nobody can open this app from a menu item: "+String.Join("; ",unreachable.Select(u=>(string)u["id"]+" "+(string)u["problem"]))
                    +". Repair re-creates a missing item; restore or enable the folder in Menu Maintenance.");
            }else if(unreachable.Count>0){
                placement["state"]="warning";
                notes.Add("Nobody can open the app from "+String.Join("; ",unreachable.Select(u=>(string)u["id"]+" ("+(string)u["problem"]+")"))+".");
            }
            if(differing.Count>0){
                if((string)placement["state"]=="verified")placement["state"]="warning";
                notes.Add("An item's code differs from a folder above it: "+String.Join("; ",differing.Select(d=>(string)d["id"]+" ("+(string)d["securityCode"]+") under "
                    +String.Join(", ",((JArray)d["folders"]).Select(f=>(string)f["id"]+" ("+(string)f["securityCode"]+")"))))
                    +". Kinetic shows the item, in its menu and its menu search, only to a user who has every one of these codes; change them in Security or Menu Maintenance if that is not intended.");
            }
            // Everyone passes when, for some reachable item, its code and every folder's code let all users in.
            // Expected for apps meant for everyone; said so the administrator can tell.
            var everyoneItem=inspectItems.FirstOrDefault(i=>itemProblem(i)==null&&accessEveryone((string)i["securityCode"])
                &&((JArray)i["folders"]).OfType<JObject>().All(f=>accessEveryone((string)f["securityCode"])));
            placement["everyone"]=everyoneItem!=null;
            if(everyoneItem!=null){
                if((string)placement["state"]=="verified")placement["state"]="warning";
                notes.Add("Every user in this company can use this app, through "+(string)everyoneItem["id"]
                    +": its code and every folder's code let all users in. Narrow one of them in Security Maintenance if that is not intended.");
            }
            if(notes.Count>0)placement["message"]=String.Join(" ",notes);
            placement["unreachable"]=new JArray(unreachable);
            placement["differing"]=new JArray(differing);
            checks.Add(placement);
        }
        if(packageKind(version)=="resources"){
            var resourceReport=new JObject{
                ["appId"]=appId,
                ["revision"]=revision,
                ["kind"]="resources",
                ["activeRevision"]=app["active"],
                ["appEnabled"]=app["enabled"],
                ["packageHash"]=version["sha256"],
                ["registryHash"]=registryHash,
                ["checks"]=new JArray(new JObject{
                    ["kind"]="package",
                    ["title"]="Resource package integrity",
                    ["state"]="verified",
                    ["message"]="Manifest and file inventory verified; resources have no executable or native startup checks."
                }),
                ["healthy"]=true,
                ["resourceImpact"]=resourceImpact(appId,revision),
                ["checkedAtUtc"]=DateTime.UtcNow
            };
            if(meta["builtWith"] is JObject)resourceReport["builtWith"]=meta["builtWith"].DeepClone();
            return resourceReport;
        }
        var data=this.ThisLib.Data(
            appId,
            "inspect",
            json(meta["configuration"] as JObject??new JObject()),
            json(meta["seedData"] as JObject??new JObject()),
            "{}",
            (string)app["accessMenu"]
        );
        var dataCheck=new JObject{
            ["kind"]="data",
            ["title"]="Saved settings and records",
            ["declared"]=new JArray(),
            ["state"]="verified",
            ["message"]="Saved data is consistent; inspection does not change it."
        };
        if(!data.oSuccess){
            dataCheck["state"]="attention";
            dataCheck["message"]=data.oMessage;
        }else{
            var snapshot=parseObject(data.oData);
            dataCheck["revisionCount"]=snapshot["revisionCount"];
            if((bool?)snapshot["conflict"]==true){
                dataCheck["state"]="attention";
                dataCheck["message"]=
                    "Concurrent saved-data revisions require review. Use Inspect saved data to reconcile them.";
            }
        }
        checks.Add(dataCheck);
        // A stored version that is not the active one is checked as if it were installed, so a component that is only
        // created when the version is activated fails its readback. Those exact "not created yet" texts (backends.cs,
        // queries.cs, reports.cs, native-apps.cs, menus.cs) get their own neutral state, "added", with what activating
        // does. Any other failure on such a version still needs attention. Applications uses the same texts
        // (web/review-text.mjs notYetCreated).
        if(revision!=(string)app["active"]){
            var notYetCreated=new Dictionary<string,string>(StringComparer.Ordinal){
                ["Backend is not installed. Activate this version first."]="Stored, not active yet. Activating this version installs its Function library.",
                ["Backend is not published. Activate this version to finish installation."]="Stored, not active yet. Activating this version publishes its Function library.",
                ["Query is not installed. Activate this version first."]="Stored, not active yet. Activating this version creates its queries.",
                ["Report is not installed. Activate this version first."]="Stored, not active yet. Activating this version creates its reports.",
                ["Native application ownership was not recorded before provisioning."]="Stored, not active yet. Activating this version creates its dashboards.",
                ["Menu target must be a verified owned dashboard or layer."]="Stored, not active yet. Activating this version sets up its menu items."};
            foreach(var c in checks.OfType<JObject>()){string plain;if((string)c["state"]=="attention"&&notYetCreated.TryGetValue(((string)c["message"]??"").Trim(),out plain)){c["state"]="added";c["message"]=plain;}}
        }
        // Healthy: nothing needs attention. Groups only waiting for activation do not count against it.
        var report=new JObject{["appId"]=appId,["revision"]=revision,["activeRevision"]=app["active"],["appEnabled"]=app["enabled"],["packageHash"]=version["sha256"],["registryHash"]=registryHash,["checks"]=checks,["healthy"]=checks.All(c=>(string)c["state"]=="verified"||(string)c["state"]=="added"||(string)c["state"]=="warning"),["activationPending"]=checks.Any(c=>(string)c["state"]=="added")};
        report["inspectionHash"]=hash(utf8(json(report)));report["checkedAtUtc"]=DateTime.UtcNow;
        // The Inlay the package was built with (inlay.builtWith), when it recorded one. Applications compares it with
        // the running Inlay and shows a notice; it is not a check and does not affect health.
        if(meta["builtWith"] is JObject)report["builtWith"]=meta["builtWith"].DeepClone();
        return report;
    };
    // User-specific responses use opaque encrypted files; recovery never reruns
    // the original operation. AES-GCM nonce (12) and tag (16) follow its format.
    Func<string,string> responseName = id => {
        Guid parsed; if (!Guid.TryParseExact(id ?? "", "D", out parsed)) throw new Ice.BLException("Invalid response identity.");
        return "Inlay.reply.v1." + hash(utf8(company + "\n" + Session.UserID + "\n" + id)) + ".bin";
    };
    Func<string,JObject> inspectResponse = id => {
        string name = responseName(id); JObject file = null;
        this.CallService<Ice.Contracts.FileStoreSvcContract>(svc => {
            var matches = svc.ReadAllFilesByKey(searchFieldKey:"FileName", value:name).Where(row => row.FileName == name).ToList();
            if (matches.Count > 1) throw new Ice.BLException("Ambiguous result files; inspect before cleanup.");
            if (matches.Count == 1) {
                var bytes = readBytes(matches[0].SysRowID);
                file = new JObject { ["format"] = "inlay-result-aes-gcm-1", ["responseId"] = id,
                    ["source"] = new JObject {
                        ["plugin"] = "FerryStorage/FerryPlugin_FileStore",
                        ["location"] = new JObject { ["id"] = matches[0].SysRowID.ToString() }
                    },
                    ["descriptor"] = new JObject { ["byteLength"] = bytes.LongLength, ["sha256"] = hash(bytes) } };
            }
        }); return file;
    };
    if (!operation.StartsWith("response.", StringComparison.Ordinal) && request["transferKey"] != null && inspectResponse(requestId) != null)
        throw new Ice.BLException("This request already has a completed response file. Recover that response; its operation was not replayed.");
    Newtonsoft.Json.Linq.JToken result = null;
    if (operation == "response.inspect" || operation == "response.close") {
        var file = inspectResponse((string)payload["responseId"]);
        if (operation == "response.close" && file != null) {
            string id = (string)file["source"]["location"]["id"];
            if ((string)payload["sourceId"] != id || (string)payload["sha256"] != (string)file["descriptor"]["sha256"])
                throw new Ice.BLException("Result cleanup identity or content differs from its receipt.");
            mayHaveCommitted = true;
            this.CallService<Ice.Contracts.FileStoreSvcContract>(svc => svc.Delete(new Guid(id)));
            if (inspectResponse((string)payload["responseId"]) != null) throw new Ice.BLException("Result cleanup was not confirmed.");
            result = new JObject { ["status"] = "closed" };
        } else result = new JObject { ["exists"] = file != null, ["file"] = file };
    } else if(operation=="package.acquisitions.inspect"||operation=="package.acquisitions.close") {
        var acquisition=readAcquisitionJournal((string)payload["responseId"]);
        string acquiredHash=acquisition==null?null:hash(utf8(json(acquisition)));
        if(operation=="package.acquisitions.close"){
            if(acquisition==null
                ||(string)payload["expectedHash"]!=acquiredHash
                ||!new[]{"completed","failed"}.Contains((string)acquisition["state"]))
                throw new Ice.BLException(
                    "Acquisition cleanup requires an unchanged terminal journal. Active or unknown requests are retained."
                );
            foreach(var facts in ((JArray)acquisition["acquisitions"]).OfType<JObject>()){
                if((bool?)facts["cleanupPending"]!=true)continue;
                if((string)facts["kind"]=="sourceSnapshot"){
                    PackageFerry(
                        "plugin.call",
                        (string)facts["source"]["plugin"],
                        new JObject{["pluginOperation"]="read.close",["location"]=facts["source"]["location"],["snapshotId"]=facts["requestId"]}
                    );
                }else if((string)facts["kind"]=="packageArchive"){
                    Guid retainedId=Guid.Parse((string)facts["requestId"]),observedId;
                    var status=PackageFerryResult(PackageFerry(
                        "plugin.call",
                        "FerryZip/FerryPlugin_Zip",
                        new JObject{["pluginOperation"]="archive.status",["requestId"]=facts["requestId"]}
                    ));
                    if(!Guid.TryParse((string)status["requestId"],out observedId)
                        ||observedId!=retainedId
                        ||!new[]{"ready","closed","failed","cancelled"}.Contains((string)status["phase"])
                        ||(long?)status["byteLength"]!=(long?)facts["byteLength"]
                        ||(string)status["sha256"]!=(string)facts["sha256"]
                        ||!JToken.DeepEquals(status["backing"]?["source"],facts["source"]))
                        throw new Ice.BLException("Archive cleanup identity, immutable source or state remains unresolved.");
                    var errors=facts["cleanup"]?["CleanupErrors"] as JArray??new JArray();
                    foreach(var error in errors.Where(e=>(string)e["Action"]=="read.close")){
                        var location=parseObject((string)error["Location"]);
                        if(!Guid.TryParse((string)location["archiveId"],out observedId)||observedId!=retainedId)
                            throw new Ice.BLException("Entry cleanup belongs to another archive.");
                        PackageFerry(
                            "plugin.call",
                            "FerryZip/FerryPlugin_Zip",
                            new JObject{["pluginOperation"]="read.close",["location"]=location,["snapshotId"]=error["RequestId"]}
                        );
                    }
                    if((string)status["phase"]!="closed")
                        PackageFerry(
                            "plugin.call",
                            "FerryZip/FerryPlugin_Zip",
                            new JObject{["pluginOperation"]="archive.close",["requestId"]=facts["requestId"]}
                        );
                    var closed=PackageFerryResult(PackageFerry(
                        "plugin.call",
                        "FerryZip/FerryPlugin_Zip",
                        new JObject{["pluginOperation"]="archive.status",["requestId"]=facts["requestId"]}
                    ));
                    if(!Guid.TryParse((string)closed["requestId"],out observedId)
                        ||observedId!=retainedId
                        ||(string)closed["phase"]!="closed"
                        ||(bool?)closed["cleanupPending"]==true)
                        throw new Ice.BLException("Archive cleanup was not independently confirmed.");
                }else throw new Ice.BLException("Unknown acquisition cleanup kind.");
                facts["state"]="closed";facts["cleanupPending"]=false;facts["reconciledAt"]=DateTime.UtcNow;
            }
            acquisition["cleanupPending"]=false;acquisition["cleanupReceipts"]=new JArray();
            writeAcquisitionJournal(acquisition,acquiredHash);acquiredHash=hash(utf8(json(acquisition)));
        }
        result=new JObject{
            ["exists"]=acquisition!=null,
            ["journal"]=acquisition,
            ["journalHash"]=acquiredHash,
            ["journalName"]=acquisitionName((string)payload["responseId"]),
            ["originalOperationReplayed"]=false
        };
    } else if(new[]{"entry.preview","entry.apply","entry.reconcile","entry.rollback"}.Contains(operation)){
        requireAdmin();
        var app=apps[appId] as JObject;
        if(app==null)throw new Ice.BLException("Application is not installed.");
        if(operation=="entry.reconcile")result=reconcileEntry(app);
        else {
            if(app["entryTransition"]!=null||app["backendMaintenance"]!=null||app["recoveryRequired"]!=null)
                throw new Ice.BLException("Reconcile active maintenance before changing entries.");
            string entryId=(string)payload["entryId"],activationId=(string)payload["operationId"];
            Guid operationGuid;
            if(!Guid.TryParse(activationId,out operationGuid))
                throw new Ice.BLException("Original entry operation UUID is required.");
            if(operation=="entry.rollback"){
                if((string)payload["expectedHash"]!=registryHash)throw new Ice.BLException("Registry changed. Review the inverse again.");
                mayHaveCommitted=true;restoreEntry(app,entryId,activationId);result=new JObject{["status"]="restored",["entryId"]=entryId,["hash"]=registryHash};
            }else {
                var active=app["versions"]?[(string)app["active"]??""] as JObject;
                if(active==null||(bool?)app["enabled"]!=true)
                    throw new Ice.BLException("Activate the selected app before migrating its entry.");
                var plan=planEntry(app,active,entryId,activationId);
                if(operation=="entry.preview")result=new JObject{["plan"]=plan,["hash"]=registryHash};
                else {if((string)payload["expectedHash"]!=registryHash||(string)payload["planHash"]!=(string)plan["planHash"])throw new Ice.BLException("Entry preview changed. Nothing applied.");mayHaveCommitted=true;commitEntry(app,plan);result=new JObject{["status"]="applied",["entry"]=app["entries"]?[entryId],["hash"]=registryHash};}
            }
        }
    } else if(operation=="menu.preview"||operation=="menu.apply"){
        // Applications > Menu: an administrator's title, folder, order and
        // visibility for one stable menu entry, stored at app level (menuSettings) so they
        // survive new versions, and applied now to the entry's single native menu row.
        requireAdmin();
        var menuApp=apps[appId] as JObject;
        if(menuApp==null)throw new Ice.BLException("Application is not installed.");
        if(menuApp["entryTransition"]!=null
            ||menuApp["entrySelectionTransition"]!=null
            ||menuApp["backendMaintenance"]!=null
            ||menuApp["recoveryRequired"]!=null
            ||(bool?)menuApp["deletionPending"]==true)
            throw new Ice.BLException("Finish or reconcile this app's current operation before changing its menu.");
        string menuEntryId=(string)payload["entryId"],menuOperationId=(string)payload["operationId"];Guid menuOperationGuid;
        if(!Guid.TryParse(menuOperationId,out menuOperationGuid))throw new Ice.BLException("A menu change needs an operation UUID.");
        // Kinetic stores a menu item's Name in 40 characters and refuses a longer one only when the change is applied;
        // refusing it here gives every client the answer at review time.
        var requestedTitle=payload["settings"]?["title"];
        if(requestedTitle!=null&&requestedTitle.Type==JTokenType.String&&((string)requestedTitle).Length>40)throw new Ice.BLException("The menu Name can be at most 40 characters, the limit Kinetic sets; this one has "+((string)requestedTitle).Length+". Nothing was changed.");
        var menuRequest=planMenuChange(menuApp,menuEntryId,payload["settings"],menuOperationId);
        if(operation=="menu.preview"){menuRequest.Remove("plan");menuRequest["expectedHash"]=registryHash;result=menuRequest;}
        else {
            // planMenuChange above re-read the row and re-checked a new folder before any write.
            if((string)payload["expectedHash"]!=registryHash||(string)payload["planHash"]!=(string)menuRequest["planHash"])
                throw new Ice.BLException("Menu preview changed. Nothing applied.");
            string menuStatus="unchanged";
            if((bool?)menuRequest["changed"]==true){
                // A native change goes through commitEntry, which stores the settings only after
                // readback. A settings-only change (the row already matches) is just saved, so
                // it does not replace the entry's inverse (the last activation's rollback).
                mayHaveCommitted=true;if((bool?)menuRequest["nativeChange"]==true)commitEntry(menuApp,(JObject)menuRequest["plan"]);
                else {storeMenuSetting(menuApp,menuEntryId,menuRequest["plan"]["menuSettings"]["after"]);payload["expectedHash"]=registryHash;saveRegistry();}
                menuStatus="applied";
            }
            // operationId is the change's rollback identity (entry.rollback) while no later change supersedes it.
            result=new JObject{
                ["status"]=menuStatus,
                ["entryId"]=menuEntryId,
                ["operationId"]=menuOperationId,
                ["menu"]=catalogMenus(menuApp).FirstOrDefault(m=>(string)m["entryId"]==menuEntryId),
                ["hash"]=registryHash
            };
        }
    } else if(operation=="userstate"){
        var app=apps[appId] as JObject;
        if(app==null||(bool?)app["enabled"]!=true||String.IsNullOrEmpty((string)app["active"]))
            throw new Ice.BLException("Installed application is unavailable.");
        checkApp(app);
        var response=this.ThisLib.UserState(appId,json(payload["request"] as JObject??new JObject()));
        result=parseObject(response);
    } else if(operation=="tiles.home"||operation=="tiles.home.for"||operation=="tiles.home.put"||operation=="tiles.list"||operation=="tiles.open"||operation=="tiles.user.put"||operation=="tiles.site.put"
        ||operation=="tiles.content"||operation=="tiles.content.put"||operation=="tiles.override.put"||operation=="tiles.edit"){
        // home-tiles.cs: local names start with "tiles".
        //#include home-tiles.cs
    } else if(operation.StartsWith("homelayout.",StringComparison.Ordinal)){
        // home-layout.cs: local names start with "layout". Security managers only, except the
        // save guard every user's Home save asks, and the access check of an import into a user's own page (home-layout.cs
        // checks that one asks only about the signed-in user unless a security manager asks).
        if(operation!="homelayout.guard"&&operation!="homelayout.access")requireAdmin();
        //#include home-layout.cs
    } else if(operation=="storage.secure.preview"||operation=="storage.secure"){
        //#include storage-secure.cs
    } else if(operation=="registry.depth.inspect"){
        // Read-only, administrators: the registry's depth against the limit, and each app's part of it (deepest first).
        requireAdmin();
        result=new JObject{["depth"]=registryDepth,["limit"]=jsonDepthLimit,["hash"]=registryHash,
            ["apps"]=new JArray(apps.Properties()
                .Select(fixApp=>new JObject{["appId"]=fixApp.Name,["depth"]=jsonDepth(fixApp.Value)+2})
                .OrderByDescending(fixApp=>(int)fixApp["depth"])
                .ToArray())};
    } else if(operation=="registry.depth.repair"){
        // Administrators, for a registry past the depth limit (Applications offers it when REGISTRY_TOO_DEEP is
        // answered). Needs the hash of the registry the administrator inspected. It first stores the registry's exact
        // bytes as a backup file (Inlay.registry.v1.<company>.depth-backup.<UTC time>.json), then replaces every object
        // or array nested past the limit with the text "inlay:trimmed-depth", and saves. Nothing Inlay reads lies that
        // deep (real registries are 10 deep); an app whose stored metadata was cut must be reinstalled from a flatter
        // package, and the backup keeps all of it.
        requireAdmin();
        result=repairRegistryDepth();
    } else if(operation=="licence.status"){
        // Apps call these inside their own requests, so they stay in Execute rather than in a separate Function.
        result=parseObject(this.ThisLib.LicenceStatus(appId));
    } else if(operation=="licence.keys"){
        // The stored key texts the calling app verifies with its own roots (inlay.licence.keys(), LicenceKeys).
        result=parseObject(this.ThisLib.LicenceKeys(appId));
    } else if(operation.StartsWith("licence.",StringComparison.Ordinal)){
        // Licence operations. The user is always the session user, never the
        // request's. Writes name the token they read (licenceHash): site writes the site token, Partner writes the
        // caller's own Partner token. A write from a stale read is refused, definitely. Key text is never returned;
        // renewal (licenceRenewOne) sends it only to the renewal address.
        // The add-or-replace helpers below read their input (key or file, renews, licenceHash) from licenceIn: the
        // request's payload for licence.site.put and licence.partner.put, and a new object built for each renewal.
        int licenceDay=licToday(DateTime.UtcNow);
        Action<bool> licenceMark=licenceStarted=>mayHaveCommitted=licenceStarted;
        // Add key accepts a well-formed, self-consistent key (Inlay decides no trust). Which installed apps accept it is
        // shown beside it (acceptedBy), from each app's declared trust.
        Func<JObject,string,JObject> licenceAccept=(licenceIn,licenceKind)=>{
            var licenceInput=lsInput(licenceIn);
            var licenceChecked=licSelfCheck(licenceInput.Item1,licenceInput.Item2);
            if((bool?)licenceChecked["ok"]!=true)
                throw new Ice.BLException("The license key was refused ("+(string)licenceChecked["reason"]+"): "
                    +(string)licenceChecked["message"]);
            var licenceFound=(JObject)licenceChecked["licence"];
            if((string)licenceFound["kind"]!=licenceKind)
                throw new Ice.BLException(licenceKind=="site"
                    ?"This is a Partner key. Add it as a Partner key instead."
                    :"This is a site key. An administrator adds it for the whole database.");
            // Stored canonical; the issuer only when the chain used it.
            return new JObject{
                ["key"]=lsCanonical(licenceInput.Item1),
                ["issuer"]=(string)licenceChecked["signer"]=="issuer"?lsCanonical(licenceInput.Item2):null,
                ["keyId"]=licenceFound["keyId"],
                ["licence"]=licenceFound
            };
        };
        // Adds an accepted key to a list, replacing every stored copy with the same keyId (a site key keeps the first
        // copy's seats). Storage keeps copies that share a key id (lsDistinctCopies), so an admin action on a key id acts
        // on all of them.
        // Get renewed key names the key it renews ("renews"). When the renewed key has another key id, the old key's
        // entries are removed in the same write and its seats move to the new key, so a renewal never leaves seats
        // behind or piles up old keys. A renewed key that ends before the old one is refused; the same end day is
        // accepted, because a mid-term upgrade (more seats, another plan) ends on the old key's day.
        // Returns a copy of the renewed key's first entry (its seats and renewal address), or null when the key renews
        // itself or nothing.
        Func<JObject,JArray,JObject,JObject> licenceTakeRenewed=(licenceIn,licenceList,licenceAccepted)=>{
            string licenceRenews=lsStr(licenceIn["renews"]);
            if(String.IsNullOrEmpty(licenceRenews)||licenceRenews==(string)licenceAccepted["keyId"])return null;
            var licenceRenewed=licenceList.OfType<JObject>().Where(licenceStored=>lsKeyIdOf(lsStr(licenceStored["key"]))==licenceRenews).ToList();
            if(licenceRenewed.Count==0)throw new Ice.BLException("The key being renewed is no longer stored. Read the list again.");
            var licenceRenewedCheck=licSelfCheck(lsStr(licenceRenewed[0]["key"]),lsStr(licenceRenewed[0]["issuer"]));
            if((bool?)licenceRenewedCheck["ok"]==true&&(int)licenceAccepted["licence"]["expires"]<(int)licenceRenewedCheck["licence"]["expires"])
                throw new Ice.BLException("The renewed key ends before the key it renews, so nothing was changed.");
            var licenceRenewedFirst=(JObject)licenceRenewed[0].DeepClone();
            foreach(var licenceRenewedEntry in licenceRenewed)licenceRenewedEntry.Remove();
            return licenceRenewedFirst;
        };
        // A renewal address: an absolute https address with no spaces or control characters and no user name or
        // password, the rules install applies to trialUrl and renewUrl. Null when the value is not one.
        Func<JToken,string> licenceUrlOf=licenceUrlToken=>{
            Uri licenceUrlParsed;
            if(licenceUrlToken==null||licenceUrlToken.Type!=JTokenType.String)return null;
            string licenceUrlText=(string)licenceUrlToken;
            if(licenceUrlText.Any(licenceUrlChar=>char.IsControl(licenceUrlChar)||char.IsWhiteSpace(licenceUrlChar))
                ||!Uri.TryCreate(licenceUrlText,UriKind.Absolute,out licenceUrlParsed)
                ||licenceUrlParsed.Scheme!="https"||licenceUrlParsed.UserInfo.Length>0||licenceUrlParsed.Host.Length==0)return null;
            return licenceUrlText;
        };
        // The renewal address a licence file carries beside its key (simia-licence-file/1 "renewUrl", unsigned). It is
        // stored with the key: whoever could change it can already read the key, and a renewed key still gets every
        // check an added key gets and each app's own verification. A file with an address that breaks the rules is refused.
        Func<JObject,string> licenceFileRenewUrl=licenceIn=>{
            var licenceFileIn=licenceIn["file"];
            if(licenceFileIn!=null&&licenceFileIn.Type==JTokenType.String)licenceFileIn=lsTryParse((string)licenceFileIn);
            var licenceFileUrl=(licenceFileIn as JObject)?["renewUrl"];
            if(licenceFileUrl==null||licenceFileUrl.Type==JTokenType.Null)return null;
            return licenceUrlOf(licenceFileUrl)??throw new Ice.BLException("The license file's renewUrl is not an https address without spaces, user name or password.");
        };
        Func<JObject,JArray,JObject,string> licencePut=(licenceIn,licenceList,licenceAccepted)=>{
            string licenceNewUrl=licenceFileRenewUrl(licenceIn);
            // A renewed key with another key id keeps the old key's renewal address (when the new file has none) and seats.
            var licenceRenewedOld=licenceTakeRenewed(licenceIn,licenceList,licenceAccepted);
            string licenceKeptUrl=licenceRenewedOld==null?null:licenceUrlOf(licenceRenewedOld["renewUrl"]);
            var licenceMovedSeats=licenceRenewedOld?["seats"];
            var licenceEntry=new JObject{
                ["key"]=licenceAccepted["key"],
                ["issuer"]=licenceAccepted["issuer"],
                ["addedBy"]=Session.UserID,
                ["addedAt"]=DateTime.UtcNow.ToString("o")
            };
            var licenceOlds=licenceList.OfType<JObject>()
                .Where(licenceStored=>lsKeyIdOf(lsStr(licenceStored["key"]))==(string)licenceAccepted["keyId"])
                .ToList();
            var licenceOld=licenceOlds.FirstOrDefault();
            string licenceEntryUrl=licenceNewUrl??licenceKeptUrl??(licenceOld==null?null:licenceUrlOf(licenceOld["renewUrl"]));
            if(licenceEntryUrl!=null)licenceEntry["renewUrl"]=licenceEntryUrl;
            if((string)licenceAccepted["licence"]["kind"]=="site")licenceEntry["seats"]=licenceOld?["seats"]?.DeepClone()??licenceMovedSeats??new JArray();
            if(licenceOld==null){licenceList.Add(licenceEntry);return "stored";}
            foreach(var licenceExtra in licenceOlds.Skip(1))licenceExtra.Remove();
            licenceOld.Replace(licenceEntry);return "replaced";
        };
        Func<JArray,string,bool> licenceRemove=(licenceList,licenceKeyId)=>{
            // An entry whose key cannot be read has no key id; it is removed by the empty key id.
            var licenceMatches=licenceList.OfType<JObject>().Where(licenceStored=>(lsKeyIdOf(lsStr(licenceStored["key"]))??"")==licenceKeyId).ToList();
            foreach(var licenceMatch in licenceMatches)licenceMatch.Remove();
            return licenceMatches.Count>0;
        };
        Func<JObject,JObject,JObject> licenceWith=(licenceResult,licenceFields)=>{
            foreach(var licenceField in licenceFields.Properties())licenceResult[licenceField.Name]=licenceField.Value;
            return licenceResult;
        };
        // A stored entry's details plus acceptedBy: the installed, enabled apps whose declared trust verifies the key and
        // whose declared entitlements it lists. That is the only "trusted" there is.
        Func<JObject,string,JObject> licenceShow=(licenceStored,licenceSiteNow)=>{
            var licenceShown=lsDescribe(licenceStored,licenceSiteNow,licenceDay);
            var licenceAcceptors=new JArray();
            foreach(var licenceAppProperty in apps.Properties()){
                var licenceApp=licenceAppProperty.Value as JObject;
                if(licenceApp==null||(bool?)licenceApp["enabled"]!=true)continue;
                var licenceTrust=lsAppTrust(licenceApp);
                if(((JArray)licenceTrust["roots"]).Count==0)continue;
                var licenceVerdict=lsVerifyFor(lsStr(licenceStored["key"]),lsStr(licenceStored["issuer"]),licenceTrust);
                if((bool?)licenceVerdict["ok"]!=true)continue;
                var licenceWanted=new HashSet<string>(
                    lsDeclared(licenceApp).Where(licenceName=>licenceName.Type==JTokenType.String).Select(licenceName=>(
                        string
                    )licenceName),
                    StringComparer.Ordinal
                );
                if(!licenceVerdict["licence"]["entitlements"].Any(licenceName=>licenceWanted.Contains((string)licenceName)))continue;
                var licenceAcceptor=new JObject{["appId"]=licenceAppProperty.Name,["name"]=(string)licenceApp["name"]??licenceAppProperty.Name};
                // The app's renewal endpoint, so Applications can offer Get renewed key for a key this app accepts.
                var licenceRenewUrl=lsLicenceRule(licenceApp)?["renewUrl"];
                if(licenceRenewUrl!=null&&licenceRenewUrl.Type==JTokenType.String)licenceAcceptor["renewUrl"]=(string)licenceRenewUrl;
                licenceAcceptors.Add(licenceAcceptor);
            }
            licenceShown["acceptedBy"]=licenceAcceptors;
            // The renewal address stored with the key, from its licence file.
            string licenceStoredUrl=licenceUrlOf(licenceStored["renewUrl"]);
            if(licenceStoredUrl!=null)licenceShown["renewUrl"]=licenceStoredUrl;
            return licenceShown;
        };
        // Saves the site list and records the change. The fields every site change answers with: "licenceHash" names the
        // saved row; "audit" is recorded, failed or unknown (audited is true only when recorded). The primary change is
        // saved (it threw otherwise), and a failed audit does not undo it.
        Func<string,JArray,string,JObject,JObject> licenceSiteCommit=(licenceExpected,licenceEntries,licenceWhat,licenceDetail)=>{
            string licenceNewToken=lsSiteSave(licenceExpected,licenceEntries,licenceMark);
            string licenceAudited=lsAudit(licenceWhat,licenceDetail,licenceEntries);
            return new JObject{["licenceHash"]=licenceNewToken,["audit"]=licenceAudited,["audited"]=licenceAudited=="recorded"};
        };
        // Add or replace a site key (licence.site.put, and a renewal); the caller has checked the admin.
        Func<JObject,JObject> licenceSitePut=licenceIn=>{
            var licenceAccepted=licenceAccept(licenceIn,"site");string licenceSite=lsSiteId();
            if(licState((JObject)licenceAccepted["licence"],licenceDay,licenceSite)=="wrong-site")
                throw new Ice.BLException("This site key is for another database: its site identity is not this database's ("
                    +licenceSite+").");
            var licenceSiteBefore=lsSiteLoad();
            // A damaged row is repaired only by Clear or Restore, which keep its text; adding a key would
            // replace it without a trace.
            if(licenceSiteBefore.Item3)
                throw new Ice.BLException(
                    "The site key list is damaged. Clear it or restore the last recorded list first; both keep the damaged text in the audit record."
                );
            var licenceEntries=licenceSiteBefore.Item2;
            string licenceOutcome=licencePut(licenceIn,licenceEntries,licenceAccepted);
            var licenceSaved=licenceSiteCommit(
                (string)licenceIn["licenceHash"],
                licenceEntries,
                "site.put",
                new JObject{["keyId"]=licenceAccepted["keyId"],["outcome"]=licenceOutcome,["renews"]=lsStr(licenceIn["renews"])}
            );
            var licenceStoredEntry=licenceEntries.OfType<JObject>().First(licenceStored=>lsKeyIdOf(
                lsStr(licenceStored["key"])
            )==(string)licenceAccepted["keyId"]);
            return licenceWith(new JObject{["status"]=licenceOutcome,["key"]=licenceShow(licenceStoredEntry,licenceSite)},licenceSaved);
        };
        // Add or replace one of the caller's own Partner keys (licence.partner.put, and a renewal).
        Func<JObject,JObject> licencePartnerPut=licenceIn=>{
            var licenceAccepted=licenceAccept(licenceIn,"partner");
            var licenceKeys=lsPartnerLoad(Session.UserID).Item2;
            string licenceOutcome=licencePut(licenceIn,licenceKeys,licenceAccepted);
            string licenceNewToken=lsPartnerSave(Session.UserID,(string)licenceIn["licenceHash"],licenceKeys,licenceMark);
            var licenceStoredEntry=licenceKeys.OfType<JObject>().First(licenceStored=>lsKeyIdOf(lsStr(licenceStored["key"]))==(string)licenceAccepted["keyId"]);
            return new JObject{
                ["status"]=licenceOutcome,
                ["key"]=licenceShow(licenceStoredEntry,lsSiteId()),
                ["licenceHash"]=licenceNewToken,
                ["cleanup"]=lsPartnerCleanupSeen
            };
        };
        // A publisher's message, shown as written but as plain one-line text (control and format characters become spaces).
        Func<string,string> licencePlain=licenceText=>System.Text.RegularExpressions.Regex.Replace(licenceText??"","[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]"," ");
        // The same warning window Applications shows (web/licence-view.mjs, LICENCE_WARNING_DAYS): an operating default.
        const int LicenceWarningDays=30;
        // Automatic checks run inside an ordinary app launch, and Epicor runs one session's calls one at a time, so the
        // user's app waits while a check waits. An operating default: long enough for the renewal endpoint's normal
        // answer (well under a second), short enough that a network that drops the request quietly does not hold the
        // app for HttpClient's 100 seconds. Not measured against a slow endpoint. The button keeps HttpClient's default.
        TimeSpan? LicenceAutoTimeout=TimeSpan.FromSeconds(15);
        // Renew keys automatically: one row beside the site row (TypeCode InlayLicence, keys store, "", autorenew):
        // { contract, on, setBy, setAt, lastCheck: { day, at, by, results } }. No row, or a damaged one, reads as off.
        Func<Tuple<JObject,string>> licenceAutoLoad=()=>{
            var licenceAutoRow=lsRowRead(lsSiteType,"store","","autorenew");
            var licenceAutoDoc=licenceAutoRow.Item1==null?null:lsTryParse(licenceAutoRow.Item1);
            if(licenceAutoDoc==null||lsStr(licenceAutoDoc["contract"])!="inlay-licence-autorenew/1")
                licenceAutoDoc=new JObject{["contract"]="inlay-licence-autorenew/1",["on"]=false};
            return Tuple.Create(licenceAutoDoc,licenceAutoRow.Item2);
        };
        // Renewal (renewUrl, DEVELOPER-GUIDE.md "Licenses for paid apps"), for the button and for automatic renewal. The Epicor server makes the
        // request, because the Kinetic Content-Security-Policy (connect-src) stops its pages from calling other sites.
        // Posts the stored key, and for a site key this database's site id, to the renewUrl stored with the key, or else
        // to the renewUrl of an installed app that accepts the key (contract simia-renew/1). A renewed licence file is
        // added through the same code as an added key (licenceSitePut, licencePartnerPut), with "renews", so it gets
        // every check an added key gets and replaces the key it renews. Every other answer writes nothing and comes
        // back as a status: current, refused (the publisher's code and message), unreachable or bad-answer.
        // licenceTimeout null keeps HttpClient's default (100 seconds).
        Func<JObject,bool,string,TimeSpan?,JObject> licenceRenewOne=(licenceRenewEntry,licenceRenewSite,licenceRenewToken,licenceTimeout)=>{
            string licenceRenewId=lsKeyIdOf(lsStr(licenceRenewEntry["key"]));
            // The address stored with the key (from its licence file) first, then an accepting app's manifest renewUrl.
            string licenceRenewUrl=licenceUrlOf(licenceRenewEntry["renewUrl"])
                ??((JArray)licenceShow(licenceRenewEntry,lsSiteId())["acceptedBy"]).Select(licenceApp=>
                    (string)licenceApp["renewUrl"]).FirstOrDefault(licenceUrl=>!String.IsNullOrEmpty(licenceUrl));
            if(licenceRenewUrl==null)return new JObject{["status"]="no-address"};
            string licenceRenewHost=new Uri(licenceRenewUrl).Host;
            var licenceRequest=new JObject{["contract"]="simia-renew/1",["key"]=lsStr(licenceRenewEntry["key"])};
            if(licenceRenewSite)licenceRequest["siteId"]=lsSiteId();
            JObject licenceAnswer=null;int licenceHttp=0;bool licenceReached=false;
            try{
                using(var licenceClient=new System.Net.Http.HttpClient()){
                    if(licenceTimeout!=null)licenceClient.Timeout=licenceTimeout.Value;
                    using(var licenceContent=new System.Net.Http.StringContent(
                        licenceRequest.ToString(Newtonsoft.Json.Formatting.None),
                        System.Text.Encoding.UTF8,
                        "application/json"
                    )){
                        var licenceResponse=licenceClient.PostAsync(licenceRenewUrl,licenceContent).GetAwaiter().GetResult();
                        licenceReached=true;licenceHttp=(int)licenceResponse.StatusCode;
                        string licenceBody=licenceResponse.Content.ReadAsStringAsync().GetAwaiter().GetResult();
                        // The licence depth limit (see Storage) applies to the answer too.
                        try{
                            licenceAnswer=Newtonsoft.Json.JsonConvert.DeserializeObject<JObject>(
                                licenceBody,new Newtonsoft.Json.JsonSerializerSettings{MaxDepth=64}
                            );
                        }catch(Exception){}
                    }
                }
            }catch(Exception){}
            if(!licenceReached)return new JObject{["status"]="unreachable",["host"]=licenceRenewHost};
            bool licenceOk=licenceAnswer?["ok"]?.Type==JTokenType.Boolean&&(bool)licenceAnswer["ok"];
            string licenceRenewStatus=licenceAnswer?["status"]?.Type==JTokenType.String?(string)licenceAnswer["status"]:null;
            string licenceMessage=licenceAnswer?["message"]?.Type==JTokenType.String?licencePlain((string)licenceAnswer["message"]):null;
            if(licenceHttp==200&&licenceOk&&licenceRenewStatus=="renewed"&&licenceAnswer["licenceFile"] is JObject){
                var licenceRenewIn=new JObject{["file"]=licenceAnswer["licenceFile"].DeepClone(),["renews"]=licenceRenewId,["licenceHash"]=licenceRenewToken};
                var licenceRenewed=licenceRenewSite?licenceSitePut(licenceRenewIn):licencePartnerPut(licenceRenewIn);
                licenceRenewed["outcome"]=licenceRenewed["status"];licenceRenewed["status"]="renewed";licenceRenewed["host"]=licenceRenewHost;
                return licenceRenewed;
            }
            if(licenceHttp==200&&licenceOk&&licenceRenewStatus=="current")
                return new JObject{["status"]="current",["host"]=licenceRenewHost,["message"]=licenceMessage};
            if(licenceAnswer!=null&&!licenceOk&&licenceAnswer["code"]?.Type==JTokenType.String&&licenceMessage!=null)
                return new JObject{
                    ["status"]="refused",["code"]=(string)licenceAnswer["code"],["message"]=licenceMessage,
                    ["host"]=licenceRenewHost,["http"]=licenceHttp
                };
            return new JObject{["status"]="bad-answer",["host"]=licenceRenewHost,["http"]=licenceHttp};
        };
        string licenceKeyIdIn=lsStr(payload["keyId"])??"";
        if(operation=="licence.site.read"){
            requireAdmin();
            var licenceSiteNow=lsSiteLoad();string licenceSite=lsSiteId();
            // Start a trial links: each distinct trialUrl the installed, enabled apps declare, with the apps that name it.
            var licenceTrials=new JArray();
            foreach(var licenceTrialProperty in apps.Properties()){
                var licenceTrialApp=licenceTrialProperty.Value as JObject;
                if(licenceTrialApp==null||(bool?)licenceTrialApp["enabled"]!=true)continue;
                var licenceTrialUrl=lsLicenceRule(licenceTrialApp)?["trialUrl"];
                if(licenceTrialUrl==null||licenceTrialUrl.Type!=JTokenType.String)continue;
                var licenceTrialEntry=licenceTrials.OfType<JObject>().FirstOrDefault(licenceTrialSeen=>(
                    string
                )licenceTrialSeen["url"]==(string)licenceTrialUrl);
                if(licenceTrialEntry==null){
                    licenceTrialEntry=new JObject{["url"]=(string)licenceTrialUrl,["apps"]=new JArray()};
                    licenceTrials.Add(licenceTrialEntry);
                }
                ((JArray)licenceTrialEntry["apps"]).Add(new JObject{
                    ["appId"]=licenceTrialProperty.Name,
                    ["name"]=(string)licenceTrialApp["name"]??licenceTrialProperty.Name
                });
            }
            result=new JObject{
                ["siteId"]=licenceSite,
                ["trials"]=licenceTrials,
                ["identity"]=new JObject{
                    ["contract"]="inlay-site-identity/1",
                    ["siteId"]=licenceSite,
                    ["companies"]=new JArray(new JObject{["company"]=company})
                },
                ["today"]=licDate(licenceDay),
                    ["keys"]=new JArray(licenceSiteNow.Item2.OfType<JObject>().Select(licenceStored=>licenceShow(
                        licenceStored,licenceSite
                    ))),
                ["damaged"]=licenceSiteNow.Item3,["storage"]=licenceSiteNow.Item1.Length==0?"empty":"site",
                ["licenceHash"]=licenceSiteNow.Item1,["autoRenew"]=licenceAutoLoad().Item1};
        }else if(operation=="licence.site.put"){
            requireAdmin();
            result=licenceSitePut(payload);
        }else if(operation=="licence.site.remove"){
            requireAdmin();
            var licenceEntries=lsSiteLoad().Item2;
            if(!licenceRemove(licenceEntries,licenceKeyIdIn))throw new Ice.BLException("No stored site key has that key id.");
            var licenceSaved=licenceSiteCommit((string)payload["licenceHash"],licenceEntries,"site.remove",new JObject{["keyId"]=licenceKeyIdIn});
            result=licenceWith(new JObject{["status"]="removed",["keyId"]=licenceKeyIdIn},licenceSaved);
        }else if(operation=="licence.seats.set"){
            requireAdmin();
            var licenceUsers=payload["users"] as JArray;
            if(licenceUsers==null
                ||licenceUsers.Any(licenceUser=>licenceUser.Type!=JTokenType.String
                    ||String.IsNullOrWhiteSpace((string)licenceUser)))
                throw new Ice.BLException("Seats are a list of Epicor user ids.");
            var licenceSeatList=licenceUsers.Select(licenceUser=>lsUserKey((string)licenceUser)).ToList();
            if(licenceSeatList.Distinct(StringComparer.Ordinal).Count()!=licenceSeatList.Count)
                throw new Ice.BLException("A user is listed for a seat more than once.");
            var licenceEntries=lsSiteLoad().Item2;
            // Every stored copy of the key id gets the list, so the copy that verifies for an app holds it.
            var licenceTargets=licenceEntries.OfType<JObject>().Where(licenceStored=>lsKeyIdOf(lsStr(licenceStored["key"]))==licenceKeyIdIn).ToList();
            var licenceTarget=licenceTargets.FirstOrDefault();
            if(licenceTarget==null)throw new Ice.BLException("No stored site key has that key id.");
            string licenceSite=lsSiteId();
            var licenceSeatsBefore=(licenceTarget["seats"] as JArray??new JArray()).DeepClone();
            foreach(var licenceCopy in licenceTargets)licenceCopy["seats"]=new JArray(licenceSeatList);
            var licenceSaved=licenceSiteCommit(
                (string)payload["licenceHash"],
                licenceEntries,
                "seats.set",
                new JObject{["keyId"]=licenceKeyIdIn,["before"]=licenceSeatsBefore,["after"]=new JArray(licenceSeatList)}
            );
            result=licenceWith(new JObject{["status"]="saved",["key"]=licenceShow(licenceTarget,licenceSite)},licenceSaved);
        }else if(operation=="licence.site.restore"){
            // Repair after tampering or damage. With preview, answers the latest audit record decoded (when, who,
            // every key and its seats) and its snapshotHash; nothing is written. Without preview, writes exactly the
            // record the admin reviewed (snapshotHash) and only when every key in it is still readable and self-consistent. The site token
            // guards it too. An audit record is not authenticated (a direct GenXData writer can add one), which is why
            // the admin sees it before it is used.
            requireAdmin();
            string licenceSite=lsSiteId();
            if((bool?)payload["preview"]==true){
                var licenceAudit=lsAuditLatest();
                if(licenceAudit==null)throw new Ice.BLException("No earlier license list is recorded, so there is nothing to restore.");
                result=new JObject{["status"]="preview",["snapshot"]=lsSnapshot(licenceAudit,licenceSite,licenceDay),["licenceHash"]=lsSiteLoad().Item1};
            }else{
                var licencePlan=lsRestorePlan(lsStr(payload["snapshotHash"]),licenceSite,licenceDay);
                // Restoring over a damaged row keeps the damaged text in this change's audit record, as Clear does.
                var licenceRestoreDetail=new JObject{["from"]=licencePlan.Item2["at"],["snapshotHash"]=licencePlan.Item2["snapshotHash"]};
                if(lsSiteLoad().Item3)licenceRestoreDetail["damaged"]=lsSiteRow().Item1;
                var licenceSaved=licenceSiteCommit((string)payload["licenceHash"],licencePlan.Item1,"site.restore",licenceRestoreDetail);
                result=licenceWith(new JObject{["status"]="restored",["from"]=licencePlan.Item2["at"],["keys"]=licencePlan.Item1.Count},licenceSaved);
            }
        }else if(operation=="licence.site.clear"){
            // Repair of a wholly damaged site row. Refused while the row reads
            // correctly, so it can never be used to remove keys an admin can see. The new list is empty. The damaged text
            // is kept in the audit record, and Restore keeps offering the last list recorded before the Clear
            // (lsAuditLatest skips Clear records).
            requireAdmin();
            var licenceSiteNow=lsSiteLoad();
            if(!licenceSiteNow.Item3)throw new Ice.BLException("The site key list is readable; remove keys one by one instead.");
            string licenceDamagedText=lsSiteRow().Item1;
            var licenceSaved=licenceSiteCommit((string)payload["licenceHash"],new JArray(),"site.clear",new JObject{["damaged"]=licenceDamagedText});
            result=licenceWith(new JObject{["status"]="cleared"},licenceSaved);
        }else if(operation=="licence.partner.read"){
            var licenceOwn=lsPartnerLoad(Session.UserID);string licenceSite=lsSiteId();
            result=new JObject{
                ["user"]=Session.UserID,
                ["today"]=licDate(licenceDay),
                ["keys"]=new JArray(licenceOwn.Item2.OfType<JObject>().Select(licenceStored=>
                    licenceShow(licenceStored,licenceSite))),
                ["licenceHash"]=licenceOwn.Item1
            };
        }else if(operation=="licence.partner.put"){
            result=licencePartnerPut(payload);
        }else if(operation=="licence.partner.remove"){
            var licenceKeys=lsPartnerLoad(Session.UserID).Item2;
            if(!licenceRemove(licenceKeys,licenceKeyIdIn))throw new Ice.BLException("You have no stored Partner key with that key id.");
            string licenceRemovedToken=lsPartnerSave(Session.UserID,(string)payload["licenceHash"],licenceKeys,licenceMark);
            result=new JObject{["status"]="removed",["keyId"]=licenceKeyIdIn,["licenceHash"]=licenceRemovedToken,["cleanup"]=lsPartnerCleanupSeen};
        }else if(operation=="licence.renew"){
            // Get renewed key, when a person presses the button in Applications. A site key
            // needs an administrator; a Partner key is the caller's own. The work is licenceRenewOne.
            bool licenceRenewSite=(string)payload["kind"]=="site";
            if(licenceRenewSite)requireAdmin();
            else if((string)payload["kind"]!="partner")throw new Ice.BLException("kind is site or partner.");
            var licenceRenewList=licenceRenewSite?lsSiteLoad().Item2:lsPartnerLoad(Session.UserID).Item2;
            var licenceRenewEntry=licenceRenewList.OfType<JObject>().FirstOrDefault(licenceStored=>(lsKeyIdOf(lsStr(
                licenceStored["key"]
            ))??"")==licenceKeyIdIn
                &&licenceKeyIdIn.Length>0
                &&(bool?)licSelfCheck(lsStr(licenceStored["key"]),lsStr(licenceStored["issuer"]))["ok"]==true);
            if(licenceRenewEntry==null)
                throw new Ice.BLException(licenceRenewSite
                    ?"No readable stored site key has that key id."
                    :"You have no readable stored Partner key with that key id.");
            result=licenceRenewOne(licenceRenewEntry,licenceRenewSite,(string)payload["licenceHash"],null);
            if((string)result["status"]=="no-address")throw new Ice.BLException("No installed app that accepts this key names a renewal address.");
        }else if(operation=="licence.autorenew.set"){
            // Renew keys automatically: on or off, administrators only. Off by default (no row reads as off).
            requireAdmin();
            if(payload["on"]?.Type!=JTokenType.Boolean)throw new Ice.BLException("on is true or false.");
            var licenceAuto=licenceAutoLoad();
            licenceAuto.Item1["on"]=(bool)payload["on"];licenceAuto.Item1["setBy"]=Session.UserID;licenceAuto.Item1["setAt"]=DateTime.UtcNow.ToString("o");
            mayHaveCommitted=true;
            lsRowWrite(lsSiteType,"store","","autorenew",licenceAuto.Item1.ToString(Newtonsoft.Json.Formatting.None),licenceAuto.Item2,false);
            result=new JObject{["status"]="saved",["autoRenew"]=licenceAuto.Item1};
        }else if(operation=="licence.autorenew.tick"){
            // Automatic renewal. Called by the browser host after an app or
            // Applications is ready, at most once a day per browser; any user may call it, because an administrator
            // turned the setting on. Does nothing while the setting is off, and checks at most once a day for the whole
            // database: the first caller of the day claims the day in the setting's row (the Epicor row version makes a
            // second claim fail). Only site keys that are paid, for this database, and within the warning window or in
            // grace, with a renewal address, are sent. Every outcome is recorded in the row and nothing is thrown, so a
            // failed check stays quiet and shows only in Applications.
            try{
                var licenceAuto=licenceAutoLoad();string licenceToday=licDate(licenceDay);
                if((bool?)licenceAuto.Item1["on"]!=true)result=new JObject{["status"]="off"};
                else if(lsStr(licenceAuto.Item1["lastCheck"]?["day"])==licenceToday)result=new JObject{["status"]="checked-today"};
                else{
                    var licenceSiteNow=lsSiteLoad();string licenceSite=lsSiteId();
                    var licenceDue=new List<JObject>();var licenceDueIds=new HashSet<string>(StringComparer.Ordinal);
                    foreach(var licenceStored in licenceSiteNow.Item2.OfType<JObject>()){
                        var licenceChecked=licSelfCheck(lsStr(licenceStored["key"]),lsStr(licenceStored["issuer"]));
                        if((bool?)licenceChecked["ok"]!=true)continue;
                        var licenceFound=(JObject)licenceChecked["licence"];
                        int licenceEnds=(int)licenceFound["expires"],licenceGrace=(int)licenceFound["graceDays"];
                        if((string)licenceFound["kind"]!="site"||licenceGrace<=0||licState(licenceFound,licenceDay,licenceSite)=="wrong-site")continue;
                        if(licenceEnds-licenceDay>LicenceWarningDays||licenceDay>licenceEnds+licenceGrace)continue;
                        if(licenceDueIds.Add((string)licenceFound["keyId"]))licenceDue.Add(licenceStored);
                    }
                    licenceAuto.Item1["lastCheck"]=new JObject{
                        ["day"]=licenceToday,["at"]=DateTime.UtcNow.ToString("o"),["by"]=Session.UserID,
                        ["running"]=true,["results"]=new JArray()
                    };
                    string licenceClaimed=lsRowWrite(
                        lsSiteType,
                        "store",
                        "",
                        "autorenew",
                        licenceAuto.Item1.ToString(Newtonsoft.Json.Formatting.None),
                        licenceAuto.Item2,
                        false
                    );
                    var licenceResults=new JArray();string licenceToken=licenceSiteNow.Item1;
                    foreach(var licenceStored in licenceDue){
                        string licenceDueId=lsKeyIdOf(lsStr(licenceStored["key"]));
                        try{
                            var licenceOne=licenceRenewOne(licenceStored,true,licenceToken,LicenceAutoTimeout);
                            if(licenceOne["licenceHash"]!=null&&(string)licenceOne["licenceHash"]!="")licenceToken=(string)licenceOne["licenceHash"];
                            var licenceLine=new JObject{["keyId"]=licenceDueId,["status"]=licenceOne["status"]};
                            foreach(var licenceField in new[]{"message","code","host","http"})
                                if(licenceOne[licenceField]!=null)licenceLine[licenceField]=licenceOne[licenceField];
                            if(licenceOne["key"] is JObject)licenceLine["expires"]=licenceOne["key"]["expires"];
                            licenceResults.Add(licenceLine);
                        }catch(Exception licenceFailed){
                            licenceResults.Add(new JObject{
                                ["keyId"]=licenceDueId,
                                ["status"]="failed",
                                ["message"]=licenceFailed is Ice.BLException
                                    ?licencePlain(licenceFailed.Message)
                                    :"The renewed key could not be stored."
                            });
                        }
                    }
                    licenceAuto.Item1["lastCheck"]=new JObject{
                        ["day"]=licenceToday,["at"]=DateTime.UtcNow.ToString("o"),["by"]=Session.UserID,
                        ["results"]=licenceResults
                    };
                    try{
                        lsRowWrite(lsSiteType,"store","","autorenew",licenceAuto.Item1.ToString(Newtonsoft.Json.Formatting.None),licenceClaimed,false);
                    }catch(Exception){}
                    result=new JObject{["status"]="checked",["results"]=licenceResults};
                }
            }catch(Exception){result=new JObject{["status"]="not-checked"};}
        }else throw new Ice.BLException("Unknown license operation.");
    } else if(new[]{"data.read","data.update","data.inspect","data.reconcile"}.Contains(operation)){
        if(operation=="data.inspect"||operation=="data.reconcile")requireAdmin();
        var app=apps[appId] as JObject;if(app==null||(!admin&&(bool?)app["enabled"]!=true))throw new Ice.BLException("Application is unavailable.");
        if(!admin)checkApp(app);var active=(string)app["active"];
        var metadata=app["versions"]?[active??""]?["metadata"] as JObject??new JObject();
        if(operation=="data.update"&&string.IsNullOrEmpty(active))throw new Ice.BLException("Activate this application before changing its data.");
        // Retention is the active package's, added here; app code cannot choose it.
        var dataChange=(JObject)(payload["change"] as JObject??new JObject()).DeepClone();
        if(dataChange["keepRevisions"]!=null)throw new Ice.BLException("Unknown application data update field.");
        if(metadata["dataHistory"]?["keepRevisions"]!=null)dataChange["keepRevisions"]=metadata["dataHistory"]["keepRevisions"].DeepClone();
        if(operation=="data.update"||operation=="data.reconcile")mayHaveCommitted=true;
        var response=this.ThisLib.Data(appId,operation.Substring(5),json(metadata["configuration"] as JObject??new JObject()),json(metadata["seedData"] as JObject??new JObject()),json(dataChange),(string)app["accessMenu"]);
        if(!response.oSuccess)throw new Ice.BLException(response.oMessage);result=parseObject(response.oData);
    } else if(operation=="backend.recovery.preview"||operation=="backend.recover"){
        requireAdmin();string recoveryJobId=(string)payload["jobId"];var recoveryJobs=loadJobs();var recoveryJob=findJob(recoveryJobs,recoveryJobId);
        if(recoveryJob==null||!new[]{"activate","repair"}.Contains((string)recoveryJob["kind"]))
            throw new Ice.BLException("No backend activation recovery job.");
        var owner=apps[(string)recoveryJob["appId"]] as JObject;var nativeState=nativeJobState(recoveryJob);
        bool canRestore=owner!=null&&(string)owner["backendMaintenance"]?["jobId"]==recoveryJobId&&(bool?)nativeState["canReconcile"]==true;
        string jobHash=hash(utf8(json(recoveryJob)));
        if(operation=="backend.recovery.preview")
            result=new JObject{
                ["jobId"]=recoveryJobId,
                ["appId"]=recoveryJob["appId"],
                ["revision"]=recoveryJob["revision"],
                ["previousRevision"]=recoveryJob["previousActive"],
                ["nativeExecution"]=nativeState,
                ["canRestore"]=canRestore,
                ["jobHash"]=jobHash,
                ["registryHash"]=registryHash
            };
        else{
            if(!canRestore||jobHash!=(string)payload["jobHash"]||registryHash!=(string)payload["expectedHash"])
                throw new Ice.BLException(
                    "Backend recovery requires unchanged ownership and confirmed terminal native execution. Inspect before continuing."
                );
            if(((JArray)recoveryJobs.Item2["jobs"]).Any(j=>(string)j["id"]!=recoveryJobId
                &&new[]{"queued","running"}.Contains((string)j["status"])))
                throw new Ice.BLException("Another installer is active. Backend recovery stopped.");
            appId=(string)recoveryJob["appId"];revision=(string)recoveryJob["revision"];validateIdentity();
            var recovering=owner["versions"]?[revision] as JObject;if(recovering==null)throw new Ice.BLException("Recovery package is missing.");
            string previousRevision=(string)recoveryJob["previousActive"]??"";var previousVersion=owner["versions"]?[previousRevision] as JObject;
            // Never restore code under a live scheduled run; the caller retries.
            if(appScheduledRunActive(owner,recoveryJobId))
                throw new Ice.BLException("A scheduled run of "+appId
                    +" is in progress. Nothing was restored; recover again when it finishes.");
            // Stop new component entry points before restoring code. Each native
            // operation independently checks its own ownership receipts.
            menuOperation(owner,recovering,"disable");
            nativeOperation(owner,recovering,"disable");
            scheduleOperation(owner,recovering,"disable",recoveryJobId);
            bpmOperation(recovering,"disable");
            if(appScheduledRunActive(owner,recoveryJobId))
                throw new Ice.BLException("A scheduled run of "+appId
                    +" started during recovery. Entry points of the failed version are disabled and nothing was restored; recover again when it finishes.");
            var context=acquireVersion(recovering);
            var restored=
                this.ThisLib.Backends(context,"restore",json(recovering["bindings"] as JArray??new JArray()),recoveryJobId);
            if(!restored.oSuccess)throw new Ice.BLException(restored.oMessage);
            var oldBindings=recoveryJob["backendPreviousBindings"] as JArray??new JArray();
            if(oldBindings.Count>0)
                recovering["bindings"]=new JArray(((JArray)recovering["bindings"]).Where(b=>b["installedLibrary"]==null)
                    .Select(b=>b.DeepClone())
                    .Concat(oldBindings.Select(b=>b.DeepClone())));
            bool restorePrevious=(bool?)recoveryJob["previousEnabled"]==true&&previousVersion!=null;
            if(restorePrevious){
                bpmOperation(previousVersion,"finalize");
                menuOperation(owner,previousVersion,"finalize");
                nativeOperation(owner,previousVersion,"enable");
            }
            registryChange=()=>new JObject{["appId"]=appId,["kind"]="recover",["revision"]=previousRevision,["status"]="done",["jobId"]=recoveryJobId};
            owner["active"]=previousRevision;
            owner["enabled"]=(bool?)recoveryJob["previousEnabled"]==true;
            owner.Remove("backendMaintenance");
            owner.Remove("recoveryRequired");
            saveRegistry();
            // Previous schedules are enabled only once maintenance is cleared, so
            // a schedule whose start has passed can run. A failure is reported
            // (result and job activity) for Inspect and Repair; the restore stands.
            string scheduleFailure=null;
            if(restorePrevious)try{scheduleOperation(owner,previousVersion,"finalize",recoveryJobId);}catch(Exception ex){scheduleFailure=ex.Message;}
            if(scheduleFailure!=null){
                recordScheduleAttention(previousVersion,new[]{scheduleFailure},recoveryJobId);
                try{
                    saveRegistry();
                }catch(Exception saveFailure){
                    Ice.Diagnostics.Log.WriteEntry("Inlay schedule attention not saved: "+saveFailure.Message);
                }
            }
            recoveryJob["status"]="interrupted";
            recoveryJob["backendRestoredAt"]=DateTime.UtcNow;
            recoveryJob["message"]="Previous backend and application entry points restored after confirmed terminal execution."
                +(scheduleFailure==null?"":" Schedules need repair: "+scheduleFailure);
            if(scheduleFailure!=null)recordActivity(recoveryJob,"Previous schedules need repair: "+scheduleFailure,"warning");
            // The restore is already committed in the registry; a jobs-file
            // failure must not report it as failed.
            bool journalClosed=true;
            try{
                saveJobs(recoveryJobs.Item1,recoveryJobs.Item2);
            }catch(Exception journalFailure){
                journalClosed=false;
                Ice.Diagnostics.Log.WriteEntry("Inlay backend recovery journal not closed: "+journalFailure.Message);
            }
            result=new JObject{
                ["status"]="restored",["jobId"]=recoveryJobId,["appId"]=appId,["activeRevision"]=previousRevision,
                ["hash"]=registryHash,["operationReplayed"]=false
            };
            if(scheduleFailure!=null)result["scheduleAttention"]=new JArray(scheduleFailure);
            if(!journalClosed)result["journalClosed"]=false;
        }
    } else if (operation == "inspect") {
        result=inspectVersion();
    } else if (operation == "catalog") {
        var visible = new Newtonsoft.Json.Linq.JArray();
        foreach (var entry in apps.Properties()) {
            var app = (Newtonsoft.Json.Linq.JObject)entry.Value;
            if (!admin) { try { if ((bool?)app["enabled"] != true) continue; checkApp(app); } catch { continue; } }
            visible.Add(new Newtonsoft.Json.Linq.JObject {
                ["appId"] = entry.Name, ["name"] = app["name"], ["kind"] = catalogPackageKind(app),
                ["extensionPoints"] = catalogPoints(app), ["extensionPointVersions"] = catalogPointVersions(app),
                ["resourceImpact"] = admin?resourceImpact(entry.Name,null):new JArray(),
                ["active"] = app["active"], ["enabled"] = app["enabled"],
                ["deletionPending"] = (bool?)app["deletionPending"] ?? false,
                ["recoveryRequired"]=app["recoveryRequired"]!=null,
                ["accessMenu"] = app["accessMenu"],
                ["lastChange"] = admin ? app["lastChange"]?.DeepClone() : null,
                ["menus"] = admin ? catalogMenus(app) : new JArray(),
                ["entryTransition"] = admin && app["entryTransition"] is JObject
                    ? new JObject { ["entryId"] = app["entryTransition"]["entryId"], ["activationId"] = app["entryTransition"]["activationId"] }
                    : null,
                ["versionDeletionPending"] = new JArray(((JObject)app["versions"]).Properties()
                    .Where(v=>(bool?)v.Value["deletionPending"]==true).Select(v=>v.Name)),
                ["versionScheduleAttention"] = admin
                    ? new JObject(((JObject)app["versions"]).Properties()
                        .Where(v=>v.Value["scheduleAttention"] is JObject)
                        .Select(v=>new JProperty(v.Name,v.Value["scheduleAttention"].DeepClone())))
                    : new JObject(),
                ["versions"] = new Newtonsoft.Json.Linq.JArray(((Newtonsoft.Json.Linq.JObject)app["versions"]).Properties().Select(x => x.Name))
            });
        }
        result = new Newtonsoft.Json.Linq.JObject {
            ["apps"] = visible,
            ["admin"] = admin,
            ["company"] = company,
            ["user"] = Session.UserID,
            ["site"] = Session.PlantID,
            ["hash"] = registryHash,
            // What this Inlay does, for setup tools that must tell versions apart. menu-placement: activation takes
            // menuPlacement and new items start in INLAYMN. item-access: who may use an app follows its menu items only.
            // all-apps: each app's launch route is its shortcut in the All apps folder (INLAYALL).
            ["features"] = new JArray("menu-placement", "item-access", "all-apps"),
            ["loadingBrand"] = admin ? registry["loadingBrand"]?.DeepClone() : null,
            // Whether this company's records are on the protected store (storage.secure has run). Read-only; shown
            // to administrators in Inspect.
            ["storage"] = admin ? new JObject { ["secured"] = storeSecured(), ["code"] = storeTrustedCode } : null
        };
    } else if (operation == "brand.site.put") {
        // The site's loading screen brand, set in Applications > Loading screen. A null brand removes it.
        requireAdmin();
        if (((string)payload["expectedHash"] ?? "") != registryHash) throw new Ice.BLException("Registry changed. Refresh first.");
        var siteBrand = payload["brand"];
        if (siteBrand == null || siteBrand.Type == JTokenType.Null) registry.Remove("loadingBrand");
        else { var storedSiteBrand = checkLoadingBrand(siteBrand, true, null, true); if (storedSiteBrand.Count == 0) registry.Remove("loadingBrand"); else registry["loadingBrand"] = storedSiteBrand; }
        saveRegistry();
        result = new JObject { ["status"] = "saved", ["loadingBrand"] = registry["loadingBrand"]?.DeepClone(), ["hash"] = registryHash };
    } else if (operation == "package.startup.inspect" || operation == "package.startup.prepare") {
        requireAdmin();validateIdentity();
        var app=apps[appId] as JObject;var version=app?["versions"]?[revision] as JObject;
        if(version==null)throw new Ice.BLException("Application version is unavailable.");
        if(operation=="package.startup.prepare"){
            requireNoUnfinished();
            if((string)payload["expectedHash"]!=registryHash)throw new Ice.BLException("Registry changed. Refresh first.");
            if((bool?)app["deletionPending"]==true
                ||(bool?)version["deletionPending"]==true
                ||app["backendMaintenance"]!=null
                ||app["recoveryRequired"]!=null
                ||app["entryTransition"]!=null
                ||app["entrySelectionTransition"]!=null)
                throw new Ice.BLException("Reconcile the application transition before preparing its startup index.");
            var index=buildStartupIndex(version);
            if((string)index["appId"]!=appId||(string)index["revision"]!=revision||(string)index["kind"]!=packageKind(version))
                throw new Ice.BLException("Registered package identity differs.");
            version["startupIndex"]=index;saveRegistry();
        }
        result=new JObject{
            ["appId"]=appId,
            ["revision"]=revision,
            ["sha256"]=version["sha256"],
            ["startupIndex"]=version["startupIndex"]?.DeepClone(),
            ["hash"]=registryHash
        };
    } else if (operation == "package.source.inspect") {
        requireAdmin();
        var source=payload["source"] as JObject;
        Guid sourceId;
        if((string)source?["plugin"]!="FerryStorage/FerryPlugin_FileStore"
            ||!Guid.TryParse((string)source?["location"]?["id"],out sourceId))
            throw new Ice.BLException("Invalid package cleanup source.");
        var completed=findJob(loadJobs(),(string)payload["completedJobId"]);
        if(completed==null
            ||(string)completed["kind"]!="install"
            ||(string)completed["status"]!="done"
            ||(string)completed["result"]?["status"]!="unchanged"
            ||!String.Equals((string)completed["by"],Session.UserID,StringComparison.OrdinalIgnoreCase))
            throw new Ice.BLException("Unused-source inspection requires this user's completed unchanged installation.");
        var installedPayload=completed["payload"] as JObject;
        Func<JToken,bool> sameSource=candidate=>candidate is JObject
            &&Guid.TryParse((string)candidate["location"]?["id"],out Guid candidateId)
            &&candidateId==sourceId;
        bool primary=sameSource(installedPayload?["source"]),originalInput=sameSource(installedPayload?["originalSource"]);
        string prefix=primary?"":originalInput?"original":null;
        if(prefix==null
            ||(string)payload["sha256"]!=(string)installedPayload[prefix==""?"sha256":"originalSha256"]
            ||(long?)payload["byteLength"]!=(long?)installedPayload[prefix==""?"byteLength":"originalByteLength"])
            throw new Ice.BLException("Cleanup source differs from the completed installation facts.");
        Func<JToken,bool> sameId=id=>Guid.TryParse((string)id,out Guid parsed)&&parsed==sourceId;
        bool adopted=apps.Properties().SelectMany(p=>((JObject)p.Value["versions"]).Properties()).Any(v=>sameId(v.Value["id"])||sameId(v.Value["originalId"]));
        bool unresolved=((JArray)loadJobs().Item2["jobs"]).OfType<JObject>().Any(j=>(string)j["id"]!=(string)completed["id"]
            &&!new[]{"done","failed"}.Contains((string)j["status"])
            &&(sameSource(j["payload"]?["source"])||sameSource(j["payload"]?["originalSource"])));
        result=new JObject{
            ["source"]=source.DeepClone(),["sha256"]=payload["sha256"],["byteLength"]=payload["byteLength"],
            ["adopted"]=adopted,["unresolvedNativeOutcome"]=unresolved,["canDelete"]=!adopted&&!unresolved,
            ["registryHash"]=registryHash
        };
    } else if (operation == "install") {
        requireAdmin();
        if (payload["source"] != null) {
            // Ferry returns a canonical file location; installation reads it as a job.
            if (((string)payload["expectedHash"] ?? "") != registryHash) throw new Ice.BLException("Registry changed. Refresh first.");
            var jp = new Newtonsoft.Json.Linq.JObject {
                ["source"] = payload["source"],
                ["sha256"] = payload["sha256"],
                ["originalSource"] = payload["originalSource"],
                ["originalSha256"] = payload["originalSha256"],
                ["byteLength"]=payload["byteLength"],
                ["originalByteLength"]=payload["originalByteLength"],
                ["accessMenu"] = payload["accessMenu"]
            };
            result = new Newtonsoft.Json.Linq.JObject { ["status"] = "queued", ["jobId"] = queueJob("install", jp), ["hash"] = registryHash };
        } else {
            var bytes = Convert.FromBase64String((string)payload["bytes"] ?? "");
            requireNoUnfinished();
            // Refuse a stale page before storing anything, as the Ferry-source path does, so a
            // refused inline install leaves no unreferenced ZIP in FileStore.
            if (((string)payload["expectedHash"] ?? "") != registryHash)
                throw new Ice.BLException("The registry changed. Refresh before making another change.");
            var original = payload["original"] != null ? Convert.FromBase64String((string)payload["original"]) : bytes;
            var storedPackages = new List<Guid>();
            bool committedBeforeStaging = mayHaveCommitted;
            try {
                var id=store(bytes,"Inlay."+Guid.NewGuid().ToString("N")+".zip");storedPackages.Add(id);var originalId=id;
                if(hash(original)!=hash(bytes)){
                    originalId=store(original,"Inlay.original."+Guid.NewGuid().ToString("N")+".zip");
                    storedPackages.Add(originalId);
                }
                // The staged ZIPs are removed below when the install fails before the registry write, so they alone do not
                // make a refusal uncertain (a package refused at validation, for example for its access menu). Writes made
                // by installPackage raise the flag themselves.
                mayHaveCommitted = committedBeforeStaging;
                result = installPackage(
                    new JObject{["id"]=id.ToString(),["sha256"]=hash(bytes),["byteLength"]=bytes.LongLength},
                    new JObject{["id"]=originalId.ToString(),["sha256"]=hash(original),["byteLength"]=original.LongLength},
                    (string)payload["accessMenu"],
                    (p,text)=>{}
                );
                // An identical version already stored reuses its own files; this upload's copy is unreferenced.
                if ((string)result["status"] == "unchanged" && !registryWriteStarted) foreach (var stored in storedPackages) {
                    try { this.CallService<Ice.Contracts.FileStoreSvcContract>(svc => svc.Delete(stored)); } catch { }
                }
            } catch {
                // Nothing references the stored package until the registry write starts, so remove it.
                // A file that could not be removed stays unreferenced (no worse than before), and the
                // error then reports an uncertain outcome.
                if (!registryWriteStarted) foreach (var stored in storedPackages) { try { this.CallService<Ice.Contracts.FileStoreSvcContract>(svc => svc.Delete(stored)); } catch { mayHaveCommitted = true; } }
                throw;
            }
        }
    } else if (operation == "install.run") {
        requireAdmin();
        result = runJob((string)payload["jobId"], "install", (job, step) => {
            var jp = (Newtonsoft.Json.Linq.JObject)job["payload"];
            step(1, "Verifying the uploaded source");
            var verified=verifiedSource(jp["source"] as JObject,(string)jp["sha256"],(long?)jp["byteLength"]);
            bool hasOriginal=jp["originalSource"] is JObject;
            var original=hasOriginal?verifiedSource((JObject)jp["originalSource"],(string)jp["originalSha256"],(long?)jp["originalByteLength"]):verified;
            payload["expectedHash"]=registryHash;
            var installed=installPackage(verified,original,(string)jp["accessMenu"],step);
            if (transferCleanupWarnings.Count > 0) installed["cleanupWarnings"] = transferCleanupWarnings;
            return installed;
        });
    } else if (operation == "activate.preview") {
        requireAdmin();result=activationPlan();
    } else if (operation == "repair.preview") {
        requireAdmin();result=repairPlan();
    } else if (operation == "repair") {
        requireAdmin();var app=apps[appId] as JObject;
        if(app==null)throw new Ice.BLException("Application is not installed.");
        if((bool?)app["deletionPending"]==true)throw new Ice.BLException("Finish deleting this app before repairing it.");
        if((string)payload["expectedHash"]!=registryHash)throw new Ice.BLException("Registry changed. Refresh first.");
        var plan=repairPlan();
        if((bool?)plan["canApply"]!=true)throw new Ice.BLException("Repair found native conflicts. Review the blocked components before making changes.");
        if((string)payload["confirm"]!=appId||(string)payload["planHash"]!=(string)plan["planHash"])
            throw new Ice.BLException("Review and confirm this exact repair plan.");
        result=new JObject{["status"]="queued",["jobId"]=queueJob("repair",plan),["hash"]=registryHash};
    } else if (operation == "disable.preview") {
        requireAdmin();result=disablePlan();
    } else if (operation == "activate" || operation == "disable") {
        requireAdmin(); var app = apps[appId] as Newtonsoft.Json.Linq.JObject;
        if (app == null) throw new Ice.BLException("Application is not installed.");
        if (operation == "activate") {
            if ((bool?)app["deletionPending"] == true) throw new Ice.BLException("Finish deleting this app before activating it.");
            // Checks happen now; the install itself (backend libraries, queries, reports) runs as a job.
            validateIdentity(); var version = app["versions"][revision] as Newtonsoft.Json.Linq.JObject;
            if (version == null) throw new Ice.BLException("Version is not installed.");
            if ((bool?)version["deletionPending"] == true) throw new Ice.BLException("Finish deleting this version before activating or repairing it.");
            if (((int?)version["metadata"]?["framework"] ?? 1) != 2)
                throw new Ice.BLException(
                    "This app version was built for an older Inlay. Install and activate a version of the app built for Inlay 1.0 or later."
                );
            if (revision != (string)app["active"]) refuseSharedComponentPins((string)app["name"] ?? appId, resourceDeclarations(version), version["providers"]);
            if (((string)payload["expectedHash"] ?? "") != registryHash) throw new Ice.BLException("Registry changed. Refresh first.");
            // The reviewed plan is rebuilt once, by the job, before any native change
            // (canApply, exact planHash and the confirmation rule); rebuilding it here
            // too would add a full plan build to every activation.
            string reviewedPolicy=(string)payload["reportPolicy"]??"verify";
            if(reviewedPolicy!="verify"&&reviewedPolicy!="preserve-unchanged")throw new Ice.BLException("Unknown report activation policy.");
            if(!System.Text.RegularExpressions.Regex.IsMatch((string)payload["planHash"]??"","^[a-f0-9]{64}\\z"))
                throw new Ice.BLException("Review and confirm this exact activation plan before proceeding.");
            // A rollback needs only the registry to recognise, so its confirmation is checked before the job is queued;
            // the job checks every confirmation again on the rebuilt plan.
            if(isRollback(app,revision)&&(string)payload["confirm"]!=appId)throw new Ice.BLException("This activation rolls back to an older version and was not confirmed. Nothing was queued; preview the activation again and confirm the application ID.");
            var reviewed=new JObject{
                ["planHash"]=payload["planHash"],
                ["reportPolicy"]=reviewedPolicy,
                ["confirm"]=(string)payload["confirm"]??"",
                ["registryHash"]=registryHash
            };
            // The placement is part of the reviewed plan (its hash); the job checks it again.
            if(payload["menuPlacement"]!=null&&payload["menuPlacement"].Type!=JTokenType.Null)reviewed["menuPlacement"]=payload["menuPlacement"].DeepClone();
            result = new Newtonsoft.Json.Linq.JObject { ["status"] = "queued", ["jobId"] = queueJob("activate", reviewed), ["hash"] = registryHash };
        } else {
            if((string)payload["expectedHash"]!=registryHash)throw new Ice.BLException("Registry changed. Refresh first.");
            requireNoUnfinished();
            var resourceReview=disablePlan();
            if(((JArray)resourceReview["resourceImpact"]).Any(i=>(string)i["effect"]=="optional-feature")
                &&((string)payload["confirm"]!=appId||(string)payload["planHash"]!=(string)resourceReview["planHash"]))
                throw new Ice.BLException("Review and confirm this exact resource disable impact plan.");
            foreach(var v in ((JObject)app["versions"]).Properties().Where(v=>
                (v.Value["bindings"] as JArray??new JArray()).Any(b=>(string)b["kind"]=="native-app")))
                nativeOperation(app,(JObject)v.Value,"disable");
            foreach(var v in ((JObject)app["versions"]).Properties().Where(v=>
                (v.Value["bindings"] as JArray??new JArray()).Any(b=>(string)b["kind"]=="schedule")))
                scheduleOperation(app,(JObject)v.Value,"disable","");
            foreach(var v in ((JObject)app["versions"]).Properties().Where(v=>
                (v.Value["bindings"] as JArray??new JArray()).Any(b=>(string)b["kind"]=="bpm")))
                bpmOperation((JObject)v.Value,"disable");
            foreach(var v in ((JObject)app["versions"]).Properties().Where(v=>
                (v.Value["bindings"] as JArray??new JArray()).Any(b=>(string)b["kind"]=="menu")))
                menuOperation(app,(JObject)v.Value,"disable");
            disableEntries(app,Guid.NewGuid().ToString());payload["expectedHash"]=registryHash;
            inlineFinal = true; app["enabled"] = false; saveRegistry(); result = new Newtonsoft.Json.Linq.JObject { ["status"] = "disabled", ["hash"] = registryHash };
        }
    } else if (operation == "activate.run" || operation == "repair.run") {
        // On the task agent: install packaged backends (Backends reports per library), queries and reports, then activate.
        requireAdmin();
        bool repairing=operation=="repair.run";adoptRecreatedEntries=repairing;
        result = runJob((string)payload["jobId"], repairing?"repair":"activate", (job, step) => {
            var queuedPlan=job["payload"] as JObject;
            if(!repairing)payload["reportPolicy"]=(string)queuedPlan?["reportPolicy"]??"verify";
            if(!repairing&&queuedPlan?["menuPlacement"] is JObject)payload["menuPlacement"]=queuedPlan["menuPlacement"].DeepClone();
            else payload.Remove("menuPlacement");
            var refreshedPlan=repairing?repairPlan():activationPlan();
            if((bool?)refreshedPlan["canApply"]!=true||queuedPlan?["planHash"]==null||(string)queuedPlan["planHash"]!=(string)refreshedPlan["planHash"]){
                var conflicts=((JArray)refreshedPlan["components"]).Concat(refreshedPlan["previousEffects"] as JArray
                    ??new JArray())
                    .Where(g=>(string)g["state"]!="ready")
                    .Select(g=>(string)g["title"]+": "+(string)g["message"])
                    .ToList();
                throw new Ice.BLException("Component plan changed or is blocked while queued."
                    +(conflicts.Count>0?" Conflicts: "+String.Join("; ",conflicts)+".":"")
                    +" Nothing was changed; preview again before proceeding.");
            }
            // The submit request does not rebuild the plan; this is the one check
            // of the reviewed confirmation, on the plan the user reviewed (same hash).
            if(!repairing&&activationNeedsConfirmation(refreshedPlan)&&(string)queuedPlan["confirm"]!=appId)throw new Ice.BLException("This activation "+((bool?)refreshedPlan["rollback"]==true?"rolls back to an older version":"changes native components")+" and was not confirmed. Nothing was changed; preview the activation again and confirm the application ID.");
            var app = apps[appId] as Newtonsoft.Json.Linq.JObject; if (app == null) throw new Ice.BLException("Application is not installed.");
            validateIdentity(); var version = app["versions"][revision] as Newtonsoft.Json.Linq.JObject;
            if (version == null) throw new Ice.BLException("Version is not installed.");
            if ((bool?)version["deletionPending"] == true) throw new Ice.BLException("Finish deleting this version before activating or repairing it.");
            if (((int?)version["metadata"]?["framework"] ?? 1) != 2)
                throw new Ice.BLException(
                    "This app version was built for an older Inlay. Install and activate a version of the app built for Inlay 1.0 or later."
                );
            step(2, "Reading the package");
            var packageContext = acquireVersion(version);
            version["startupIndex"]=buildStartupIndex(version);
            if ((bool?)app["deletionPending"] == true) throw new Ice.BLException("Finish deleting this app before activating it.");
            requiredResourcePlan(version);
            if(packageKind(version)=="resources"){
                if(!repairing){
                    var predecessors=app["activation"]?["predecessors"] as JArray??new JArray();predecessors=(JArray)predecessors.DeepClone();
                    if(app["activation"]?["id"]!=null)predecessors.Add(app["activation"]["id"].DeepClone());
                    app["activation"]=new JObject{
                        ["id"]=job["id"],["predecessors"]=predecessors,["revision"]=revision,
                        ["sha256"]=version["sha256"],["kind"]="resources",["entries"]=new JArray()
                    };
                    app["active"]=revision;app["enabled"]=true;
                }
                app.Remove("recoveryRequired");payload["expectedHash"]=registryHash;saveRegistry();
                return new JObject{
                    ["status"]=repairing?"repaired":"active",
                    ["appId"]=appId,
                    ["revision"]=revision,
                    ["kind"]="resources",
                    ["activation"]=app["activation"]?.DeepClone()
                };
            }
            // A scheduled run of this app must not see its backend or schedules
            // change underneath it. Refuse before the first change; there is no
            // waiting, so the caller retries when the run has finished.
            string verb=repairing?"repair":"activate";
            Func<bool> scheduledRunActive=()=>appScheduledRunActive(app,(string)job["id"]);
            if(scheduledRunActive())
                throw new Ice.BLException("A scheduled run of "+appId+" is in progress. Nothing was changed; "+verb
                    +" again when it finishes.");
            // A warning is best effort: failing to record one never changes the
            // job's outcome, least of all after the registry commit.
            JObject stoppedVersion=null;
            Action<string> warnJob=text=>{
                try{
                    var js=loadJobs();
                    var j=findJob(js,(string)job["id"]);
                    if(j!=null){
                        recordActivity(j,text,"warning");
                        saveJobs(js.Item1,js.Item2);
                    }
                }catch(Exception warnFailure){
                    Ice.Diagnostics.Log.WriteEntry("Inlay job warning not recorded: "+warnFailure.Message);
                }
            };
            // Interactive checks establish native ownership. Task Agent verification
            // checks actual RDL bytes before any native component is changed.
            var preflightQueries=new JArray(((JArray)refreshedPlan["components"]).Where(g=>(string)g["kind"]=="query")
                .SelectMany(g=>(JArray)g["bindings"])
                .Select(b=>b.DeepClone()));
            var preflightReports=new JArray(((JObject)app["versions"]).Properties()
                .SelectMany(v=>(v.Value["bindings"] as JArray??new JArray()).Where(b=>(string)b["kind"]=="baq-report"))
                .Select(b=>b.DeepClone()));
            bool preservingReports=!repairing&&(string)queuedPlan["reportPolicy"]=="preserve-unchanged";
            step(2,"Verifying packaged report content before native changes");
            if(preservingReports){preserveReports(app,version,preflightQueries);step(2,"Preserving unchanged reports; no fresh RDL verification");}
            else{
                var reportPreflight=this.ThisLib.Reports(
                    packageContext,json(preflightQueries),repairing?"repair-plan":"plan",json(preflightReports),
                    (string)job["id"]
                );
            if(!reportPreflight.oSuccess)throw new Ice.BLException(reportPreflight.oMessage);}
            var ownedLayers = new JArray(((JObject)app["versions"]).Properties().SelectMany(v =>
                (v.Value["bindings"] as JArray ?? new JArray()).Where(b => (string)b["kind"] == "layer")).Select(b=>
                b.DeepClone()));
            var ownedSearches = new JArray(((JObject)app["versions"]).Properties()
                .SelectMany(v => (v.Value["bindings"] as JArray ?? new JArray()).Where(b =>
                    (string)b["kind"] == "named-search" || (string)b["kind"] == "quick-search"))
                .Select(b=>b.DeepClone()));
            var ownedNative = new JArray(((JObject)app["versions"]).Properties().SelectMany(v =>
                (v.Value["bindings"] as JArray ?? new JArray()).Where(b => (string)b["kind"] == "native-app")
                .Select(b=>{var c=b.DeepClone();c["planVersion"]=Object.ReferenceEquals(v.Value,version);return c;})));
            step(3, "Planning native dashboards and checking ownership");
            var nativePlan = this.ThisLib.NativeApps(packageContext, "plan", json(ownedNative), (string)app["accessMenu"], (string)job["id"]);
            if (!nativePlan.oSuccess) throw new Ice.BLException(nativePlan.oMessage);
            var nativeBindings = JArray.Parse(nativePlan.oBindings);
            // Persist absence-checked ownership before provisioning, so failed imports remain reviewable/deletable.
            var previousBindings = version["bindings"] as JArray ?? new JArray();
            // A retry must retain receipts for components created by an earlier
            // attempt until their own stage replaces them successfully.
            Action<string[],string> retainBindings=(kinds,serialized)=>{
                var existing=version["bindings"] as JArray??new JArray();
                version["bindings"]=new JArray(existing.Where(b=>!kinds.Contains((string)b["kind"]??"function"))
                    .Select(b=>b.DeepClone())
                    .Concat(JArray.Parse(serialized).Select(b=>b.DeepClone())));
                payload["expectedHash"]=registryHash;saveRegistry();
            };
            version["bindings"] = new JArray(previousBindings.Where(b=>(string)b["kind"]!="native-app")
                .Select(b=>b.DeepClone())
                .Concat(nativeBindings.Select(b=>b.DeepClone())));
            // From here bindings change. "started" stays until this activation or repair finishes, so queries and
            // reports refuse a revision whose components may be incomplete. A revision with no state (installed before
            // this record existed) counts as finished.
            var priorActivationState=version["activationState"]?.DeepClone();
            version["activationState"]="started";
            payload["expectedHash"] = registryHash; saveRegistry();
            step(5, "Checking backend libraries and Function contracts");
            var ownedBackends=new JArray(((JObject)app["versions"]).Properties()
                .SelectMany(v=>(v.Value["bindings"] as JArray??new JArray()).Where(b=>b["installedLibrary"]!=null))
                .Select(b=>b.DeepClone()));
            var backendPlan = this.ThisLib.Backends(packageContext, "plan", json(ownedBackends), (string)job["id"]);
            if(!backendPlan.oSuccess)throw new Ice.BLException(backendPlan.oMessage);
            if(repairing)protectActiveBackends(app,JArray.Parse(backendPlan.oBindings));
            retainBindings(new[]{"function"},backendPlan.oBindings);
            var previousBackendBindings=new JArray(previousBindings.Where(b=>b["installedLibrary"]!=null).Select(b=>b.DeepClone()));
            if(JArray.Parse(backendPlan.oBindings).Any(b=>(bool?)b["owned"]==true)){
                var jobs=loadJobs();
                var journal=findJob(jobs,(string)job["id"]);
                journal["backendPreviousBindings"]=previousBackendBindings.DeepClone();
                saveJobs(jobs.Item1,jobs.Item2);
                // Maintenance refuses every scheduled run of this app, so stop
                // the live version's schedules first. They are enabled again
                // after the commit, or by compensation below.
                // If pausing or saving maintenance fails (a partial disable, a
                // registry conflict), nothing else has changed yet: enable the
                // paused schedules again and report any that cannot be.
                JObject pausing=null;
                try{
                    if((bool?)app["enabled"]==true
                        &&app["versions"]?[(string)app["active"]??""] is JObject liveVersion
                        &&(liveVersion["bindings"] as JArray??new JArray()).Any(b=>(string)b["kind"]=="schedule")){
                        pausing=liveVersion;
                        scheduleOperation(app,liveVersion,"disable",(string)job["id"]);
                        stoppedVersion=liveVersion;
                    }
                    app["backendMaintenance"]=new JObject{["jobId"]=job["id"],["revision"]=revision};payload["expectedHash"]=registryHash;saveRegistry();
                }catch(Exception pauseFailure){
                    app.Remove("backendMaintenance");stoppedVersion=null;string pauseNote="";
                    if(pausing!=null){
                        try{
                            scheduleOperation(app,pausing,"finalize",(string)job["id"]);
                        }catch(Exception ex){
                            pauseNote=" Schedules need inspection and repair: "+ex.Message;
                            warnJob("Schedules need repair: "+ex.Message);
                            recordScheduleAttention(pausing,new[]{ex.Message},(string)job["id"]);
                            try{
                                payload["expectedHash"]=registryHash;
                                saveRegistry();
                            }catch(Exception saveFailure){
                                Ice.Diagnostics.Log.WriteEntry("Inlay schedule attention not saved: "+saveFailure.Message);
                            }
                        }
                    }
                    throw new Ice.BLException((pauseFailure is Ice.BLException
                        ?pauseFailure.Message
                        :"Pausing schedules for backend maintenance failed: "+pauseFailure.GetBaseException().Message)
                        +" The backend was not changed."+pauseNote);
                }
                rollbackBackends=()=>{
                    var restored=this.ThisLib.Backends(packageContext,"restore",json(version["bindings"]),(string)job["id"]);
                    if(!restored.oSuccess){
                        app["recoveryRequired"]=
                            new JObject{["jobId"]=job["id"],["revision"]=revision,["details"]=restored.oMessage};
                        payload["expectedHash"]=registryHash;
                        saveRegistry();
                        throw new Ice.BLException(restored.oMessage);
                    }
                    if(previousBackendBindings.Count>0)
                        version["bindings"]=new JArray(((JArray)version["bindings"]).Where(b=>b["installedLibrary"]==null)
                            .Select(b=>b.DeepClone())
                            .Concat(previousBackendBindings.Select(b=>b.DeepClone())));
                    app["active"]=job["previousActive"];
                    app["enabled"]=job["previousEnabled"];
                    app.Remove("backendMaintenance");
                    payload["expectedHash"]=registryHash;
                    saveRegistry();
                    // The stopped schedules run again once the app can run them;
                    // never while recovery is required.
                    if(stoppedVersion!=null
                        &&app["recoveryRequired"]==null
                        &&(bool?)app["enabled"]==true
                        &&Object.ReferenceEquals(app["versions"]?[(string)app["active"]??""],stoppedVersion)){
                        try{scheduleOperation(app,stoppedVersion,"finalize",(string)job["id"]);}
                        catch(Exception ex){
                            rollbackNote+=" Schedules need inspection and repair: "+ex.Message;
                            warnJob("Previous schedules need repair: "+ex.Message);
                            recordScheduleAttention(stoppedVersion,new[]{ex.Message},(string)job["id"]);
                            try{
                                payload["expectedHash"]=registryHash;
                                saveRegistry();
                            }catch(Exception saveFailure){
                                Ice.Diagnostics.Log.WriteEntry("Inlay schedule attention not saved: "+saveFailure.Message);
                            }
                        }
                    }
                };
                // Maintenance now refuses new scheduled runs; one that started
                // since the first check rolls back through the normal path, and
                // the job message reports how that compensation ended.
                if(scheduledRunActive())
                    throw new Ice.BLException("A scheduled run of "+appId+" started during this operation; "+verb
                        +" again when it finishes.");
            }
            var backend = this.ThisLib.Backends(packageContext, "install", json(version["bindings"]), (string)job["id"]);
            if (!backend.oSuccess) throw new Ice.BLException(backend.oMessage);
            retainBindings(new[]{"function"},backend.oBindings);
            step(82, "Checking packaged queries");
            var ownedQueries=new JArray(((JObject)app["versions"]).Properties()
                .SelectMany(v=>(v.Value["bindings"] as JArray??new JArray()).Where(b=>b["installedQuery"]!=null))
                .Select(b=>b.DeepClone()));
            var queryPlan=this.ThisLib.Queries(packageContext,"plan",json(ownedQueries),(string)job["id"]);
            if(!queryPlan.oSuccess)throw new Ice.BLException(queryPlan.oMessage);
            retainBindings(new[]{"baq","ubaq"},queryPlan.oBindings);
            var queries = this.ThisLib.Queries(packageContext, "install", json(version["bindings"]), (string)job["id"]);
            if (!queries.oSuccess) {
                // Preserve successful imports and exact partial observations,
                // including the failed query, without losing unprocessed plans.
                var observations=JArray.Parse(string.IsNullOrEmpty(queries.oBindings)?"[]":queries.oBindings);
                var retained=new JArray(((JArray)version["bindings"]).Where(b=>new[]{"baq","ubaq"}.Contains((string)b["kind"])
                    &&!observations.Any(o=>(string)o["installedQuery"]==(string)b["installedQuery"]))
                    .Select(b=>b.DeepClone())
                    .Concat(observations.Select(b=>b.DeepClone())));
                retainBindings(new[]{"baq","ubaq"},json(retained));
                throw new Ice.BLException(queries.oMessage);
            }
            retainBindings(new[]{"baq","ubaq"},queries.oBindings);
            step(90, "Checking packaged reports");
            if(preservingReports){retainBindings(new[]{"baq-report"},json(preserveReports(app,version,JArray.Parse(queries.oBindings))));}
            else{
            var ownedReports=new JArray(((JObject)app["versions"]).Properties()
                .SelectMany(v=>(v.Value["bindings"] as JArray??new JArray()).Where(b=>(string)b["kind"]=="baq-report"))
                .Select(b=>b.DeepClone()));
            var reportPlan=this.ThisLib.Reports(packageContext,queries.oBindings,repairing?"repair-plan":"plan",json(ownedReports),(string)job["id"]);
            if(!reportPlan.oSuccess)throw new Ice.BLException(reportPlan.oMessage);
            retainBindings(new[]{"baq-report"},reportPlan.oBindings);
            var reports = this.ThisLib.Reports(packageContext, queries.oBindings, repairing?"repair":"install", json(version["bindings"]), (string)job["id"]);
            if (!reports.oSuccess) throw new Ice.BLException(reports.oMessage);
            retainBindings(new[]{"baq-report"},reports.oBindings);
            }
            step(92, "Planning packaged searches");
            var searchPlan = this.ThisLib.Searches(packageContext, "plan", json(ownedSearches), json(version["bindings"]), (string)job["id"]);
            if (!searchPlan.oSuccess) throw new Ice.BLException(searchPlan.oMessage);
            var searchBindings = JArray.Parse(searchPlan.oBindings);
            retainBindings(new[]{"named-search","quick-search"},searchPlan.oBindings);
            var searches = this.ThisLib.Searches(packageContext, "install", json(searchBindings), json(version["bindings"]), (string)job["id"]);
            if (!searches.oSuccess) throw new Ice.BLException(searches.oMessage);
            step(94, "Importing and verifying native dashboards");
            var native = this.ThisLib.NativeApps(packageContext, "install", json(nativeBindings), (string)app["accessMenu"], (string)job["id"]);
            if (!native.oSuccess) throw new Ice.BLException(native.oMessage);
            // Keep the verified install result: unlike the plan, it carries no pending
            // host entry templateUpdate from the plan.
            retainBindings(new[]{"native-app"},native.oBindings);
            step(96, "Planning customization layers and checking base compatibility");
            var layerPlan = this.ThisLib.Layers(packageContext, "plan", json(ownedLayers), (string)job["id"]);
            if (!layerPlan.oSuccess) throw new Ice.BLException(layerPlan.oMessage);
            var layerBindings = JArray.Parse(layerPlan.oBindings);
            retainBindings(new[]{"layer"},layerPlan.oBindings);
            var layers = this.ThisLib.Layers(packageContext, "install", json(layerBindings), (string)job["id"]);
            if (!layers.oSuccess) throw new Ice.BLException(layers.oMessage);
            step(97, "Initializing missing settings and seed records; preserving saved data");
            var seedRetention=new JObject();
            if(version["metadata"]?["dataHistory"]?["keepRevisions"]!=null)
                seedRetention["keepRevisions"]=version["metadata"]["dataHistory"]["keepRevisions"].DeepClone();
            var appData=this.ThisLib.Data(
                appId,
                "seed",
                json(version["metadata"]?["configuration"] as JObject??new JObject()),
                json(version["metadata"]?["seedData"] as JObject??new JObject()),
                json(seedRetention),
                (string)app["accessMenu"]
            );
            if(!appData.oSuccess)throw new Ice.BLException(appData.oMessage);
            string previousRevision=(string)app["active"]??"";bool previousEnabled=(bool?)app["enabled"]==true;
            var previousActivation=app["activation"]?.DeepClone();
            var previousVersion=app["versions"]?[previousRevision] as JObject;
            bool switchStarted=false;var switchedEntries=new List<string>();
            try{
            switchStarted=true;
            if((app["entries"] as JObject)?.Count>0||(version["metadata"]?["menus"] as JArray??new JArray()).Any(m=>
                (string)m["entryContract"]=="inlay/entry/2")){
                app["entrySelectionTransition"]=job["id"];
                payload["expectedHash"]=registryHash;
                saveRegistry();
            }
            step(97,"Planning and staging owned menu entries disabled");
            retainBindings(new[]{"menu"},menuOperation(app,version,"plan"));
            retainBindings(new[]{"menu"},menuOperation(app,version,"stage"));
            step(98,"Planning and staging BPM directives disabled");
            retainBindings(new[]{"bpm"},bpmOperation(version,"plan"));
            retainBindings(new[]{"bpm"},bpmOperation(version,"stage"));
            step(98, "Planning and staging scheduled Functions disabled");
            var schedulePlan=scheduleOperation(app,version,"plan",(string)job["id"]);
            retainBindings(new[]{"schedule"},schedulePlan);
            retainBindings(new[]{"schedule"},scheduleOperation(app,version,"stage",(string)job["id"]));
                if(!repairing&&previousVersion!=null&&previousRevision!=revision&&declares(previousVersion,"menus"))
                    menuOperation(app,previousVersion,"disable");
                if(!repairing&&previousVersion!=null&&previousRevision!=revision&&declares(previousVersion,"nativeApps"))
                    nativeOperation(app,previousVersion,"disable");
                if(!repairing&&previousVersion!=null&&previousRevision!=revision&&declares(previousVersion,"schedules"))
                    scheduleOperation(app,previousVersion,"disable",(string)job["id"]);
                if(!repairing&&previousVersion!=null&&previousRevision!=revision&&declares(previousVersion,"bpm"))bpmOperation(previousVersion,"disable");
                if(repairing&&!(previousEnabled&&previousRevision==revision)){
                    nativeOperation(app,version,"disable");
                    menuOperation(app,version,"disable");scheduleOperation(app,version,"disable",(string)job["id"]);bpmOperation(version,"disable");
                    // The app's own menu items belong to the app, not to a version (menus.cs leaves them to the entry
                    // journal). A Repair of a disabled app switches them off too: an item re-created from an enabled
                    // receipt would otherwise stay on without opening anything. Repairing an inactive version of an
                    // enabled app leaves them as they are.
                    if(!previousEnabled)disableEntries(app,(string)job["id"]);
                    step(99,"Repair verified; preserving active version and disabled component state");
                }else{
                retainBindings(new[]{"bpm"},bpmOperation(version,"finalize"));
                bpmOperation(version,"verify");
                retainBindings(new[]{"menu"},menuOperation(app,version,"finalize"));menuOperation(app,version,"verify");
                retainBindings(new[]{"native-app"},nativeOperation(app,version,"enable"));
                foreach(var logicalEntry in (app["entries"] as JObject??new JObject()).Properties()
                    .Select(p=>p.Name)
                    .Concat((version["metadata"]?["menus"] as JArray??new JArray()).Where(m=>
                        (string)m["entryContract"]=="inlay/entry/2").Select(m=>(string)m["id"]))
                    .Distinct(StringComparer.Ordinal)
                    .ToList()){
                    var entryPlan=planEntry(app,version,logicalEntry,(string)job["id"]);commitEntry(app,entryPlan);switchedEntries.Add(logicalEntry);
                }
                step(99,repairing?"Repair verified; preserving application state":"Enabling the verified version");
                if(!repairing){app["active"]=revision;app["enabled"]=true;}
                }
                var committed=this.ThisLib.Backends(packageContext,"commit",json(version["bindings"]),(string)job["id"]);
                if(!committed.oSuccess)throw new Ice.BLException(committed.oMessage);
                if(!repairing||previousRevision==revision)app.Remove("recoveryRequired");
                app.Remove("backendMaintenance");app.Remove("entrySelectionTransition");
                // Repairing the enabled active version records the bindings it rewrote
                // (for example a new host-entry template digest) as a new activation
                // whose predecessor is the old one, so an observer of the old
                // activation sees "superseded" rather than changed entries.
                if(!repairing||(previousRevision==revision&&previousEnabled)){
                    var predecessors=previousActivation?["predecessors"] as JArray??new JArray();predecessors=(JArray)predecessors.DeepClone();
                    if(previousActivation?["id"]!=null)predecessors.Add(previousActivation["id"].DeepClone());
                    app["activation"]=new JObject{
                        ["id"]=job["id"],["predecessors"]=predecessors,["revision"]=revision,
                        ["sha256"]=version["sha256"],["kind"]="app",
                        ["entries"]=new JArray((version["bindings"] as JArray??new JArray()).Where(b=>
                            new[]{"menu","native-app"}.Contains((string)b["kind"])).Select(b=>b.DeepClone()))};
                }
                version["activationState"]="finished";
                payload["expectedHash"]=registryHash;saveRegistry();
            }catch(Exception failure){
                // The success path may have set "finished" before a save that failed; this activation did not finish.
                version["activationState"]="started";
                // Schedule failures alone never block the restored version: they
                // are reported, Inspect shows them as drift, and Repair fixes them.
                var recovery=new List<string>();var scheduleRecovery=new List<string>();
                bool restorePrevious=switchStarted&&previousEnabled&&previousVersion!=null&&(!repairing||previousRevision==revision);
                if(app["entryTransition"]!=null){
                    try{
                        var reconciliation=reconcileEntry(app);
                        if((string)reconciliation["status"]=="applied"
                            &&!switchedEntries.Contains((string)reconciliation["entryId"]))
                            switchedEntries.Add((string)reconciliation["entryId"]);
                        if((string)reconciliation["status"]=="drift")
                            recovery.Add("Stable entry drift retains original transition");
                    }catch(Exception ex){
                        recovery.Add("Stable entry reconciliation: "+ex.Message);
                    }
                }
                foreach(var entry in switchedEntries.AsEnumerable().Reverse()){
                    try{
                        restoreEntry(app,entry,(string)job["id"]);
                    }catch(Exception ex){
                        recovery.Add("Stable entry inverse: "+ex.Message);
                    }
                }
                if(recovery.Count==0)app.Remove("entrySelectionTransition");
                if(switchStarted){
                    try{menuOperation(app,version,"disable");}catch(Exception ex){recovery.Add("New menus: "+ex.Message);}
                    try{nativeOperation(app,version,"disable");}catch(Exception ex){recovery.Add("New native launch routes: "+ex.Message);}
                    try{scheduleOperation(app,version,"disable",(string)job["id"]);}catch(Exception ex){scheduleRecovery.Add("New schedules: "+ex.Message);}
                    try{bpmOperation(version,"disable");}catch(Exception ex){recovery.Add("New BPM directives: "+ex.Message);}
                    // Like the disables, only kinds the previous version declares: an
                    // undeclared kind has nothing to restore and needs no package read.
                    if(restorePrevious){
                        if(declares(previousVersion,"bpm"))try{
                            bpmOperation(previousVersion,"finalize");
                        }catch(Exception ex){
                            recovery.Add("Previous BPM directives: "+ex.Message);
                        }
                        if(recovery.Count==0&&declares(previousVersion,"menus"))try{
                            menuOperation(app,previousVersion,"finalize");
                        }catch(Exception ex){
                            recovery.Add("Previous menus: "+ex.Message);
                        }
                        if(recovery.Count==0&&declares(previousVersion,"nativeApps"))try{
                            nativeOperation(app,previousVersion,"enable");
                        }catch(Exception ex){
                            recovery.Add("Previous native launch routes: "+ex.Message);
                        }
                    }
                }
                app["active"]=previousRevision;app["enabled"]=previousEnabled&&recovery.Count==0;
                if(previousActivation==null)app.Remove("activation");else app["activation"]=previousActivation.DeepClone();
                // A failed repair of the version that stays active, with nothing left to recover: every component was
                // rewritten before the switch began, so its earlier state stands.
                if(repairing&&previousRevision==revision&&recovery.Count==0){
                    if(priorActivationState==null)version.Remove("activationState");
                    else version["activationState"]=priorActivationState.DeepClone();
                }
                if(recovery.Count>0)
                    app["recoveryRequired"]=new JObject{
                        ["revision"]=revision,["previousRevision"]=previousRevision,["details"]=new JArray(recovery)
                    };
                payload["expectedHash"]=registryHash;saveRegistry();
                // Previous schedules are enabled only once the app can run them:
                // after the backend restore clears backendMaintenance, and never
                // while recovery is required. Otherwise a schedule whose start
                // has passed fires at once and is refused.
                Action restorePreviousSchedules=()=>{
                    if(!restorePrevious||recovery.Count>0||!declares(previousVersion,"schedules"))return;
                    try{
                        scheduleOperation(app,previousVersion,"finalize",(string)job["id"]);
                    }catch(Exception ex){
                        scheduleRecovery.Add("Previous schedules: "+ex.Message);
                        warnJob("Previous schedules need repair: "+ex.Message);
                        recordScheduleAttention(previousVersion,new[]{ex.Message},(string)job["id"]);
                        try{
                            payload["expectedHash"]=registryHash;
                            saveRegistry();
                        }catch(Exception saveFailure){
                            Ice.Diagnostics.Log.WriteEntry("Inlay schedule attention not saved: "+saveFailure.Message);
                        }
                    }
                };
                if(rollbackBackends==null)restorePreviousSchedules();
                // The backend restore re-applies the previous enabled state and
                // enables the schedules it stopped; an app that requires recovery
                // stays disabled and its schedules stay off.
                else{
                    var restoreBackends=rollbackBackends;
                    rollbackBackends=()=>{
                        restoreBackends();
                        if(recovery.Count>0){
                            app["enabled"]=false;
                            payload["expectedHash"]=registryHash;
                            saveRegistry();
                        }
                    };
                }
                throw new Ice.BLException(failure.Message+(recovery.Count==0
                    ?" Previous version retained."
                    :" Component recovery requires inspection: "+string.Join("; ",recovery))
                    +(scheduleRecovery.Count==0?"":" Schedules need inspection and repair: "+string.Join("; ",scheduleRecovery)));
            }
            rollbackBackends=null;
            // Owned schedules are enabled only after the registry commit has
            // cleared backendMaintenance, so a schedule whose start has passed
            // can run at once. A failure here is never rolled back: the version
            // stays active, Inspect reports the schedule and Repair enables it.
            var scheduleAttention=new JArray();JObject attentionVersion=null;
            if(!repairing||previousEnabled&&previousRevision==revision){
                attentionVersion=version;
                try{
                    retainBindings(new[]{"schedule"},scheduleOperation(app,version,"finalize",(string)job["id"]));
                    scheduleOperation(app,version,"verify",(string)job["id"]);
                }catch(Exception ex){scheduleAttention.Add(ex.Message);warnJob("Schedules need repair: "+ex.Message);}
            }
            // Repairing an inactive version stopped the active version's
            // schedules for the maintenance window; they run again now.
            else if(stoppedVersion!=null&&(bool?)app["enabled"]==true&&Object.ReferenceEquals(app["versions"]?[(string)app["active"]??""],stoppedVersion)){
                attentionVersion=stoppedVersion;
                try{scheduleOperation(app,stoppedVersion,"finalize",(string)job["id"]);scheduleOperation(app,stoppedVersion,"verify",(string)job["id"]);}
                catch(Exception ex){scheduleAttention.Add(ex.Message);warnJob("Schedules need repair: "+ex.Message);}
            }
            // Record or clear the durable flag; the activation is already
            // committed, so a failed save is logged and never fails the job.
            if(attentionVersion!=null&&(scheduleAttention.Count>0||attentionVersion["scheduleAttention"]!=null)){
                recordScheduleAttention(attentionVersion,scheduleAttention.Values<string>(),(string)job["id"]);
                try{
                    payload["expectedHash"]=registryHash;
                    saveRegistry();
                }catch(Exception saveFailure){
                    Ice.Diagnostics.Log.WriteEntry("Inlay schedule attention not saved: "+saveFailure.Message);
                }
            }
            var activationResult=new Newtonsoft.Json.Linq.JObject {
                ["status"] = repairing?"repaired":"active",
                ["appId"] = appId,
                ["revision"] = revision,
                ["activation"]=app["activation"]?.DeepClone(),
                ["reportPolicy"]=preservingReports?"preserve-unchanged":"verify",
                ["reportsPreservedWithoutRdlRead"]=preservingReports
            };
            if(scheduleAttention.Count>0)activationResult["scheduleAttention"]=scheduleAttention;
            return activationResult;
        });
    } else if (operation == "delete.preview" || operation == "version.delete.preview") {
        requireAdmin(); result = deletionPlan();
    } else if (operation == "delete" || operation == "version.delete") {
        // Delete an app completely: typed confirmation now, the removal itself as a job.
        requireAdmin(); var app = apps[appId] as Newtonsoft.Json.Linq.JObject;
        if (app == null) throw new Ice.BLException("Application is not installed.");
        // Removing saved data as well needs its own typed confirmation, so it never happens by habit.
        bool confirmRemovingData = !deletingVersion && (bool?)payload["removeData"] == true;
        if ((string)payload["confirm"] != (confirmRemovingData ? appId + " and its data" : appId))
            throw new Ice.BLException(confirmRemovingData
                ? "Type the app ID followed by \" and its data\" exactly to confirm."
                : "Type the app ID exactly to confirm.");
        if (((string)payload["expectedHash"] ?? "") != registryHash) throw new Ice.BLException("Registry changed. Refresh first.");
        var plan = deletionPlan();
        if ((string)payload["planHash"] != (string)plan["planHash"]) throw new Ice.BLException("Deletion inventory changed. Review it again before deleting.");
        result = new Newtonsoft.Json.Linq.JObject {
            ["status"] = "queued",
            ["jobId"] = queueJob(deletingVersion ? "version.delete" : "delete", plan),
            ["hash"] = registryHash
        };
    } else if (operation == "delete.run" || operation == "version.delete.run") {
        // On the task agent: disable, then remove what this app installed (reports, queries, its own packaged backend
        // libraries), its stored packages, and finally its catalog entry. Shared libraries are never touched.
        requireAdmin();
        result = runJob((string)payload["jobId"], deletingVersion ? "version.delete" : "delete", (job, step) => {
            var app = apps[appId] as Newtonsoft.Json.Linq.JObject; if (app == null) throw new Ice.BLException("Application is not installed.");
            // The queued plan says whether saved data goes too; the plan is built again the same way and must match.
            payload["removeData"] = !deletingVersion && job["payload"]?["dataRemoval"] is JObject;
            var plan = deletionPlan();
            if ((string)plan["planHash"] != (string)job["payload"]?["planHash"])
                throw new Ice.BLException("Deletion inventory changed while queued. Review it again; nothing was deleted by this job.");
            var resources = (JArray)plan["resources"];
            var selectedVersions = ((JObject)app["versions"]).Properties().Where(v => !deletingVersion || v.Name == revision).ToList();
            var cleanupOwner = deletingVersion ? (JObject)app["versions"][revision] : app;
            Func<string, List<string>> ids = kind => resources.Where(x => (string)x["kind"] == kind).Select(x => (string)x["id"]).ToList();
            var reportIds = ids("report"); var queryIds = ids("query"); var libraries = ids("library"); var files = ids("package");
            int total = Math.Max(1, ((JArray)plan["resources"]).Count), done = 0;
            var left = new List<string>();
            Action<string, Action> remove = (what, action) => {
                step(5 + (int)(90.0 * done / total), "Removing " + what);
                try { action(); } catch (Exception ex) { left.Add(what + " (" + ex.GetBaseException().Message + ")"); done++; return; }
                ((JArray)cleanupOwner["deletedResources"]).Add(what); payload["expectedHash"] = registryHash; saveRegistry();
                done++;
            };
            step(2, deletingVersion ? "Removing the selected inactive version" : "Disabling the app");
            // Stop the app's schedules before disabling the app, so no run fires
            // into a disabled app and is refused. Deletion of each schedule
            // follows below; disabling is repeated there and is harmless.
            if (!deletingVersion) foreach(var v in selectedVersions){
                var scheduled=(v.Value["bindings"] as JArray??new JArray()).Where(b=>(string)b["kind"]=="schedule"
                    &&ids("schedule").Contains((string)b["installedSchedule"])).ToList();
                if(scheduled.Count==0)continue;
                var r=this.ThisLib.Schedules(
                    acquireVersion(v.Value),
                    "disable",
                    json(new JArray(scheduled.Select(e=>e.DeepClone()))),
                    json(v.Value["bindings"]),
                    (string)app["accessMenu"],
                    (string)job["id"]
                );
                if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
            }
            if (!deletingVersion) app["enabled"] = false;
            cleanupOwner["deletionPending"] = true;
            if (!(cleanupOwner["deletedResources"] is JArray)) cleanupOwner["deletedResources"] = new JArray();
            payload["expectedHash"] = registryHash;
            saveRegistry();
            if(!deletingVersion){
                // Whole-app delete records each entry's menu ID (stable entries win over per-version menu receipts)
                // before any is removed, so a reinstall reuses it (menus.cs): bookmarks, menu security and tools that
                // name the ID keep working. It merges, so a resumed deletion keeps what an earlier attempt recorded.
                var formerMenus = (registry["formerMenus"] as JObject)?[appId] as JObject ?? new JObject();
                foreach (var formerBinding in ((JObject)app["versions"]).Properties().SelectMany(v => v.Value["bindings"] as JArray ?? new JArray()).OfType<JObject>())
                    if ((string)formerBinding["kind"] == "menu" && (string)formerBinding["company"] == company && !String.IsNullOrEmpty((string)formerBinding["id"]) && System.Text.RegularExpressions.Regex.IsMatch((string)formerBinding["installedMenu"] ?? "", "^IM[A-F0-9]{6}\\z")) formerMenus[(string)formerBinding["id"]] = (string)formerBinding["installedMenu"];
                foreach (var formerEntry in (app["entries"] as JObject ?? new JObject()).Properties())
                    if (((string)formerEntry.Value["company"] ?? (string)formerEntry.Value["identity"]?["company"]) == company && System.Text.RegularExpressions.Regex.IsMatch((string)formerEntry.Value["installedMenu"] ?? "", "^IM[A-F0-9]{6}\\z")) formerMenus[formerEntry.Name] = (string)formerEntry.Value["installedMenu"];
                if (formerMenus.Count > 0) { if (!(registry["formerMenus"] is JObject)) registry["formerMenus"] = new JObject(); registry["formerMenus"][appId] = formerMenus; payload["expectedHash"] = registryHash; saveRegistry(); }
                disableEntries(app,(string)job["id"]);
                foreach(var entry in (app["entries"] as JObject??new JObject()).Properties().ToList()){
                    var before=readEntryMenu((string)entry.Value["installedMenu"]);
                    if((bool?)before["present"]!=false){
                        if(!JToken.DeepEquals(before["fields"],entry.Value["snapshot"]?["fields"]))
                            throw new Ice.BLException("Stable entry changed before app deletion.");
                        mayHaveCommitted=true;this.ThisLib.StableEntryNative(json(new JObject{["mode"]="delete",["menuId"]=entry.Value["installedMenu"],["before"]=before}));
                    }
                    var after=readEntryMenu((string)entry.Value["installedMenu"]);
                    if((bool?)after["present"]!=false)
                        throw new Ice.BLException("Stable entry deletion is unconfirmed.");
                    ((JArray)cleanupOwner["deletedResources"]).Add("menu:"+(string)entry.Value["installedMenu"]);
                    entry.Remove();
                    payload["expectedHash"]=registryHash;
                    saveRegistry();
                }
            }
            foreach(var v in selectedVersions){
                var entries=(v.Value["bindings"] as JArray??new JArray()).Where(b=>(string)b["kind"]=="menu"
                    &&ids("menu").Contains((string)b["installedMenu"])
                    &&!((JArray)cleanupOwner["deletedResources"]).Any(x=>(string)x=="menu:"+(string)b["installedMenu"])).ToList();
                if(entries.Count==0)continue;
                var context=acquireVersion(v.Value);
                foreach(var mode in new[]{"disable","delete"}){
                    var r=this.ThisLib.Menus(
                        context,
                        mode,
                        json(new JArray(entries.Select(e=>e.DeepClone()))),
                        json(v.Value["bindings"]),
                        (string)app["accessMenu"],
                        (string)job["id"]
                    );
                    if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
                }
                // Only a row read back as gone counts as deleted. A version whose own row an administrator deleted
                // passes over a row under the same ID that carries another version's identity (menus.cs); that
                // version still deletes it.
                foreach(var b in entries)
                    if((bool?)readEntryMenu((string)b["installedMenu"])["present"]==false)
                        ((JArray)cleanupOwner["deletedResources"]).Add("menu:"+(string)b["installedMenu"]);
                payload["expectedHash"]=registryHash;
                saveRegistry();
            }
            foreach(var v in selectedVersions){
                var scheduled=(v.Value["bindings"] as JArray??new JArray()).Where(b=>(string)b["kind"]=="schedule"
                    &&ids("schedule").Contains((string)b["installedSchedule"])).ToList();
                if(scheduled.Count==0)continue;
                var context=acquireVersion(v.Value);
                foreach(var mode in new[]{"disable","delete"}){
                    var r=this.ThisLib.Schedules(
                        context,
                        mode,
                        json(new JArray(scheduled.Select(e=>e.DeepClone()))),
                        json(v.Value["bindings"]),
                        (string)app["accessMenu"],
                        (string)job["id"]
                    );
                    if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
                }
                foreach(var binding in scheduled)((JArray)cleanupOwner["deletedResources"]).Add("schedule:"+(string)binding["installedSchedule"]);
                payload["expectedHash"]=registryHash;saveRegistry();
            }
            foreach(var v in selectedVersions){
                var directives=(v.Value["bindings"] as JArray??new JArray()).Where(b=>(string)b["kind"]=="bpm"
                    &&ids("bpm").Contains((string)b["installedDirective"])).ToList();
                if(directives.Count==0)continue;
                var context=acquireVersion(v.Value);var cleanupBindings=new JArray(directives.Select(e=>e.DeepClone()));
                foreach(var binding in cleanupBindings)
                    foreach(var child in (binding["forms"] as JArray??new JArray()).Concat(binding["holds"] as JArray
                        ??new JArray()))
                        child["retainOnDelete"]=!resources.Any(r=>(string)r["id"]==((string)child["installedForm"]
                            ??(string)child["installedHold"]));
                foreach(var mode in new[]{"disable","delete"}){
                    var r=this.ThisLib.Bpm(context,mode,json(cleanupBindings),(string)job["id"]);
                    if(!r.oSuccess)throw new Ice.BLException(r.oMessage);
                }
                foreach(var b in directives){
                    ((JArray)cleanupOwner["deletedResources"]).Add("bpm:"+(string)b["installedDirective"]);
                    foreach(var form in (b["forms"] as JArray??new JArray()).Where(f=>ids("bpm-form").Contains(
                        (string)f["installedForm"]
                    )))
                        ((JArray)cleanupOwner["deletedResources"]).Add("bpm-form:"+(string)form["installedForm"]);
                    foreach(var hold in (b["holds"] as JArray??new JArray()).Where(h=>ids("bpm-hold").Contains(
                        (string)h["installedHold"]
                    )))
                        ((JArray)cleanupOwner["deletedResources"]).Add("bpm-hold:"+(string)hold["installedHold"]);
                }
                payload["expectedHash"]=registryHash;
                saveRegistry();
            }
            foreach (var version in selectedVersions) foreach (var binding in (version.Value["bindings"] as JArray
                ?? new JArray()).Where(b => (string)b["kind"] == "layer")) {
                string id=(string)binding["installedLayer"]; if(!ids("layer").Contains(id))continue;
                remove("layer:"+id,()=>{
                    var packageContext = acquireVersion(version.Value);
                    var deleted=this.ThisLib.Layers(packageContext,"delete",json(new JArray(binding.DeepClone())),(string)job["id"]);
                    if(!deleted.oSuccess)throw new Ice.BLException(deleted.oMessage);
                });
                if(left.Count>0)break;
            }
            if(left.Count==0) foreach (var version in selectedVersions) foreach (var binding in (version.Value[
                "bindings"
            ] as JArray ?? new JArray()).Where(b => (string)b["kind"] == "native-app")) {
                string view = (string)binding["installedView"], menu = (string)binding["installedMenu"];
                if (!ids("native-app").Contains(view)) continue;
                remove("native-app:" + view, () => {
                    var packageContext = acquireVersion(version.Value);
                    var deleted = this.ThisLib.NativeApps(
                        packageContext, "delete", json(new JArray(binding.DeepClone())), (string)app["accessMenu"],
                        (string)job["id"]
                    );
                    if (!deleted.oSuccess) throw new Ice.BLException(deleted.oMessage);
                });
                if (((JArray)cleanupOwner["deletedResources"]).Values<string>().Contains("native-app:" + view)) remove("native-menu:" + menu, () => {});
            }
            if (left.Count == 0) foreach (var version in selectedVersions) foreach (var binding in (version.Value[
                "bindings"
            ] as JArray ?? new JArray()).Where(b=>(string)b["kind"]=="named-search"||(string)b["kind"]=="quick-search").OrderBy(b=>
                (string)b["kind"]=="named-search"?0:1)) {
                string id=(string)binding["installedSearch"];if(!ids("search").Contains(id))continue;
                remove("search:"+id,()=>{
                    var packageContext = acquireVersion(version.Value);
                    var deleted=this.ThisLib.Searches(
                        packageContext,"delete",json(new JArray(binding.DeepClone())),json(version.Value["bindings"]),
                        (string)job["id"]
                    );
                    if(!deleted.oSuccess)throw new Ice.BLException(deleted.oMessage);
                });
                if(left.Count>0)break;
            }
            if (left.Count == 0) foreach (var id in reportIds) remove("report:" + id, () => {
                var owner=selectedVersions.Select(v=>(JObject)v.Value).First(v=>
                    (v["bindings"] as JArray??new JArray()).Any(b=>(string)b["installedReport"]==id));
                var receipt=(owner["bindings"] as JArray).First(b=>(string)b["installedReport"]==id);
                var packageContext = acquireVersion(owner);
                var deleted=this.ThisLib.Reports(packageContext,json(owner["bindings"]),"delete",json(new JArray(receipt.DeepClone())),(string)job["id"]);
                if(!deleted.oSuccess)throw new Ice.BLException(deleted.oMessage);
                // Report deletion leaves a layout it does not own in place and names it in the binding. Reports records
                // no job activity outside install and repair, so the note is recorded here. Best effort: it never
                // changes the deletion's outcome.
                foreach(var leftover in JArray.Parse(String.IsNullOrEmpty(deleted.oBindings)?"[]":deleted.oBindings)
                    .OfType<JObject>()
                    .Where(b=>!String.IsNullOrEmpty((string)b["leftLayout"]))){
                    try{var js=loadJobs();var j=findJob(js,(string)job["id"]);if(j!=null){recordActivity(j,"Left in place for report "+id+": "+(string)leftover["leftLayout"],"warning");saveJobs(js.Item1,js.Item2);}}
                    catch(Exception warnFailure){Ice.Diagnostics.Log.WriteEntry("Inlay job warning not recorded: "+warnFailure.Message);}
                }
            });
            // Keep queries when report deletion failed so a remaining report does not lose its dependency.
            if (left.Count == 0) foreach (var id in queryIds) remove("query:" + id, () => {
                var owner=selectedVersions.Select(v=>(JObject)v.Value).First(v=>
                    (v["bindings"] as JArray??new JArray()).Any(b=>(string)b["installedQuery"]==id));
                var receipt=(owner["bindings"] as JArray).First(b=>(string)b["installedQuery"]==id);
                var packageContext = acquireVersion(owner);
                var deleted=this.ThisLib.Queries(packageContext,"delete",json(new JArray(receipt.DeepClone())),(string)job["id"]);
                if(!deleted.oSuccess)throw new Ice.BLException(deleted.oMessage);
            });
            if (left.Count == 0) foreach (var id in libraries) remove("library:" + id, () => {
                var owner=selectedVersions.Select(v=>(JObject)v.Value).First(v=>
                    (v["bindings"] as JArray??new JArray()).Any(b=>(string)b["installedLibrary"]==id));
                var receipts=new JArray(selectedVersions.SelectMany(v=>v.Value["bindings"] as JArray??new JArray())
                    .Where(b=>(string)b["installedLibrary"]==id)
                    .Select(b=>b.DeepClone()));
                var packageContext = acquireVersion(owner);
                var deleted=this.ThisLib.Backends(packageContext,"delete",json(receipts),(string)job["id"]);
                if(!deleted.oSuccess)throw new Ice.BLException(deleted.oMessage);
            });
            // Every reviewed native resource needs a completed ownership receipt before
            // package evidence can disappear. Composite/shared receipt drift must not
            // silently orphan a resource when a handler does not delete it.
            foreach (var resource in resources.Where(r => (string)r["kind"] != "package")) {
                var key = (string)resource["kind"] + ":" + (string)resource["id"];
                if (!((JArray)cleanupOwner["deletedResources"]).Values<string>().Contains(key, StringComparer.OrdinalIgnoreCase))
                    left.Add(key + " (cleanup was not verified)");
            }
            // Preserve package evidence and catalog receipts until native cleanup succeeds.
            if (left.Count == 0)
                foreach (var id in files)
                    remove(
                        "package:" + id,
                        () => this.CallService<Ice.Contracts.FileStoreSvcContract>(svc => {
                            try { svc.Delete(new Guid(id)); } catch (Ice.Common.RecordNotFoundException) { }
                        })
                    );
            // Saved data, only when the review asked for it, after every component is gone: exactly the reviewed data
            // revisions and user states, then a fresh read must find none of this app's saved data left.
            var dataRemoval = plan["dataRemoval"] as JObject; JObject dataRemoved = null;
            if (left.Count == 0 && dataRemoval != null) {
                step(96, "Removing the app's saved data");
                foreach (var dataFile in ((JArray)dataRemoval["files"]).OfType<JObject>())
                    remove(
                        "data:" + (string)dataFile["id"],
                        () => this.CallService<Ice.Contracts.FileStoreSvcContract>(svc => {
                            try {
                                svc.Delete(new Guid((string)dataFile["id"]));
                            } catch (Ice.Common.RecordNotFoundException) { }
                        })
                    );
                var dataStates = (JArray)dataRemoval["userStates"];
                if (dataStates.Count > 0)
                    remove(
                        "user-state:" + dataStates.Count,
                        () => this.ThisLib.UserState(appId, json(new JObject { ["mode"] = "purge", ["rows"] = dataStates.DeepClone() }))
                    );
                string dataSettings = (string)dataRemoval["settings"];
                if (!string.IsNullOrEmpty(dataSettings)) remove("settings:" + dataSettings, () => storeDelete(dataSettings));
                var dataFilesLeft = storeFiles((string)dataRemoval["store"]); var dataStatesLeft = appUserStates();
                bool dataSettingsLeft = !string.IsNullOrEmpty(dataSettings) && storeFind(dataSettings).Item1 != Guid.Empty;
                if (dataFilesLeft.Count > 0 || dataStatesLeft.Count > 0 || dataSettingsLeft)
                    left.Add("saved data (" + dataFilesLeft.Count + " data revisions and " + dataStatesLeft.Count
                        + " saved user states are still present" + (dataSettingsLeft ? "; the app's settings are still present" : "") + ")");
                else
                    dataRemoved = new JObject {
                        ["dataRevisions"] = ((JArray)dataRemoval["files"]).Count,
                        ["settings"] = !string.IsNullOrEmpty(dataSettings),
                        ["userStates"] = dataStates.Count,
                        ["users"] = dataRemoval["users"],
                        ["readBack"] = "none left"
                    };
            }
            if (left.Count > 0)
                throw new Ice.BLException((deletingVersion
                    ? "Version deletion is incomplete. Review Delete selected version again to finish cleanup: "
                    : "App is disabled; deletion is incomplete. Review Delete app again to finish cleanup: ")
                    + string.Join("; ", left));
            step(97, "Removing it from the catalog");
            if (deletingVersion) ((JObject)app["versions"]).Remove(revision); else apps.Remove(appId);
            payload["expectedHash"] = registryHash; saveRegistry();
            return new Newtonsoft.Json.Linq.JObject {
                ["status"] = "deleted",
                ["appId"] = appId,
                ["revision"] = deletingVersion ? revision : null,
                ["removed"] = done,
                ["dataRemoved"] = dataRemoved
            };
        });
    } else if(operation=="jobs.list"){
        requireAdmin();var all=(JArray)loadJobs().Item2["jobs"];var list=new JArray();
        if(payload["pageSize"]==null){
            // One unreadable detail file flags its job; it never hides the others.
            foreach(var item in all)list.Add(listedJobWithDetail((JObject)item));
            result=list;
        }
        else {
            int size;
            if(payload["pageSize"].Type!=JTokenType.Integer||!Int32.TryParse((string)payload["pageSize"],out size)||size<1)
                throw new Ice.BLException("Job pageSize must be a positive native Int32.");
            string before=(string)payload["before"];int start=0;
            if(!String.IsNullOrEmpty(before)){
                var previous=all.FirstOrDefault(j=>(string)j["id"]==before);
                if(previous==null)throw new Ice.BLException("Job history cursor is unavailable. Refresh the history.");
                start=all.IndexOf(previous)+1;
            }
            int end=(int)Math.Min(all.Count,(long)start+size);
            // A page is summaries; job.status returns one job's activity and receipts.
            for(int i=start;i<end;i++){
                var view=(JObject)all[i].DeepClone();
                view.Remove("payload");
                view.Remove("activity");
                view.Remove("packageAcquisitions");
                list.Add(view);
            }
            result=new JObject{["jobs"]=list,["hasMore"]=end<all.Count,["before"]=list.Count>0?list.Last["id"]:null,["total"]=all.Count};
        }
    } else if(operation=="job.recovery.preview"){
        requireAdmin();result=jobRecoveryPlan((string)payload["jobId"]);
    } else if(operation=="job.recover"){
        requireAdmin();string id=(string)payload["jobId"];var plan=jobRecoveryPlan(id);
        if((bool?)plan["canReconcile"]!=true)
            throw new Ice.BLException(
                "Native execution is not confirmed terminal, or this journal is already closed. Recovery was refused."
            );
        if((string)payload["confirm"]!=id||(string)payload["planHash"]!=(string)plan["planHash"])
            throw new Ice.BLException("Review and confirm this exact interrupted-job plan.");
        var jobs=loadJobs();
        var job=findJob(jobs,id);
        if(job==null||hash(utf8(json(job)))!=(string)plan["jobHash"])
            throw new Ice.BLException("Job changed after recovery review.");
        string owner=(string)job["appId"];var app=apps[owner] as JObject;
        registryChange=()=>new JObject{["appId"]=owner,["kind"]=job["kind"],["revision"]=job["revision"],["status"]="interrupted",["jobId"]=id};
        if(app!=null){
            app["recoveryRequired"]=new JObject{
                ["jobId"]=id,
                ["revision"]=job["revision"],
                ["nativeTask"]=plan["native"],
                ["message"]="Interrupted operation reconciled. Inspect the active version and repair or complete deletion before opening."
            };
            payload["expectedHash"]=registryHash;
            saveRegistry();
        }
        job["status"]="interrupted";
        job["finishedAt"]=DateTime.UtcNow;
        job["nativeOutcome"]=plan["native"];
        job[
            "message"
        ]="Native task ended without a completed journal. Components were not replayed. Inspect and repair the active version, or finish the reviewed deletion.";
        recordActivity(job,(string)job["message"],"failed");
        saveJobs(jobs.Item1,jobs.Item2);
        result=new JObject{["status"]="interrupted",["jobId"]=id,["appId"]=owner};
    } else if (operation == "activation.selection") {
        requireAdmin();
        var selectedApp=apps[appId] as JObject;if(selectedApp==null)throw new Ice.BLException("Application is not installed.");
        result=new JObject{
            ["appId"]=appId,
            ["active"]=selectedApp["active"],
            ["enabled"]=selectedApp["enabled"],
            ["activation"]=selectedApp["activation"]?.DeepClone(),
            ["recoveryRequired"]=selectedApp["recoveryRequired"]!=null,["backendMaintenance"]=selectedApp["backendMaintenance"]!=null};
    } else if (operation == "job.status" || operation == "activation.status") {
        requireAdmin();
        var job = findJob(loadJobs(), (string)payload["jobId"]);
        if (job == null) throw new Ice.BLException("No such job.");
        var state=new[]{"queued","running"}.Contains((string)job["status"])?nativeJobState(job):null;
        var view=observedJobView(withJobDetail(job),state,()=>withJobDetail(findJob(loadJobs(),(string)payload["jobId"])));
        result = view;
    } else if (operation == "scheduled.backend.call") {
        // scheduled-backend-call.cs: local names start with "scheduled".
        //#include scheduled-backend-call.cs
    } else if (operation == "extensions.list") {
        // Contributors the calling app can open now (resource-lifecycle.cs listContributions).
        result=listContributions(boundConsumerVersion(),payload["point"]?.Type==JTokenType.String?(string)payload["point"]:null);
    } else if (operation == "resolve"
        || operation == "resource.resolve"
        || operation == "query.read"
        || operation == "query.update"
        || operation == "report.render") {
        bool resourceResolve=operation=="resource.resolve";
        // The shared About card media (inlay-about, installed with Inlay): any signed-in user, from any app or from
        // Applications itself, may read it with no declaration and no access menu. It is artwork, never code, and
        // only its active revision is served.
        bool aboutResolve=resourceResolve&&(string)payload["shared"]=="inlay-about";
        // A shared package the consumer declares under an alias is authorised by the consumer's own access check
        // (boundConsumerVersion): an administrator approved the dependency when activating the consumer, the package
        // holds code or media, and it cannot be opened on its own. Its own access menu controls only who manages it in
        // Applications. Extension-point contributions keep their own check.
        bool aliasResolve=false;
        if(aboutResolve){
            if(payload["alias"]!=null||payload["point"]!=null)
                packageFailure("INVALID_PACKAGE_DECLARATION","The shared About media takes no alias or extension point.");
            var aboutSelected=selectResourceVersion(new JObject{["appId"]="inlay-about"},true);
            appId=(string)aboutSelected["appId"];revision=(string)aboutSelected["revision"];
        }else if(resourceResolve){
            var consumerVersion=boundConsumerVersion();
            JObject selected;
            if(payload["point"]!=null){
                // An extension point contribution: the consumer declares the point,
                // the target contributes to it, and the target's active revision is used.
                if(payload["alias"]!=null)packageFailure("INVALID_PACKAGE_DECLARATION","Name an alias or an extension point, not both.");
                Func<string,string> pointText=pointField=>payload[pointField]?.Type==JTokenType.String?(string)payload[pointField]:null;
                selected=selectContribution(consumerVersion,pointText("point"),pointText("target"));
            }else{
                // The consumer's declared aliases come from its registry record, which install copied from the verified
                // manifest (resourceDeclarations, which reads the package only for a record that lacks them).
                var aliases=resourceDeclarations(consumerVersion);string alias=(string)payload["alias"];
                if(alias==null||aliases?[alias]==null)packageFailure("ACCESS_DENIED","Package alias is not declared.");
                selected=selectResourceVersion((JObject)aliases[alias],true);aliasResolve=true;
            }
            appId=(string)selected["appId"];revision=(string)selected["revision"];
        }
        var app = apps[appId] as Newtonsoft.Json.Linq.JObject;
        if (app == null || (bool?)app["enabled"] != true) throw new Ice.BLException("Application is unavailable in this company.");
        if(app["entryTransition"]!=null||app["entrySelectionTransition"]!=null)
            throw new Ice.BLException("This app entry is being switched. Reconcile its original transition before reopening.");
        if(app["backendMaintenance"]!=null)
            throw new Ice.BLException(
                "This app backend is being updated. Keep unsaved work open and wait for maintenance to finish before reopening."
            );
        if(app["recoveryRequired"]!=null)throw new Ice.BLException("This app needs inspection and repair after an interrupted operation before it can open.");
        if(!aboutResolve&&!aliasResolve)checkApp(app);
        revision = resourceResolve ? revision : operation == "resolve" ? ((string)payload["revision"] ?? (string)app["active"]) : (string)payload["revision"];
        validateIdentity(); var version = app["versions"][revision] as Newtonsoft.Json.Linq.JObject;
        if (version == null) throw new Ice.BLException("Application version is unavailable.");
        if ((bool?)version["deletionPending"] == true) throw new Ice.BLException("This version is partially deleted. Finish deleting it before opening it.");
        // Queries and reports run from retained bindings, so they refuse a revision whose activation or repair started
        // and did not finish: its native components may be incomplete.
        if (operation != "resolve" && !resourceResolve && (string)version["activationState"] == "started")
            throw new Ice.BLException("This version's activation did not finish. Activate or repair it before running its queries or reports.");
        if (((int?)version["metadata"]?["framework"] ?? 1) != 2)
            throw new Ice.BLException(
                "This app version was built for an older Inlay. Install and activate a version of the app built for Inlay 1.0 or later."
            );
        if(!resourceResolve&&packageKind(version)!="app")
            packageFailure("PACKAGE_INCOMPATIBLE","Resource packages cannot be launched or used as native app routes.");
        if(resourceResolve&&packageKind(version)!="resources")packageFailure("PACKAGE_INCOMPATIBLE","Target is not a resource package.");
        if(!resourceResolve)requiredResourcePlan(version);
        var startupIndex=operation=="resolve"||resourceResolve?readStartupIndex(version,appId,revision):null;
        // Only package delivery reads the package; queries and reports work from the retained bindings.
        var packageContext = startupIndex==null&&(operation=="resolve"||resourceResolve)?acquireVersion(version):null;
        var bindings=new JArray();
        JObject retainedSettings=new JObject();
        if(!resourceResolve){
        // Activation owns full native integrity verification. Opening an app, queries and reports use the
        // server-retained bindings; authorization and availability above are checked on every request, and each
        // query or report operation reads its installed native object. Inspect and Repair keep the deep checks: they
        // read designer services (Function libraries, BAQ and report definitions) that ordinary users may not call.
        bindings=(JArray)(version["bindings"] as JArray??new JArray()).DeepClone();
        var retainedConfiguration=this.ThisLib.Data(
            appId,
            "read",
            json(version["metadata"]?["configuration"] as JObject??new JObject()),
            json(version["metadata"]?["seedData"] as JObject??new JObject()),
            "{}",
            (string)app["accessMenu"]
        );
        if(!retainedConfiguration.oSuccess)throw new Ice.BLException(retainedConfiguration.oMessage);
        retainedSettings=(JObject)parseObject(retainedConfiguration.oData)["settings"];
        }
        // Compiler diagnostics are for installation and administration views only; an app opening never receives them.
        foreach(var resolvedBinding in bindings.OfType<JObject>())resolvedBinding.Remove("compilerDiagnostics");
        result = new Newtonsoft.Json.Linq.JObject {
            ["bindings"] = bindings,
            ["configuration"] = retainedSettings,
            ["capabilities"] = version["metadata"]?["capabilities"] ?? new Newtonsoft.Json.Linq.JArray(),
            ["descriptor"] = new Newtonsoft.Json.Linq.JObject {
                ["appId"] = appId, ["revision"] = revision, ["sha256"] = version["sha256"],
                ["byteLength"] = version["byteLength"]
            },
            ["base64"] = null
        };
        result["activation"]=app["activation"]?.DeepClone();
        // Reuse the existing transport cutoff for a verified entry batch. The
        // uncompressed sum selects delivery; larger valid apps use Ferry entries.
        if(operation=="resolve"||resourceResolve) {
            result["descriptor"]["kind"]=packageKind(version);
            result["packages"]=resourceDeclarations(version);
            result["descriptor"]["name"]=version["metadata"]?["name"]??appId;
            // Loading screen brands: the version's own and the site's; the screen composes them.
            if(operation=="resolve")
                result["brand"]=new JObject{
                    ["app"]=version["brand"]?.DeepClone(),
                    ["site"]=registry["loadingBrand"]?.DeepClone(),
                    ["name"]=version["metadata"]?["name"]??appId
                };
            if(startupIndex==null){
                startupIndex=buildStartupIndex(version);
                if((string)startupIndex["appId"]!=appId
                    ||(string)startupIndex["revision"]!=revision
                    ||(string)startupIndex["kind"]!=packageKind(version))
                    throw new Ice.BLException("Registered package identity differs.");
            }
            // Authenticate exact raw manifest bytes, separately from ZIP identity.
            result["cacheIntegrity"]=new JObject{["version"]=1,["manifestSha256"]=startupIndex["manifestSha256"],["scope"]="inlay:"+Session.TenantID};
            var preference=version["metadata"]?["transport"]?["requestedChunkBytes"];
            if(preference!=null){
                if(preference.Type!=JTokenType.Integer||(long)preference<1||(long)preference>9007199254740991L)
                    throw new Ice.BLException("Package requestedChunkBytes must fit the positive safe-integer SDK representation.");
                result["descriptor"]["transport"]=new JObject{["requestedChunkBytes"]=preference.DeepClone()};
            }
            var delivery=payload["packageDelivery"] as JObject;
            Action<string> invalidDelivery=message=>{var error=new Ice.BLException(message);error.Data["Inlay.Code"]="INVALID_PACKAGE_DELIVERY";throw error;};
            if(payload["packageDelivery"]!=null&&delivery==null)invalidDelivery("Package delivery must be an object.");
            if(delivery!=null) {
                if(delivery["mode"]!=null||delivery["cacheVersion"]!=null||delivery["cachedSha256"]!=null) {
                    if((string)delivery["mode"]!="if-missing"
                        ||delivery["cacheVersion"]?.Type!=JTokenType.Integer
                        ||(long)delivery["cacheVersion"]<1
                        ||!System.Text.RegularExpressions.Regex.IsMatch((string)delivery["cachedSha256"]??"","^[a-f0-9]{64}\\z"))
                        invalidDelivery("Package cache hint differs.");
                }
                if(delivery["zipVersion"]!=null||delivery["accepted"]!=null) {
                    var accepted=delivery["accepted"] as JArray;
                    if(delivery["zipVersion"]?.Type!=JTokenType.Integer
                        ||(long)delivery["zipVersion"]<1
                        ||accepted==null
                        ||accepted.Count==0
                        ||accepted.Any(v=>v.Type!=JTokenType.String
                            ||!new[]{"inline-zip","zip-source","entry-batch","archive-entries"}.Contains((string)v))
                        ||accepted.Select(v=>(string)v).Distinct().Count()!=accepted.Count)
                        invalidDelivery("Package ZIP negotiation differs.");
                }
            }
            bool omit=delivery!=null
                &&(string)delivery["mode"]=="if-missing"
                &&(long?)delivery["cacheVersion"]==1
                &&(string)delivery["cachedSha256"]==(string)version["sha256"];
            bool zipNegotiated=(long?)delivery?["zipVersion"]==1;
            var acceptedKinds=delivery?["accepted"] as JArray??new JArray();
            result["packageDelivery"]=new JObject{["version"]=1,["omitted"]=omit};
            if(zipNegotiated)result["packageDelivery"]["kind"]=omit?"cache":"archive-entries";
            long inlineBytes=(long)startupIndex["entryBytes"];
            bool inlineCandidate=!omit&&zipNegotiated&&acceptedKinds.Any(v=>(string)v=="inline-zip")&&(long)version["byteLength"]<=__MAX_DIRECT_PACKAGE_BYTES__;
            bool inlineCopyAvailable=false;
            if(inlineCandidate) {
                if(startupIndex["inlineZipSnapshotCopy"]?.Type==JTokenType.Boolean)inlineCopyAvailable=(bool)startupIndex["inlineZipSnapshotCopy"];
                else {
                using(var discovery=PackageFerry("plugins.list",null,new JObject())) {
                    var provider=discovery.Tables["Plugins"]?.Rows.Cast<System.Data.DataRow>().SingleOrDefault(r=>
                        (string)r["PluginId"]=="FerryStorage/FerryPlugin_FileStore");
                    var operations=discovery.Tables["Operations"];
                    inlineCopyAvailable=provider!=null
                        &&Convert.ToInt64(provider["ContractVersion"])==1
                        &&operations!=null
                        &&new[]{"read.begin","read.acquire","read.close"}.All(required=>
                            operations.Rows.Cast<System.Data.DataRow>().Any(r=>(string)r[
                            "PluginId"
                        ]=="FerryStorage/FerryPlugin_FileStore"
                            &&(string)r["Value"]==required));
                }
                }
                if(!inlineCopyAvailable)result["deliveryDiagnostics"]=new JObject{["fallbackReason"]="snapshot-copy-unavailable"};
            }
            if(inlineCandidate&&inlineCopyAvailable) {
                var zipClock=System.Diagnostics.Stopwatch.StartNew();
                var zipSource=new JObject{["plugin"]="FerryStorage/FerryPlugin_FileStore",["location"]=new JObject{["id"]=version["id"]}};
                result["base64"]=Convert.ToBase64String(copyInlineZip(zipSource,(string)version["sha256"],(long)version["byteLength"]));
                result["packageDelivery"]["kind"]="inline-zip";result["packageDelivery"]["zipVersion"]=1;
                result["deliveryDiagnostics"]=new JObject{["zipCopyMs"]=zipClock.ElapsedMilliseconds};
            } else if(!omit&&zipNegotiated&&acceptedKinds.Any(v=>(string)v=="zip-source")) {
                result["packageDelivery"]["kind"]="zip-source";result["packageDelivery"]["zipVersion"]=1;
            } else if(!omit&&inlineBytes<=__MAX_DIRECT_PACKAGE_BYTES__&&(!zipNegotiated||acceptedKinds.Any(v=>(string)v=="entry-batch"))) {
                var packageFiles=UsePackageContext(packageContext??acquireVersion(version));
                var manifest=parseObject(packageFiles.Manifest);
                var rawManifest=packageFiles.Read("manifest.json");
                if(hash(rawManifest)!=(string)startupIndex["manifestSha256"])throw new Ice.BLException("Package manifest differs from retained startup index.");
                var entries=new JObject{["manifest.json"]=Convert.ToBase64String(rawManifest)};
                foreach(var entry in ((JObject)manifest["files"]).Properties())entries[entry.Name]=Convert.ToBase64String(packageFiles.Read(entry.Name));
                result["packageFiles"]=new JObject{["manifest"]=manifest,["entries"]=entries};
                if(zipNegotiated)result["packageDelivery"]["kind"]="entry-batch";
            }
            if(!omit&&zipNegotiated&&(string)result["packageDelivery"]["kind"]=="archive-entries"&&!acceptedKinds.Any(v=>(string)v=="archive-entries")){
                var error=new Ice.BLException("Caller did not accept an available package delivery route.");
                error.Data["Inlay.Code"]="UNSUPPORTED_PACKAGE_DELIVERY";
                throw error;
            }
        }
        var launch = version["metadata"]?["launch"];
        if (launch != null && launch.Type != JTokenType.Null) {
            var binding = bindings.FirstOrDefault(b => (string)b["kind"] == (string)launch["kind"] && (string)b["id"] == (string)launch["id"]);
            if (binding == null) throw new Ice.BLException("Native launch is not available.");
            bool genericHostEntry=binding["hostEntry"] is JObject
                ||bindings.Any(b=>(string)b["kind"]=="native-app"
                    &&(string)b["installedView"]==(string)binding["viewId"]
                    &&b["hostEntry"] is JObject);
            if((bool?)binding["stableEntry"]==true&&!genericHostEntry&&revision!=(string)app["active"])
                throw new Ice.BLException(
                    "This pinned revision has no independent menu route. Open its immutable component explicitly; the stable entry follows active."
                );
            if(!genericHostEntry||String.IsNullOrEmpty((string)payload["revision"]))
                result["launch"] = new JObject {
                    ["kind"] = "native-app",
                    ["menuId"] = binding["installedMenu"],
                    ["viewId"] = binding["installedView"]??binding["viewId"]
                };
        }
        result["source"] = new Newtonsoft.Json.Linq.JObject {
            ["plugin"] = "FerryStorage/FerryPlugin_FileStore",
            ["location"] = new Newtonsoft.Json.Linq.JObject { ["id"] = version["id"] }
        };
        if (operation == "report.render") {
            stage = "report definition";
            var binding = bindings.FirstOrDefault(b => (string)b["kind"] == "baq-report" && (string)b["id"] == (string)payload["reportId"]);
            if (binding == null) throw new Ice.BLException("Report is not declared by this application version.");
            string reportId = (string)binding["installedReport"],
                token = "Inlay-" + Guid.NewGuid().ToString("N"),
                filter = "",
                reportQuery = "",
                reportTitle = "";
            this.CallService<Ice.Contracts.DynamicReportSvcContract>(svc => {
                var definition = svc.GetByID(reportId);
                // The report must still run the BAQ and carry the marker it was activated with; a definition changed
                // natively since then could print other data. Bindings from before these fields were retained skip a check.
                var installed = definition.BAQReport.Count == 1 ? definition.BAQReport[0] : null;
                if (installed == null
                    || binding["queryId"] != null && installed.ExportID != (string)binding["queryId"]
                    || binding["marker"] != null && installed.Description != (string)binding["marker"])
                    throw new Ice.BLException("Report definition changed since activation. Inspect and repair this version before running it.");
                reportQuery = installed.ExportID; reportTitle = installed.ReportTitle;
                var data = new Ice.BO.DynamicReportDataSet();
                Ice.DatasetAdapter.Copy(definition, data); filter = data.GetXml();
            });
            this.CallService<Ice.Contracts.BAQReportSvcContract>(svc => {
                stage = "report execution";
                var parameters = svc.GetNewBAQReportParam(reportId); var row = parameters.BAQReportParam[0];
                row.BAQID = reportQuery; row.ReportTitle = reportTitle;
                row.AutoAction = "SSRSPREVIEW"; row.SSRSRenderFormat = "PDF"; row.ReportStyleNum = 1; row.Filter1 = filter;
                row.ArchiveCode = 1; row.DesignMode = false; row.TaskNote = token; row.SSRSEnableRouting = false;
                // From dispatch on, a failure cannot prove the report was not queued.
                mayHaveCommitted = true;
                svc.RunDirect(parameters);
            });
            this.CallService<Ice.Contracts.ReportMonitorSvcContract>(svc => {
                stage = "report result lookup";
                bool more; var found = svc.GetRows("RptNote = '" + token + "'", 2, 0, out more).SysRptLst;
                var row = found.FirstOrDefault(r => r.ReportID == reportId && r.UserID == Session.UserID && r.Company == Session.CompanyID);
                if (more || found.Count != 1 || row == null)
                    throw new Ice.BLException(
                        "Report result could not be identified. Check the native report monitor before rerunning."
                    );
                var pdf = svc.GetReportBytes(row.SysRowID);
                if (pdf == null || pdf.Length < 5 || System.Text.Encoding.ASCII.GetString(pdf,0,5) != "%PDF-")
                    throw new Ice.BLException("Report did not return a PDF.");
                result = new Newtonsoft.Json.Linq.JObject {
                    ["fileName"]=(string)payload["reportId"] + ".pdf",
                    ["mediaType"]="application/pdf",
                    ["base64"]=Convert.ToBase64String(pdf)
                };
            });
        }
        if (operation == "query.read" || operation == "query.update") {
            var binding = bindings.FirstOrDefault(b => ((string)b["kind"] == "baq" || (string)b["kind"] == "ubaq")
                && (string)b["id"] == (string)payload["queryId"]);
            if (binding == null) throw new Ice.BLException("Query is not declared by this application version.");
            var parameters = payload["parameters"] as Newtonsoft.Json.Linq.JObject;
            if (parameters == null) throw new Ice.BLException("Invalid query parameters.");
            this.CallService<Ice.Contracts.DynamicQuerySvcContract>(svc => {
                var queryId = (string)binding["installedQuery"];
                var execution = svc.GetQueryExecutionParametersByID(queryId);
                foreach (var p in parameters.Properties()) {
                    var parameter = execution.ExecutionParameter.FirstOrDefault(x => x.ParameterID == p.Name);
                    if (parameter == null
                        || !(p.Value is Newtonsoft.Json.Linq.JValue)
                        || p.Value.Type == Newtonsoft.Json.Linq.JTokenType.Null)
                        throw new Ice.BLException("Unknown or invalid query parameter.");
                    parameter.ParameterValue = p.Value.Type == Newtonsoft.Json.Linq.JTokenType.Boolean
                        ? ((bool)p.Value ? "true" : "false")
                        : p.Value.ToString();
                    parameter.IsEmpty = false;
                }
                // Native helper uses Int32 page size/page number. No fixed app row ceiling.
                var paging = payload["paging"] as JObject;
                if (payload["paging"] != null && payload["paging"].Type != JTokenType.Null && paging == null)
                    throw new Ice.BLException("Invalid query paging.");
                int pageNumber = 0, pageSize = 0;
                if (paging != null) {
                    if (operation != "query.read" || paging["page"]?.Type != JTokenType.Integer || paging["pageSize"]?.Type != JTokenType.Integer ||
                        !Int32.TryParse((string)paging["page"], out pageNumber)
                            || !Int32.TryParse((string)paging["pageSize"], out pageSize)
                            || pageNumber < 1
                            || pageSize < 1)
                        throw new Ice.BLException("Query paging requires positive native Int32 page and pageSize values.");
                    Ice.BO.DynamicQuery.QueryResultDatasetHelper.PrepareForPaging(execution.ExecutionSetting, pageSize, pageNumber);
                }
                System.Data.DataSet data;
                if (operation == "query.update") {
                    if ((string)binding["kind"] != "ubaq") throw new Ice.BLException("This query is read-only.");
                    var changes = payload["rows"] as Newtonsoft.Json.Linq.JArray;
                    if (changes == null
                        || changes.Count == 0
                        || changes.Any(r => !(r is Newtonsoft.Json.Linq.JObject)
                            || !new [] { "A", "U", "D" }.Contains((string)r["RowMod"])))
                        throw new Ice.BLException("Invalid query update.");
                    var input = new Newtonsoft.Json.Linq.JObject {
                        ["Results"]=changes,
                        ["Errors"]=new Newtonsoft.Json.Linq.JArray(),
                        ["ExecutionInfo"]=new Newtonsoft.Json.Linq.JArray()
                    };
                    // From dispatch on, a failure cannot prove the rows were not written.
                    mayHaveCommitted = true;
                    data = svc.UpdateByID(queryId, Newtonsoft.Json.JsonConvert.DeserializeObject<System.Data.DataSet>(json(input)));
                } else data = svc.ExecuteByID(queryId, execution);
                var table = data.Tables["Results"];
                if (table == null) throw new Ice.BLException("Query returned no Results table.");
                var rows = Newtonsoft.Json.Linq.JArray.FromObject(table);
                result = new Newtonsoft.Json.Linq.JObject {
                    ["rows"] = rows,
                    ["errors"] = data.Tables.Contains("Errors")
                        ? Newtonsoft.Json.Linq.JArray.FromObject(data.Tables["Errors"])
                        : new Newtonsoft.Json.Linq.JArray(),
                    ["queryId"] = (string)payload["queryId"],
                    ["executionInfo"] = data.Tables.Contains("ExecutionInfo") ? JArray.FromObject(data.Tables["ExecutionInfo"]) : new JArray(),
                    ["paging"] = paging == null ? JValue.CreateNull() : (JToken)new JObject { ["page"] = pageNumber, ["pageSize"] = pageSize,
                        ["hasMore"] = Ice.BO.DynamicQuery.QueryResultDatasetHelper.HasMorePages(data, pageSize, pageNumber), ["snapshot"] = false } };
            });
        }
    } else throw new Ice.BLException("Unsupported Inlay operation.");
    closePackageContexts?.Invoke();closePackageContexts=null;
    if((operation=="resolve"||operation=="resource.resolve")&&payload["packageDelivery"]?["zipVersion"]!=null){
        if(result["deliveryDiagnostics"]==null)result["deliveryDiagnostics"]=new JObject();
        // AcquirePackage has its own internal dispatch boundary. This count is
        // only this Execute consumer adapter; the complete server count is unknown.
        result["deliveryDiagnostics"]["serverPackageFerryCalls"]=JValue.CreateNull();
        result["deliveryDiagnostics"]["serverConsumerFerryCalls"]=packageFerryCalls;
        result["deliveryDiagnostics"]["serverPackageFerryTimings"]=new JArray(packageFerryTimings.Select(v=>new JObject{
            ["operation"]=v.Item1,["pluginOperation"]=v.Item2,["elapsedMs"]=v.Item3,["succeeded"]=v.Item4
        }));
    }
    if(packageCleanup.Count>0){result["cleanupPending"]=true;result["cleanupReceipts"]=packageCleanup;}
    var responseJson = json(new Newtonsoft.Json.Linq.JObject { ["id"] = requestId, ["generation"] = generation, ["result"] = result });
    if((operation=="resolve"||operation=="resource.resolve")
        &&result["packageFiles"]!=null
        &&4L*((utf8(responseJson).LongLength+2L)/3L)>__MAX_DIRECT_RESPONSE_BYTES__){
        ((JObject)result).Property("packageFiles")?.Remove();responseJson=json(new JObject{["id"]=requestId,["generation"]=generation,["result"]=result});
        if(result["packageDelivery"]?["kind"]!=null){
            result["packageDelivery"]["kind"]="archive-entries";
            responseJson=json(new JObject{["id"]=requestId,["generation"]=generation,["result"]=result});
        }
    }
    if ((operation == "resolve" || operation == "resource.resolve") && result["base64"] != null && result["base64"].Type != JTokenType.Null &&
        4L * ((utf8(responseJson).LongLength + 2L) / 3L) > __MAX_DIRECT_RESPONSE_BYTES__) {
        result["base64"] = null;
        if(result["packageDelivery"]?["kind"]!=null){
            bool useZip=(long?)payload["packageDelivery"]?["zipVersion"]==1
                &&(payload["packageDelivery"]?["accepted"] as JArray??new JArray()).Any(v=>(string)v=="zip-source");
            result["packageDelivery"]["kind"]=useZip?"zip-source":"archive-entries";
            if(!useZip)((JObject)result["packageDelivery"]).Property("zipVersion")?.Remove();
            result["deliveryDiagnostics"]["fallbackReason"]="encoded-response-budget";
        }
        responseJson = json(new JObject { ["id"] = requestId, ["generation"] = generation, ["result"] = result });
    }
    // Reuse the direct-response transport threshold as a route choice,
    // never a rejection ceiling. Larger results use verified Ferry downloads.
    if (!operation.StartsWith("response.", StringComparison.Ordinal) &&
        4L * ((utf8(responseJson).LongLength + 2L) / 3L) > __MAX_DIRECT_RESPONSE_BYTES__) {
        string name = responseName(requestId);
        var key = Convert.FromBase64String((string)request["transferKey"] ?? "");
        if (key.Length != 32) throw new Ice.BLException("A browser-generated AES-256 result key is required for file delivery.");
        if (inspectResponse(requestId) != null) throw new Ice.BLException("This response identity already has an artifact; recover it instead of replaying the operation.");
        var plaintext = utf8(json(result)); var nonce = new byte[12]; var cipher = new byte[plaintext.Length]; var tag = new byte[16];
        using (var rng = System.Security.Cryptography.RandomNumberGenerator.Create()) rng.GetBytes(nonce);
        using (var aes = new System.Security.Cryptography.AesGcm(key)) aes.Encrypt(nonce, plaintext, cipher, tag);
        var encrypted = new byte[checked(nonce.Length + cipher.Length + tag.Length)];
        Buffer.BlockCopy(nonce, 0, encrypted, 0, nonce.Length); Buffer.BlockCopy(cipher, 0, encrypted, nonce.Length, cipher.Length);
        Buffer.BlockCopy(tag, 0, encrypted, nonce.Length + cipher.Length, tag.Length);
        store(encrypted, name);
        responseJson = json(new JObject { ["id"] = requestId, ["generation"] = generation, ["file"] = inspectResponse(requestId) });
    }
    oResponse = Convert.ToBase64String(utf8(responseJson));
    requestCompleted=true;
}
catch (Exception ex)
{
    var message = ex is Ice.BLException
        ? ex.Message
        : canDiagnose
        ? "Inlay " + stage + " failed: " + ex.Message
        : "Inlay request failed. Check dependency availability, permissions and server diagnostics before retrying.";
    // An Epicor message can quote a credential (for example "Invalid API Key <key>." on a refused REST call).
    // Credential values are hidden before the message leaves the server; the rest of the text is kept.
    var secretOptions = System.Text.RegularExpressions.RegexOptions.IgnoreCase;
    message = System.Text.RegularExpressions.Regex.Replace(message, "(\\bInvalid\\s+API[\\s_-]*Key\\b\\s*[:=]?\\s*)(\"(?:[^\"\\\\]|\\\\.)*\"|'(?:[^'\\\\]|\\\\.)*'|[^\\s,;]+?)(?=[.,;]?(?:\\s|$))", "$1<hidden>", secretOptions);
    message = System.Text.RegularExpressions.Regex.Replace(message, "(\\b(?:password|pwd|passwd|token|access[_ -]?token|refresh[_ -]?token|api[_ -]?key|apikey|secret|client[_ -]?secret|authorization|session[_ -]?id)\\s*[=:]\\s*)((?:Bearer|Basic)\\s+\\S+|\"(?:[^\"\\\\]|\\\\.)*\"|'(?:[^'\\\\]|\\\\.)*'|[^;,\\s]+)", "$1<hidden>", secretOptions);
    message = System.Text.RegularExpressions.Regex.Replace(message, "\\b(Bearer|Basic)\\s+[A-Za-z0-9._~+/=-]{8,}", "$1 <hidden>", secretOptions);
    message = System.Text.RegularExpressions.Regex.Replace(message, "\\beyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+", "<hidden>");
    var code = ex.Data["Inlay.Code"] as string ?? "INLAY_REQUEST_FAILED";
    // uncertain: the failure came after this request began writing, or the code itself says so. Inspect, never replay.
    bool uncertain = mayHaveCommitted && !(entryCommitSettled && entrySettledCounts) || code.EndsWith("_UNCERTAIN", StringComparison.Ordinal);
    oResponse = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(Newtonsoft.Json.JsonConvert.SerializeObject(new {
        id = requestId, generation = generation, error = new { code = code, message = message, uncertain = uncertain }
    })));
}
finally {
    if(closePackageContexts!=null)try{
        closePackageContexts();
    }catch(Exception ex){
        packageCleanup.Add(new JObject{["cleanupPending"]=true,["cleanupError"]=ex.Message});
    }
    if(finishPackageAcquisitions!=null)try{
        finishPackageAcquisitions(requestCompleted?"completed":"failed");
    }catch(Exception ex){
        packageCleanup.Add(new JObject{["cleanupPending"]=true,["journalError"]=ex.Message});
    }
    if(packageCleanup.Count>0){
        var response=JObject.Parse(System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(oResponse)));
        var target=response["result"] as JObject ?? response["error"] as JObject;
        if(target!=null){target["cleanupPending"]=true;target["cleanupReceipts"]=packageCleanup;}
        oResponse=Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(response.ToString(Newtonsoft.Json.Formatting.None)));
    }
}
