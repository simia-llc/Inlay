// Home Tiles: adds the signed-in user's Inlay tiles to the Home page Kinetic is about to return (docs/HOME-TILES.md).
// Inlay decides which tiles the user may see and where; this code only turns them into Home rows.
// - RowMod "D": Home draws the row, and a save of the Home layout never stores it.
// - Negative IDs: Home gives a new tile the highest ID on the page plus one, so these never raise it.
// - appTabMode: 2 lets Home offer Promote (a tab of its own), 0 does not. Only a user with a layout of their own gets it.
// - A promoted tile goes in its tab's group, which Kinetic stores empty. originalGroup is where Demote puts it back.
// - Any error leaves the page as Kinetic built it.
var addedTiles = new List<HomeTileRow>();
var addedGroups = new List<HomeTileGroupRow>();
try
{
    const int firstId = -200000, editId = -800000;
    const string editHidden = "true";
    if (result != null && !result.HomeTile.Any(row => row.TileID == firstId))
    {
        var answer = askInlay("tiles.home", result);
        var found = answer["tiles"] as Newtonsoft.Json.Linq.JArray;
        int tabMode = (bool?)answer["promote"] == true ? 2 : 0;
        if (found != null && found.Count > 0)
        {
            var group = firstGroup(result);
            if (group == null)
            {
                group = new HomeTileGroupRow {
                    GroupID = firstId, Title = "Inlay", Sequence = 0, IsFaveDefault = false, Type = "",
                    WebProperties = "{\"x\":0,\"y\":0,\"width\":12,\"height\":9,\"hidden\":\"false\",\"sequence\":0}", RowMod = "D"
                };
                addedGroups.Add(group);
                result.HomeTileGroup.Add(group);
            }
            int index = 0;
            foreach (var tile in found)
            {
                int width = (int)tile["w"], height = (int)tile["h"];
                var tab = tile["tab"] != null && tile["tab"].Type == Newtonsoft.Json.Linq.JTokenType.Integer
                    ? result.HomeTileGroup.FirstOrDefault(one => one.GroupID == (int)tile["tab"] && one.Type == "A") : null;
                // onTab: another ordinary tab, where the tile is drawn among that tab's tiles.
                var onTab = tab == null && tile["onTab"] != null && tile["onTab"].Type == Newtonsoft.Json.Linq.JTokenType.Integer
                    ? result.HomeTileGroup.FirstOrDefault(one => one.GroupID == (int)tile["onTab"] && one.Type != "A" && one != group) : null;
                var row = new HomeTileRow {
                    TileID = firstId - index, GroupID = (tab ?? onTab ?? group).GroupID, Sequence = 1000 + index,
                    Type = "K", LinkType = "U", DisplayType = "D", Title = tab != null ? tab.Title : (string)tile["title"], Color = "FaveColor1",
                    DefaultWidth = width, DefaultHeight = height, MaxWidth = width, MaxHeight = height,
                    WebProperties = "{\"kinetic\":true,\"hidden\":\"false\",\"appTabMode\":" + (tab != null ? 2 : tabMode) + ",\"xx\":" + (int)tile["x"] + ",\"yy\":" + (int)tile["y"]
                        + ",\"width\":" + width + ",\"height\":" + height + (tab != null ? ",\"originalGroup\":" + group.GroupID : "") + "}",
                    Path = (string)tile["path"], OpenInNewTab = false, RowMod = "D"
                };
                addedTiles.Add(row);
                result.HomeTile.Add(row);
                index++;
            }
        }
        // Edit Home: for a user who may open Home Tiles, one hidden row whose address puts an Edit Home button in Home's
        // header, then hides its own box (docs/HOME-TILES.md "Edit Home"). TileID -800000 is in Inlay's range, which
        // Home, the editor and these directives never count as a tile of the page; RowMod "D" keeps it out of every save.
        var editGroup = firstGroup(result);
        if ((bool?)answer["edit"] == true && answer["editPath"] != null && !result.HomeTile.Any(row => row.TileID == editId))
        {
            // A page with no tab at all gets one for the row, as for Inlay's tiles; Home never stores it.
            if (editGroup == null)
            {
                editGroup = new HomeTileGroupRow {
                    GroupID = firstId, Title = "Home", Sequence = 0, IsFaveDefault = false, Type = "",
                    WebProperties = "{\"x\":0,\"y\":0,\"width\":12,\"height\":9,\"hidden\":\"false\",\"sequence\":0}", RowMod = "D"
                };
                addedGroups.Add(editGroup);
                result.HomeTileGroup.Add(editGroup);
            }
            // Below every tile of its tab, so even where Home keeps a box for a hidden row, nothing moves. Sequence 0: Home
            // and the Home Tiles editor number a new tile above every row on its tab, and this row must never raise that.
            int editRow = result.HomeTile.Where(one => one.GroupID == editGroup.GroupID)
                .Select(one => { var at = readRow(one); return (int)at["y"] + (int)at["h"]; }).DefaultIfEmpty(0).Max();
            var row = new HomeTileRow {
                TileID = editId, GroupID = editGroup.GroupID, Sequence = 0,
                Type = "K", LinkType = "U", DisplayType = "D", Title = "Edit Home", Color = "FaveColor1",
                DefaultWidth = 1, DefaultHeight = 1, MaxWidth = 1, MaxHeight = 1,
                WebProperties = "{\"kinetic\":true,\"hidden\":\"" + editHidden + "\",\"appTabMode\":0,\"xx\":0,\"yy\":" + editRow + ",\"width\":1,\"height\":1}",
                Path = (string)answer["editPath"], OpenInNewTab = false, RowMod = "D"
            };
            addedTiles.Add(row);
            result.HomeTile.Add(row);
        }
    }
}
catch (Exception)
{
    foreach (var row in addedTiles) result.HomeTile.Remove(row);
    foreach (var row in addedGroups) result.HomeTileGroup.Remove(row);
}
