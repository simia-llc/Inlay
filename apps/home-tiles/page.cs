// Shared by both Home Tiles directives (scripts/build-home-tiles.mjs puts it before each).
// The tiles in the first group of a Home page, then Inlay's tiles on tabs of their own (tab: the group). tile: the argument
// in the address of a tile that Inlay added. It stays the same when the user edits the tile in Home, unlike the tile's ID
// and the start of its address.
Func<Ice.Tablesets.HomeTileRow, string> inlayTile = row =>
{
    var found = System.Text.RegularExpressions.Regex.Match(row.Path ?? "", "atob\\('([A-Za-z0-9+/=]+)'\\)");
    return found.Success ? found.Groups[1].Value : null;
};
// The Edit Home row (directive.cs): Home sends it back with a save like any drawn row. It is no tile of the page, so
// none of these reads count it.
Func<Ice.Tablesets.HomeTileRow, bool> pageRow = row => row.TileID != -800000;
// The group Inlay's tiles go on: the lowest row Sequence, then the lowest GroupID. Home orders its tabs by another number
// (WebProperties.sequence), so moving tabs in Home does not move Inlay's tiles.
Func<Ice.Tablesets.HomePageTableset, Ice.Tablesets.HomeTileGroupRow> firstGroup = page =>
    page.HomeTileGroup.OrderBy(row => row.Sequence).ThenBy(row => row.GroupID).FirstOrDefault();
// A tab of its own is a group of type "A"; Home draws it only while it holds a tile.
Func<Ice.Tablesets.HomePageTableset, List<Ice.Tablesets.HomeTileGroupRow>> tabGroups = page =>
{
    var first = firstGroup(page);
    return page.HomeTileGroup.Where(row => row != first && row.Type == "A").ToList();
};
// A row's place and size, and its tile argument when Inlay added it.
Func<Ice.Tablesets.HomeTileRow, Newtonsoft.Json.Linq.JObject> readRow = row =>
{
    Func<string, int, int> number = (name, missing) =>
    {
        var found = System.Text.RegularExpressions.Regex.Match(row.WebProperties ?? "", "\"" + name + "\"\\s*:\\s*\"?(\\d+)");
        return found.Success ? int.Parse(found.Groups[1].Value) : missing;
    };
    return new Newtonsoft.Json.Linq.JObject {
        ["x"] = number("xx", 0), ["y"] = number("yy", 0),
        ["w"] = number("width", Math.Max(1, row.DefaultWidth)), ["h"] = number("height", Math.Max(1, row.DefaultHeight)),
        ["tile"] = inlayTile(row)
    };
};
Func<Ice.Tablesets.HomePageTableset, Newtonsoft.Json.Linq.JArray> readPage = page =>
{
    var rows = new Newtonsoft.Json.Linq.JArray();
    var first = firstGroup(page);
    if (first == null) return rows;
    var tabs = tabGroups(page).Select(row => row.GroupID).ToList();
    foreach (var row in page.HomeTile.Where(pageRow).Where(row => row.GroupID == first.GroupID || tabs.Contains(row.GroupID) && inlayTile(row) != null))
    {
        var one = readRow(row);
        if (row.GroupID != first.GroupID) one["tab"] = row.GroupID;
        rows.Add(one);
    }
    return rows;
};
// The ordinary tabs after the first (not tabs of their own), each with all its rows. Sent in a field of its own, so an
// older Inlay library, which reads only page and tabs, never takes these rows for rows of the first tab.
Func<Ice.Tablesets.HomePageTableset, Newtonsoft.Json.Linq.JArray> readPages = page =>
{
    var first = firstGroup(page);
    return new Newtonsoft.Json.Linq.JArray(page.HomeTileGroup.Where(group => group != first && group.Type != "A").Select(group => new Newtonsoft.Json.Linq.JObject {
        ["tab"] = group.GroupID, ["rows"] = new Newtonsoft.Json.Linq.JArray(page.HomeTile.Where(pageRow).Where(row => row.GroupID == group.GroupID).Select(readRow))
    }));
};
// Every tab of its own on the page, with the number of tiles on it that Inlay did not add.
Func<Ice.Tablesets.HomePageTableset, Newtonsoft.Json.Linq.JArray> readTabs = page =>
    new Newtonsoft.Json.Linq.JArray(tabGroups(page).Select(group => new Newtonsoft.Json.Linq.JObject {
        ["tab"] = group.GroupID, ["others"] = page.HomeTile.Where(pageRow).Count(row => row.GroupID == group.GroupID && inlayTile(row) == null)
    }));
Func<string, Ice.Tablesets.HomePageTableset, Newtonsoft.Json.Linq.JToken> askInlay = (operation, page) =>
{
    var request = new Newtonsoft.Json.Linq.JObject {
        ["id"] = Guid.NewGuid().ToString(), ["generation"] = "home", ["operation"] = operation,
        // first: the first tab's GroupID, so a tile stored on the tab that is first now stays at its place there.
        ["payload"] = new Newtonsoft.Json.Linq.JObject { ["page"] = readPage(page), ["tabs"] = readTabs(page), ["pages"] = readPages(page),
            ["first"] = firstGroup(page)?.GroupID }
    };
    var answered = this.InvokeFunction("Inlay", "Execute", Tuple.Create(Convert.ToBase64String(
        System.Text.Encoding.UTF8.GetBytes(request.ToString(Newtonsoft.Json.Formatting.None)))));
    var answer = Newtonsoft.Json.Linq.JObject.Parse(
        System.Text.Encoding.UTF8.GetString(Convert.FromBase64String((string)answered[0])));
    if (answer["result"] == null) throw new Exception(answer.ToString(Newtonsoft.Json.Formatting.None));
    return answer["result"];
};
