// Home Tiles: refuses a save of the Home page made from a page read before a security manager changed that user's page
// (server/home-layout.cs, homelayout.guard). stamp.cs put the read time on the page as a hidden group.
// - A page without that mark saves as before: another client, an editor that sends only the stored rows, or a page read
//   before this directive was installed.
// - When Inlay cannot answer, the save goes ahead and the fault is logged. The guard protects an administrator's change;
//   a fault of its own must never stop users saving their own Home page.
// - Only the user's own Default layout is checked; that is the page an administrator changes.
if (homePageData != null && homePageType == "ERP" && subType == "kinetic" && layoutId == "Default")
{
    var mark = homePageData.HomeTileGroup.FirstOrDefault(row => row.GroupID == -900000);
    var readAt = System.Text.RegularExpressions.Regex.Match(mark?.WebProperties ?? "", "\"inlayRead\"\\s*:\\s*(\\d+)");
    // The stored page's version at the read (stamp.cs). A mark from before it carried one has only the time.
    var readVersion = System.Text.RegularExpressions.Regex.Match(mark?.WebProperties ?? "", "\"inlayVersion\"\\s*:\\s*\"([^\"]*)\"");
    long readTicks;
    if (readAt.Success && long.TryParse(readAt.Groups[1].Value, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out readTicks))
    {
        bool stale = false;
        try
        {
            var check = new Newtonsoft.Json.Linq.JObject { ["read"] = readTicks };
            if (readVersion.Success) check["version"] = readVersion.Groups[1].Value;
            var request = new Newtonsoft.Json.Linq.JObject {
                ["id"] = Guid.NewGuid().ToString(), ["generation"] = "home", ["operation"] = "homelayout.guard",
                ["payload"] = check
            };
            var answered = this.InvokeFunction("Inlay", "Execute", Tuple.Create(Convert.ToBase64String(
                System.Text.Encoding.UTF8.GetBytes(request.ToString(Newtonsoft.Json.Formatting.None)))));
            var answer = Newtonsoft.Json.Linq.JObject.Parse(
                System.Text.Encoding.UTF8.GetString(Convert.FromBase64String((string)answered[0])));
            if (answer["result"] == null) throw new Exception(answer.ToString(Newtonsoft.Json.Formatting.None));
            stale = (bool?)answer["result"]["stale"] == true;
        }
        catch (Exception problem)
        {
            try { Ice.Diagnostics.Log.WriteEntry("Inlay Home tiles: could not check a Home save against administrator changes; the save went ahead. " + problem); } catch (Exception) { }
        }
        if (stale) throw new Ice.BLException("An administrator changed your Home page after you opened it. Reload Home.");
    }
}
