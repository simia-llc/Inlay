// Home Tiles: marks the Home page Kinetic is about to return with the time it was read and the version of the user's
// stored page then, so a later save made from this page can be checked against changes a security manager made in the
// meantime (guard.cs, server/home-layout.cs homelayout.guard).
// - The mark is one hidden group with RowMod "D": Home sends it back with a save and never stores it.
// - GroupID -900000 is among Inlay's IDs (-200000 and below), which Home and the Home Tiles editor never number from.
// - Sequence int.MaxValue keeps it last, so it is never the group Inlay's tiles go on (page.cs).
// - The version is the stored row's SysRevID as text ("none" when the user has no page of their own), written the way
//   home-layout.cs writes it (layoutVersionText): Base64 for a byte array, invariant text for a number.
// - Any error leaves the page as Kinetic built it.
try
{
    const int markId = -900000;
    if (result != null && homePageType == "ERP" && subType == "kinetic" && !result.HomeTileGroup.Any(row => row.GroupID == markId))
    {
        string tenant = Session.TenantID ?? "", user = Session.UserID;
        var stored = Db.ShellLayoutPersonal
            .Where(row => row.TenantID == tenant && row.HomePageType == "ERP" && row.SubType == "kinetic" && row.UserID == user && row.LayoutID == "Default")
            .ToList()
            .FirstOrDefault(row => string.Equals(row.UserID, user, StringComparison.OrdinalIgnoreCase) && string.Equals(row.LayoutID, "Default", StringComparison.OrdinalIgnoreCase));
        object revision = stored?.SysRevID;
        string version = stored == null ? "none" : revision is byte[] ? Convert.ToBase64String((byte[])revision)
            : Convert.ToString(revision, System.Globalization.CultureInfo.InvariantCulture);
        var mark = new Newtonsoft.Json.Linq.JObject {
            ["hidden"] = "true",
            ["inlayRead"] = DateTime.UtcNow.Ticks,
            ["inlayVersion"] = version
        };
        result.HomeTileGroup.Add(new HomeTileGroupRow {
            GroupID = markId, Title = "", Sequence = int.MaxValue, IsFaveDefault = false, Type = "L", Retain = false,
            WebProperties = mark.ToString(Newtonsoft.Json.Formatting.None),
            RowMod = "D"
        });
    }
}
catch (Exception)
{
}
