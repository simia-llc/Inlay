// Inlay's trusted FileStore rows: the registry, settings and other records that decide what runs.
// A FileStore row of a given name is trusted only when storeAnchor accepts it. The default anchor accepts a row
// whose security code is storeTrustedCode and whose company is the session company; any other row with the same
// name is ignored and counted, never read or changed. storeAnchor is a variable so a different rule (for example
// a pointer that only security managers can change) can replace it without touching the callers.
// Reads go to the FileStore table directly (read-only database access, columns TenantID, Company, FileName,
// SecCode, SysRowID and Content): FileStoreSvc hides rows on a manager-only code from other users and never
// returns a row's code, so only the table can tell every user which row is trusted. Nothing here writes the table.
// Writes go through FileStoreSvc and need the trusted code to exist in the company, to be limited to security
// managers, and to let the caller in. Every write is read back and compared before it counts as done.
string storeTrustedCode = "INLAYADM";
Func<Guid,string,string,bool> storeAnchor = (storeId, storeCode, storeCompany) =>
    string.Equals(storeCode, storeTrustedCode, StringComparison.OrdinalIgnoreCase)
    && string.Equals(storeCompany, Session.CompanyID, StringComparison.OrdinalIgnoreCase);
Func<string,Exception> storeFailure = storeMessage => { var storeError = new Ice.BLException(storeMessage); storeError.Data["Inlay.Code"] = "STORE_REFUSED"; return storeError; };
Func<byte[],string> storeSha = storeBytes => {
    using (var storeHash = System.Security.Cryptography.SHA256.Create())
        return BitConverter.ToString(storeHash.ComputeHash(storeBytes ?? new byte[0])).Replace("-", "").ToLowerInvariant();
};
// The trusted row of that name (Guid.Empty when there is none) and how many other rows share the name.
// More than one trusted row is refused: Inlay cannot tell which one is current.
Func<string,Tuple<Guid,int>> storeFind = storeName => {
    var storeTrusted = new List<Guid>(); int storeOthers = 0;
    var storeTenant = Session.TenantID ?? "";
    var storeRows = Db.FileStore
        .Where(storeRow => storeRow.TenantID == storeTenant && storeRow.Company == Session.CompanyID && storeRow.FileName == storeName)
        .Select(storeRow => new { storeRow.SysRowID, storeRow.SecCode, storeRow.Company, storeRow.FileName })
        .ToList();
    // The database may compare without case; the name must match exactly.
    foreach (var storeRow in storeRows.Where(storeMatch => storeMatch.FileName == storeName)) {
        if (storeAnchor(storeRow.SysRowID, storeRow.SecCode, storeRow.Company)) storeTrusted.Add(storeRow.SysRowID); else storeOthers++;
    }
    if (storeTrusted.Count > 1) throw storeFailure("Inlay found " + storeTrusted.Count + " protected copies of " + storeName + " and cannot tell which is current. Ask a security manager to remove the extra copies, then retry.");
    return Tuple.Create(storeTrusted.Count == 1 ? storeTrusted[0] : Guid.Empty, storeOthers);
};
// Every row of the session company whose name starts with the prefix (exact case): SysRowID, SecCode, Company,
// FileName. Read-only; storage.secure uses it to find the records written before protection.
Func<string,List<Tuple<Guid,string,string,string>>> storeList = storePrefix => {
    var storeTenant = Session.TenantID ?? "";
    return Db.FileStore
        .Where(storeRow => storeRow.TenantID == storeTenant && storeRow.Company == Session.CompanyID && storeRow.FileName.StartsWith(storePrefix))
        .Select(storeRow => new { storeRow.SysRowID, storeRow.SecCode, storeRow.Company, storeRow.FileName })
        .ToList()
        .Where(storeRow => storeRow.FileName.StartsWith(storePrefix, StringComparison.Ordinal))
        .Select(storeRow => Tuple.Create(storeRow.SysRowID, storeRow.SecCode, storeRow.Company, storeRow.FileName))
        .ToList();
};
// Null when the caller may write trusted rows; otherwise the reason, in words an administrator can act on.
Func<string> storeWritable = () => {
    var storeRecord = Ice.TableCache.SecurityTableCache.GetByKey(Session.CompanyID, storeTrustedCode);
    if (storeRecord == null) return "Inlay's protected records need the security code " + storeTrustedCode + " in company " + Session.CompanyID + ". Run Inlay setup, then retry.";
    if (!storeRecord.SecurityMgr) return "The security code " + storeTrustedCode + " in company " + Session.CompanyID + " must be limited to security managers. Restore that setting, then retry.";
    if (!Ice.Manager.Security.CheckSecurityAccess(storeTrustedCode)) return "Only a security manager can change Inlay's protected records.";
    return null;
};
// One row's bytes from the table, by its SysRowID.
Func<Guid,byte[]> storeContent = storeId => Db.FileStore
    .Where(storeRow => storeRow.SysRowID == storeId)
    .Select(storeRow => storeRow.Content)
    .FirstOrDefault();
// The bytes of the row with that SysRowID, only when it is a trusted row of the session tenant and company; null otherwise.
Func<Guid,byte[]> storeTrustedContent = storeId => {
    var storeTenant = Session.TenantID ?? "";
    var storeRow = Db.FileStore
        .Where(storeMatch => storeMatch.SysRowID == storeId && storeMatch.TenantID == storeTenant && storeMatch.Company == Session.CompanyID)
        .Select(storeMatch => new { storeMatch.SysRowID, storeMatch.SecCode, storeMatch.Company, storeMatch.Content })
        .FirstOrDefault();
    if (storeRow == null || !storeAnchor(storeRow.SysRowID, storeRow.SecCode, storeRow.Company)) return null;
    return storeRow.Content ?? new byte[0];
};
// The trusted row's bytes, or null when there is no trusted row.
Func<string,byte[]> storeRead = storeName => {
    var storeFound = storeFind(storeName);
    if (storeFound.Item1 == Guid.Empty) return null;
    return storeContent(storeFound.Item1) ?? new byte[0];
};
// Reads the trusted row back and checks it holds exactly these bytes.
Action<string,Guid,byte[]> storeVerify = (storeName, storeId, storeBytes) => {
    var storeFound = storeFind(storeName);
    byte[] storeBack = null;
    if (storeFound.Item1 == storeId) storeBack = storeContent(storeId);
    if (storeBack == null || storeSha(storeBack) != storeSha(storeBytes)) {
        var storeError = new Ice.BLException("Inlay saved " + storeName + " but could not read the same contents back. Nothing else was changed; check the record before retrying.");
        storeError.Data["Inlay.Code"] = "STORE_WRITE_UNVERIFIED"; throw storeError;
    }
};
// Saves the bytes in the trusted row, creating it when there is none, and returns its SysRowID.
// A created row that the anchor does not accept is deleted again and the save is refused.
Func<string,byte[],Guid> storeWrite = (storeName, storeBytes) => {
    var storeReason = storeWritable();
    if (storeReason != null) throw storeFailure(storeReason);
    var storeFound = storeFind(storeName);
    var storeId = storeFound.Item1;
    if (storeId == Guid.Empty) {
        this.CallService<Ice.Contracts.FileStoreSvcContract>(storeSvc => storeId = storeSvc.Create(bytes: storeBytes, companyID: Session.CompanyID, fileName: storeName, foreignSysRowID: Guid.Empty, relatedToSchemaName: "", relatedToTable: "", secCode: storeTrustedCode, tenantID: Session.TenantID));
        if (storeFind(storeName).Item1 != storeId) {
            this.CallService<Ice.Contracts.FileStoreSvcContract>(storeSvc => storeSvc.Delete(storeId));
            throw storeFailure("Inlay created " + storeName + " but the new record is not protected by " + storeTrustedCode + ". It was removed again; nothing was saved.");
        }
    } else this.CallService<Ice.Contracts.FileStoreSvcContract>(storeSvc => storeSvc.WriteAllBytes(storeId, storeBytes));
    storeVerify(storeName, storeId, storeBytes);
    return storeId;
};
// Records from before protection. Until a security manager runs the storage secure step in a company, Inlay keeps
// its records as it always has: one row per name, read and written through FileStoreSvc on code SEC000. The secure
// step copies every record into a protected row and then writes the marker row below; from then on only protected
// rows count, and a row of the same name on another code is ignored. The marker is itself a protected row, so only
// a security manager can create or remove it.
string storeMarkerName;
using (var storeMarkerHash = System.Security.Cryptography.SHA256.Create())
    storeMarkerName = "Inlay.store.v1." + BitConverter.ToString(storeMarkerHash.ComputeHash(System.Text.Encoding.UTF8.GetBytes(Session.CompanyID ?? ""))).Replace("-", "").ToLowerInvariant().Substring(0, 16) + ".json";
bool? storeSecuredKnown = null;
Func<bool> storeSecured = () => {
    if (storeSecuredKnown == null) storeSecuredKnown = storeFind(storeMarkerName).Item1 != Guid.Empty;
    return storeSecuredKnown.Value;
};
// The unprotected rows of that name the caller can see through FileStoreSvc. Before the marker is written, a security
// manager also sees the protected copies an interrupted secure step left behind; they are not records yet, so they are
// skipped here and the secure step reconciles them when it runs again.
Func<Ice.Contracts.FileStoreSvcContract,string,List<Guid>> storeLegacyRows = (storeSvc, storeName) => {
    var storeVisible = storeSvc.ReadAllFilesByKey(searchFieldKey: "FileName", value: storeName).Where(storeMatch => storeMatch.FileName == storeName).Select(storeMatch => storeMatch.SysRowID).ToList();
    if (storeVisible.Count == 0) return storeVisible;
    var storeTenant = Session.TenantID ?? "";
    var storeCopies = new HashSet<Guid>(Db.FileStore
        .Where(storeRow => storeRow.TenantID == storeTenant && storeRow.Company == Session.CompanyID && storeRow.FileName == storeName)
        .Select(storeRow => new { storeRow.SysRowID, storeRow.SecCode, storeRow.Company, storeRow.FileName })
        .ToList()
        .Where(storeRow => storeRow.FileName == storeName && storeAnchor(storeRow.SysRowID, storeRow.SecCode, storeRow.Company))
        .Select(storeRow => storeRow.SysRowID));
    return storeVisible.Where(storeVisibleId => !storeCopies.Contains(storeVisibleId)).ToList();
};
// The one unprotected row of that name the caller can see through FileStoreSvc: (Guid.Empty, null) when none.
Func<string,string,Tuple<Guid,byte[]>> storeLegacyLoad = (storeName, storeAmbiguous) => {
    Guid storeLegacyId = Guid.Empty; byte[] storeLegacyBytes = null;
    this.CallService<Ice.Contracts.FileStoreSvcContract>(storeSvc => {
        var storeMatches = storeLegacyRows(storeSvc, storeName);
        if (storeMatches.Count > 1) throw new Ice.BLException(storeAmbiguous);
        if (storeMatches.Count == 1) {
            string storeIgnored; storeLegacyId = storeMatches[0];
            storeLegacyBytes = storeSvc.ReadAllBytes(storeLegacyId, out storeIgnored);
        }
    });
    return Tuple.Create(storeLegacyId, storeLegacyBytes);
};
// The current record of that name: its row, its bytes (null when there is none) and whether it is protected.
// storeAmbiguous is the refusal when more than one unprotected row has the name (before the secure step only).
Func<string,string,Tuple<Guid,byte[],bool>> storeLoad = (storeName, storeAmbiguous) => {
    if (storeSecured()) {
        var storeFound = storeFind(storeName);
        if (storeFound.Item1 == Guid.Empty) return Tuple.Create(Guid.Empty, (byte[])null, true);
        return Tuple.Create(storeFound.Item1, storeContent(storeFound.Item1) ?? new byte[0], true);
    }
    var storeLegacy = storeLegacyLoad(storeName, storeAmbiguous);
    return Tuple.Create(storeLegacy.Item1, storeLegacy.Item2, false);
};
// Saves a record and returns its row. Protected after the secure step (storeWrite); before it, the unprotected row
// storeLegacyId (or a new SEC000 row when it is Guid.Empty), as Inlay always has. Every save is read back.
Func<string,byte[],Guid,Guid> storeSave = (storeName, storeBytes, storeLegacyId) => {
    if (storeSecured()) return storeWrite(storeName, storeBytes);
    Guid storeSavedId = storeLegacyId;
    if (storeSavedId == Guid.Empty)
        this.CallService<Ice.Contracts.FileStoreSvcContract>(storeSvc => storeSavedId = storeSvc.Create(bytes: storeBytes, companyID: Session.CompanyID, fileName: storeName, foreignSysRowID: Guid.Empty, relatedToSchemaName: "", relatedToTable: "", secCode: "SEC000", tenantID: Session.TenantID));
    else this.CallService<Ice.Contracts.FileStoreSvcContract>(storeSvc => storeSvc.WriteAllBytes(storeSavedId, storeBytes));
    byte[] storeBack = null;
    if (storeSavedId != Guid.Empty) this.CallService<Ice.Contracts.FileStoreSvcContract>(storeSvc => { string storeIgnored; storeBack = storeSvc.ReadAllBytes(storeSavedId, out storeIgnored); });
    if (storeBack == null || storeSha(storeBack) != storeSha(storeBytes)) {
        var storeError = new Ice.BLException("Inlay saved " + storeName + " but could not read the same contents back. Do not retry automatically; check the record first.");
        storeError.Data["Inlay.Code"] = "STORE_WRITE_UNVERIFIED"; throw storeError;
    }
    return storeSavedId;
};
// Deletes the trusted row of that name. Other rows with the name are left alone. True when a row was deleted.
Func<string,bool> storeDelete = storeName => {
    var storeReason = storeWritable();
    if (storeReason != null) throw storeFailure(storeReason);
    var storeFound = storeFind(storeName);
    if (storeFound.Item1 == Guid.Empty) return false;
    this.CallService<Ice.Contracts.FileStoreSvcContract>(storeSvc => storeSvc.Delete(storeFound.Item1));
    if (storeFind(storeName).Item1 != Guid.Empty) throw storeFailure("Inlay could not delete " + storeName + ".");
    return true;
};
// The one protected row of that name, when the caller may delete protected rows; Guid.Empty otherwise (no copy,
// more than one, or a caller who is not a security manager). Before the secure step, such a row is a copy an
// interrupted secure step left behind.
Func<string,Guid> storeProtectedCopy = storeName => {
    if (storeWritable() != null) return Guid.Empty;
    var storeTenant = Session.TenantID ?? "";
    var storeCopies = Db.FileStore
        .Where(storeRow => storeRow.TenantID == storeTenant && storeRow.Company == Session.CompanyID && storeRow.FileName == storeName)
        .Select(storeRow => new { storeRow.SysRowID, storeRow.SecCode, storeRow.Company, storeRow.FileName })
        .ToList()
        .Where(storeRow => storeRow.FileName == storeName && storeAnchor(storeRow.SysRowID, storeRow.SecCode, storeRow.Company))
        .Select(storeRow => storeRow.SysRowID)
        .ToList();
    return storeCopies.Count == 1 ? storeCopies[0] : Guid.Empty;
};
// Removes a record: the protected row after the secure step, otherwise every unprotected row of that name the caller
// can see through FileStoreSvc, as Inlay always has. Before the secure step, a protected copy left by an interrupted
// secure step goes with the record only when it holds exactly the bytes of a row being removed. A copy that differs
// stays; the secure step then refuses until a security manager removes it. True when anything was deleted.
Func<string,bool> storeRemove = storeName => {
    if (storeSecured()) return storeDelete(storeName);
    bool storeRemoved = false;
    this.CallService<Ice.Contracts.FileStoreSvcContract>(storeSvc => {
        var storeOldRows = storeLegacyRows(storeSvc, storeName);
        if (storeOldRows.Count == 0) return;
        var storeCopy = storeProtectedCopy(storeName);
        if (storeCopy != Guid.Empty) {
            var storeCopySha = storeSha(storeContent(storeCopy) ?? new byte[0]);
            if (storeOldRows.Any(storeOld => storeSha(storeContent(storeOld) ?? new byte[0]) == storeCopySha)) {
                storeSvc.Delete(storeCopy); storeRemoved = true;
                if (storeProtectedCopy(storeName) == storeCopy) throw storeFailure("Inlay could not delete the protected copy of " + storeName + ".");
            }
        }
        foreach (var storeOld in storeOldRows) {
            storeSvc.Delete(storeOld); storeRemoved = true;
        }
    });
    return storeRemoved;
};
