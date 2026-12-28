    // Compare native datasets, not compressed bytes or generated SQL previews.
    // Only server-owned identity/audit fields are excluded. Unknown differences fail closed.
    var ignored = new HashSet<string> {
        "Company", "QueryID", "AuthorID", "GlbCompany", "SysRevID", "SysRowID", "RowMod", "BitFlag", "LastUpdated",
        "LastUpdatedBy", "DisplayPhrase", "Version"
    };
    // A displayed table field (a QueryField row with IsCalculated false) takes its FieldFormat from the server's own
    // schema on import: Kinetic 2024.2 and 2025.2 import Customer.CustID as x(10), Vendor.VendorID as x(8), where a
    // Kinetic 2026.100 export says x(25). So that one value is left out; a calculated field keeps its format in the
    // comparison. Older receipts hold the fingerprint with every format (legacyFingerprint below).
    Func<JToken, bool, JToken> canonicalAs = null;
    canonicalAs = (token, withTableFormats) => {
        if (token is JObject) {
            var fieldRow = (JObject)token;
            var calculated = fieldRow["IsCalculated"];
            bool tableField = calculated != null && calculated.Type == JTokenType.Boolean && !(bool)calculated;
            return new JObject(fieldRow.Properties()
                .Where(p => !ignored.Contains(p.Name) && p.Name != "ExtensionTables"
                    && (withTableFormats || !tableField || p.Name != "FieldFormat"))
                .OrderBy(p => p.Name, StringComparer.Ordinal)
                .Select(p => new JProperty(p.Name, canonicalAs(p.Value, withTableFormats))));
        }
        if (token is JArray)
            return new JArray(((JArray)token).Select(x => canonicalAs(x, withTableFormats)).OrderBy(
                x => x.ToString(Newtonsoft.Json.Formatting.None), StringComparer.Ordinal
            ));
        return token.Type == JTokenType.String ? new JValue(((string)token).Replace("\r\n", "\n")) : token.DeepClone();
    };
    Func<JToken, JToken> canonical = token => canonicalAs(token, false);
    Func<object, string> fingerprint = ds => hash(System.Text.Encoding.UTF8.GetBytes(
        canonical(JToken.FromObject(ds)).ToString(Newtonsoft.Json.Formatting.None)
    ));
    Func<object, string> legacyFingerprint = ds => hash(System.Text.Encoding.UTF8.GetBytes(
        canonicalAs(JToken.FromObject(ds), true).ToString(Newtonsoft.Json.Formatting.None)
    ));
    // A query receipt matches the package when it holds either form of the package's fingerprint.
    Func<string, string, string, bool> queryReceiptMatches = (receiptPrint, packagePrint, olderPackagePrint) =>
        !string.IsNullOrEmpty(receiptPrint) && (receiptPrint == packagePrint || receiptPrint == olderPackagePrint);
