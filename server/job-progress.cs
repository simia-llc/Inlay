// Build-time shared helper. Exact job correlation; telemetry cannot replay or fail a native mutation.
// activityLines records one event whose text is the label followed by every line verbatim, so a
// burst of diagnostics costs one write instead of one per line; the step shows the label.
// The event goes to the job's own detail file (named as in server/execute.cs jobDetailPrefix);
// the shared journal gets only the step and component state. A job without a detail file
// keeps the event in the journal, where Execute's next journal save moves it to the detail file.
// inlay-store.cs supplies storeLoad and storeSave; its local names start with "store".
//#include inlay-store.cs
Action<string, string, string, IEnumerable<string>> activityLines = (text, state, target, lines) => {
    if (!iInstall || String.IsNullOrEmpty(iJobId)) return;
    try {
        string companyHash;
        using (var sha = System.Security.Cryptography.SHA256.Create())
            companyHash = BitConverter.ToString(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(Session.CompanyID)))
                .Replace("-", "")
                .ToLowerInvariant()
                .Substring(0,16);
        string activityName = "Inlay.jobs.v1." + companyHash + ".json", detailName = "Inlay.jobdetail.v1." + companyHash + "." + iJobId + ".json";
        // Both records are read and saved through inlay-store.cs, as Execute does.
        {
            var row = storeLoad(activityName, "Multiple job journals found.");
            if (row.Item1 == Guid.Empty || row.Item2 == null) return;
            var doc = JObject.Parse(System.Text.Encoding.UTF8.GetString(row.Item2));
            var job = (doc["jobs"] as JArray ?? new JArray()).OfType<JObject>().FirstOrDefault(j =>
                (string)j["id"] == iJobId && (string)j["status"] == "running");
            if (job == null) return;
            var now = DateTime.UtcNow;
            string recorded = lines == null ? text : String.Join("\n", new[] { text }.Concat(lines));
            var entry = new JObject { ["id"] = Guid.NewGuid().ToString("N"), ["at"] = now, ["text"] = recorded, ["state"] = state, ["target"] = target };
            var detailRow = storeLoad(detailName, "Multiple job detail records found.");
            JObject detail = null;
            if (detailRow.Item1 != Guid.Empty && detailRow.Item2 != null) {
                detail = JObject.Parse(System.Text.Encoding.UTF8.GetString(detailRow.Item2));
                if ((int?)detail["schema"] != 1 || (string)detail["jobId"] != iJobId || !(detail["activity"] is JArray)) detail = null;
            }
            if (detail != null) {
                ((JArray)detail["activity"]).Add(entry);
                storeSave(detailName, System.Text.Encoding.UTF8.GetBytes(detail.ToString(Newtonsoft.Json.Formatting.None)), detailRow.Item1);
            } else {
                if (!(job["activity"] is JArray)) job["activity"] = new JArray();
                ((JArray)job["activity"]).Add(entry);
            }
            if ((state == "complete" || state == "reused") && !String.IsNullOrEmpty(target)) {
                if (!(job["components"] is JObject)) job["components"] = new JObject();
                var components = (JObject)job["components"];
                components[target] = state;
            }
            job["step"] = text; job["stepAt"] = now; job["lastActivity"] = recorded;
            storeSave(activityName, System.Text.Encoding.UTF8.GetBytes(doc.ToString(Newtonsoft.Json.Formatting.None)), row.Item1);
        }
    } catch { /* Progress is best effort; native readback remains authoritative. */ }
};
Action<string, string, string> activity = (text, state, target) => activityLines(text, state, target, null);
