// Home layout administration. A security manager reads, edits, copies and restores another
// user's Kinetic Home page. The ShellLayout methods act only on the signed-in user, so this code reads and writes the
// user's row in Ice.ShellLayoutPersonal directly. Every write keeps a backup and an entry in the user's history
// (Inlay's protected records), runs in one transaction and is read back. Local names start with "layout".
// Every operation except homelayout.guard is for security managers only (checked in execute.cs before this file runs).

// The personal layout Home shows and saves for a user (apps/home-tiles/save.cs uses the same three values).
const string layoutPageType = "ERP", layoutSubType = "kinetic", layoutPageId = "Default";
const string layoutUnsupported = "This Kinetic version's Home format isn't supported yet.";
const string layoutNamespace = "http://www.epicor.com/Ice/300/BO/ShellLayout/HomePage";
const string layoutZeroGuid = "00000000-0000-0000-0000-000000000000";
// Inlay's own Home rows have IDs from -200000 down (apps/home-tiles/directive.cs). They are never stored by Kinetic and
// never written here.
const int layoutInlayFirst = -200000;

// The stored format. ShellHomePage holds the HomePageDataSet as DataSet.WriteXml writes it: no XML declaration, two-space
// indentation, "\n" line ends, an empty value as <Name />, a null value left out, the tables in the order below and each
// table's columns in the order below. These lists are what was read from stored rows on Kinetic 2024.2, 2025.2 and
// 2026.100.
//
// Why a stored page in any other shape is refused (layoutUnsupported): this code changes a user's page by editing the
// stored text, keeping every row and value it does not change byte for byte, and Kinetic reads that text back with its
// own parser. A shape not listed here (another table, column, order, encoding or indentation) means Kinetic changed how
// it stores Home pages. Editing such a page could store something Kinetic reads differently or drops, and the user's real
// layout would be damaged with no error. The refusal writes nothing and names no workaround: a new Kinetic release is
// checked against stored pages and added here once proved. It is a compatibility check, not a size or count limit.
var layoutColumns = new Dictionary<string, string[]> {
    ["HomeTileGroup"] = new[] { "GroupID", "Title", "IsFaveDefault", "Sequence", "WebProperties", "Type", "Retain", "SysRowID", "RowMod" },
    ["HomeTile"] = new[] { "TileID", "GroupID", "Type", "Path", "LinkType", "DisplayType", "DisplayPath", "LineLinkType", "LinePath",
        "BaqId", "Color", "Title", "DefaultWidth", "DefaultHeight", "MaxWidth", "MaxHeight", "ListImage", "FavoriteFolderSeq",
        "ExpandedFlag", "BaqColumnList", "Sequence", "RelatedMenuId", "RefreshInterval", "Company", "Appserver",
        "BaqContextColumn", "Plant", "MetricAggregate", "MetricTextPrefix", "MetricTextSuffix", "MetricImage",
        "MetricTextFontSize", "ImageRowID", "ImageBlob", "ImageFilename", "WebProperties", "OpenInNewTab", "SysRowID", "RowMod" },
    ["LayoutInfo"] = new[] { "BaseLayoutID", "IsDefaultLayout", "LayoutID", "SysRowID", "RowMod" }
};
var layoutTables = new[] { "HomeTileGroup", "HomeTile", "LayoutInfo" };
// Values Kinetic stores for a new row's non-nullable columns when the client leaves them out (seen on 2024.2: a tile added
// without them was saved by Kinetic with these; every stored tab carries IsFaveDefault, false for a tab that is not the
// favourites tab). A new row written here gets the same, so it is stored as Kinetic would: on 2024.2 a page with a new tab
// and a new tile written here was re-saved by the user through Kinetic with no change.
var layoutNewDefaults = new Dictionary<string, Dictionary<string, string>> {
    ["HomeTileGroup"] = new Dictionary<string, string> { ["IsFaveDefault"] = "false" },
    ["HomeTile"] = new Dictionary<string, string> { ["FavoriteFolderSeq"] = "0", ["MetricTextFontSize"] = "0", ["ImageRowID"] = "00000000-0000-0000-0000-000000000000" }
};
var layoutNumbers = new HashSet<string> { "GroupID", "TileID", "Sequence", "DefaultWidth", "DefaultHeight", "MaxWidth", "MaxHeight",
    "FavoriteFolderSeq", "RefreshInterval", "MetricTextFontSize" };
var layoutFlags = new HashSet<string> { "IsFaveDefault", "Retain", "ExpandedFlag", "OpenInNewTab", "IsDefaultLayout" };

// Text escaping as XmlWriter writes element text. Only these four forms are accepted when reading.
Func<string, string> layoutEscape = layoutPlain => layoutPlain.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace("\r", "&#xD;");
var layoutEntity = new System.Text.RegularExpressions.Regex("&(?!(amp|lt|gt|#xD);)");
Func<string, string> layoutUnescape = layoutEscaped => layoutEscaped.Replace("&#xD;", "\r").Replace("&gt;", ">").Replace("&lt;", "<").Replace("&amp;", "&");

var layoutBlockPattern = new System.Text.RegularExpressions.Regex("\\G  <(\\w+)>\\n((?:    <\\w+(?: />|>[^<]*</\\w+>)\\n)*)  </\\1>\\n");
var layoutElementPattern = new System.Text.RegularExpressions.Regex("\\G    <(\\w+)(?: />|>([^<]*)</\\1>)\\n");
string layoutHead = "<HomePageDataSet xmlns=\"" + layoutNamespace + "\">\n", layoutTail = "</HomePageDataSet>";

// A stored page as blocks: { table, cells: [[name, raw text]] } in stored order, or null when its shape is not a proved one.
// raw text is the escaped text between the tags; "" is <Name />.
Func<string, JArray> layoutParse = layoutXml => {
    if (layoutXml == null || !layoutXml.StartsWith(layoutHead, StringComparison.Ordinal) || !layoutXml.EndsWith(layoutTail, StringComparison.Ordinal)) return null;
    var layoutBlocks = new JArray();
    int layoutAt = layoutHead.Length, layoutEnd = layoutXml.Length - layoutTail.Length, layoutTableAt = 0;
    while (layoutAt < layoutEnd) {
        var layoutBlock = layoutBlockPattern.Match(layoutXml, layoutAt);
        if (!layoutBlock.Success || layoutBlock.Index != layoutAt || layoutBlock.Index + layoutBlock.Length > layoutEnd) return null;
        string layoutTable = layoutBlock.Groups[1].Value;
        int layoutTableIndex = Array.IndexOf(layoutTables, layoutTable);
        if (layoutTableIndex < layoutTableAt) return null; // unknown table, or tables out of order
        layoutTableAt = layoutTableIndex;
        var layoutKnown = layoutColumns[layoutTable];
        var layoutCells = new JArray();
        string layoutBody = layoutBlock.Groups[2].Value;
        int layoutCellAt = 0, layoutColumnAt = -1;
        while (layoutCellAt < layoutBody.Length) {
            var layoutCell = layoutElementPattern.Match(layoutBody, layoutCellAt);
            if (!layoutCell.Success || layoutCell.Index != layoutCellAt) return null;
            string layoutName = layoutCell.Groups[1].Value, layoutRaw = layoutCell.Groups[2].Success ? layoutCell.Groups[2].Value : "";
            int layoutColumn = Array.IndexOf(layoutKnown, layoutName);
            if (layoutColumn <= layoutColumnAt || layoutEntity.IsMatch(layoutRaw)) return null; // unknown, repeated or out of order; unknown entity
            layoutColumnAt = layoutColumn;
            layoutCells.Add(new JArray(layoutName, layoutRaw));
            layoutCellAt += layoutCell.Length;
        }
        layoutBlocks.Add(new JObject { ["table"] = layoutTable, ["cells"] = layoutCells });
        layoutAt += layoutBlock.Length;
    }
    return layoutBlocks;
};
Func<JObject, string> layoutBlockText = layoutBlock => {
    var layoutOut = new System.Text.StringBuilder();
    string layoutTable = (string)layoutBlock["table"];
    layoutOut.Append("  <").Append(layoutTable).Append(">\n");
    foreach (JArray layoutCell in (JArray)layoutBlock["cells"]) {
        string layoutName = (string)layoutCell[0], layoutRaw = (string)layoutCell[1];
        layoutOut.Append("    <").Append(layoutName).Append(layoutRaw.Length == 0 ? " />" : ">" + layoutRaw + "</" + layoutName + ">").Append("\n");
    }
    return layoutOut.Append("  </").Append(layoutTable).Append(">\n").ToString();
};
Func<JArray, string> layoutText = layoutBlocks => {
    var layoutTextAll = new System.Text.StringBuilder(layoutHead);
    foreach (JObject layoutBlock in layoutBlocks) layoutTextAll.Append(layoutBlockText(layoutBlock));
    return layoutTextAll.Append(layoutTail).ToString();
};
// The page is supported only when it parses and writing the parsed blocks gives the stored text back exactly.
Func<string, JArray> layoutSupported = layoutXml => {
    var layoutBlocks = layoutParse(layoutXml);
    return layoutBlocks != null && layoutText(layoutBlocks) == layoutXml ? layoutBlocks : null;
};

// One block as a row the way GetHomePageForUser returns it: numbers and flags typed, a left-out value null.
Func<JObject, JObject> layoutRow = layoutBlock => {
    var layoutValues = new JObject();
    var layoutCells = ((JArray)layoutBlock["cells"]).ToDictionary(layoutCell => (string)layoutCell[0], layoutCell => layoutUnescape((string)layoutCell[1]));
    foreach (string layoutName in layoutColumns[(string)layoutBlock["table"]]) {
        string layoutValue;
        if (!layoutCells.TryGetValue(layoutName, out layoutValue)) { layoutValues[layoutName] = null; continue; }
        long layoutWhole; decimal layoutDecimal;
        if (layoutNumbers.Contains(layoutName) && Int64.TryParse(layoutValue, System.Globalization.NumberStyles.AllowLeadingSign, System.Globalization.CultureInfo.InvariantCulture, out layoutWhole)) layoutValues[layoutName] = layoutWhole;
        else if (layoutNumbers.Contains(layoutName) && Decimal.TryParse(layoutValue, System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out layoutDecimal)) layoutValues[layoutName] = layoutDecimal;
        else if (layoutFlags.Contains(layoutName) && (layoutValue == "true" || layoutValue == "false")) layoutValues[layoutName] = layoutValue == "true";
        else layoutValues[layoutName] = layoutValue;
    }
    return layoutValues;
};
Func<JArray, JObject> layoutPage = layoutBlocks => {
    var layoutPageRows = new JObject();
    foreach (string layoutTable in layoutTables)
        layoutPageRows[layoutTable] = new JArray(layoutBlocks.OfType<JObject>().Where(layoutBlock => (string)layoutBlock["table"] == layoutTable).Select(layoutRow));
    return layoutPageRows;
};

// A value from the editor as stored text, or null for a value that is left out.
Func<JToken, string> layoutValueText = layoutValue => {
    if (layoutValue == null || layoutValue.Type == JTokenType.Null || layoutValue.Type == JTokenType.Undefined) return null;
    if (layoutValue.Type == JTokenType.Boolean) return (bool)layoutValue ? "true" : "false";
    if (layoutValue.Type == JTokenType.Integer) return ((long)layoutValue).ToString(System.Globalization.CultureInfo.InvariantCulture);
    if (layoutValue.Type == JTokenType.Float) return ((decimal)layoutValue).ToString(System.Globalization.CultureInfo.InvariantCulture);
    if (layoutValue.Type == JTokenType.String) return (string)layoutValue;
    throw new Ice.BLException("A Home page value must be text, a number or true or false.");
};
// WebProperties hold JSON: the same properties written in another order or spacing are the same value.
Func<string, string, string, bool> layoutSame = (layoutName, layoutStored, layoutGiven) => {
    if (layoutStored == layoutGiven) return true;
    if (layoutName != "WebProperties" || layoutStored == null || layoutGiven == null) return false;
    try { return JToken.DeepEquals(JToken.Parse(layoutStored), JToken.Parse(layoutGiven)); } catch (Newtonsoft.Json.JsonException) { return false; }
};
Func<string, string> layoutKeyColumn = layoutTable => layoutTable == "HomeTileGroup" ? "GroupID" : layoutTable == "HomeTile" ? "TileID" : null;

// The edited page applied to the stored blocks. Unchanged rows keep their stored text; a changed row keeps its stored
// columns in place and changes only the values that differ; a new row is written with every column it has a value for,
// SysRowID empty and RowMod "A", as Kinetic stores rows; a row the page no longer has is removed. LayoutInfo is never
// changed, and Inlay's own rows are neither added nor removed. Returns the new blocks and a short summary.
Func<JArray, JObject, Tuple<JArray, JObject>> layoutApply = (layoutStored, layoutEdited) => {
    var layoutResult = new JArray();
    var layoutSummary = new JObject { ["added"] = 0, ["changed"] = 0, ["removed"] = 0 };
    foreach (string layoutTable in layoutTables) {
        var layoutStoredBlocks = layoutStored.OfType<JObject>().Where(layoutBlock => (string)layoutBlock["table"] == layoutTable).ToList();
        string layoutKey = layoutKeyColumn(layoutTable);
        if (layoutKey == null) { foreach (var layoutBlock in layoutStoredBlocks) layoutResult.Add(layoutBlock.DeepClone()); continue; }
        var layoutGiven = new Dictionary<long, JObject>();
        foreach (var layoutGivenRow in ((layoutEdited[layoutTable] as JArray) ?? new JArray()).OfType<JObject>()) {
            var layoutGivenKey = layoutGivenRow[layoutKey];
            if (layoutGivenKey == null || layoutGivenKey.Type != JTokenType.Integer) throw new Ice.BLException("Every " + layoutTable + " row needs a whole-number " + layoutKey + ".");
            long layoutRowId = (long)layoutGivenKey;
            if (layoutRowId <= layoutInlayFirst) continue; // Inlay's rows: Home never stores them.
            if (layoutGiven.ContainsKey(layoutRowId)) throw new Ice.BLException("The page has two " + layoutTable + " rows with " + layoutKey + " " + layoutRowId + ".");
            layoutGiven[layoutRowId] = layoutGivenRow;
        }
        var layoutSeen = new HashSet<long>();
        foreach (var layoutBlock in layoutStoredBlocks) {
            var layoutCells = (JArray)layoutBlock["cells"];
            var layoutIdCell = layoutCells.OfType<JArray>().FirstOrDefault(layoutCell => (string)layoutCell[0] == layoutKey);
            long layoutRowId;
            if (layoutIdCell == null || !Int64.TryParse((string)layoutIdCell[1], out layoutRowId) || layoutRowId <= layoutInlayFirst) { layoutResult.Add(layoutBlock.DeepClone()); continue; }
            layoutSeen.Add(layoutRowId);
            JObject layoutGivenRow;
            if (!layoutGiven.TryGetValue(layoutRowId, out layoutGivenRow)) { layoutSummary["removed"] = (int)layoutSummary["removed"] + 1; continue; }
            var layoutStoredValues = layoutCells.OfType<JArray>().ToDictionary(layoutCell => (string)layoutCell[0], layoutCell => (string)layoutCell[1]);
            var layoutNewCells = new JArray();
            bool layoutChanged = false;
            foreach (string layoutName in layoutColumns[layoutTable]) {
                string layoutRaw;
                bool layoutHas = layoutStoredValues.TryGetValue(layoutName, out layoutRaw);
                if (layoutName == "SysRowID" || layoutName == "RowMod" || layoutName == layoutKey) { if (layoutHas) layoutNewCells.Add(new JArray(layoutName, layoutRaw)); continue; }
                string layoutWas = layoutHas ? layoutUnescape(layoutRaw) : null, layoutNow = layoutValueText(layoutGivenRow[layoutName]);
                if (layoutSame(layoutName, layoutWas, layoutNow)) { if (layoutHas) layoutNewCells.Add(new JArray(layoutName, layoutRaw)); continue; }
                layoutChanged = true;
                if (layoutNow != null) layoutNewCells.Add(new JArray(layoutName, layoutEscape(layoutNow)));
            }
            if (layoutChanged) layoutSummary["changed"] = (int)layoutSummary["changed"] + 1;
            layoutResult.Add(layoutChanged ? new JObject { ["table"] = layoutTable, ["cells"] = layoutNewCells } : layoutBlock.DeepClone());
        }
        foreach (var layoutNew in layoutGiven.Where(layoutPair => !layoutSeen.Contains(layoutPair.Key)).OrderBy(layoutPair => layoutPair.Key)) {
            var layoutNewCells = new JArray();
            foreach (string layoutName in layoutColumns[layoutTable]) {
                string layoutNow = layoutName == "SysRowID" ? layoutZeroGuid : layoutName == "RowMod" ? "A" : layoutValueText(layoutNew.Value[layoutName]);
                string layoutDefault;
                if (layoutNow == null && layoutNewDefaults[layoutTable].TryGetValue(layoutName, out layoutDefault)) layoutNow = layoutDefault;
                if (layoutNow != null) layoutNewCells.Add(new JArray(layoutName, layoutEscape(layoutNow)));
            }
            layoutResult.Add(new JObject { ["table"] = layoutTable, ["cells"] = layoutNewCells });
            layoutSummary["added"] = (int)layoutSummary["added"] + 1;
        }
    }
    return Tuple.Create(layoutResult, layoutSummary);
};

// The first stored page of a user who has none: every tab and tile of the edited page written the way layoutApply writes a
// new row, then the LayoutInfo block Kinetic stores with a user's own page. The editor starts such a user from the base page Kinetic shows them (GetHomePageForUser with
// no layout ID, read in the browser), so this stores what Kinetic would store if the user saved that page themselves.
Func<JObject, Tuple<JArray, JObject>> layoutFirst = layoutEdited => {
    var layoutApplied = layoutApply(new JArray(), layoutEdited);
    // The LayoutInfo block Kinetic stores with a user's own page, whatever the base page said: seen on 2024.2 after the
    // user's first save, and in every stored page on 2025.2 and 2026.100 (no BaseLayoutID, IsDefaultLayout false, empty LayoutID).
    layoutApplied.Item1.Add(new JObject { ["table"] = "LayoutInfo", ["cells"] = new JArray(
        new JArray("IsDefaultLayout", "false"), new JArray("LayoutID", ""), new JArray("SysRowID", layoutZeroGuid), new JArray("RowMod", "A")) });
    return layoutApplied;
};

// A user row's ID. Kinetic answers it as UserID over REST; the C# row property has been DcdUserID in older releases, so
// the row is read through its JSON form, which works with either.
Func<object, string> layoutUserIdOf = layoutUserRow => {
    var layoutUserJson = JObject.FromObject(layoutUserRow);
    return (string)(layoutUserJson["UserID"] ?? layoutUserJson["DcdUserID"]);
};
Func<JToken, string> layoutUserOf = layoutGiven => {
    string layoutUserId = layoutGiven?.Type == JTokenType.String ? ((string)layoutGiven).Trim() : null;
    if (String.IsNullOrEmpty(layoutUserId)) throw new Ice.BLException("Choose a user.");
    Ice.Tablesets.UserFileTableset layoutUserSet = null;
    try { this.CallService<Ice.Contracts.UserFileSvcContract>(layoutSvc => layoutUserSet = layoutSvc.GetByID(layoutUserId)); }
    catch (Ice.Common.RecordNotFoundException) { layoutUserSet = null; }
    var layoutUserRow = layoutUserSet?.UserFile?.FirstOrDefault();
    if (layoutUserRow == null) throw new Ice.BLException("There is no user " + layoutUserId + ".");
    return layoutUserIdOf(layoutUserRow);
};
string layoutTenant = Session.TenantID ?? "";
// The user's stored row, or null when the user has no layout of their own.
// User IDs compare without case in Kinetic, so the match is checked the same way after the database's own.
Func<string, Ice.Tables.ShellLayoutPersonal> layoutStoredRow = layoutUserId => Db.ShellLayoutPersonal
    .Where(layoutStoredOne => layoutStoredOne.TenantID == layoutTenant && layoutStoredOne.HomePageType == layoutPageType
        && layoutStoredOne.SubType == layoutSubType && layoutStoredOne.UserID == layoutUserId && layoutStoredOne.LayoutID == layoutPageId)
    .ToList().FirstOrDefault(layoutStoredOne => String.Equals(layoutStoredOne.UserID, layoutUserId, StringComparison.OrdinalIgnoreCase)
        && String.Equals(layoutStoredOne.LayoutID, layoutPageId, StringComparison.OrdinalIgnoreCase));
// The row version as text, whatever type the table class gives it.
Func<object, string> layoutVersionText = layoutVersion => layoutVersion is byte[] ? Convert.ToBase64String((byte[])layoutVersion)
    : Convert.ToString(layoutVersion, System.Globalization.CultureInfo.InvariantCulture);
// What an editor loaded: the stored text and row version, or "none" for a user with no row. A write is refused when it
// no longer matches, so two administrators (or an administrator and the user) never overwrite each other unseen.
Func<Ice.Tables.ShellLayoutPersonal, string> layoutRevision = layoutStoredOne => layoutStoredOne == null ? "none"
    : hash(utf8((layoutStoredOne.ShellHomePage ?? "\u0000null") + "\n" + layoutVersionText(layoutStoredOne.SysRevID)));
// The row version alone, as the read stamp records it (apps/home-tiles/stamp.cs): it changes on every write of the row.
Func<Ice.Tables.ShellLayoutPersonal, string> layoutVersionOf = layoutStoredOne => layoutStoredOne == null ? "none" : layoutVersionText(layoutStoredOne.SysRevID);
// The stored page alone, without the row version: a page put back reads as the same content as before, while its
// revision differs (every write gives the row a new version). The editor uses it only to tell whether a Put back would
// change anything; writes still check the revision.
// A row with no page follows a published layout, so its digest names that layout: two such rows read as the same content
// only when they follow the same one.
Func<Ice.Tables.ShellLayoutPersonal, string> layoutPageDigest = layoutStoredOne => layoutStoredOne == null ? "none"
    : hash(utf8(layoutStoredOne.ShellHomePage ?? "\u0000null" + (layoutStoredOne.BaseLayoutID == null ? ""
        : "\u0000" + layoutStoredOne.BaseTenantID + "\u0000" + layoutStoredOne.BaseLayoutID)));
Func<Ice.Tables.ShellLayoutPersonal, JObject> layoutRowCopy = layoutStoredOne => layoutStoredOne == null ? null : new JObject {
    ["TenantID"] = layoutStoredOne.TenantID, ["HomePageType"] = layoutStoredOne.HomePageType, ["SubType"] = layoutStoredOne.SubType,
    ["UserID"] = layoutStoredOne.UserID, ["LayoutID"] = layoutStoredOne.LayoutID, ["LayoutDescription"] = layoutStoredOne.LayoutDescription,
    ["LastSelectedLayout"] = layoutStoredOne.LastSelectedLayout, ["BaseTenantID"] = layoutStoredOne.BaseTenantID,
    ["BaseLayoutID"] = layoutStoredOne.BaseLayoutID, ["BaseHomePageType"] = layoutStoredOne.BaseHomePageType,
    ["BaseSubType"] = layoutStoredOne.BaseSubType, ["DateModified"] = layoutStoredOne.DateModified,
    ["SysRowID"] = layoutStoredOne.SysRowID.ToString(), ["ShellHomePage"] = layoutStoredOne.ShellHomePage
};

// The history of users' Home pages: one protected record per change, in the company of the administrator who made it,
// holding the history entry and the backup of the row as it was before. One record per change (not one list per user)
// means two administrators never write the same record, so neither can lose the other's entry. The name holds the user's
// key and the entry ID, which starts with the UTC time, so names sort by time without reading the records. Backups are
// kept: each is one user's page (tens of KB), and removing them would remove the way back.
const string layoutEntryPrefix = "Inlay.homelayout.v2.";
Func<string, string> layoutUserKey = layoutUserId => hash(utf8(layoutTenant + "\n" + layoutUserId.ToUpperInvariant())).Substring(0, 16);
Func<string, string, string> layoutEntryName = (layoutUserId, layoutEntryId) => layoutEntryPrefix + layoutUserKey(layoutUserId) + "." + layoutEntryId + ".json";
// The entry ID in a record name, or null for a name that is not one of these records.
Func<string, string> layoutEntryIdOf = layoutName => layoutName.Length > layoutEntryPrefix.Length + 17 + 5 && layoutName.EndsWith(".json", StringComparison.Ordinal)
    ? layoutName.Substring(layoutEntryPrefix.Length + 17, layoutName.Length - layoutEntryPrefix.Length - 17 - 5) : null;
Func<byte[], JObject> layoutRecordOf = layoutBytes => {
    var layoutLoaded = parseObject(System.Text.Encoding.UTF8.GetString(layoutBytes));
    if ((int?)layoutLoaded["schema"] != 2 || !(layoutLoaded["entry"] is JObject)) throw new Ice.BLException("A Home page change record is unreadable.");
    return layoutLoaded;
};
Action<JObject> layoutRecordSave = layoutRecord => storeWrite(layoutEntryName((string)layoutRecord["user"], (string)layoutRecord["entry"]["id"]), utf8(json(layoutRecord)));

// The whole row to write, when a change sets more than the page (homelayout.assign, and a put-back): ShellHomePage and the
// fields that say which published layout the row follows. These are the values Kinetic itself writes, read on 2025.2
// (SelectPublishedLayoutForUser and SaveShellLayoutAsPersonal): picking a published layout leaves a row with no page whose BaseLayoutID
// names the layout; making a private copy stores that layout's page with the Base fields empty (null). Null: only the
// page changes, as before.
JObject layoutShape = null;
// True: layoutChange leaves the row as it is and writes only the app tiles. Set by the Put back of a change that stopped
// before its row was written.
bool layoutRowSkip = false;
// Writes the user's row in one transaction and reads it back. layoutNewText null removes the row (the user then sees the
// base layout), unless layoutShape gives a row with no page. A row is created with the values Kinetic gives the personal
// Default layout.
Func<string, string, string, Ice.Tables.ShellLayoutPersonal, JObject, string> layoutStore = (layoutUserId, layoutExpected, layoutNewText, layoutTemplate, layoutRestoreRow) => {
    string layoutAfter = null;
    bool layoutKeepsRow = layoutNewText != null || layoutShape != null;
    Action<Ice.Tables.ShellLayoutPersonal> layoutShapeRow = layoutShaped => {
        layoutShaped.LayoutDescription = (string)layoutShape["LayoutDescription"] ?? "Default";
        layoutShaped.LastSelectedLayout = (bool?)layoutShape["LastSelectedLayout"] ?? false;
        layoutShaped.BaseTenantID = (string)layoutShape["BaseTenantID"]; layoutShaped.BaseLayoutID = (string)layoutShape["BaseLayoutID"];
        layoutShaped.BaseHomePageType = (string)layoutShape["BaseHomePageType"]; layoutShaped.BaseSubType = (string)layoutShape["BaseSubType"];
    };
    using (var layoutScope = IceContext.CreateDefaultTransactionScope()) {
        var layoutCurrent = layoutStoredRow(layoutUserId);
        if (layoutRevision(layoutCurrent) != layoutExpected)
            throw new Ice.BLException(layoutUserId + "'s Home page changed after it was opened here. Open it again to see the change.");
        mayHaveCommitted = true;
        if (!layoutKeepsRow) {
            if (layoutCurrent != null) Db.DeleteObject(layoutCurrent);
        } else if (layoutCurrent != null) {
            layoutCurrent.ShellHomePage = layoutNewText;
            if (layoutShape != null) layoutShapeRow(layoutCurrent);
            // The Kinetic save stores UTC here (seen on 2025.2, whose server clock is not UTC), so this does too.
            layoutCurrent.DateModified = DateTime.UtcNow;
        } else if (layoutShape != null) {
            var layoutCreated = new Ice.Tables.ShellLayoutPersonal {
                TenantID = layoutTenant, HomePageType = layoutPageType, SubType = layoutSubType, UserID = layoutUserId, LayoutID = layoutPageId,
                ShellHomePage = layoutNewText, DateModified = DateTime.UtcNow
            };
            layoutShapeRow(layoutCreated);
            Db.AddObject(layoutCreated);
        } else {
            var layoutCreated = new Ice.Tables.ShellLayoutPersonal {
                TenantID = layoutTenant, HomePageType = layoutPageType, SubType = layoutSubType, UserID = layoutUserId, LayoutID = layoutPageId,
                LayoutDescription = layoutTemplate?.LayoutDescription ?? (string)layoutRestoreRow?["LayoutDescription"] ?? "Default",
                LastSelectedLayout = layoutTemplate?.LastSelectedLayout ?? (bool?)layoutRestoreRow?["LastSelectedLayout"] ?? false,
                BaseTenantID = layoutTemplate != null ? layoutTemplate.BaseTenantID : (string)layoutRestoreRow?["BaseTenantID"],
                BaseLayoutID = layoutTemplate != null ? layoutTemplate.BaseLayoutID : (string)layoutRestoreRow?["BaseLayoutID"],
                BaseHomePageType = layoutTemplate != null ? layoutTemplate.BaseHomePageType : (string)layoutRestoreRow?["BaseHomePageType"],
                BaseSubType = layoutTemplate != null ? layoutTemplate.BaseSubType : (string)layoutRestoreRow?["BaseSubType"],
                ShellHomePage = layoutNewText, DateModified = DateTime.UtcNow
            };
            Db.AddObject(layoutCreated);
        }
        // AddObject, DeleteObject and SaveChanges on Db: the forms a Function compiles with on each build lane.
        Db.SaveChanges();
        var layoutBack = layoutStoredRow(layoutUserId);
        if (!layoutKeepsRow != (layoutBack == null) || layoutBack != null && layoutBack.ShellHomePage != layoutNewText
            || layoutBack != null && layoutShape != null && layoutBack.BaseLayoutID != (string)layoutShape["BaseLayoutID"])
            throw new Ice.BLException("The Home page of " + layoutUserId + " did not read back as written. Nothing was changed.");
        layoutAfter = layoutRevision(layoutBack);
        layoutScope.Complete();
    }
    return layoutAfter;
};

// The signed-in user's own app tiles on Home: the Home Tiles app's user state (server/home-tiles.cs, tilesUserWrite). A
// save of their own page from Home Tiles or Edit Home can change these as well as the Kinetic rows, so the record of
// such a save keeps them ("tiles"), and Put back returns both. Null when Home Tiles is not installed here.
const string layoutTilesApp = "inlay-home-tiles";
Func<JObject> layoutTilesRead = () => apps[layoutTilesApp] == null ? null : parseObject(this.ThisLib.UserState(layoutTilesApp,
    json(new JObject { ["mode"] = "read", ["kind"] = "preferences", ["namespace"] = "home", ["key"] = "layout" })));
Func<JObject, JToken> layoutTilesValue = layoutObserved => (layoutObserved?["record"] as JObject)?["value"]?.DeepClone() ?? JValue.CreateNull();
// No record and a record with no tiles and no removals are the same page, and get the same digest: Put back writes an
// empty record where there was none.
Func<JObject, string> layoutTilesDigest = layoutObserved => {
    if (layoutObserved == null) return null;
    var layoutValue = layoutTilesValue(layoutObserved) as JObject;
    bool layoutEmpty = layoutValue == null || ((layoutValue["tiles"] as JArray)?.Count ?? 0) + ((layoutValue["removed"] as JArray)?.Count ?? 0) == 0;
    return hash(utf8(layoutEmpty ? "\u0000empty" : layoutValue.ToString(Newtonsoft.Json.Formatting.None)));
};
// Writes back app tiles kept by a record over what is stored now (layoutObserved, read just before).
Action<JToken, JObject> layoutTilesWrite = (layoutKept, layoutObserved) => {
    var layoutValue = layoutKept as JObject;
    var layoutPlaced = layoutValue?["tiles"] as JArray ?? new JArray();
    var layoutGone = layoutValue?["removed"] as JArray ?? new JArray();
    var layoutRevisionNow = layoutObserved?["nativeRevision"];
    mayHaveCommitted = true;
    this.ThisLib.UserState(layoutTilesApp, json(new JObject {
        ["mode"] = "write", ["kind"] = "preferences", ["namespace"] = "home", ["key"] = "layout",
        ["operationId"] = Guid.NewGuid().ToString(),
        ["expectedNativeRevision"] = layoutRevisionNow?.Type == JTokenType.String ? (string)layoutRevisionNow : null,
        ["intent"] = new JObject { ["action"] = "set", ["policy"] = "ordinary", ["record"] = new JObject {
            ["key"] = "layout", ["schemaVersion"] = 1, ["reset"] = layoutPlaced.Count + layoutGone.Count == 0,
            ["value"] = new JObject { ["tiles"] = layoutPlaced.DeepClone(), ["removed"] = layoutGone.DeepClone(), ["drawn"] = layoutValue?["drawn"]?.DeepClone() } } }
    }));
};
// Set by homelayout.restore of the user's own page: the app tiles as they are now (kept in the restore's own record) and
// the app tiles to write back. layoutChange writes them after that record is saved, so both ways back exist first.
JObject layoutTilesKeep = null;
JToken layoutTilesBack = null;

// App tiles assigned to one person (server/home-tiles.cs: an assignment that names a user): the app tiles of tabs copied
// onto another person's page. Inlay never writes another user's own saved state, so these are kept with the Home Tiles
// assignments, which security managers own, and the person sees them as tiles they can remove. A change that sets them
// (homelayout.write with apps, homelayout.restore of such a change) keeps the person's assignments as they were in its
// record, so Put back returns them too. layoutAssignAfter: the person's assignments after the change, or null.
JArray layoutAssignAfter = null;
Func<string, JArray> layoutAssignedOf = layoutUserId => new JArray(((registry["homeTiles"]?["assignments"] as JArray) ?? new JArray()).OfType<JObject>()
    .Where(layoutOne => layoutOne["user"] != null && String.Equals((string)layoutOne["user"], layoutUserId, StringComparison.OrdinalIgnoreCase))
    .Select(layoutOne => layoutOne.DeepClone()));
Action<string, JArray> layoutAssignWrite = (layoutUserId, layoutList) => {
    var layoutOthers = ((registry["homeTiles"]?["assignments"] as JArray) ?? new JArray()).OfType<JObject>()
        .Where(layoutOne => layoutOne["user"] == null || !String.Equals((string)layoutOne["user"], layoutUserId, StringComparison.OrdinalIgnoreCase))
        .Select(layoutOne => layoutOne.DeepClone());
    var layoutAll = new JArray(layoutOthers.Concat(layoutList.OfType<JObject>().Select(layoutOne => { var layoutCopy = (JObject)layoutOne.DeepClone(); layoutCopy["user"] = layoutUserId; return (JToken)layoutCopy; })));
    var layoutOverrides = registry["homeTiles"]?["overrides"]?.DeepClone();
    if (layoutAll.Count == 0 && layoutOverrides == null) registry.Remove("homeTiles");
    else { registry["homeTiles"] = new JObject { ["schema"] = 1, ["assignments"] = layoutAll }; if (layoutOverrides != null) registry["homeTiles"]["overrides"] = layoutOverrides; }
    // The registry read for this request is the one changed; saveRegistry refuses if it changed since.
    payload["expectedHash"] = registryHash;
    mayHaveCommitted = true;
    saveRegistry();
};
// App tiles given for a person, checked as server/home-tiles.cs checks a placed tile: app and tile names, a whole-number
// box inside the 12 columns, and the tab (a tab of its own) or onTab (another tab) it is on.
Func<JToken, JArray> layoutAppsOf = layoutGiven => {
    var layoutChecked = new JArray();
    if (layoutGiven == null || layoutGiven.Type == JTokenType.Null) return layoutChecked;
    if (!(layoutGiven is JArray)) throw new Ice.BLException("The app tiles must be a list.");
    foreach (var layoutOne in ((JArray)layoutGiven)) {
        var layoutPlaced = layoutOne as JObject;
        string layoutApp = layoutPlaced?["app"]?.Type == JTokenType.String ? (string)layoutPlaced["app"] : "", layoutTileId = layoutPlaced?["tile"]?.Type == JTokenType.String ? (string)layoutPlaced["tile"] : "";
        if (!System.Text.RegularExpressions.Regex.IsMatch(layoutApp, "^[a-z0-9][a-z0-9.-]*\\z") || !System.Text.RegularExpressions.Regex.IsMatch(layoutTileId, "^[A-Za-z][A-Za-z0-9_-]*\\z"))
            throw new Ice.BLException("An app tile must name its app and tile.");
        var layoutStoredOne = new JObject { ["app"] = layoutApp, ["tile"] = layoutTileId };
        foreach (string layoutField in new[] { "x", "y", "w", "h" }) {
            int layoutNumber;
            if (layoutPlaced[layoutField]?.Type != JTokenType.Integer || !Int32.TryParse((string)layoutPlaced[layoutField], out layoutNumber) || layoutNumber < (layoutField == "w" || layoutField == "h" ? 1 : 0))
                throw new Ice.BLException("An app tile needs whole numbers for its position and size.");
            layoutStoredOne[layoutField] = layoutNumber;
        }
        if ((int)layoutStoredOne["x"] + (int)layoutStoredOne["w"] > 12) throw new Ice.BLException("An app tile must fit the 12 columns of the Home page.");
        if (layoutPlaced["tab"]?.Type == JTokenType.Integer) layoutStoredOne["tab"] = (long)layoutPlaced["tab"];
        else if (layoutPlaced["onTab"]?.Type == JTokenType.Integer) { layoutStoredOne["onTab"] = (long)layoutPlaced["onTab"]; layoutStoredOne["from"] = "top"; }
        else throw new Ice.BLException("An app tile given to a person must name its tab.");
        // How the tile refreshes, checked as Inlay checks a placed tile's (execute.cs tileRefreshProblem).
        if (layoutPlaced["refresh"] != null && layoutPlaced["refresh"].Type != JTokenType.Null) {
            var layoutRefresh = layoutPlaced["refresh"] as JObject;
            string layoutMode = layoutRefresh?["mode"]?.Type == JTokenType.String ? (string)layoutRefresh["mode"] : "";
            long layoutSeconds;
            if (!(layoutMode == "load" || layoutMode == "manual" || (layoutMode == "interval" && layoutRefresh["seconds"]?.Type == JTokenType.Integer
                && Int64.TryParse((string)layoutRefresh["seconds"], out layoutSeconds) && layoutSeconds >= 1 && layoutSeconds <= 2147483)))
                throw new Ice.BLException("A tile refreshes on load, manually, or at an interval of 1 to 2147483 seconds.");
            layoutStoredOne["refresh"] = layoutRefresh.DeepClone();
        }
        layoutStoredOne["mode"] = "default";
        layoutChecked.Add(layoutStoredOne);
    }
    return layoutChecked;
};

// The whole Home Tiles assignment list, written as tiles.site.put writes it (server/home-tiles.cs), keeping the query
// overrides. The registry read for this request is the one changed; saveRegistry refuses if it changed since.
Action<JArray> layoutAssignAll = layoutList => {
    var layoutOverrides = registry["homeTiles"]?["overrides"]?.DeepClone();
    if (layoutList.Count == 0 && layoutOverrides == null) registry.Remove("homeTiles");
    else { registry["homeTiles"] = new JObject { ["schema"] = 1, ["assignments"] = layoutList }; if (layoutOverrides != null) registry["homeTiles"]["overrides"] = layoutOverrides; }
    payload["expectedHash"] = registryHash;
    mayHaveCommitted = true;
    saveRegistry();
};
// A person's app tile assignments as stored now: the registry read again, not the copy this request changed. Null when it
// cannot be read. Used only to tell what a change that failed part way left behind.
Func<JArray> layoutStoredAssignments = () => {
    try {
        var layoutLoaded = storeLoad(registryName, registryAmbiguous);
        if (layoutLoaded.Item1 == Guid.Empty) return new JArray();
        if (layoutLoaded.Item2 == null) return null;
        JObject layoutRegistry;
        using (var layoutReader = new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(System.Text.Encoding.UTF8.GetString(layoutLoaded.Item2)))) {
            layoutReader.DateParseHandling = Newtonsoft.Json.DateParseHandling.None;
            layoutReader.MaxDepth = null;
            layoutRegistry = JObject.Load(layoutReader);
        }
        return new JArray(((layoutRegistry["homeTiles"]?["assignments"] as JArray) ?? new JArray()).OfType<JObject>().Select(layoutOne => layoutOne.DeepClone()));
    } catch (Exception) { return null; }
};
Func<string, JArray> layoutAssignedStored = layoutUserId => {
    var layoutAll = layoutStoredAssignments();
    return layoutAll == null ? null : new JArray(layoutAll.OfType<JObject>()
        .Where(layoutOne => layoutOne["user"] != null && String.Equals((string)layoutOne["user"], layoutUserId, StringComparison.OrdinalIgnoreCase))
        .Select(layoutOne => layoutOne.DeepClone()));
};
// How the last change made here ended, for a caller that goes on to other people (homelayout.assign): "done", "failed"
// (nothing reached the page or the app tiles, read back), "partial" (something did, and its History entry says so: Put
// back returns it), "stored" (the row was written but its History entry could not be marked done) or "unknown".
string layoutLastOutcome = "done";
// A layout Kinetic offers people to pick (GetPublishedShellLayouts, system layouts included), with its page; refused
// otherwise, so nothing here reads or gives a layout Kinetic would not offer. layoutOfferedSystem: whether the last one
// found is one of the Kinetic system layouts (only the list row says so).
bool layoutOfferedSystem = false;
Func<string, string, Ice.Tablesets.ShellLayoutRow> layoutOffered = (layoutWantedTenant, layoutWanted) => {
    Ice.Tablesets.ShellLayoutListRow layoutListed = null;
    this.CallService<Ice.Contracts.ShellLayoutSvcContract>(layoutSvc => layoutListed = layoutSvc.GetPublishedShellLayouts(homePageType: layoutPageType, subType: layoutSubType, includeSystemLayouts: true)
        .ShellLayoutList.FirstOrDefault(layoutOne => layoutOne.LayoutID == layoutWanted && (layoutWantedTenant.Length == 0 || (layoutOne.TenantID ?? "") == layoutWantedTenant)));
    if (layoutListed == null) throw new Ice.BLException("There is no published layout " + layoutWanted + ".");
    layoutOfferedSystem = layoutListed.SystemFlag;
    Ice.Tablesets.ShellLayoutRow layoutFound = null;
    this.CallService<Ice.Contracts.ShellLayoutSvcContract>(layoutSvc => layoutFound = layoutSvc.GetByID(tenantID: layoutListed.TenantID ?? "", layoutID: layoutListed.LayoutID,
        homePageType: layoutPageType, subType: layoutSubType).ShellLayout.FirstOrDefault());
    if (layoutFound == null || String.IsNullOrEmpty(layoutFound.ShellHomePage)) throw new Ice.BLException("The published layout " + layoutWanted + " has no page.");
    return layoutFound;
};
// Who a menu security code lets in (SecuritySvc): everyone, or the security groups and people its list names. Epicor keeps
// groups and user IDs in one list; an entry that is a user ID (UserFileSvc) is a person, any other a group. Security
// managers always pass a code, so a code that names no one lets in only them.
Func<string, JObject> layoutAllowed = layoutCode => {
    if (layoutCode.Length == 0) throw new Ice.BLException("Choose a security code.");
    // A code of this company, else one for all companies (Company empty), as Kinetic looks a menu's code up.
    Ice.Tablesets.SecurityRow layoutSecurity = null;
    foreach (string layoutCompany in new[] { company, "" }) {
        if (layoutSecurity != null) break;
        try { this.CallService<Ice.Contracts.SecuritySvcContract>(layoutSvc => layoutSecurity = layoutSvc.GetByID(layoutCompany, layoutCode).Security.FirstOrDefault()); }
        catch (Ice.Common.RecordNotFoundException) { layoutSecurity = null; }
        // For a code that is not there, the all-companies lookup is refused ("Cannot query for a Company() to which you do
        // not have access", seen on 2024.2 and 2026.100) instead of answering not found: only that refusal means the same.
        // Kinetic raises it as a business object exception that is not an Ice.BLException, so the message decides. Any
        // other failure is passed on as it is, so a code that exists is never reported as missing. Written without an
        // exception filter or a lambda: the 2024.2 server compiler refused the library with a lambda inside a filter here.
        catch (Exception layoutRefused) {
            string layoutRefusal = "Cannot query for a Company() to which you do not have access";
            if (layoutCompany.Length != 0
                || (layoutRefused.Message ?? "").IndexOf(layoutRefusal, StringComparison.OrdinalIgnoreCase) < 0
                && (layoutRefused.GetBaseException().Message ?? "").IndexOf(layoutRefusal, StringComparison.OrdinalIgnoreCase) < 0) throw;
            layoutSecurity = null;
        }
    }
    if (layoutSecurity == null) throw new Ice.BLException("There is no security code " + layoutCode + ".");
    Ice.Tablesets.UserFileListTableset layoutUsers = null; bool layoutMore = false;
    this.CallService<Ice.Contracts.UserFileSvcContract>(layoutSvc => layoutUsers = layoutSvc.GetList("", 0, 0, out layoutMore));
    var layoutUserIds = new HashSet<string>(layoutUsers.UserFileList.Select(layoutUser => layoutUserIdOf(layoutUser)), StringComparer.OrdinalIgnoreCase);
    var layoutNamed = (layoutSecurity.EntryList ?? "").Split(new[] { ',', '~' }, StringSplitOptions.RemoveEmptyEntries).Select(layoutOne => layoutOne.Trim())
        .Where(layoutOne => layoutOne.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
    var layoutGroupsLet = layoutSecurity.AllowAll ? new string[0] : layoutNamed.Where(layoutOne => !layoutUserIds.Contains(layoutOne)).ToArray();
    var layoutUsersLet = layoutSecurity.AllowAll ? new string[0] : layoutNamed.Where(layoutOne => layoutUserIds.Contains(layoutOne)).ToArray();
    // key: who the code lets in, in one string, so a publish can be refused when that changed after it was reviewed.
    Func<IEnumerable<string>, string> layoutKeyList = layoutList => String.Join(",", layoutList.Select(layoutOne => layoutOne.ToUpperInvariant()).OrderBy(layoutOne => layoutOne, StringComparer.Ordinal));
    return new JObject { ["code"] = layoutSecurity.SecCode, ["description"] = layoutSecurity.Description ?? "", ["everyone"] = layoutSecurity.AllowAll,
        ["groups"] = new JArray(layoutGroupsLet), ["users"] = new JArray(layoutUsersLet),
        ["key"] = (layoutSecurity.SecCode ?? "").ToUpperInvariant() + "|" + (layoutSecurity.AllowAll ? "*" : "") + "|" + layoutKeyList(layoutGroupsLet) + "|" + layoutKeyList(layoutUsersLet) };
};
// The first tab of a stored page: the lowest Sequence, then the lowest GroupID, as the editor and Home order tabs.
Func<string, long> layoutFirstTabOf = layoutStoredText => {
    var layoutBlocks = layoutSupported(layoutStoredText);
    if (layoutBlocks == null) throw new Ice.BLException(layoutUnsupported);
    var layoutTabs = (layoutPage(layoutBlocks)["HomeTileGroup"] as JArray ?? new JArray()).OfType<JObject>()
        .OrderBy(layoutTab => (long?)layoutTab["Sequence"] ?? 0).ThenBy(layoutTab => (long?)layoutTab["GroupID"] ?? 0).ToList();
    if (layoutTabs.Count == 0) throw new Ice.BLException("Your Home page has no tab.");
    return (long?)layoutTabs[0]["GroupID"] ?? 0;
};
// The identity of a published layout row (its SysRowID). A layout published later under the same name is another row, so
// a change kept in History acts only on the very layout it changed.
Func<Ice.Tablesets.ShellLayoutRow, string> layoutRowIdOf = layoutOne => layoutOne.SysRowID.ToString();
// The published layout of that name, or null when none is published under it (GetPublishedShellLayouts).
Func<string, Ice.Tablesets.ShellLayoutRow> layoutPublishedNow = layoutWanted => {
    bool layoutListed = false;
    this.CallService<Ice.Contracts.ShellLayoutSvcContract>(layoutSvc => layoutListed = layoutSvc.GetPublishedShellLayouts(homePageType: layoutPageType, subType: layoutSubType, includeSystemLayouts: false)
        .ShellLayoutList.Any(layoutOne => layoutOne.LayoutID == layoutWanted));
    return layoutListed ? layoutOffered("", layoutWanted) : null;
};
// Sets a published layout's security code, as one change in the signed-in manager's History that keeps the code it had
// and the layout's row (layoutRowId). If the Kinetic call fails, the code is read back: a code that did change marks the
// entry "partial", so it can still be put back.
Func<string, string, string, string, string, JObject> layoutCodeChange = (layoutId, layoutRowId, layoutFrom, layoutTo, layoutAction) => {
    var layoutReason = storeWritable();
    if (layoutReason != null) throw storeFailure(layoutReason);
    string layoutEntryId = DateTime.UtcNow.ToString("yyyyMMddHHmmssfff") + "-" + Guid.NewGuid().ToString("N").Substring(0, 8);
    var layoutEntry = new JObject { ["id"] = layoutEntryId, ["at"] = DateTime.UtcNow.ToString("o"), ["by"] = Session.UserID, ["company"] = company,
        ["action"] = layoutAction, ["status"] = "started", ["detail"] = new JObject { ["layout"] = layoutId, ["row"] = layoutRowId, ["from"] = layoutFrom, ["code"] = layoutTo } };
    var layoutRecord = new JObject { ["schema"] = 2, ["user"] = Session.UserID, ["entry"] = layoutEntry };
    mayHaveCommitted = true;
    layoutRecordSave(layoutRecord);
    try {
        this.CallService<Ice.Contracts.ShellLayoutSvcContract>(layoutSvc => layoutSvc.UpdateSecurityCodeForPublishedLayout(homePageType: layoutPageType, subType: layoutSubType,
            publishedLayoutId: layoutId, newSecurityCode: layoutTo));
    } catch (Exception layoutFailed) {
        try {
            var layoutAfter = layoutPublishedNow(layoutId);
            bool layoutMoved = layoutAfter != null && layoutRowIdOf(layoutAfter) == layoutRowId && (layoutAfter.SecCode ?? "") == layoutTo;
            layoutEntry["status"] = layoutMoved ? "partial" : "failed"; layoutEntry["error"] = layoutFailed.Message; layoutEntry["doneAt"] = DateTime.UtcNow.ToString("o");
            layoutRecordSave(layoutRecord);
        } catch (Exception) { }
        throw;
    }
    layoutEntry["status"] = "done"; layoutEntry["doneAt"] = DateTime.UtcNow.ToString("o");
    layoutRecordSave(layoutRecord);
    return new JObject { ["entry"] = layoutEntry.DeepClone() };
};

// One change with its record. The record, holding the backup and a "started" entry, is saved before the row is written,
// so a failure after the write still leaves the way back; the entry is marked done once the row read back. An entry left
// "started" is shown as one that may not have finished.
// The app tiles (the person's assignments, or the user's own tiles) are written before the row and not in its transaction.
// If a write fails, what reached the stores is read back, never written again here: the entry becomes "partial" when the
// row or the app tiles changed (Put back returns both from the record), "failed" when neither did, and stays "started"
// when that cannot be read. layoutLastOutcome says which, for a caller going on to other people.
Func<string, string, string, string, Ice.Tables.ShellLayoutPersonal, JObject, JObject, JObject> layoutChange = (layoutUserId, layoutAction, layoutExpected, layoutNewText, layoutTemplate, layoutRestoreRow, layoutDetail) => {
    layoutLastOutcome = "failed";
    var layoutReason = storeWritable();
    if (layoutReason != null) throw storeFailure(layoutReason);
    var layoutBefore = layoutStoredRow(layoutUserId);
    if (layoutRevision(layoutBefore) != layoutExpected)
        throw new Ice.BLException(layoutUserId + "'s Home page changed after it was opened here. Open it again to see the change.");
    string layoutEntryId = DateTime.UtcNow.ToString("yyyyMMddHHmmssfff") + "-" + Guid.NewGuid().ToString("N").Substring(0, 8);
    var layoutEntry = new JObject { ["id"] = layoutEntryId, ["at"] = DateTime.UtcNow.ToString("o"), ["by"] = Session.UserID, ["company"] = company,
        ["action"] = layoutAction, ["status"] = "started", ["before"] = layoutExpected, ["beforeVersion"] = layoutVersionOf(layoutBefore),
        ["beforeContent"] = layoutPageDigest(layoutBefore), ["detail"] = layoutDetail ?? new JObject() };
    var layoutRecord = new JObject { ["schema"] = 2, ["user"] = layoutUserId, ["entry"] = layoutEntry, ["row"] = layoutRowCopy(layoutBefore) };
    if (layoutTilesKeep != null) { layoutEntry["beforeTiles"] = layoutTilesDigest(layoutTilesKeep); layoutRecord["tiles"] = layoutTilesValue(layoutTilesKeep); }
    if (layoutAssignAfter != null) layoutRecord["assigned"] = layoutAssignedOf(layoutUserId);
    mayHaveCommitted = true;
    layoutRecordSave(layoutRecord);
    layoutLastOutcome = "unknown";
    string layoutAfter;
    try {
        if (layoutTilesKeep != null && layoutTilesBack != null) layoutTilesWrite(layoutTilesBack, layoutTilesKeep);
        if (layoutAssignAfter != null) layoutAssignWrite(layoutUserId, layoutAssignAfter);
        layoutAfter = layoutRowSkip ? layoutRevision(layoutStoredRow(layoutUserId)) : layoutStore(layoutUserId, layoutExpected, layoutNewText, layoutTemplate, layoutRestoreRow);
    } catch (Exception layoutFailed) {
        // Each part counts as changed by this write only when it now holds exactly what this write wrote, so a change someone
        // else made meanwhile (their own save, another administrator's assignment) is never taken for this one.
        try {
            var layoutRowNow = layoutStoredRow(layoutUserId);
            bool layoutKeepsRow = layoutNewText != null || layoutShape != null;
            bool layoutRowMoved = !layoutRowSkip && layoutRevision(layoutRowNow) != layoutExpected && layoutKeepsRow == (layoutRowNow != null)
                && (layoutRowNow == null || layoutRowNow.ShellHomePage == layoutNewText && (layoutShape == null || layoutRowNow.BaseLayoutID == (string)layoutShape["BaseLayoutID"]));
            var layoutAssignedNow = layoutAssignAfter == null ? null : layoutAssignedStored(layoutUserId);
            bool layoutAssignKnown = layoutAssignAfter == null || layoutAssignedNow != null;
            var layoutAssignWanted = layoutAssignAfter == null ? null : new JArray(layoutAssignAfter.OfType<JObject>()
                .Select(layoutOne => { var layoutCopy = (JObject)layoutOne.DeepClone(); layoutCopy["user"] = layoutUserId; return (JToken)layoutCopy; }));
            bool layoutAssignMoved = layoutAssignedNow != null && JToken.DeepEquals(layoutAssignedNow, layoutAssignWanted) && !JToken.DeepEquals(layoutAssignedNow, layoutRecord["assigned"]);
            JObject layoutTilesNow = layoutTilesKeep != null && layoutTilesBack != null ? layoutTilesRead() : null;
            bool layoutTilesKnown = layoutTilesKeep == null || layoutTilesBack == null || layoutTilesNow != null;
            bool layoutTilesMoved = layoutTilesNow != null && JToken.DeepEquals(layoutTilesValue(layoutTilesNow), layoutTilesBack)
                && layoutTilesDigest(layoutTilesNow) != (string)layoutEntry["beforeTiles"];
            string layoutOutcome = layoutRowMoved || layoutAssignMoved || layoutTilesMoved ? "partial" : layoutAssignKnown && layoutTilesKnown ? "failed" : "unknown";
            if (layoutOutcome != "unknown") {
                // Which parts reached the stores: Put back of a partial change returns only those (homelayout.restore).
                layoutEntry["landed"] = new JObject { ["row"] = layoutRowMoved, ["assigned"] = layoutAssignMoved, ["tiles"] = layoutTilesMoved };
                layoutEntry["status"] = layoutOutcome; layoutEntry["error"] = layoutFailed.Message; layoutEntry["doneAt"] = DateTime.UtcNow.ToString("o");
                layoutRecordSave(layoutRecord);
                layoutLastOutcome = layoutOutcome;
            }
        } catch (Exception) { layoutLastOutcome = "unknown"; }
        throw;
    }
    // The row is written; its History entry is not marked done yet, so a failure from here on leaves it "started".
    layoutLastOutcome = "stored";
    layoutEntry["status"] = "done"; layoutEntry["after"] = layoutAfter; layoutEntry["afterVersion"] = layoutVersionOf(layoutStoredRow(layoutUserId));
    layoutEntry["doneAt"] = DateTime.UtcNow.ToString("o");
    layoutRecordSave(layoutRecord);
    layoutLastOutcome = "done";
    return new JObject { ["revision"] = layoutAfter, ["entry"] = layoutEntry.DeepClone() };
};

// A row with no page points at a layout published to the user (BaseLayoutID; seen on Kinetic 2025.2). Only
// homelayout.assign and a put-back write such a row, with exactly what the Kinetic methods write; the editor's other
// operations leave it alone.
Func<Ice.Tables.ShellLayoutPersonal, bool> layoutPointer = layoutStoredOne => layoutStoredOne != null && layoutStoredOne.ShellHomePage == null;
// The same for a row kept in a change record (layoutRowCopy): a row with no page.
Func<JObject, bool> layoutPointerRow = layoutKept => layoutKept != null && layoutKept["ShellHomePage"]?.Type != JTokenType.String;
Func<string, Exception> layoutPublished =layoutUserId => new Ice.BLException(layoutUserId + " follows a published layout, so their page cannot be changed here. Give them a copy of a layout or the default layout with Change layout first.");

// What the editor shows for a user: their stored page, or the base page when they have none.
Func<string, JObject> layoutRead = layoutUserId => {
    var layoutStoredOne = layoutStoredRow(layoutUserId);
    var layoutAnswer = new JObject { ["user"] = layoutUserId, ["revision"] = layoutRevision(layoutStoredOne), ["content"] = layoutPageDigest(layoutStoredOne),
        ["own"] = layoutStoredOne != null };
    // A user with no page of their own sees the base page; the editor reads it itself (layoutFirst).
    if (layoutStoredOne == null) layoutAnswer["supported"] = true;
    else if (layoutPointer(layoutStoredOne)) { layoutAnswer["supported"] = true; layoutAnswer["own"] = false; layoutAnswer["published"] = layoutStoredOne.BaseLayoutID ?? ""; }
    else {
        var layoutBlocks = layoutSupported(layoutStoredOne.ShellHomePage);
        layoutAnswer["supported"] = layoutBlocks != null;
        if (layoutBlocks != null) layoutAnswer["page"] = layoutPage(layoutBlocks); else layoutAnswer["message"] = layoutUnsupported;
        // Stored in UTC with no zone; sent marked as UTC so the browser shows it in the viewer's own time.
        var layoutWhen = (DateTime?)layoutStoredOne.DateModified;
        if (layoutWhen.HasValue) layoutAnswer["modified"] = DateTime.SpecifyKind(layoutWhen.Value, DateTimeKind.Utc).ToString("o");
    }
    return layoutAnswer;
};

// Change records of this company, newest first: every user's, or one user's. Names are filtered and sorted first; only
// the records returned are read. A page of results keeps every answer small, whatever the history grows to; "before"
// continues after the last entry of the previous page.
Func<string, string, int, JObject> layoutEntries = (layoutUserId, layoutBefore, layoutSize) => {
    string layoutPrefix = layoutUserId == null ? layoutEntryPrefix : layoutEntryPrefix + layoutUserKey(layoutUserId) + ".";
    var layoutListed = storeList(layoutPrefix)
        .Where(layoutOne => storeAnchor(layoutOne.Item1, layoutOne.Item2, layoutOne.Item3))
        .Select(layoutOne => new { layoutId = layoutOne.Item1, layoutEntryId = layoutEntryIdOf(layoutOne.Item4) })
        .Where(layoutOne => layoutOne.layoutEntryId != null && (String.IsNullOrEmpty(layoutBefore) || String.CompareOrdinal(layoutOne.layoutEntryId, layoutBefore) < 0))
        .OrderByDescending(layoutOne => layoutOne.layoutEntryId, StringComparer.Ordinal)
        .ToList();
    var layoutShown = new JArray();
    foreach (var layoutOne in layoutListed.Take(layoutSize)) {
        var layoutContent = storeTrustedContent(layoutOne.layoutId);
        if (layoutContent == null) continue;
        var layoutRecord = layoutRecordOf(layoutContent);
        var layoutEntry = (JObject)layoutRecord["entry"].DeepClone();
        layoutEntry["user"] = layoutRecord["user"];
        layoutShown.Add(layoutEntry);
    }
    return new JObject { ["entries"] = layoutShown, ["more"] = layoutListed.Count > layoutSize,
        ["next"] = layoutListed.Count > layoutSize ? layoutListed[layoutSize - 1].layoutEntryId : null };
};

// Whether a security code lets a person in, as Kinetic decides it, or null when this Kinetic version cannot say.
// MenuSvc.HasMenuAccess answers for any user, but Kinetic 2024.2 (ICE 4.3.200) does not have it, so it is found at run time
// and the library compiles on every version. Without it: the signed-in user is checked with Ice.Manager.Security, as
// app-access.cs does; a code that lets everyone in (EntryList "*", nothing in NoEntryList, not for security managers
// only, the rule app-access.cs uses) lets anyone in; anyone else cannot be checked, and no rule of our own is guessed.
var layoutHasMenuAccess = typeof(Ice.Contracts.MenuSvcContract).GetMethod("HasMenuAccess", new[] { typeof(string), typeof(string) });
Func<string, string, bool?> layoutCodeLets = (layoutCode, layoutUser) => {
    if (layoutHasMenuAccess != null) {
        bool layoutYes = false;
        this.CallService<Ice.Contracts.MenuSvcContract>(layoutSvc => {
            try { layoutYes = (bool)layoutHasMenuAccess.Invoke(layoutSvc, new object[] { layoutCode, layoutUser }); }
            catch (System.Reflection.TargetInvocationException layoutFailed) when (layoutFailed.InnerException != null) {
                System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(layoutFailed.InnerException).Throw();
            }
        });
        return layoutYes;
    }
    if (String.IsNullOrWhiteSpace(layoutCode)) return false;
    if (String.Equals(layoutUser, Session.UserID, StringComparison.OrdinalIgnoreCase))
        return Ice.TableCache.SecurityTableCache.GetByKey(Session.CompanyID, layoutCode) != null && Ice.Manager.Security.CheckSecurityAccess(layoutCode);
    var layoutRecord = Ice.TableCache.SecurityTableCache.GetByKey(Session.CompanyID, layoutCode);
    if (layoutRecord != null && !layoutRecord.SecurityMgr
        && (layoutRecord.EntryList ?? "").Split(',').Any(layoutEntry => layoutEntry.Trim() == "*")
        && (layoutRecord.NoEntryList ?? "").Split(',').All(layoutEntry => String.IsNullOrWhiteSpace(layoutEntry))) return true;
    return null;
};

if (operation == "homelayout.guard") {
    // For every user, from the save directive (apps/home-tiles/guard.cs): was the Home page this save was made from read
    // before a security manager changed it? The read stamp gives the time of the read and the row version then.
    // - Row version unchanged since the read: nothing has written the page, so the save goes ahead. This also covers an
    //   administrator's change that failed, and a read made after a change had committed but before it was marked done.
    // - Row version changed: the save is refused when an administrator's change started from the version that was read,
    //   or finished (or, if its end is unknown, started) after the read. A change only the user made elsewhere is allowed,
    //   as Kinetic allows it.
    // Change records in every company count, but only those on Inlay's protected code in a company where that code is
    // limited to security managers. What this cannot see: Kinetic reads the page before the stamp runs and writes it after
    // this check, so a change committed in the milliseconds between the Kinetic read and the stamp, or between this
    // check and the Kinetic write, is not caught. Directives run outside that read and write, so no check made from
    // them can close those gaps.
    long layoutReadTicks = payload["read"]?.Type == JTokenType.Integer ? (long)payload["read"] : 0;
    string layoutReadVersion = payload["version"]?.Type == JTokenType.String ? (string)payload["version"] : null;
    bool layoutStale = false;
    if (layoutReadVersion == null || layoutReadVersion != layoutVersionOf(layoutStoredRow(Session.UserID))) {
        string layoutGuardPrefix = layoutEntryPrefix + layoutUserKey(Session.UserID) + ".";
        // Names first, newest first; each record is then read on its own, so a long history of large backups is never held
        // at once. Every record is checked until one makes the save stale. Record names give only a start time to the
        // millisecond plus a random suffix, and changes can finish in another order than they started, so no position in
        // the list proves that every record after it is harmless. This runs only when the row changed since the read.
        // A change whose end is unknown ("started") counts by its start and by its version: it may have written the page.
        // That can refuse a save after an administrator's change failed; reloading Home clears it. Allowing it instead
        // could let the save overwrite a change that did reach the page.
        var layoutNames = Db.FileStore
            .Where(layoutFile => layoutFile.TenantID == layoutTenant && layoutFile.FileName.StartsWith(layoutGuardPrefix) && layoutFile.SecCode == storeTrustedCode)
            .Select(layoutFile => new { layoutFile.Company, layoutFile.FileName })
            .ToList()
            .Where(layoutOne => layoutOne.FileName.StartsWith(layoutGuardPrefix, StringComparison.Ordinal) && layoutEntryIdOf(layoutOne.FileName) != null)
            .OrderByDescending(layoutOne => layoutEntryIdOf(layoutOne.FileName), StringComparer.Ordinal)
            .ToList();
        foreach (var layoutFile in layoutNames) {
            var layoutCode = Ice.TableCache.SecurityTableCache.GetByKey(layoutFile.Company, storeTrustedCode);
            if (layoutCode == null || !layoutCode.SecurityMgr) continue;
            var layoutContent = Db.FileStore
                .Where(layoutOne => layoutOne.TenantID == layoutTenant && layoutOne.Company == layoutFile.Company && layoutOne.FileName == layoutFile.FileName && layoutOne.SecCode == storeTrustedCode)
                .Select(layoutOne => layoutOne.Content).FirstOrDefault();
            if (layoutContent == null) continue;
            JObject layoutEntry;
            try { layoutEntry = (JObject)layoutRecordOf(layoutContent)["entry"]; } catch (Exception) { continue; }
            // The user's own save from Home Tiles (homelayout.own): a change the user made, which Kinetic allows.
            if ((string)layoutEntry["action"] == "own" && String.Equals((string)layoutEntry["by"], Session.UserID, StringComparison.OrdinalIgnoreCase)) continue;
            bool layoutDone = (string)layoutEntry["status"] == "done";
            // The page read is the version this change left (its row version, read right after it was written): the user
            // has seen it, however late it was marked done. If another write came between, the version recorded is that
            // later write's, which also came after this change. Only a real row version proves this: "none" (no row) recurs.
            if (layoutDone && layoutReadVersion != null && layoutReadVersion != "none" && (string)layoutEntry["afterVersion"] == layoutReadVersion) continue;
            DateTime layoutAt;
            bool layoutTimed = DateTime.TryParse((string)(layoutEntry["doneAt"] ?? layoutEntry["at"]), System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.RoundtripKind, out layoutAt);
            long layoutAtTicks = layoutTimed ? layoutAt.ToUniversalTime().Ticks : 0;
            // A change finishing in the same tick as the read may have come after it, so it counts as after.
            bool layoutAfterRead = layoutTimed && layoutReadTicks > 0 && layoutAtTicks >= layoutReadTicks;
            // A change that finished strictly before the read was already on the page that was read, whatever version it
            // started from; this matters for "none", which recurs when a page is put back to having no row.
            bool layoutDoneBefore = layoutDone && layoutTimed && layoutReadTicks > 0 && layoutAtTicks < layoutReadTicks;
            if (layoutAfterRead || (!layoutDoneBefore && layoutReadVersion != null && (string)layoutEntry["beforeVersion"] == layoutReadVersion)) { layoutStale = true; break; }
        }
    }
    result = new JObject { ["stale"] = layoutStale };
} else if (operation == "homelayout.read") {
    string layoutReadUser = layoutUserOf(payload["user"]);
    result = layoutRead(layoutReadUser);
    // The user's own app tiles, as a digest: whether putting back a save of their own page would change anything.
    if (String.Equals(layoutReadUser, Session.UserID, StringComparison.OrdinalIgnoreCase)) {
        var layoutTilesNow = layoutTilesRead();
        if (layoutTilesNow != null) result["tiles"] = layoutTilesDigest(layoutTilesNow);
    }
} else if (operation == "homelayout.write") {
    string layoutUserId = layoutUserOf(payload["user"]);
    string layoutExpected = (string)payload["revision"] ?? "";
    var layoutEdited = payload["page"] as JObject;
    if (layoutEdited == null) throw new Ice.BLException("The edited Home page is missing.");
    // A row missing from the page is removed, so a page without its row lists, or with something other than rows in
    // them, is refused before anything is compared: it would otherwise read as "remove every row".
    foreach (string layoutTable in new[] { "HomeTileGroup", "HomeTile" })
        if (!(layoutEdited[layoutTable] is JArray) || ((JArray)layoutEdited[layoutTable]).Any(layoutEditedRow => layoutEditedRow.Type != JTokenType.Object))
            throw new Ice.BLException("The edited Home page needs a " + layoutTable + " list of rows.");
    var layoutStoredOne = layoutStoredRow(layoutUserId);
    if (layoutRevision(layoutStoredOne) != layoutExpected)
        throw new Ice.BLException(layoutUserId + "'s Home page changed after it was opened here. Open it again to see the change.");
    if (layoutPointer(layoutStoredOne)) throw layoutPublished(layoutUserId);
    Tuple<JArray, JObject> layoutApplied;
    if (layoutStoredOne == null) layoutApplied = layoutFirst(layoutEdited);
    else {
        var layoutBlocks = layoutSupported(layoutStoredOne.ShellHomePage);
        if (layoutBlocks == null) throw new Ice.BLException(layoutUnsupported);
        layoutApplied = layoutApply(layoutBlocks, layoutEdited);
    }
    string layoutNewText = layoutText(layoutApplied.Item1);
    if (layoutSupported(layoutNewText) == null) throw new Ice.BLException(layoutUnsupported);
    // App tiles of tabs added to the page (apps): assigned to the person, each replacing an assignment of the same tile.
    var layoutGivenApps = layoutAppsOf(payload["apps"]);
    if (layoutGivenApps.Count > 0) {
        var layoutKeyOf = (Func<JToken, string>)(layoutOne => ((string)layoutOne["app"] + "/" + (string)layoutOne["tile"]).ToLowerInvariant());
        var layoutNewKeys = new HashSet<string>(layoutGivenApps.Select(layoutKeyOf));
        if (layoutNewKeys.Count != layoutGivenApps.Count) throw new Ice.BLException("An app tile can be given to a person once.");
        layoutAssignAfter = new JArray(layoutAssignedOf(layoutUserId).Where(layoutOne => !layoutNewKeys.Contains(layoutKeyOf(layoutOne))).Concat(layoutGivenApps));
        layoutApplied.Item2["apps"] = layoutGivenApps.Count;
    }
    if (layoutStoredOne != null && layoutNewText == layoutStoredOne.ShellHomePage && layoutAssignAfter == null) {
        result = new JObject { ["revision"] = layoutExpected, ["unchanged"] = true };
    } else {
        // A short receipt: the editor reads the page again (homelayout.read), so a large page is never sent twice.
        result = layoutChange(layoutUserId, layoutStoredOne == null ? "create" : "edit", layoutExpected, layoutNewText, null, null, layoutApplied.Item2);
    }
} else if (operation == "homelayout.restore") {
    // Puts the page back as it was before one change. The restore is itself a change with its own backup.
    string layoutUserId = layoutUserOf(payload["user"]);
    string layoutEntryId = (string)payload["entry"] ?? "";
    // Entry IDs are what layoutChange makes: the UTC time to the millisecond, a dash and eight hex digits.
    var layoutRecordBytes = System.Text.RegularExpressions.Regex.IsMatch(layoutEntryId, "^[0-9]{17}-[0-9a-f]{8}\\z")
        ? storeRead(layoutEntryName(layoutUserId, layoutEntryId)) : null;
    if (layoutRecordBytes == null) throw new Ice.BLException("That change is not in " + layoutUserId + "'s Home page history here.");
    var layoutRecord = layoutRecordOf(layoutRecordBytes);
    if (!String.Equals((string)layoutRecord["user"], layoutUserId, StringComparison.OrdinalIgnoreCase) || (string)layoutRecord["entry"]["id"] != layoutEntryId)
        throw new Ice.BLException("The backup of that change belongs to another change.");
    string layoutRecordAction = (string)layoutRecord["entry"]["action"] ?? "";
    if (layoutRecord["entry"]["final"]?.Type == JTokenType.Boolean && (bool)layoutRecord["entry"]["final"])
        throw new Ice.BLException(layoutRecordAction == "unpublish" ? "Kinetic keeps no copy of an unpublished layout, so it cannot be put back. Publish the page again instead."
            : "That change cannot be put back.");
    string layoutRecordStatus = (string)layoutRecord["entry"]["status"] ?? "";
    if (layoutRecordAction == "layout-code") {
        // A security code change goes back to the code the layout had; that is itself a change that can be put back. Only on
        // the very layout it changed (its row), and only while the code is still the one it set: a later change goes first.
        if (layoutRecordStatus != "done" && layoutRecordStatus != "partial") throw new Ice.BLException("That change did not finish, so there is nothing to put back.");
        var layoutDetail = (JObject)layoutRecord["entry"]["detail"];
        string layoutCodedName = (string)layoutDetail["layout"] ?? "";
        var layoutCoded = layoutPublishedNow(layoutCodedName);
        if (layoutCoded == null) throw new Ice.BLException("The layout " + layoutCodedName + " is no longer published. Nothing was changed.");
        if (String.IsNullOrEmpty((string)layoutDetail["row"]) || layoutRowIdOf(layoutCoded) != (string)layoutDetail["row"])
            throw new Ice.BLException("The layout published as " + layoutCodedName + " now is not the one that change was made to. Nothing was changed.");
        string layoutOldCode = (string)layoutDetail["from"] ?? "";
        if ((layoutCoded.SecCode ?? "") == layoutOldCode) throw new Ice.BLException("The layout already has the security code " + layoutOldCode + ".");
        if ((layoutCoded.SecCode ?? "") != ((string)layoutDetail["code"] ?? ""))
            throw new Ice.BLException("The security code of " + layoutCodedName + " was changed again since, to " + (layoutCoded.SecCode ?? "none") + ". Put back that later change first. Nothing was changed.");
        result = layoutCodeChange(layoutCoded.LayoutID, layoutRowIdOf(layoutCoded), layoutCoded.SecCode ?? "", layoutOldCode, "layout-code");
        result["entry"]["detail"]["restored"] = layoutEntryId;
    } else if (layoutRecordAction == "publish") {
        // Takes the layout back off, if the layout published under that name is still the one this publish made (its row),
        // and removes the app tile assignments this publish added that are still exactly as it added them. Every other
        // assignment stays: one added, changed or removed since is left as it is now, and the answer counts them. Kinetic
        // keeps no copy of a layout taken off, so this put back is itself final.
        if (layoutRecordStatus != "done" && layoutRecordStatus != "partial") throw new Ice.BLException("That change did not finish, so there is nothing to put back.");
        var layoutDetail = (JObject)layoutRecord["entry"]["detail"];
        string layoutGone = (string)layoutDetail["layout"] ?? "";
        string layoutGoneRow = (string)layoutDetail["row"] ?? "";
        var layoutUp = layoutPublishedNow(layoutGone);
        if (layoutUp != null && (layoutGoneRow.Length == 0 || layoutRowIdOf(layoutUp) != layoutGoneRow))
            throw new Ice.BLException("The layout published as " + layoutGone + " now is not the one that change published. Nothing was changed.");
        var layoutAdded = (layoutRecord["added"] as JArray ?? new JArray()).OfType<JObject>().ToList();
        var layoutKept = (registry["homeTiles"]?["assignments"] as JArray ?? new JArray()).OfType<JObject>().Select(layoutOne => (JObject)layoutOne.DeepClone()).ToList();
        int layoutRemoved = 0;
        foreach (var layoutOne in layoutAdded) {
            int layoutAt = layoutKept.FindIndex(layoutNow => JToken.DeepEquals(layoutNow, layoutOne));
            if (layoutAt >= 0) { layoutKept.RemoveAt(layoutAt); layoutRemoved++; }
        }
        var layoutReason = storeWritable();
        if (layoutReason != null) throw storeFailure(layoutReason);
        string layoutBackId = DateTime.UtcNow.ToString("yyyyMMddHHmmssfff") + "-" + Guid.NewGuid().ToString("N").Substring(0, 8);
        var layoutBackEntry = new JObject { ["id"] = layoutBackId, ["at"] = DateTime.UtcNow.ToString("o"), ["by"] = Session.UserID, ["company"] = company,
            ["action"] = "restore", ["status"] = "started", ["final"] = true, ["detail"] = new JObject { ["restored"] = layoutEntryId, ["layout"] = layoutGone,
                ["unpublished"] = layoutUp != null, ["removed"] = layoutRemoved, ["kept"] = layoutAdded.Count - layoutRemoved } };
        var layoutBackRecord = new JObject { ["schema"] = 2, ["user"] = Session.UserID, ["entry"] = layoutBackEntry,
            ["assignments"] = (registry["homeTiles"]?["assignments"] as JArray ?? new JArray()).DeepClone() };
        mayHaveCommitted = true;
        layoutRecordSave(layoutBackRecord);
        if (layoutUp != null) this.CallService<Ice.Contracts.ShellLayoutSvcContract>(layoutSvc => layoutSvc.UnpublishLayout(homePageType: layoutPageType, subType: layoutSubType, publishedLayoutId: layoutGone));
        if (layoutRemoved > 0) layoutAssignAll(new JArray(layoutKept));
        layoutBackEntry["status"] = "done"; layoutBackEntry["doneAt"] = DateTime.UtcNow.ToString("o");
        layoutRecordSave(layoutBackRecord);
        result = new JObject { ["entry"] = layoutBackEntry.DeepClone() };
    } else {
    if (layoutRecordStatus == "failed") throw new Ice.BLException("That change did not reach the page, so there is nothing to put back.");
    // A change that stopped part way returns only the parts that reached the stores (layoutChange, "landed").
    var layoutLanded = layoutRecordStatus == "partial" ? layoutRecord["entry"]?["landed"] as JObject : null;
    bool layoutLandedRow = layoutLanded == null || (bool?)layoutLanded["row"] == true;
    layoutRowSkip = !layoutLandedRow;
    var layoutBackupRow = layoutRecord["row"] as JObject;
    var layoutNow = layoutStoredRow(layoutUserId);
    // A row that follows a published layout (no page) can be the backup or the row now since layouts are assigned here
    // (homelayout.assign). Such a change is put back whole: the row as it was, with the fields that name its layout, its
    // page (if any) byte for byte, as Kinetic stored it. Any other change is put back as before: only the page, and only
    // in a proved format, the backup because it is written back and the page now because the restore keeps it as the next
    // backup; a page that could not be put back again must not be replaced.
    bool layoutBackupPointer = layoutPointerRow(layoutBackupRow);
    bool layoutWhole = layoutBackupPointer || layoutPointer(layoutNow) || ((string)layoutRecord["entry"]?["action"] ?? "").StartsWith("assign", StringComparison.Ordinal);
    if (layoutBackupPointer && String.IsNullOrEmpty((string)layoutBackupRow["BaseLayoutID"])) throw new Ice.BLException("That backup names no published layout, so it cannot be put back.");
    if (layoutWhole && layoutBackupRow != null) layoutShape = (JObject)layoutBackupRow.DeepClone();
    if (!layoutWhole && layoutNow != null && layoutSupported(layoutNow.ShellHomePage) == null) throw new Ice.BLException(layoutUnsupported);
    string layoutOld = layoutBackupRow == null || layoutBackupPointer ? null : (string)layoutBackupRow["ShellHomePage"];
    if (!layoutWhole && layoutOld != null && layoutSupported(layoutOld) == null) throw new Ice.BLException(layoutUnsupported);
    // A change to the user's own page that kept their app tiles (a save of their own page, or a put-back of one) puts those
    // back too, and the restore keeps the app tiles it replaces, so it can be put back in turn. Only the user's own app
    // tiles: another person's are never changed here. layoutChange saves the restore's record, with both ways back, before
    // it writes the app tiles and then the row.
    if (layoutRecord.Property("tiles") != null && (layoutLanded == null || (bool?)layoutLanded["tiles"] == true)
        && String.Equals(layoutUserId, Session.UserID, StringComparison.OrdinalIgnoreCase)) {
        layoutTilesKeep = layoutTilesRead();
        if (layoutTilesKeep == null) throw new Ice.BLException("Home Tiles is not installed here, so the app tiles of that change cannot be put back. Nothing was changed.");
        layoutTilesBack = layoutRecord["tiles"];
    }
    // The app tiles that change assigned to the person go back too (layoutAssignAfter); the restore keeps those it replaces.
    if (layoutRecord["assigned"] is JArray && (layoutLanded == null || (bool?)layoutLanded["assigned"] == true)) layoutAssignAfter = (JArray)layoutRecord["assigned"].DeepClone();
    result = layoutChange(layoutUserId, "restore", (string)payload["revision"] ?? "", layoutOld, null, layoutBackupRow,
        new JObject { ["restored"] = layoutEntryId });
    }
} else if (operation == "homelayout.copy") {
    // The target gets the source's page as stored; a source with no page of its own leaves the target with none.
    string layoutFrom = layoutUserOf(payload["from"]), layoutTo = layoutUserOf(payload["to"]);
    if (String.Equals(layoutFrom, layoutTo, StringComparison.OrdinalIgnoreCase)) throw new Ice.BLException("Choose two different users.");
    var layoutSource = layoutStoredRow(layoutFrom);
    if ((string)payload["fromRevision"] != layoutRevision(layoutSource))
        throw new Ice.BLException(layoutFrom + "'s Home page changed after it was opened here. Open it again to see the change.");
    if (layoutPointer(layoutSource)) throw layoutPublished(layoutFrom);
    if (layoutPointer(layoutStoredRow(layoutTo))) throw layoutPublished(layoutTo);
    string layoutCopied = layoutSource?.ShellHomePage;
    if (layoutSource != null && layoutSupported(layoutCopied) == null) throw new Ice.BLException(layoutUnsupported);
    var layoutTarget = layoutStoredRow(layoutTo);
    if (layoutTarget != null && layoutSupported(layoutTarget.ShellHomePage) == null) throw new Ice.BLException(layoutUnsupported);
    result = layoutChange(layoutTo, "copy", (string)payload["revision"] ?? "", layoutCopied, layoutSource, null,
        new JObject { ["from"] = layoutFrom, ["fromRevision"] = layoutRevision(layoutSource) });
} else if (operation == "homelayout.own") {
    // A security manager's save of their own page, made by Kinetic (UpdateHomePageForUser) from Home Tiles or Edit Home,
    // goes into the same history, so it is listed and can be put back. "begin", before Kinetic saves, keeps the backup in
    // a "started" entry; "done" marks it done once Kinetic saved. A save that failed or whose answer was lost keeps its
    // "started" entry and backup, as homelayout.write does: the request may still have reached the page, so the entry is
    // shown as one that may not have finished. The save guard leaves these entries out: a user's own change never makes
    // their own save stale, as Kinetic allows it.
    string layoutStep = (string)payload["step"] ?? "";
    string layoutMe = Session.UserID;
    if (layoutStep == "begin") {
        var layoutReason = storeWritable();
        if (layoutReason != null) throw storeFailure(layoutReason);
        var layoutBefore = layoutStoredRow(layoutMe);
        string layoutEntryId = DateTime.UtcNow.ToString("yyyyMMddHHmmssfff") + "-" + Guid.NewGuid().ToString("N").Substring(0, 8);
        var layoutEntry = new JObject { ["id"] = layoutEntryId, ["at"] = DateTime.UtcNow.ToString("o"), ["by"] = layoutMe, ["company"] = company,
            ["action"] = "own", ["status"] = "started", ["before"] = layoutRevision(layoutBefore), ["beforeVersion"] = layoutVersionOf(layoutBefore),
            ["beforeContent"] = layoutPageDigest(layoutBefore), ["detail"] = new JObject() };
        var layoutOwnRecord = new JObject { ["schema"] = 2, ["user"] = layoutMe, ["entry"] = layoutEntry, ["row"] = layoutRowCopy(layoutBefore) };
        // The user's app tiles too: the save may change them (Home Tiles stores them itself, tiles.user.put).
        var layoutTilesBefore = layoutTilesRead();
        if (layoutTilesBefore != null) { layoutEntry["beforeTiles"] = layoutTilesDigest(layoutTilesBefore); layoutOwnRecord["tiles"] = layoutTilesValue(layoutTilesBefore); }
        mayHaveCommitted = true;
        layoutRecordSave(layoutOwnRecord);
        result = new JObject { ["entry"] = layoutEntryId };
    } else if (layoutStep == "done") {
        string layoutEntryId = (string)payload["entry"] ?? "";
        var layoutRecordBytes = System.Text.RegularExpressions.Regex.IsMatch(layoutEntryId, "^[0-9]{17}-[0-9a-f]{8}\\z")
            ? storeRead(layoutEntryName(layoutMe, layoutEntryId)) : null;
        if (layoutRecordBytes == null) throw new Ice.BLException("That save is not in your Home page history here.");
        var layoutRecord = layoutRecordOf(layoutRecordBytes);
        var layoutEntry = (JObject)layoutRecord["entry"];
        if (!String.Equals((string)layoutRecord["user"], layoutMe, StringComparison.OrdinalIgnoreCase) || (string)layoutEntry["id"] != layoutEntryId
            || (string)layoutEntry["action"] != "own" || (string)layoutEntry["status"] != "started")
            throw new Ice.BLException("That save is not an open save of your own Home page.");
        var layoutNow = layoutStoredRow(layoutMe);
        mayHaveCommitted = true;
        layoutEntry["status"] = "done"; layoutEntry["after"] = layoutRevision(layoutNow); layoutEntry["afterVersion"] = layoutVersionOf(layoutNow);
        layoutEntry["doneAt"] = DateTime.UtcNow.ToString("o");
        // What the save changed: the tabs and tiles (HomeTileGroup, HomeTile rows by key, Inlay's own rows left out) added,
        // changed and removed, from the stored page before (the backup) and after. Both pages are read into rows the same
        // way and their values compared as homelayout.write compares them (WebProperties as JSON), numbers as numbers. A page that does not parse, or a layout published to the user, gives no counts;
        // the entry is recorded either way. The counts are only a description: nothing in working them out may stop the
        // entry being marked done, so any failure there leaves the entry without them.
        try {
            // No row before (null): every tab and tile is new. Anything else that is not a row cannot be compared.
            var layoutWasToken = layoutRecord["row"];
            if (layoutWasToken != null && layoutWasToken.Type != JTokenType.Null && layoutWasToken.Type != JTokenType.Object)
                throw new InvalidOperationException("The backup row is not a row.");
            var layoutWasRow = layoutWasToken as JObject;
            string layoutWasText = layoutWasRow == null ? null : (string)layoutWasRow["ShellHomePage"];
            var layoutWasBlocks = layoutWasRow == null ? new JArray() : layoutWasText == null ? null : layoutParse(layoutWasText);
            var layoutNowBlocks = layoutNow?.ShellHomePage == null ? null : layoutParse(layoutNow.ShellHomePage);
            if (layoutWasBlocks != null && layoutNowBlocks != null) {
                var layoutWasPage = layoutPage(layoutWasBlocks);
                var layoutNowPage = layoutPage(layoutNowBlocks);
                int layoutAdded = 0, layoutAltered = 0, layoutRemoved = 0, layoutWasTotal = 0, layoutNowTotal = 0;
                foreach (string layoutTable in new[] { "HomeTileGroup", "HomeTile" }) {
                    string layoutKey = layoutKeyColumn(layoutTable);
                    // A row without a whole-number key cannot be matched, so the page gives no counts (the throw is caught below).
                    Func<JObject, Dictionary<long, JObject>> layoutKeyed = layoutRows => {
                        var layoutAll = ((JArray)layoutRows[layoutTable]).OfType<JObject>().ToList();
                        if (layoutAll.Any(layoutOne => layoutOne[layoutKey] == null || layoutOne[layoutKey].Type != JTokenType.Integer))
                            throw new InvalidOperationException("A " + layoutTable + " row has no whole-number " + layoutKey + ".");
                        return layoutAll.Where(layoutOne => (long)layoutOne[layoutKey] > layoutInlayFirst).ToDictionary(layoutOne => (long)layoutOne[layoutKey]);
                    };
                    // Numbers are compared as numbers (1.0 and 1.00 are the same); other values as homelayout.write compares them.
                    Func<string, JToken, JToken, bool> layoutSameValue = (layoutName, layoutA, layoutB) =>
                        layoutA != null && layoutB != null && (layoutA.Type == JTokenType.Integer || layoutA.Type == JTokenType.Float) && (layoutB.Type == JTokenType.Integer || layoutB.Type == JTokenType.Float)
                            ? (decimal)layoutA == (decimal)layoutB
                            : layoutSame(layoutName, layoutValueText(layoutA), layoutValueText(layoutB));
                    var layoutWasRows = layoutKeyed(layoutWasPage);
                    var layoutNowRows = layoutKeyed(layoutNowPage);
                    foreach (var layoutPair in layoutNowRows) {
                        JObject layoutOld;
                        if (!layoutWasRows.TryGetValue(layoutPair.Key, out layoutOld)) { layoutAdded++; continue; }
                        if (layoutColumns[layoutTable].Any(layoutName => layoutName != "SysRowID" && layoutName != "RowMod" && layoutName != layoutKey
                            && !layoutSameValue(layoutName, layoutOld[layoutName], layoutPair.Value[layoutName]))) layoutAltered++;
                    }
                    layoutRemoved += layoutWasRows.Keys.Count(layoutId => !layoutNowRows.ContainsKey(layoutId));
                    layoutWasTotal += layoutWasRows.Count; layoutNowTotal += layoutNowRows.Count;
                }
                layoutEntry["detail"] = new JObject { ["added"] = layoutAdded, ["changed"] = layoutAltered, ["removed"] = layoutRemoved };
                // The editor's own counts (counts: added, changed, removed), when it sends them: what the person did, where
                // the stored pages differ in more rows (Kinetic places every tile below a moved one again). They are shown
                // in History and used for nothing else, so they are only checked to be whole numbers that fit the stored
                // pages: added and changed together no more than the tabs and tiles after, removed and changed together no
                // more than before. Counts that do not fit are not shown, and the stored pages' own counts stay.
                var layoutSaid = payload["counts"] as JObject;
                if (layoutSaid != null) {
                    Func<string, long, long> layoutCount = (layoutCountName, layoutCountMost) => {
                        var layoutCountValue = layoutSaid[layoutCountName];
                        if (layoutCountValue == null || layoutCountValue.Type != JTokenType.Integer) return -1;
                        long layoutCountWhole;
                        try { layoutCountWhole = (long)layoutCountValue; } catch (OverflowException) { return -1; }
                        return layoutCountWhole >= 0 && layoutCountWhole <= layoutCountMost ? layoutCountWhole : -1;
                    };
                    long layoutSaidAdded = layoutCount("added", layoutNowTotal), layoutSaidRemoved = layoutCount("removed", layoutWasTotal),
                        layoutSaidChanged = layoutCount("changed", Math.Min(layoutWasTotal, layoutNowTotal));
                    // Together too: a row changed is on both pages, a row added only after, a row removed only before.
                    if (layoutSaidAdded >= 0 && layoutSaidRemoved >= 0 && layoutSaidChanged >= 0
                        && layoutSaidAdded + layoutSaidChanged <= layoutNowTotal && layoutSaidRemoved + layoutSaidChanged <= layoutWasTotal)
                        layoutEntry["detail"] = new JObject { ["added"] = layoutSaidAdded, ["changed"] = layoutSaidChanged, ["removed"] = layoutSaidRemoved,
                            ["stored"] = new JObject { ["added"] = layoutAdded, ["changed"] = layoutAltered, ["removed"] = layoutRemoved } };
                }
            }
        } catch (Exception) { layoutEntry["detail"] = new JObject(); }
        layoutRecordSave(layoutRecord);
        result = new JObject { ["entry"] = layoutEntry.DeepClone() };
    } else throw new Ice.BLException("Unknown step of a Home page save.");
} else if (operation == "homelayout.audit") {
    // Changes made from this company, newest first: every user's, or one user's ("user"), a page at a time.
    // "size" is how many a page holds. Its default of 100 is what one screen of the list shows; any whole number from 1
    // up is accepted, and "before" (the previous page's "next") continues the list, so every change can be reached.
    string layoutAuditUser = payload["user"] == null || payload["user"].Type == JTokenType.Null ? null : layoutUserOf(payload["user"]);
    int layoutSize = payload["size"]?.Type == JTokenType.Integer && (long)payload["size"] >= 1 && (long)payload["size"] <= int.MaxValue ? (int)(long)payload["size"] : 100;
    result = layoutEntries(layoutAuditUser, (string)payload["before"], layoutSize);
} else if (operation == "homelayout.assigncheck") {
    // What homelayout.assign would do, before it is done, so the editor can show it: for each person, their page as it is
    // now (own page, published layout followed, base layout) with the revision to send back to homelayout.assign, and
    // whether the layout's security code lets them pick it (may: true, false, or null where this Kinetic version cannot
    // check, see layoutCodeLets). Nothing is written. people: [user IDs]; action, tenant and layout as homelayout.assign.
    string layoutAction = (string)payload["action"] ?? "";
    if (layoutAction != "assign" && layoutAction != "copy" && layoutAction != "reset") throw new Ice.BLException("Choose assign, copy or reset.");
    var layoutPeople = ((payload["people"] as JArray) ?? new JArray()).Select(layoutUserOf).ToList();
    if (layoutPeople.Count == 0) throw new Ice.BLException("Choose at least one person.");
    if (layoutPeople.Select(layoutOne => layoutOne.ToUpperInvariant()).Distinct().Count() != layoutPeople.Count) throw new Ice.BLException("A person is listed twice.");
    var layoutRowChecked = layoutAction == "reset" ? null : layoutOffered((string)payload["tenant"] ?? "", (string)payload["layout"] ?? "");
    var layoutChecked = new JArray();
    foreach (string layoutOne in layoutPeople) {
        var layoutNow = layoutRead(layoutOne);
        var layoutEntryNow = new JObject { ["user"] = layoutOne, ["revision"] = layoutNow["revision"], ["own"] = layoutNow["own"],
            ["supported"] = layoutNow["supported"], ["published"] = layoutNow["published"], ["modified"] = layoutNow["modified"] };
        if (layoutRowChecked != null) { bool? layoutMayNow = layoutCodeLets(layoutRowChecked.SecCode, layoutOne); layoutEntryNow["may"] = layoutMayNow.HasValue ? (JToken)layoutMayNow.Value : JValue.CreateNull(); }
        layoutChecked.Add(layoutEntryNow);
    }
    // The layout as reviewed: its row (sent back to homelayout.assign, which refuses another layout published under the
    // name since) and its page, so the review shows the very layout it checked.
    JObject layoutReviewed = null;
    if (layoutRowChecked != null) {
        var layoutReviewedBlocks = layoutSupported(layoutRowChecked.ShellHomePage);
        layoutReviewed = new JObject { ["tenant"] = layoutRowChecked.TenantID ?? "", ["layout"] = layoutRowChecked.LayoutID, ["description"] = layoutRowChecked.LayoutDescription ?? "",
            ["code"] = layoutRowChecked.SecCode ?? "", ["row"] = layoutRowIdOf(layoutRowChecked), ["supported"] = layoutReviewedBlocks != null };
        if (layoutReviewedBlocks != null) layoutReviewed["page"] = layoutPage(layoutReviewedBlocks);
    }
    result = new JObject { ["people"] = layoutChecked, ["layout"] = layoutReviewed };
} else if (operation == "homelayout.assign") {
    // Gives people a published layout (action "assign"), a private copy of one ("copy"), or the default layout again
    // ("reset"). The Kinetic methods for these (SelectPublishedLayoutForUser, SaveShellLayoutAsPersonal,
    // ResetToDefaultLayout) act only on the signed-in user, so each person's row is written here with exactly what those
    // methods write, as read on 2025.2:
    //   assign: a row with no page, BaseLayoutID the layout (BaseTenantID its tenant, BaseHomePageType and BaseSubType its
    //           type), LayoutDescription "Default", LastSelectedLayout false. Home then shows the layout, read-only, and
    //           the person can make their own copy or pick another layout as before.
    //   copy:   the layout's page byte for byte, with every Base field null.
    //   reset:  no row.
    // Each person is one change with its own backup and History entry, so each can be put back. A person the layout's
    // security code does not allow is refused before anything is written for anyone: Kinetic offers a layout only to the
    // people its code allows. people: [{ user, revision }], the revision each person's page was read at.
    string layoutAction = (string)payload["action"] ?? "";
    if (layoutAction != "assign" && layoutAction != "copy" && layoutAction != "reset") throw new Ice.BLException("Choose assign, copy or reset.");
    var layoutPeople = ((payload["people"] as JArray) ?? new JArray()).OfType<JObject>()
        .Select(layoutOne => Tuple.Create(layoutUserOf(layoutOne["user"]), (string)layoutOne["revision"] ?? "")).ToList();
    if (layoutPeople.Count == 0) throw new Ice.BLException("Choose at least one person.");
    if (layoutPeople.Select(layoutOne => layoutOne.Item1.ToUpperInvariant()).Distinct().Count() != layoutPeople.Count) throw new Ice.BLException("A person is listed twice.");
    Ice.Tablesets.ShellLayoutRow layoutPublishedRow = null;
    if (layoutAction != "reset") {
        string layoutWanted = (string)payload["layout"] ?? "";
        layoutPublishedRow = layoutOffered((string)payload["tenant"] ?? "", layoutWanted);
        // The layout reviewed (row, from homelayout.assigncheck): one published again under the name is another layout.
        if (payload["row"] != null && (string)payload["row"] != layoutRowIdOf(layoutPublishedRow))
            throw new Ice.BLException("The layout " + layoutWanted + " was published again after the review. Nothing was changed. Review again to see it.");
        foreach (var layoutOne in layoutPeople) {
            bool? layoutMayUse = layoutCodeLets(layoutPublishedRow.SecCode, layoutOne.Item1);
            if (layoutMayUse == null) throw new Ice.BLException("This Kinetic version cannot check whether " + layoutOne.Item1 + " may use the layout " + layoutWanted
                + " (security code " + layoutPublishedRow.SecCode + "), so it is given here only when its code lets everyone in. Nothing was changed.");
            if (layoutMayUse != true) throw new Ice.BLException(layoutOne.Item1 + " may not use the layout " + layoutWanted + ": its security code " + layoutPublishedRow.SecCode
                + " does not allow them. Nothing was changed.");
        }
    }
    foreach (var layoutOne in layoutPeople) {
        var layoutRowNow = layoutStoredRow(layoutOne.Item1);
        if (layoutRevision(layoutRowNow) != layoutOne.Item2)
            throw new Ice.BLException(layoutOne.Item1 + "'s Home page changed after it was opened here. Open it again to see the change.");
    }
    var layoutDone = new JArray();
    foreach (var layoutOne in layoutPeople) {
        layoutShape = layoutAction == "reset" ? null : layoutAction == "assign"
            ? new JObject { ["LayoutDescription"] = "Default", ["LastSelectedLayout"] = false, ["BaseTenantID"] = layoutPublishedRow.TenantID ?? "",
                ["BaseLayoutID"] = layoutPublishedRow.LayoutID, ["BaseHomePageType"] = layoutPublishedRow.HomePageType, ["BaseSubType"] = layoutPublishedRow.SubType }
            : new JObject { ["LayoutDescription"] = "Default", ["LastSelectedLayout"] = false, ["BaseTenantID"] = null, ["BaseLayoutID"] = null,
                ["BaseHomePageType"] = null, ["BaseSubType"] = null };
        // One person's change failing leaves the people before it changed (each with its own way back) and stops there. The
        // message says what happened to each: changed, the one it stopped at as read back (layoutChange), and not tried.
        JObject layoutReceipt;
        try {
            layoutReceipt = layoutChange(layoutOne.Item1, layoutAction == "assign" ? "assign" : "assign-" + layoutAction, layoutOne.Item2, layoutAction == "copy" ? layoutPublishedRow.ShellHomePage : null, null, null,
                new JObject { ["layout"] = layoutPublishedRow?.LayoutID, ["description"] = layoutPublishedRow?.LayoutDescription });
        } catch (Exception layoutFailed) {
            var layoutRest = layoutPeople.Skip(layoutPeople.IndexOf(layoutOne) + 1).Select(layoutLater => layoutLater.Item1).ToList();
            if (layoutDone.Count == 0 && layoutRest.Count == 0 && layoutLastOutcome == "failed") throw;
            string layoutHow = layoutLastOutcome == "failed" ? layoutOne.Item1 + " was not changed."
                : layoutLastOutcome == "partial" ? layoutOne.Item1 + " was changed in part: open their page to see it; Put back in their History returns what was changed."
                : layoutLastOutcome == "stored" ? layoutOne.Item1 + " was changed, but the History entry of the change could not be completed: open their page to see it."
                : "Whether " + layoutOne.Item1 + " was changed could not be read: open their page to see.";
            throw new Ice.BLException((layoutDone.Count > 0 ? "Changed: " + String.Join(", ", layoutDone.Select(layoutKept => (string)layoutKept["user"])) + ". " : "")
                + "Stopped at " + layoutOne.Item1 + ": " + layoutFailed.Message + " " + layoutHow
                + (layoutRest.Count > 0 ? " Not changed: " + String.Join(", ", layoutRest) + "." : ""));
        }
        layoutReceipt["user"] = layoutOne.Item1;
        layoutDone.Add(layoutReceipt);
    }
    layoutShape = null;
    result = new JObject { ["done"] = layoutDone };
} else if (operation == "homelayout.layouts") {
    // The layouts Kinetic offers people to pick (published, and the Kinetic system layouts), for the Arranging menu.
    Ice.Tablesets.ShellLayoutListTableset layoutList = null;
    this.CallService<Ice.Contracts.ShellLayoutSvcContract>(layoutSvc => layoutList = layoutSvc.GetPublishedShellLayouts(homePageType: layoutPageType, subType: layoutSubType, includeSystemLayouts: true));
    result = new JObject { ["layouts"] = new JArray(layoutList.ShellLayoutList.OrderBy(layoutListed => layoutListed.LayoutDescription ?? layoutListed.LayoutID, StringComparer.OrdinalIgnoreCase)
        .Select(layoutListed => new JObject { ["tenant"] = layoutListed.TenantID ?? "", ["layout"] = layoutListed.LayoutID, ["description"] = layoutListed.LayoutDescription ?? "",
            ["code"] = layoutListed.SecCode ?? "", ["system"] = layoutListed.SystemFlag, ["author"] = layoutListed.AuthorID ?? "" })) };
} else if (operation == "homelayout.layout") {
    // One offered layout's page, in the form homelayout.read gives a person's, and who its security code allows.
    var layoutOne = layoutOffered((string)payload["tenant"] ?? "", (string)payload["layout"] ?? "");
    var layoutBlocks = layoutSupported(layoutOne.ShellHomePage);
    result = new JObject { ["tenant"] = layoutOne.TenantID ?? "", ["layout"] = layoutOne.LayoutID, ["description"] = layoutOne.LayoutDescription ?? "",
        ["code"] = layoutOne.SecCode ?? "", ["row"] = layoutRowIdOf(layoutOne), ["supported"] = layoutBlocks != null, ["allowed"] = layoutAllowed(layoutOne.SecCode ?? "") };
    if (layoutBlocks != null) result["page"] = layoutPage(layoutBlocks); else result["message"] = layoutUnsupported;
} else if (operation == "homelayout.allowed") {
    result = layoutAllowed((string)payload["code"] ?? "");
} else if (operation == "homelayout.publish") {
    // Publishes the signed-in security manager's own Home page under a security code (ShellLayoutSvc.PublishLayout, which
    // publishes only the caller's page), and gives the page's app tiles to the security groups and people the code allows.
    // One change in their History: its record keeps the new layout's
    // row and the assignments it added, so Put back takes off that layout only and removes only those assignments.
    string layoutWanted = ((string)payload["layout"] ?? "").Trim(), layoutCode = ((string)payload["code"] ?? "").Trim();
    if (layoutWanted.Length == 0) throw new Ice.BLException("Name the layout.");
    if (String.Equals(layoutWanted, layoutPageId, StringComparison.OrdinalIgnoreCase)) throw new Ice.BLException("Choose a name other than " + layoutPageId + ": that is the name of everyone's own page.");
    bool layoutTaken = false;
    this.CallService<Ice.Contracts.ShellLayoutSvcContract>(layoutSvc => layoutTaken = layoutSvc.GetPublishedShellLayouts(homePageType: layoutPageType, subType: layoutSubType, includeSystemLayouts: true)
        .ShellLayoutList.Any(layoutListed => String.Equals(layoutListed.LayoutID, layoutWanted, StringComparison.OrdinalIgnoreCase)));
    if (layoutTaken) throw new Ice.BLException("A layout named " + layoutWanted + " is already published. A published layout is not changed in place: choose another name, or unpublish it first.");
    var layoutWho = layoutAllowed(layoutCode);
    // Who gets the app tiles must be who the manager reviewed (who: the key homelayout.allowed answered for the review).
    if (payload["who"] != null && (string)payload["who"] != (string)layoutWho["key"])
        throw new Ice.BLException("Who the security code " + layoutCode + " lets in changed after the review. Nothing was published. Review again to see who it lets in now.");
    // The page must be the one the manager reviewed: their own page as read (revision) and their app tiles (tiles).
    var layoutMine = layoutStoredRow(Session.UserID);
    if (layoutMine == null || layoutPointer(layoutMine)) throw new Ice.BLException("Save a Home page of your own first: only your own page can be published.");
    if (layoutRevision(layoutMine) != ((string)payload["revision"] ?? "")) throw new Ice.BLException("Your Home page changed after it was opened here. Open it again to see the change.");
    var layoutTilesNow = layoutTilesRead();
    if (layoutTilesNow == null) throw new Ice.BLException("Home Tiles is not installed here.");
    if (layoutTilesDigest(layoutTilesNow) != ((string)payload["tiles"] ?? "")) throw new Ice.BLException("Your app tiles changed after the page was opened here. Open it again to see the change.");
    // The app tiles the manager's page shows (apps): the ones the publish step counted, as Home draws them (their own and
    // those their groups give them), so what is given is what was reviewed. Checked as a person's app tiles are.
    var layoutMyTiles = layoutAppsOf(payload["apps"]).OfType<JObject>().ToList();
    var layoutBefore = (registry["homeTiles"]?["assignments"] as JArray ?? new JArray()).OfType<JObject>().Select(layoutKept => (JObject)layoutKept.DeepClone()).ToList();
    var layoutGiven = new JArray();
    Func<JObject, string> layoutKeyOf = layoutPlaced => ((string)layoutPlaced["app"] + "/" + (string)layoutPlaced["tile"]).ToLowerInvariant();
    // A code that lets everyone in names no one to give the app tiles to: they are given to a group under Arranging.
    if ((bool)layoutWho["everyone"]) layoutMyTiles.Clear();
    foreach (string layoutGroup in (JArray)layoutWho["groups"])
        foreach (var layoutTile in layoutMyTiles) {
            if (layoutBefore.Concat(layoutGiven.OfType<JObject>()).Any(layoutKept => String.Equals((string)layoutKept["group"], layoutGroup, StringComparison.OrdinalIgnoreCase) && layoutKept["user"] == null && layoutKeyOf(layoutKept) == layoutKeyOf(layoutTile))) continue;
            // A group's app tiles are placed on the first tab, below the Kinetic tiles (server/home-tiles.cs).
            var layoutEntry = new JObject { ["app"] = layoutTile["app"], ["tile"] = layoutTile["tile"], ["x"] = layoutTile["x"], ["y"] = 0, ["w"] = layoutTile["w"], ["h"] = layoutTile["h"], ["group"] = layoutGroup, ["mode"] = "default" };
            if (layoutTile["refresh"] != null) layoutEntry["refresh"] = layoutTile["refresh"].DeepClone();
            layoutGiven.Add(layoutEntry);
        }
    foreach (string layoutPerson in (JArray)layoutWho["users"])
        foreach (var layoutTile in layoutMyTiles) {
            if (layoutBefore.Concat(layoutGiven.OfType<JObject>()).Any(layoutKept => String.Equals((string)layoutKept["user"], layoutPerson, StringComparison.OrdinalIgnoreCase) && layoutKeyOf(layoutKept) == layoutKeyOf(layoutTile))) continue;
            // A person's tile keeps its tab; one on the first tab is placed from the top of it, as on the manager's page.
            var layoutEntry = new JObject { ["app"] = layoutTile["app"], ["tile"] = layoutTile["tile"], ["x"] = layoutTile["x"], ["y"] = layoutTile["y"], ["w"] = layoutTile["w"], ["h"] = layoutTile["h"], ["user"] = layoutPerson, ["mode"] = "default" };
            if (layoutTile["tab"]?.Type == JTokenType.Integer) layoutEntry["tab"] = layoutTile["tab"];
            else { layoutEntry["onTab"] = layoutTile["onTab"]?.Type == JTokenType.Integer ? layoutTile["onTab"] : (JToken)(long)layoutFirstTabOf(layoutMine.ShellHomePage); layoutEntry["from"] = "top"; }
            if (layoutTile["refresh"] != null) layoutEntry["refresh"] = layoutTile["refresh"].DeepClone();
            layoutGiven.Add(layoutEntry);
        }
    var layoutReason = storeWritable();
    if (layoutReason != null) throw storeFailure(layoutReason);
    string layoutEntryId = DateTime.UtcNow.ToString("yyyyMMddHHmmssfff") + "-" + Guid.NewGuid().ToString("N").Substring(0, 8);
    var layoutEntry2 = new JObject { ["id"] = layoutEntryId, ["at"] = DateTime.UtcNow.ToString("o"), ["by"] = Session.UserID, ["company"] = company,
        ["action"] = "publish", ["status"] = "started", ["detail"] = new JObject { ["layout"] = layoutWanted, ["code"] = layoutCode,
            ["groups"] = layoutWho["groups"].DeepClone(), ["users"] = layoutWho["users"].DeepClone(), ["apps"] = layoutGiven.Count } };
    // The record keeps the assignments this publish adds (added), so Put back removes only those; and, once published, the
    // new layout's row, so Put back takes off only that layout.
    var layoutRecord = new JObject { ["schema"] = 2, ["user"] = Session.UserID, ["entry"] = layoutEntry2, ["added"] = layoutGiven.DeepClone() };
    mayHaveCommitted = true;
    layoutRecordSave(layoutRecord);
    // Which steps are known to have finished: the record claims a layout, and assignments, only when they are this change's.
    bool layoutPublishReturned = false, layoutAssignTried = false;
    var layoutAllAfter = new JArray(layoutBefore.Concat(layoutGiven.OfType<JObject>().Select(layoutOne => (JObject)layoutOne.DeepClone())));
    try {
        this.CallService<Ice.Contracts.ShellLayoutSvcContract>(layoutSvc => layoutSvc.PublishLayout(homePageType: layoutPageType, subType: layoutSubType,
            personalLayoutId: layoutPageId, publishedLayoutId: layoutWanted, securityCode: layoutCode));
        layoutPublishReturned = true;
        var layoutMade = layoutOffered("", layoutWanted);
        layoutEntry2["detail"]["tenant"] = layoutMade.TenantID ?? ""; layoutEntry2["detail"]["row"] = layoutRowIdOf(layoutMade);
        layoutAssignTried = layoutGiven.Count > 0;
        if (layoutAssignTried) layoutAssignAll(layoutAllAfter);
    } catch (Exception layoutFailed) {
        // Read back, never sent again. The layout now published under the name is this change's only when PublishLayout
        // returned, or, when it failed, when the layout holds this page under this code: another manager may have published
        // the name meanwhile, and Put back must never take off their layout. The assignments are this change's only when the
        // stored list is exactly the one this change wrote; otherwise the record keeps none (added), so Put back removes
        // none, even an identical one another administrator gave.
        Exception layoutTold = null;
        try {
            var layoutFound = layoutPublishedNow(layoutWanted);
            var layoutMade = layoutFound != null && (layoutPublishReturned
                || layoutFound.ShellHomePage == layoutMine.ShellHomePage && String.Equals(layoutFound.SecCode ?? "", layoutCode, StringComparison.OrdinalIgnoreCase))
                ? layoutFound : null;
            if (layoutMade != null) { layoutEntry2["detail"]["tenant"] = layoutMade.TenantID ?? ""; layoutEntry2["detail"]["row"] = layoutRowIdOf(layoutMade); }
            else ((JObject)layoutEntry2["detail"]).Remove("row");
            // Each assignment this change meant to add is looked for in the stored list, one by one, so an unrelated change
            // saved meanwhile neither hides those still there nor keeps those gone; the record keeps the ones found, so Put
            // back removes them. An identical one another administrator added in the same moment cannot be told apart;
            // that is a known limit. If the assignments were never written, none found is this change's.
            var layoutStoredAll = !layoutAssignTried ? null : layoutStoredAssignments();
            var layoutLanded = new JArray(layoutGiven.OfType<JObject>().Where(layoutOne => layoutStoredAll != null
                && layoutStoredAll.Any(layoutKept => JToken.DeepEquals(layoutKept, layoutOne))).Select(layoutOne => layoutOne.DeepClone()));
            bool layoutGave = layoutLanded.Count > 0;
            layoutRecord["added"] = layoutLanded;
            layoutEntry2["detail"]["apps"] = layoutLanded.Count;
            layoutEntry2["status"] = layoutMade != null ? "partial" : "failed"; layoutEntry2["error"] = layoutFailed.Message; layoutEntry2["doneAt"] = DateTime.UtcNow.ToString("o");
            layoutRecordSave(layoutRecord);
            if (layoutMade != null) layoutTold = new Ice.BLException("The page was published as " + layoutWanted + ", but not every step finished: " + layoutFailed.Message
                + (!layoutGave ? " Its app tiles were not given." : layoutLanded.Count < layoutGiven.Count
                    ? " Only " + layoutLanded.Count + " of its " + layoutGiven.Count + " app tile assignments are there now." : "")
                + " Put back in History takes it off again.");
            else if (layoutFound != null) layoutTold = new Ice.BLException("The page was not published: " + layoutFailed.Message + " A layout named " + layoutWanted
                + " is published now, but not with this page and code, so it was left as it is.");
        } catch (Exception) { }
        if (layoutTold != null) throw layoutTold;
        throw;
    }
    layoutEntry2["status"] = "done"; layoutEntry2["doneAt"] = DateTime.UtcNow.ToString("o");
    layoutRecordSave(layoutRecord);
    result = new JObject { ["entry"] = layoutEntry2.DeepClone(), ["given"] = layoutGiven.Count };
} else if (operation == "homelayout.code") {
    // A published layout's security code (ShellLayoutSvc.UpdateSecurityCodeForPublishedLayout). Kept in History with the
    // code it had, so Put back sets that code again. The app tiles already given are not changed.
    var layoutOne = layoutOffered("", (string)payload["layout"] ?? "");
    if (layoutOfferedSystem) throw new Ice.BLException("A system layout is not changed here.");
    string layoutCode = ((string)payload["code"] ?? "").Trim();
    // The layout and code as the manager saw them (row, from): a layout published again under the name, or a code another
    // manager changed meanwhile, refuses the change.
    if (payload["row"] != null && (string)payload["row"] != layoutRowIdOf(layoutOne))
        throw new Ice.BLException("The layout " + layoutOne.LayoutID + " was published again after it was opened here. Nothing was changed. Open it again from Arranging.");
    if (payload["from"] != null && !String.Equals((string)payload["from"] ?? "", layoutOne.SecCode ?? "", StringComparison.OrdinalIgnoreCase))
        throw new Ice.BLException("The security code of " + layoutOne.LayoutID + " was changed to " + (layoutOne.SecCode ?? "none") + " after it was opened here. Nothing was changed. Open it again from Arranging to see it.");
    layoutAllowed(layoutCode);
    result = layoutCodeChange(layoutOne.LayoutID, layoutRowIdOf(layoutOne), layoutOne.SecCode ?? "", layoutCode, "layout-code");
} else if (operation == "homelayout.unpublish") {
    // Takes a published layout off (ShellLayoutSvc.UnpublishLayout). Kinetic keeps no copy of it, so this change is listed in
    // History but cannot be put back: the editor says so before it is done. People who followed it see the default layout.
    var layoutOne = layoutOffered("", (string)payload["layout"] ?? "");
    if (layoutOfferedSystem) throw new Ice.BLException("A system layout cannot be unpublished.");
    var layoutReason = storeWritable();
    if (layoutReason != null) throw storeFailure(layoutReason);
    string layoutEntryId = DateTime.UtcNow.ToString("yyyyMMddHHmmssfff") + "-" + Guid.NewGuid().ToString("N").Substring(0, 8);
    var layoutEntry2 = new JObject { ["id"] = layoutEntryId, ["at"] = DateTime.UtcNow.ToString("o"), ["by"] = Session.UserID, ["company"] = company,
        ["action"] = "unpublish", ["status"] = "started", ["final"] = true, ["detail"] = new JObject { ["layout"] = layoutOne.LayoutID, ["row"] = layoutRowIdOf(layoutOne), ["description"] = layoutOne.LayoutDescription ?? "", ["code"] = layoutOne.SecCode ?? "" } };
    var layoutRecord = new JObject { ["schema"] = 2, ["user"] = Session.UserID, ["entry"] = layoutEntry2, ["page"] = layoutOne.ShellHomePage };
    mayHaveCommitted = true;
    layoutRecordSave(layoutRecord);
    this.CallService<Ice.Contracts.ShellLayoutSvcContract>(layoutSvc => layoutSvc.UnpublishLayout(homePageType: layoutPageType, subType: layoutSubType, publishedLayoutId: layoutOne.LayoutID));
    layoutEntry2["status"] = "done"; layoutEntry2["doneAt"] = DateTime.UtcNow.ToString("o");
    layoutRecordSave(layoutRecord);
    result = new JObject { ["entry"] = layoutEntry2.DeepClone() };
} else if (operation == "homelayout.access") {
    // What a person cannot have of the tiles about to be added to their page (a copied or imported tab): menus they may not
    // open, queries that are not here, and app tiles of apps that are not installed and active here or that they may not
    // open. Security is the person's own: each security code is checked for them with MenuSvc.HasMenuAccess, as Kinetic
    // checks it. Every user may ask about themselves (an import into their own page); asking about someone else is for
    // security managers (execute.cs). Nothing is written. Answers { menus, queries, apps }: the IDs given that do not pass.
    var layoutWhoGiven = payload["user"]?.Type == JTokenType.String ? ((string)payload["user"]).Trim() : "";
    string layoutWho = layoutWhoGiven.Length == 0 || String.Equals(layoutWhoGiven, Session.UserID, StringComparison.OrdinalIgnoreCase)
        ? Session.UserID : Session.SecurityManager ? layoutUserOf(payload["user"]) : layoutWhoGiven;
    if (!String.Equals(layoutWho, Session.UserID, StringComparison.OrdinalIgnoreCase) && !Session.SecurityManager)
        throw new Ice.BLException("Security administrator access is required.");
    Func<string, IEnumerable<string>> layoutAsked = layoutName => ((payload[layoutName] as JArray) ?? new JArray())
        .Where(layoutOne => layoutOne.Type == JTokenType.String).Select(layoutOne => ((string)layoutOne).Trim())
        .Where(layoutOne => layoutOne.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase);
    // A code this Kinetic version cannot check for the person (layoutCodeLets) is listed apart, under unchecked: the tile
    // is neither claimed open nor shown as closed.
    var layoutCodes = new Dictionary<string, bool?>(StringComparer.OrdinalIgnoreCase);
    var layoutUnchecked = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    Func<string, bool?> layoutMayKnown = layoutCode => {
        if (String.IsNullOrWhiteSpace(layoutCode)) return false;
        bool? layoutKnown;
        if (layoutCodes.TryGetValue(layoutCode, out layoutKnown)) return layoutKnown;
        return layoutCodes[layoutCode] = layoutCodeLets(layoutCode, layoutWho);
    };
    // A code that cannot be checked counts as passing here, and the ID it was asked for is listed in unchecked instead.
    string layoutAskedFor = null;
    Func<string, bool> layoutMay = layoutCode => {
        var layoutAnswer = layoutMayKnown(layoutCode);
        if (layoutAnswer == null && layoutAskedFor != null) layoutUnchecked.Add(layoutAskedFor);
        return layoutAnswer != false;
    };
    var layoutNoMenus = new JArray();
    // Read through the Kinetic services (this library reads no other table directly): a menu of this company, else the
    // menu every company shares; a query that Kinetic finds here. A read that fails counts as not passing, so the list
    // shows the tile rather than hiding a doubt.
    foreach (string layoutMenu in layoutAsked("menus")) {
        string layoutSecCode = null;
        foreach (string layoutMenuCompany in new[] { company, "" }) {
            if (layoutSecCode != null) break;
            try { this.CallService<Ice.Contracts.MenuSvcContract>(layoutSvc => layoutSecCode = layoutSvc.GetByID(layoutMenuCompany, layoutMenu).Menu.FirstOrDefault()?.SecCode); }
            catch (Exception) { layoutSecCode = null; }
        }
        layoutAskedFor = layoutMenu;
        if (layoutSecCode == null || !layoutMay(layoutSecCode)) layoutNoMenus.Add(layoutMenu);
    }
    var layoutNoQueries = new JArray();
    foreach (string layoutQuery in layoutAsked("queries")) {
        bool layoutFound = false;
        try { this.CallService<Ice.Contracts.DynamicQuerySvcContract>(layoutSvc => layoutFound = layoutSvc.GetByID(layoutQuery).DynamicQuery.Count > 0); }
        catch (Exception) { layoutFound = false; }
        if (!layoutFound) layoutNoQueries.Add(layoutQuery);
    }
    var layoutNoApps = new JArray();
    foreach (string layoutKey in layoutAsked("apps")) {
        int layoutSlash = layoutKey.IndexOf('/');
        var layoutApp = layoutSlash > 0 ? apps[layoutKey.Substring(0, layoutSlash)] as JObject : null;
        var layoutVersion = layoutApp?["versions"]?[(string)layoutApp["active"] ?? ""] as JObject;
        string layoutTile = layoutSlash > 0 ? layoutKey.Substring(layoutSlash + 1) : "";
        bool layoutDeclared = layoutApp != null && (bool?)layoutApp["enabled"] == true && (bool?)layoutApp["deletionPending"] != true
            && ((layoutVersion?["metadata"]?["tiles"] as JArray) ?? new JArray()).OfType<JObject>()
                .Any(layoutOne => String.Equals((string)layoutOne["id"], layoutTile, StringComparison.OrdinalIgnoreCase));
        // As app-access.cs decides for the signed-in user: an item outside the All apps folder that they may open, in
        // folders they may open; an app with no such item is open to everyone who may open Inlay.
        // Each item is open (true), closed (false) or cannot be checked (null): closed if any of its codes is closed, else
        // unchecked if any cannot be checked. The app is open when one item is open, unchecked when none is open but one
        // cannot be checked, so the answer does not depend on the order of the items.
        bool? layoutOpen = false;
        if (layoutDeclared) {
            var layoutItems = describeAppItems(layoutApp).OfType<JObject>()
                .Where(layoutItem => !String.Equals((string)((JArray)layoutItem["folders"]).FirstOrDefault()?["id"], "INLAYALL", StringComparison.OrdinalIgnoreCase)).ToList();
            Func<JObject, bool?> layoutItemOpen = layoutItem => {
                if (!accessItemReachable(layoutItem)) return false;
                bool? layoutAll = true;
                foreach (string layoutCode in new[] { (string)layoutItem["securityCode"] }
                    .Concat(((JArray)layoutItem["folders"]).Select(layoutFolder => (string)layoutFolder["securityCode"]))) {
                    var layoutOne = layoutMayKnown(layoutCode);
                    if (layoutOne == false) return false;
                    if (layoutOne == null) layoutAll = null;
                }
                return layoutAll;
            };
            // Stops at the first open item, as before, so no further code is checked once the app is known to be open.
            if (layoutItems.Count == 0) layoutOpen = true;
            else foreach (var layoutItem in layoutItems) {
                var layoutState = layoutItemOpen(layoutItem);
                if (layoutState == true) { layoutOpen = true; break; }
                if (layoutState == null) layoutOpen = null;
            }
        }
        if (layoutOpen == null) layoutUnchecked.Add(layoutKey);
        if (layoutOpen == false) layoutNoApps.Add(layoutKey);
    }
    layoutUnchecked.ExceptWith(layoutNoMenus.Select(layoutOne => (string)layoutOne).Concat(layoutNoApps.Select(layoutOne => (string)layoutOne)));
    result = new JObject { ["user"] = layoutWho, ["menus"] = layoutNoMenus, ["queries"] = layoutNoQueries, ["apps"] = layoutNoApps,
        ["unchecked"] = new JArray(layoutUnchecked.OrderBy(layoutOne => layoutOne, StringComparer.OrdinalIgnoreCase)) };
} else if (operation == "homelayout.users") {
    // Users for the picker, with whether each has a page of their own.
    var layoutOwn = new HashSet<string>(Db.ShellLayoutPersonal
        .Where(layoutStoredOne => layoutStoredOne.TenantID == layoutTenant && layoutStoredOne.HomePageType == layoutPageType
            && layoutStoredOne.SubType == layoutSubType && layoutStoredOne.LayoutID == layoutPageId)
        .Select(layoutStoredOne => layoutStoredOne.UserID).ToList(), StringComparer.OrdinalIgnoreCase);
    Ice.Tablesets.UserFileListTableset layoutUsers = null; bool layoutMore = false;
    this.CallService<Ice.Contracts.UserFileSvcContract>(layoutSvc => layoutUsers = layoutSvc.GetList("", 0, 0, out layoutMore));
    result = new JObject { ["me"] = Session.UserID, ["users"] = new JArray(layoutUsers.UserFileList
        .Select(layoutUser => new { layoutUser, layoutUserId = layoutUserIdOf(layoutUser) })
        .OrderBy(layoutListed => layoutListed.layoutUserId, StringComparer.OrdinalIgnoreCase)
        .Select(layoutListed => new JObject { ["id"] = layoutListed.layoutUserId, ["name"] = layoutListed.layoutUser.Name,
            ["disabled"] = layoutListed.layoutUser.UserDisabled, ["own"] = layoutOwn.Contains(layoutListed.layoutUserId) })) };
} else throw new Ice.BLException("Unknown Home layout operation.");
