// storage.secure.preview and storage.secure (security managers). Moves Inlay's own records into protected rows
// (inlay-store.cs) by copying them; nothing is recoded or deleted, and the rows written before are left in place.
// A protected copy whose record is gone (an interrupted run copied it, then the record changed and was removed)
// stops the step: the preview lists it, and the step refuses until a security manager removes it.
// Records: the registry, its depth backups, the job journal and each job's detail, backend archives and deployment
// journals, and report cache and recovery receipts. Package files, encrypted replies, acquisition journals, app data
// and licence rows are not Inlay's own records and stay where they are.
// Until the marker row is written, the rows written before stay authoritative: a record whose protected copy differs
// is copied again, so the operation can be run again after an interruption and finishes where it stopped. Backend
// deployment journals name their previous archive by row id; the copy names the archive's protected copy instead.
// The marker is written last, after every copy was read back. From then on Inlay reads and writes protected rows only.
// Every local name here starts with "secure".
requireAdmin();
if (storeSecured()) {
    result = new JObject { ["status"] = "secured", ["code"] = storeTrustedCode };
} else {
    var secureReason = storeWritable();
    if (secureReason != null) throw storeFailure(secureReason);
    if (((loadJobs().Item2["jobs"] as JArray) ?? new JArray()).OfType<JObject>().Any(secureJob => new[] { "queued", "running" }.Contains((string)secureJob["status"])))
        throw new Ice.BLException("An Inlay operation is unfinished. Let it finish, then secure storage.");
    string secureBackupPrefix = registryName.Substring(0, registryName.Length - ".json".Length) + ".depth-backup.";
    Func<string, string> secureFamily = secureName =>
        secureName == registryName ? "registry"
        : secureName.StartsWith(secureBackupPrefix, StringComparison.Ordinal) ? "registry-backup"
        : secureName == jobsName ? "jobs"
        : secureName.StartsWith(jobDetailPrefix, StringComparison.Ordinal) && secureName.EndsWith(".json", StringComparison.Ordinal) ? "job-detail"
        : secureName.StartsWith("Inlay.backend-job.", StringComparison.Ordinal) && secureName.EndsWith(".json", StringComparison.Ordinal) ? "backend-journal"
        : secureName.StartsWith("Inlay.backend.", StringComparison.Ordinal) && secureName.EndsWith(".efxj", StringComparison.Ordinal) ? "backend-archive"
        : secureName.StartsWith("Inlay.report-cache.v1.", StringComparison.Ordinal) ? "report-cache"
        : secureName.StartsWith("Inlay.report-recovery.v1.", StringComparison.Ordinal) ? "report-recovery"
        : null;
    // Every row of this company whose name belongs to a record family (storeList: SysRowID, SecCode, Company, FileName).
    var secureConflicts = new JArray();
    // name -> (row written before, its bytes)
    var secureSources = new SortedDictionary<string, Tuple<Guid, byte[]>>(StringComparer.Ordinal);
    // Protected copies whose record is gone. Once protected rows count they would bring the record back, so the step
    // refuses while any is left; it never deletes them itself.
    var secureStale = new List<string>();
    // Inlay always wrote its records on SEC000. A row of a record's name on any other code is not one Inlay wrote: the
    // step neither copies it nor treats it as the record, and refuses until a security manager has looked at it.
    var secureOtherCodes = new List<string>();
    Func<Tuple<Guid, string, string, string>, bool> secureLegacy = secureRow => string.Equals(secureRow.Item2 ?? "", "SEC000", StringComparison.OrdinalIgnoreCase);
    // Names whose rows written before are several byte-identical copies (the last read). They hold one record, so the
    // copy with the lowest row id is its source and the others are left as they are; copies that differ still stop the step.
    var secureIdentical = new List<string>();
    // name -> the row ids of all its identical copies (the last read), so a journal naming any of them is rewritten.
    var secureCopyIds = new Dictionary<string, List<Guid>>(StringComparer.Ordinal);
    // Reads the rows written before and returns, per name, the source row and its bytes (stale, conflicting and
    // other-code names are collected in the lists given). Used for the plan and again after the marker is written.
    Func<List<string>, JArray, List<string>, SortedDictionary<string, Tuple<Guid, byte[]>>> secureRead = (staleOut, conflictsOut, otherOut) => {
        var secureFound = new SortedDictionary<string, Tuple<Guid, byte[]>>(StringComparer.Ordinal);
        secureIdentical.Clear(); secureCopyIds.Clear();
        foreach (var secureGroup in storeList("Inlay.").Where(secureRow => secureFamily(secureRow.Item4) != null).GroupBy(secureRow => secureRow.Item4, StringComparer.Ordinal)) {
            var secureNotProtected = secureGroup.Where(secureRow => !storeAnchor(secureRow.Item1, secureRow.Item2, secureRow.Item3))
                .OrderBy(secureRow => secureRow.Item1.ToString("D"), StringComparer.Ordinal).ToList();
            if (secureNotProtected.Any(secureRow => !secureLegacy(secureRow))) { otherOut.Add(secureGroup.Key); continue; }
            if (secureNotProtected.Count == 0) { staleOut.Add(secureGroup.Key); continue; }
            var secureFirst = storeContent(secureNotProtected[0].Item1) ?? new byte[0];
            if (secureNotProtected.Count > 1) {
                string secureFirstSha = storeSha(secureFirst);
                if (secureNotProtected.Skip(1).Any(secureRow => storeSha(storeContent(secureRow.Item1) ?? new byte[0]) != secureFirstSha)) {
                    conflictsOut.Add(new JObject { ["name"] = secureGroup.Key, ["rows"] = secureNotProtected.Count }); continue;
                }
                secureIdentical.Add(secureGroup.Key);
                secureCopyIds[secureGroup.Key] = secureNotProtected.Select(secureRow => secureRow.Item1).ToList();
            }
            secureFound[secureGroup.Key] = Tuple.Create(secureNotProtected[0].Item1, secureFirst);
        }
        return secureFound;
    };
    secureSources = secureRead(secureStale, secureConflicts, secureOtherCodes);
    if (secureConflicts.Count > 0) {
        var secureAmbiguous = new Ice.BLException("Inlay found copies that differ of " + secureConflicts.Count
            + " of its records and cannot tell which is current: " + String.Join(", ", secureConflicts.Select(secureConflict => (string)secureConflict["name"]))
            + ". Nothing was changed. Remove the extra copies, then retry.");
        secureAmbiguous.Data["Inlay.Code"] = "STORE_SECURE_AMBIGUOUS"; throw secureAmbiguous;
    }
    // App settings still inside data revisions (app data, on the app's own code). Each app's current revision is found
    // as data.cs finds it (the one revision no other names as parent); its settings go into the app's protected settings
    // row before the marker, so no app changes behaviour and none keeps settings an ordinary user could write.
    var secureSettings = new SortedDictionary<string, Tuple<string, byte[]>>(StringComparer.Ordinal);
    var secureSettingsConflicts = new List<string>();
    foreach (var secureData in storeList("Inlay.data.v1.").Where(secureRow => secureRow.Item4.EndsWith(".json", StringComparison.Ordinal)).GroupBy(secureRow => secureRow.Item4, StringComparer.Ordinal)) {
        var secureNodes = new Dictionary<string, JObject>(StringComparer.Ordinal);
        bool secureUnreadable = false;
        foreach (var secureRow in secureData) {
            var secureBytes = storeContent(secureRow.Item1);
            if (secureBytes == null) continue;
            try { secureNodes[hash(secureBytes)] = parseObject(System.Text.Encoding.UTF8.GetString(secureBytes)); }
            catch (Exception) { secureUnreadable = true; }
        }
        if (secureNodes.Count == 0 && !secureUnreadable) continue;
        var secureParents = new HashSet<string>(StringComparer.Ordinal);
        foreach (var secureNode in secureNodes.Values) {
            var secureList = secureNode["parents"] as JArray;
            if (secureList != null) foreach (var secureParent in secureList.Values<string>()) secureParents.Add(secureParent ?? "");
            else if (!String.IsNullOrEmpty((string)secureNode["previousHash"])) secureParents.Add((string)secureNode["previousHash"]);
        }
        var secureHeads = secureNodes.Where(secureNode => !secureParents.Contains(secureNode.Key)).ToList();
        if (secureUnreadable || secureHeads.Count != 1) { secureSettingsConflicts.Add(secureData.Key); continue; }
        var secureHead = secureHeads[0].Value;
        string secureAppId = (string)secureHead["appId"] ?? "";
        string secureAppKey = hash(utf8(Session.CompanyID + "\n" + secureAppId));
        if ((string)secureHead["company"] != Session.CompanyID || secureData.Key != "Inlay.data.v1." + secureAppKey + ".json") { secureSettingsConflicts.Add(secureData.Key); continue; }
        var secureHeadSettings = secureHead["settings"] as JObject;
        string secureSettingsName = "Inlay.settings.v1." + secureAppKey + ".json";
        if (secureHeadSettings == null || !secureHeadSettings.HasValues || storeFind(secureSettingsName).Item1 != Guid.Empty) continue;
        secureSettings[secureSettingsName] = Tuple.Create(secureHeads[0].Key, utf8(json(new JObject {
            ["schema"] = 1, ["company"] = Session.CompanyID, ["appId"] = secureAppId, ["settings"] = secureHeadSettings.DeepClone(),
            ["updatedBy"] = Session.UserID, ["updatedAtUtc"] = DateTime.UtcNow.ToString("o")
        })));
    }
    var secureFamilies = new JObject();
    foreach (var secureSource in secureSources) {
        string secureKind = secureFamily(secureSource.Key);
        var secureCount = secureFamilies[secureKind] as JObject ?? new JObject { ["records"] = 0, ["bytes"] = 0L };
        secureCount["records"] = (int)secureCount["records"] + 1; secureCount["bytes"] = (long)secureCount["bytes"] + secureSource.Value.Item2.LongLength;
        secureFamilies[secureKind] = secureCount;
    }
    Func<SortedDictionary<string, Tuple<Guid, byte[]>>, List<string>, List<string>, string> securePlan = (planSources, planStale, planOther) => {
        planStale.Sort(StringComparer.Ordinal); planOther.Sort(StringComparer.Ordinal);
        return hash(utf8(String.Join("\n", planSources.Select(secureSource => secureSource.Key + " " + secureSource.Value.Item1 + " " + hash(secureSource.Value.Item2))
            .Concat(planStale.Select(secureName => "stale " + secureName))
            .Concat(planOther.Select(secureName => "other-code " + secureName)))));
    };
    string securePlanHash = hash(utf8(securePlan(secureSources, secureStale, secureOtherCodes) + "\n"
        + String.Join("\n", secureSettings.Select(secureSetting => "settings " + secureSetting.Key + " " + secureSetting.Value.Item1))
        + "\n" + String.Join("\n", secureSettingsConflicts.Select(secureName => "settings-conflict " + secureName))));
    if (operation == "storage.secure.preview") {
        result = new JObject {
            ["status"] = "unsecured", ["code"] = storeTrustedCode, ["records"] = secureSources.Count,
            ["stale"] = secureStale.Count, ["staleNames"] = new JArray(secureStale),
            ["otherCodeNames"] = new JArray(secureOtherCodes),
            ["identicalCopyNames"] = new JArray(secureIdentical),
            ["settings"] = secureSettings.Count, ["settingsConflictNames"] = new JArray(secureSettingsConflicts),
            ["families"] = secureFamilies, ["planHash"] = securePlanHash
        };
    } else {
        if ((string)payload["planHash"] != securePlanHash)
            throw new Ice.BLException("Inlay's records changed since the preview. Preview again before securing storage.");
        if (secureOtherCodes.Count > 0) {
            var secureOtherError = new Ice.BLException("Inlay found rows named like its records on a security code other than SEC000: "
                + String.Join(", ", secureOtherCodes) + ". Inlay did not write them, so it neither copies nor trusts them. Nothing was changed. "
                + "A security manager must check and remove or rename them, then retry.");
            secureOtherError.Data["Inlay.Code"] = "STORE_SECURE_OTHER_CODE"; throw secureOtherError;
        }
        if (secureSettingsConflicts.Count > 0) {
            var secureSettingsError = new Ice.BLException("Inlay cannot tell which revision is current for the app data in: "
                + String.Join(", ", secureSettingsConflicts) + ". Nothing was changed. Inspect and reconcile that app data, then retry.");
            secureSettingsError.Data["Inlay.Code"] = "STORE_SECURE_DATA_CONFLICT"; throw secureSettingsError;
        }
        if (secureStale.Count > 0) {
            var secureStaleError = new Ice.BLException("Inlay found " + secureStale.Count + " protected cop" + (secureStale.Count == 1 ? "y" : "ies")
                + " of records it no longer has: " + String.Join(", ", secureStale) + ". Nothing was changed. A security manager must check and remove "
                + (secureStale.Count == 1 ? "it" : "them") + ", then retry.");
            secureStaleError.Data["Inlay.Code"] = "STORE_SECURE_STALE"; throw secureStaleError;
        }
        // Copies whose bytes already match are left alone. Archives go first: journals then name their protected copies.
        int secureWritten = 0;
        var secureArchiveIds = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        Func<string, byte[], Guid> secureCopy = (secureName, secureBytes) => {
            var secureExisting = storeFind(secureName).Item1;
            if (secureExisting != Guid.Empty && storeSha(storeContent(secureExisting) ?? new byte[0]) == storeSha(secureBytes)) return secureExisting;
            mayHaveCommitted = true; secureWritten++;
            return storeWrite(secureName, secureBytes);
        };
        foreach (var secureSource in secureSources.Where(secureSource => secureFamily(secureSource.Key) == "backend-archive")) {
            string secureNewArchive = secureCopy(secureSource.Key, secureSource.Value.Item2).ToString();
            List<Guid> secureSame;
            foreach (var secureOldId in secureCopyIds.TryGetValue(secureSource.Key, out secureSame) ? secureSame : new List<Guid> { secureSource.Value.Item1 })
                secureArchiveIds[secureOldId.ToString()] = secureNewArchive;
        }
        foreach (var secureSource in secureSources.Where(secureSource => secureFamily(secureSource.Key) != "backend-archive")) {
            var secureBytes = secureSource.Value.Item2;
            if (secureFamily(secureSource.Key) == "backend-journal") {
                var secureJournal = parseObject(System.Text.Encoding.UTF8.GetString(secureBytes));
                var securePrevious = secureJournal["previous"] as JObject;
                string secureNewId;
                if (securePrevious != null && secureArchiveIds.TryGetValue((string)securePrevious["id"] ?? "", out secureNewId)) {
                    securePrevious["id"] = secureNewId;
                    secureBytes = utf8(json(secureJournal));
                }
            }
            secureCopy(secureSource.Key, secureBytes);
        }
        // App settings first move into their protected rows, holding exactly the settings each app uses now.
        foreach (var secureSetting in secureSettings) {
            if (storeFind(secureSetting.Key).Item1 != Guid.Empty) continue;
            mayHaveCommitted = true; secureWritten++;
            storeWrite(secureSetting.Key, secureSetting.Value.Item2);
        }
        mayHaveCommitted = true;
        storeWrite(storeMarkerName, utf8(json(new JObject {
            ["schema"] = 1, ["company"] = company, ["securedAt"] = DateTime.UtcNow.ToString("o"), ["by"] = Session.UserID,
            ["records"] = secureSources.Count, ["planHash"] = securePlanHash
        })));
        storeSecuredKnown = null;
        // A request that read the records before the marker existed may have saved one while the step ran. Read the rows
        // written before again: if any record changed, appeared or went away since the plan, take the marker away again,
        // so those rows stay the records and nothing saved meanwhile is lost. The copies stay; the next run updates them.
        var secureAfterStale = new List<string>(); var secureAfterConflicts = new JArray(); var secureAfterOther = new List<string>();
        var secureAfter = secureRead(secureAfterStale, secureAfterConflicts, secureAfterOther);
        // Every record now has a protected copy, so a record removed meanwhile shows up as a stale copy.
        if (secureAfterConflicts.Count > 0 || securePlan(secureAfter, secureAfterStale, secureAfterOther) != securePlan(secureSources, new List<string>(), new List<string>())) {
            storeDelete(storeMarkerName);
            storeSecuredKnown = null;
            var secureRaced = new Ice.BLException("Inlay's records changed while storage was being secured, so the step was undone: storage is not secured "
                + "and the records saved meanwhile are kept. Preview again and secure when Inlay is quiet.");
            secureRaced.Data["Inlay.Code"] = "STORE_SECURE_RACED"; throw secureRaced;
        }
        // The registry read through the protected row must be the one this request loaded.
        var secureRegistry = storeLoad(registryName, "Multiple registry records found.");
        if (secureSources.ContainsKey(registryName) && (secureRegistry.Item2 == null || hash(secureRegistry.Item2) != registryHash))
            throw new Ice.BLException("Storage was secured, but the protected registry differs from the one read before. Inspect it before any other change.");
        result = new JObject {
            ["status"] = "secured", ["code"] = storeTrustedCode, ["records"] = secureSources.Count, ["written"] = secureWritten,
            ["families"] = secureFamilies, ["planHash"] = securePlanHash
        };
    }
}
