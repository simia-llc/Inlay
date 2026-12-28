// Home Tiles: after Kinetic saved the user's Home page, stores where the user put their Inlay tiles (docs/HOME-TILES.md).
// Kinetic stores none of these rows itself. This code changes nothing in the save, and an error here only reaches the log.
// "Default" is the layout Home saves for the signed-in user; a save of any other layout is not about the user's own page.
try
{
    if (homePageData != null && homePageType == "ERP" && subType == "kinetic" && layoutId == "Default")
    {
        // Also without any of Inlay's tiles on the page: a tab the user promoted a tile to may just have gone.
        askInlay("tiles.home.put", homePageData);
    }
}
catch (Exception problem)
{
    try { Ice.Diagnostics.Log.WriteEntry("Inlay Home tiles: the places of a user's tiles were not saved. " + problem); } catch (Exception) { }
}
