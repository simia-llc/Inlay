// Home tiles (docs/HOME-TILES.md). An app declares tiles in inlay.tiles; a user who may open the app may place them.
// Assignments for security groups are in the registry ("homeTiles"); each user's own layout is in the user state of
// the Home Tiles app. Every operation works for the signed-in user and checks access again, so a stored layout never
// grants anything, and the scripts and addresses a tile runs always come from this code, never from stored data.
if(operation=="tiles.site.put"||operation=="tiles.override.put"||operation=="tiles.content.put"||operation=="tiles.home.for")requireAdmin();
const string tilesAppId="inlay-home-tiles";
const int tilesColumns=12; // The Kinetic Home grid is 12 columns wide.
const string tilesRuntime=__TILE_RUNTIME__;
const string tilesLoader=__TILE_LOADER__;
// Edit Home (docs/HOME-TILES.md "Edit Home"): the address of the row the directive adds for a user who may open Home
// Tiles, and the script that opens the editor over Home when the button is pressed (tiles.edit).
const string tilesEditLoader=__TILE_EDIT_LOADER__;
const string tilesEditRuntime=__TILE_EDIT_RUNTIME__;
Func<JToken,string> tilesText=tilesValue=>tilesValue?.Type==JTokenType.String?(string)tilesValue:null;
// The app's active version when the app can be used now, else null: the same states resolve and query.read refuse.
Func<JObject,JObject> tilesActive=tilesApp=>{
    if(tilesApp==null||(bool?)tilesApp["enabled"]!=true||(bool?)tilesApp["deletionPending"]==true
        ||tilesApp["entryTransition"]!=null||tilesApp["entrySelectionTransition"]!=null
        ||tilesApp["backendMaintenance"]!=null||tilesApp["recoveryRequired"]!=null)return null;
    var tilesVersion=tilesApp["versions"]?[(string)tilesApp["active"]??""] as JObject;
    if(tilesVersion==null||(bool?)tilesVersion["deletionPending"]==true||(string)tilesVersion["activationState"]=="started"
        ||((int?)tilesVersion["metadata"]?["framework"]??1)!=2||packageKind(tilesVersion)!="app")return null;
    return tilesVersion;
};
Func<JObject,bool> tilesAllowed=tilesApp=>{try{checkApp(tilesApp);return true;}catch(Ice.BLException){return false;}};
Func<JToken,IEnumerable<JObject>> tilesDeclared=tilesVersion=>
    ((tilesVersion?["metadata"]?["tiles"] as JArray)??new JArray()).OfType<JObject>().Where(tilesOne=>tileProblem(tilesOne)==null);
var tilesHomeApp=apps[tilesAppId] as JObject;
if(tilesActive(tilesHomeApp)==null)throw new Ice.BLException("Home Tiles is not installed and active in this company.");

// Access is per app, so each app with tiles is checked once.
Func<Dictionary<string,JObject>> tilesAvailable=()=>{
    var tilesFound=new Dictionary<string,JObject>(StringComparer.OrdinalIgnoreCase);
    foreach(var tilesEntry in apps.Properties()){
        var tilesApp=tilesEntry.Value as JObject;var tilesVersion=tilesActive(tilesApp);
        if(tilesVersion==null||!tilesDeclared(tilesVersion).Any()||!tilesAllowed(tilesApp))continue;
        foreach(var tilesOne in tilesDeclared(tilesVersion))
            tilesFound[tilesEntry.Name+"/"+(string)tilesOne["id"]]=new JObject{
                ["app"]=tilesEntry.Name,["appName"]=tilesApp["name"]?.DeepClone(),["tile"]=tilesOne["id"].DeepClone(),
                ["title"]=tilesOne["title"].DeepClone(),["description"]=tilesOne["description"]?.DeepClone(),
                ["size"]=tilesOne["size"].DeepClone(),["refresh"]=tilesOne["refresh"]?.DeepClone(),
                // Whether an administrator may put another query behind it (tiles.override.put).
                ["queryable"]=tilesOne["data"] is JObject&&(string)tilesOne["data"]["source"]!="content"
            };
    }
    return tilesFound;
};
Func<JToken,string> tilesKey=tilesPlaced=>(string)tilesPlaced["app"]+"/"+(string)tilesPlaced["tile"];
// Position and size as whole numbers in the Home grid, or a refusal.
Func<JObject,JObject> tilesBox=tilesGiven=>{
    var tilesNumbers=new JObject();
    foreach(string tilesField in new[]{"x","y","w","h"}){
        int tilesNumber;
        if(tilesGiven[tilesField]?.Type!=JTokenType.Integer
            ||!Int32.TryParse((string)tilesGiven[tilesField],out tilesNumber)
            ||tilesNumber<(tilesField=="w"||tilesField=="h"?1:0))
            throw new Ice.BLException("A placed tile needs whole numbers for its position and size.");
        tilesNumbers[tilesField]=tilesNumber;
    }
    if((long)tilesNumbers["x"]+(long)tilesNumbers["w"]>tilesColumns)
        throw new Ice.BLException("A placed tile must fit the "+tilesColumns+" columns of the Home page.");
    return tilesNumbers;
};
// One placed tile in its stored form, or a refusal. Group assignments also name the security group and the mode.
// y counts from the first row below the other Home tiles. With from "top", which only a user's own entry has, it counts
// from the top of the Home page.
Func<JToken,bool,JObject> tilesPlacement=(tilesInput,tilesForGroup)=>{
    var tilesPlaced=tilesInput as JObject;
    string tilesPlacedApp=tilesText(tilesPlaced?["app"]),tilesPlacedTile=tilesText(tilesPlaced?["tile"]);
    if(!System.Text.RegularExpressions.Regex.IsMatch(tilesPlacedApp??"","^[a-z0-9][a-z0-9.-]*\\z")
        ||!System.Text.RegularExpressions.Regex.IsMatch(tilesPlacedTile??"","^[A-Za-z][A-Za-z0-9_-]*\\z"))
        throw new Ice.BLException("A placed tile must name its app and tile.");
    var tilesStored=new JObject{["app"]=tilesPlacedApp,["tile"]=tilesPlacedTile};
    tilesStored.Merge(tilesBox(tilesPlaced));
    if(tilesPlaced["refresh"]!=null&&tilesPlaced["refresh"].Type!=JTokenType.Null){
        string tilesRefreshProblem=tileRefreshProblem(tilesPlaced["refresh"]);
        if(tilesRefreshProblem!=null)throw new Ice.BLException(tilesRefreshProblem);
        tilesStored["refresh"]=tilesPlaced["refresh"].DeepClone();
    }
    if(tilesForGroup&&tilesPlaced["user"]!=null){
        // An assignment to one person: an app tile of a tab copied onto their page (home-layout.cs, homelayout.write apps).
        // It is placed as the person's own tile is (tab or onTab), and the person can remove it as a default tile.
        string tilesAssignedUser=tilesText(tilesPlaced["user"]);
        if(String.IsNullOrWhiteSpace(tilesAssignedUser))throw new Ice.BLException("An assignment must name a person.");
        if(tilesText(tilesPlaced["mode"])!="default")throw new Ice.BLException("A tile assigned to a person can be removed by them (default).");
        tilesStored["user"]=tilesAssignedUser;tilesStored["mode"]="default";
        if(tilesPlaced["tab"]?.Type==JTokenType.Integer)tilesStored["tab"]=(long)tilesPlaced["tab"];
        else if(tilesPlaced["onTab"]?.Type==JTokenType.Integer){tilesStored["onTab"]=(long)tilesPlaced["onTab"];tilesStored["from"]="top";}
    }else if(tilesForGroup){
        string tilesGroup=tilesText(tilesPlaced["group"]),tilesMode=tilesText(tilesPlaced["mode"]);
        // Epicor keeps a user's groups in one ~-separated list.
        if(String.IsNullOrWhiteSpace(tilesGroup)||tilesGroup.Contains("~"))throw new Ice.BLException("An assignment must name a security group.");
        if(tilesMode!="fixed"&&tilesMode!="default")throw new Ice.BLException("An assigned tile is fixed or default.");
        tilesStored["group"]=tilesGroup;tilesStored["mode"]=tilesMode;
    }else{
        if(tilesPlaced["from"]!=null&&tilesPlaced["from"].Type!=JTokenType.Null){
            if(tilesText(tilesPlaced["from"])!="top")throw new Ice.BLException("A placed tile counts its row from the top of the page or not at all.");
            tilesStored["from"]="top";
        }
        // tab: the Home tab (a group of type "A") the user promoted the tile to. x, y, w and h stay its place on the first tab.
        if(tilesPlaced["tab"]!=null&&tilesPlaced["tab"].Type!=JTokenType.Null){
            if(tilesPlaced["tab"].Type!=JTokenType.Integer)throw new Ice.BLException("A tile's tab must be a whole number.");
            tilesStored["tab"]=(long)tilesPlaced["tab"];
        }
        // onTab: an ordinary Home tab (not the first) the tile is on, with other tiles. x, y, w and h are its place there,
        // from the top of that tab.
        if(tilesPlaced["onTab"]!=null&&tilesPlaced["onTab"].Type!=JTokenType.Null){
            if(tilesPlaced["onTab"].Type!=JTokenType.Integer)throw new Ice.BLException("A tile's tab must be a whole number.");
            if(tilesStored["tab"]!=null)throw new Ice.BLException("A tile is on a tab of its own or on another tab, not both.");
            tilesStored["onTab"]=(long)tilesPlaced["onTab"];tilesStored["from"]="top";
        }
    }
    return tilesStored;
};
// The user whose Home is worked out: the signed-in user, except in tiles.home.for.
string tilesUser=Session.UserID;
Func<JObject> tilesUserRead=()=>parseObject(this.ThisLib.UserState(tilesAppId,json(tilesUser==Session.UserID
    ?new JObject{["mode"]="read",["kind"]="preferences",["namespace"]="home",["key"]="layout"}
    :new JObject{["mode"]="read-user",["user"]=tilesUser,["kind"]="preferences",["namespace"]="home",["key"]="layout"})));
// An app's page can write its own user state directly, so a stored layout is checked again: an entry that is not a
// placed tile is left out and cannot disturb the others.
Func<JObject,JObject> tilesUserLayout=tilesObserved=>{
    // A user who has saved nothing has a null record.
    var tilesValue=(tilesObserved["record"] as JObject)?["value"] as JObject;var tilesValid=new JArray();
    foreach(var tilesInput in tilesValue?["tiles"] as JArray??new JArray())try{tilesValid.Add(tilesPlacement(tilesInput,false));}catch(Ice.BLException){}
    return new JObject{
        ["drawn"]=tilesValue?["drawn"]?.DeepClone() as JObject,["tiles"]=tilesValid,
        ["removed"]=tilesValue?["removed"]?.DeepClone() as JArray??new JArray()
    };
};
// The tiles on the Home page that are not Inlay's, as sent by the caller; they only decide where the user's own tiles fit.
Func<JToken,List<JObject>> tilesOthers=tilesPage=>{
    var tilesFound=new List<JObject>();
    foreach(var tilesInput in (tilesPage as JArray??new JArray()).OfType<JObject>())try{tilesFound.Add(tilesBox(tilesInput));}catch(Ice.BLException){}
    return tilesFound;
};
// Moves a tile down until it covers none of the others.
Action<JObject,IEnumerable<JObject>> tilesDrop=(tilesOne,tilesPlacedBefore)=>{
    JObject tilesCovered;
    do{
        tilesCovered=tilesPlacedBefore.FirstOrDefault(tilesOther=>
            (long)tilesOne["x"]<(long)tilesOther["x"]+(long)tilesOther["w"]&&(long)tilesOther["x"]<(long)tilesOne["x"]+(long)tilesOne["w"]
            &&(long)tilesOne["y"]<(long)tilesOther["y"]+(long)tilesOther["h"]&&(long)tilesOther["y"]<(long)tilesOne["y"]+(long)tilesOne["h"]);
        if(tilesCovered!=null)tilesOne["y"]=(long)tilesCovered["y"]+(long)tilesCovered["h"];
    }while(tilesCovered!=null);
};
Func<IEnumerable<JObject>,List<JObject>> tilesInOrder=tilesAny=>tilesAny.OrderBy(tilesOne=>(long)tilesOne["y"]).ThenBy(tilesOne=>(long)tilesOne["x"]).ToList();
// The Home tabs a tile can be drawn on: from the tab groups the caller sent, those that hold no other Home tile.
// No tabs sent (an older directive): none.
Func<JToken,HashSet<long>> tilesFreeTabs=tilesInput=>new HashSet<long>((tilesInput as JArray??new JArray()).OfType<JObject>()
    .Where(tilesOne=>tilesOne["tab"]?.Type==JTokenType.Integer&&(long?)tilesOne["others"]==0).Select(tilesOne=>(long)tilesOne["tab"]));
// The ordinary tabs after the first, as the Home Tiles directive sends them ("pages": each tab and its rows, a row naming
// an Inlay tile in "tile"), with the boxes of the tiles on each that are not Inlay's. A directive that sends no pages
// (an older one) knows of none, so every tile placed on one is drawn on the first tab.
Func<JToken,Dictionary<long,List<JObject>>> tilesPagesOf=tilesInput=>{
    var tilesFound=new Dictionary<long,List<JObject>>();
    foreach(var tilesPage in (tilesInput as JArray??new JArray()).OfType<JObject>()){
        if(tilesPage["tab"]?.Type!=JTokenType.Integer)continue;
        var tilesBoxes=new List<JObject>();
        foreach(var tilesRow in (tilesPage["rows"] as JArray??new JArray()).OfType<JObject>().Where(tilesRow=>tilesText(tilesRow["tile"])==null))
            try{tilesBoxes.Add(tilesBox(tilesRow));}catch(Ice.BLException){}
        tilesFound[(long)tilesPage["tab"]]=tilesBoxes;
    }
    return tilesFound;
};
// What the user sees: the fixed tiles of their groups, then the default ones they have not removed, then their own.
// A user's entry for an assigned tile moves, sizes or refreshes it. Every y in the answer counts from the top of the page.
// A tile the user promoted keeps its tab in the answer when tilesTabs is null (the Home Tiles app) or holds that tab; the
// first tile to name a tab gets it. Otherwise it goes back to the first tab, below the other Home tiles.
// A tile on another ordinary tab (onTab) stays there when tilesPages is null (the Home Tiles app) or holds that tab, below
// the tab's other tiles where it would cover one; otherwise it too goes back to the first tab.
// The first tab's GroupID when the directive or the editor sends it (first). A tile whose onTab names that tab is a tile of
// the first tab at its own place. Without it (an older directive), such a tile counts as on a tab that is not on the page.
long? tilesFirstTab=payload["first"]?.Type==JTokenType.Integer?(long?)(long)payload["first"]:null;
Func<Dictionary<string,JObject>,JObject,List<JObject>,HashSet<long>,Dictionary<long,List<JObject>>,List<JObject>> tilesEffective=(tilesCan,tilesOwn,tilesTaken,tilesTabs,tilesPages)=>{
    var tilesShown=new Dictionary<string,JObject>(StringComparer.OrdinalIgnoreCase);
    // Tiles placed from the first row below the others. An assigned tile the user moved keeps its assigned place here, so
    // the rest of the assignment stays where it was.
    var tilesBelow=new Dictionary<string,JObject>(StringComparer.OrdinalIgnoreCase);
    var tilesRemoved=new HashSet<string>(((JArray)tilesOwn["removed"]).Select(tilesText).Where(tilesOne=>tilesOne!=null),StringComparer.OrdinalIgnoreCase);
    var tilesAssigned=((registry["homeTiles"]?["assignments"] as JArray)??new JArray()).OfType<JObject>().ToList();
    // The session does not carry the user's groups, so the user record is read, and only when something is assigned.
    string tilesGroupList="";
    if(tilesAssigned.Count>0)this.CallService<Ice.Contracts.UserFileSvcContract>(svc=>{
        tilesGroupList=svc.GetByID(tilesUser).UserFile[0].GroupList??"";
    });
    var tilesGroups=new HashSet<string>(tilesGroupList.Split('~').Where(tilesGroup=>tilesGroup!=""),StringComparer.OrdinalIgnoreCase);
    // Tiles assigned to this person alone (a copied tab's app tiles) are placed below as the person's own tiles are.
    var tilesMine=tilesAssigned.Where(tilesOne=>tilesOne["user"]!=null&&String.Equals((string)tilesOne["user"],tilesUser,StringComparison.OrdinalIgnoreCase)).ToList();
    tilesAssigned=tilesAssigned.Where(tilesOne=>tilesOne["user"]==null&&tilesGroups.Contains((string)tilesOne["group"]??"")).ToList();
    foreach(string tilesMode in new[]{"fixed","default"})
        foreach(var tilesOne in tilesAssigned.Where(tilesOne=>(string)tilesOne["mode"]==tilesMode)){
            string tilesId=tilesKey(tilesOne);
            if(tilesShown.ContainsKey(tilesId)||!tilesCan.ContainsKey(tilesId)||tilesMode=="default"&&tilesRemoved.Contains(tilesId))continue;
            var tilesCopy=(JObject)tilesOne.DeepClone();tilesCopy.Remove("group");tilesShown[tilesId]=tilesBelow[tilesId]=tilesCopy;
        }
    var tilesOnTabs=new Dictionary<string,JObject>(StringComparer.OrdinalIgnoreCase);var tilesTabsUsed=new HashSet<long>();
    var tilesOnPages=new Dictionary<string,JObject>(StringComparer.OrdinalIgnoreCase);
    // The person's own tiles, then each tile assigned to them alone that they have neither placed nor removed: such a tile
    // is drawn where it was assigned, on its tab, as one of their own, and they can remove it (default).
    var tilesOwnKeys=new HashSet<string>(((JArray)tilesOwn["tiles"]).OfType<JObject>().Select(tilesKey),StringComparer.OrdinalIgnoreCase);
    var tilesPersonal=((JArray)tilesOwn["tiles"]).OfType<JObject>().Select(tilesOne=>Tuple.Create(tilesOne,false))
        .Concat(tilesMine.Where(tilesOne=>!tilesOwnKeys.Contains(tilesKey(tilesOne))&&!tilesRemoved.Contains(tilesKey(tilesOne)))
            .GroupBy(tilesOne=>tilesKey(tilesOne),StringComparer.OrdinalIgnoreCase).Select(tilesSame=>Tuple.Create(tilesSame.First(),true))).ToList();
    foreach(var tilesEntry in tilesPersonal){
        var tilesOne=tilesEntry.Item1;
        string tilesId=tilesKey(tilesOne);
        if(!tilesCan.ContainsKey(tilesId)||!tilesEntry.Item2&&!tilesShown.ContainsKey(tilesId)&&tilesRemoved.Contains(tilesId))continue;
        var tilesCopy=(JObject)tilesOne.DeepClone();tilesCopy.Remove("user");
        JObject tilesUnder;tilesShown.TryGetValue(tilesId,out tilesUnder);
        tilesCopy["mode"]=tilesEntry.Item2?(string)tilesUnder?["mode"]??"default":(string)tilesUnder?["mode"]??"user";
        if(tilesCopy["refresh"]==null&&tilesUnder?["refresh"]!=null)tilesCopy["refresh"]=tilesUnder["refresh"].DeepClone();
        if(tilesCopy["tab"]!=null){
            if(tilesTabs==null||tilesTabs.Contains((long)tilesCopy["tab"])&&tilesTabsUsed.Add((long)tilesCopy["tab"])){
                tilesShown.Remove(tilesId);tilesBelow.Remove(tilesId);tilesOnTabs[tilesId]=tilesCopy;continue;
            }
            // Its tab is gone: on the first tab, in the first row below the other Home tiles where it fits.
            tilesCopy.Remove("tab");tilesCopy.Remove("from");tilesCopy["y"]=0;
        }
        if(tilesCopy["onTab"]!=null&&tilesFirstTab!=null&&(long)tilesCopy["onTab"]==tilesFirstTab.Value){
            // Its tab is the first tab now (another was removed or moved after it): a first-tab tile at its own place.
            tilesCopy.Remove("onTab");
        }
        if(tilesCopy["onTab"]!=null){
            if(tilesPages==null||tilesPages.ContainsKey((long)tilesCopy["onTab"])){
                tilesShown.Remove(tilesId);tilesBelow.Remove(tilesId);tilesOnPages[tilesId]=tilesCopy;continue;
            }
            // Its tab is not on the page: on the first tab, at the left of the first row below the other Home tiles where
            // it fits (apps/home-tiles/layout.mjs settleTabs does the same).
            tilesCopy.Remove("onTab");tilesCopy.Remove("from");tilesCopy["x"]=0;tilesCopy["y"]=0;
        }
        tilesShown[tilesId]=tilesCopy;
        if(tilesCopy["from"]==null)tilesBelow[tilesId]=tilesCopy;
    }
    foreach(var tilesOne in tilesShown.Values.Union(tilesBelow.Values).Union(tilesOnTabs.Values).Union(tilesOnPages.Values)){
        // The app's current minimum and maximum win over a size stored before an update changed them.
        var tilesSize=tilesCan[tilesKey(tilesOne)]["size"];
        tilesOne["w"]=Math.Min(tilesColumns,Math.Max((int?)tilesSize["minWidth"]??1,Math.Min((int?)tilesSize["maxWidth"]??tilesColumns,(int)tilesOne["w"])));
        tilesOne["h"]=Math.Max((int?)tilesSize["minHeight"]??1,Math.Min((int?)tilesSize["maxHeight"]??Int32.MaxValue,(int)tilesOne["h"]));
        tilesOne["x"]=Math.Min((int)tilesOne["x"],tilesColumns-(int)tilesOne["w"]);
    }
    var tilesSettled=new List<JObject>();long tilesBottom=0,tilesShift=0;
    foreach(var tilesOne in tilesInOrder(tilesBelow.Values)){
        // Rows that are empty across the whole block are closed up (apps/home-tiles/layout.mjs does the same).
        tilesShift+=Math.Max(0,(long)tilesOne["y"]-tilesShift-tilesBottom);
        tilesOne["y"]=(long)tilesOne["y"]-tilesShift;
        tilesDrop(tilesOne,tilesSettled);
        tilesSettled.Add(tilesOne);tilesBottom=Math.Max(tilesBottom,(long)tilesOne["y"]+(long)tilesOne["h"]);
    }
    // A tile the user placed on the page keeps its row unless another Home tile is there now; the rest give way to it.
    long tilesStart=tilesTaken.Select(tilesOne=>(long)tilesOne["y"]+(long)tilesOne["h"]).DefaultIfEmpty(0).Max();
    foreach(var tilesOne in tilesShown.Values.Where(tilesOne=>tilesOne["from"]==null))tilesOne["y"]=(long)tilesOne["y"]+tilesStart;
    var tilesFinal=new List<JObject>();
    foreach(var tilesOne in tilesInOrder(tilesShown.Values.Where(tilesOne=>tilesOne["from"]!=null))
        .Concat(tilesInOrder(tilesShown.Values.Where(tilesOne=>tilesOne["from"]==null)))){
        tilesDrop(tilesOne,tilesTaken.Concat(tilesFinal));
        tilesFinal.Add(tilesOne);
    }
    // On each other tab: a tile keeps its row unless a tile is there; then it moves down until it covers none.
    var tilesPageFinal=new List<JObject>();
    foreach(var tilesTab in tilesOnPages.Values.GroupBy(tilesOne=>(long)tilesOne["onTab"])){
        var tilesHere=new List<JObject>();List<JObject> tilesBoxes=null;
        if(tilesPages!=null)tilesPages.TryGetValue(tilesTab.Key,out tilesBoxes);
        foreach(var tilesOne in tilesInOrder(tilesTab)){tilesDrop(tilesOne,(tilesBoxes??new List<JObject>()).Concat(tilesHere));tilesHere.Add(tilesOne);}
        tilesPageFinal.AddRange(tilesHere);
    }
    return tilesInOrder(tilesFinal).Concat(tilesOnTabs.Values).Concat(tilesPageFinal).ToList();
};
// drawn: the Home page that last saved the layout, where it showed each tile then (places), and the assignments
// at that time (assigned). changed: the layout was saved in the Home Tiles app after that.
Action<JArray,JArray,string,JObject> tilesUserWrite=(tilesSaved,tilesGone,tilesRevision,tilesDrawnPage)=>{
    mayHaveCommitted=true;
    this.ThisLib.UserState(tilesAppId,json(new JObject{
        ["mode"]="write",["kind"]="preferences",["namespace"]="home",["key"]="layout",
        ["operationId"]=Guid.NewGuid().ToString(),["expectedNativeRevision"]=tilesRevision,
        ["intent"]=new JObject{["action"]="set",["policy"]="ordinary",["record"]=new JObject{
            ["key"]="layout",["schemaVersion"]=1,["reset"]=tilesSaved.Count+tilesGone.Count==0,
            ["value"]=new JObject{["tiles"]=tilesSaved,["removed"]=tilesGone,["drawn"]=tilesDrawnPage}
        }}
    }));
};
Func<JObject> tilesListing=()=>{
    var tilesCan=tilesAvailable();var tilesObserved=tilesUserRead();var tilesOwn=tilesUserLayout(tilesObserved);
    return new JObject{
        // onTabs: this library keeps a tile on any ordinary tab (onTab), so the editor may place one there.
        // pages: the editor's other ordinary tabs and their Kinetic tiles, so a tile is shown where Home draws it; without
        // them every tile stays on its tab where it is stored.
        ["admin"]=admin,["onTabs"]=true,["available"]=new JArray(tilesCan.Values),
        ["layout"]=new JArray(tilesEffective(tilesCan,tilesOwn,tilesOthers(payload["page"]),null,payload["pages"] is JArray?tilesPagesOf(payload["pages"]):null)),
        ["user"]=tilesOwn,["userRevision"]=tilesObserved["nativeRevision"]?.DeepClone(),
        ["assignments"]=admin?(registry["homeTiles"]?["assignments"]?.DeepClone()??new JArray()):null,
        ["overrides"]=admin?(registry["homeTiles"]?["overrides"]?.DeepClone()??new JObject()):null,
        ["hash"]=admin?registryHash:null,
        // loader: the address of an app tile on Home with __ARGS__ in place of its tile, so the editor can show an app tile
        // live on a Home page that has drawn none yet. In every listing, since a save answers with one and the editor keeps
        // it. The tile it names still asks tiles.open, which checks access.
        ["loader"]="javascript:"+tilesLoader
    };
};

// The tile an app declares, while the app is active and the user may open it; else a refusal.
Func<string,string,Tuple<JObject,JObject,JObject>> tilesFind=(tilesFindApp,tilesFindTile)=>{
    var tilesApp=apps[tilesFindApp??""] as JObject;var tilesVersion=tilesActive(tilesApp);
    var tilesOne=tilesDeclared(tilesVersion).FirstOrDefault(tilesDeclaredOne=>String.Equals((string)tilesDeclaredOne["id"],tilesFindTile,StringComparison.OrdinalIgnoreCase));
    if(tilesOne==null)throw new Ice.BLException("This tile is not available now.");
    checkApp(tilesApp);
    return Tuple.Create(tilesApp,tilesVersion,tilesOne);
};
// Tile content: values an administrator stores for one tile. They are one setting of the tile's app, "tile-<tile id>",
// holding JSON text, so they share the app's protected settings row: only a security manager changes them, and a save
// made from an older read is refused.
Func<string,JObject,JObject,JObject,JObject> tilesSettings=(tilesSettingsApp,tilesApp,tilesVersion,tilesChange)=>{
    var tilesConfiguration=(JObject)((tilesVersion["metadata"]?["configuration"] as JObject)??new JObject()).DeepClone();
    foreach(var tilesOne in tilesDeclared(tilesVersion))if(tilesOne["content"]!=null)tilesConfiguration["tile-"+(string)tilesOne["id"]]="";
    if(tilesChange!=null&&tilesVersion["metadata"]?["dataHistory"]?["keepRevisions"]!=null)tilesChange["keepRevisions"]=tilesVersion["metadata"]["dataHistory"]["keepRevisions"].DeepClone();
    if(tilesChange!=null)mayHaveCommitted=true;
    var tilesResponse=this.ThisLib.Data(tilesSettingsApp,tilesChange==null?"read":"update",json(tilesConfiguration),
        json(tilesVersion["metadata"]?["seedData"] as JObject??new JObject()),json(tilesChange??new JObject()),(string)tilesApp["accessMenu"]);
    if(!tilesResponse.oSuccess)throw new Ice.BLException(tilesResponse.oMessage);
    return parseObject(tilesResponse.oData);
};
Func<JObject,JObject,JObject> tilesContentOf=(tilesStored,tilesOne)=>{
    string tilesStoredText=tilesText(tilesStored["settings"]?["tile-"+(string)tilesOne["id"]]);
    try{return String.IsNullOrEmpty(tilesStoredText)?new JObject():parseObject(tilesStoredText);}catch(Newtonsoft.Json.JsonException){return new JObject();}
};
// A provider descriptor as src/provider-loader.mjs hashes it: JSON.stringify of the parsed descriptor with object keys
// sorted. JavaScript keeps integer-like keys first in numeric order and the others in UTF-16 order, writes numbers in
// its shortest form (100.0 as 100, 1e21 as 1e+21) and escapes only quotes, backslashes, control characters and lone
// surrogates. The server's JSON reader turns a lone surrogate escape into U+FFFD, so a descriptor holding one gets a
// different digest and its pin is refused.
Func<string,string> tilesJsString=tilesRaw=>{
    var tilesOut=new System.Text.StringBuilder("\"");
    for(int tilesIndex=0;tilesIndex<tilesRaw.Length;tilesIndex++){
        char tilesChar=tilesRaw[tilesIndex];
        bool tilesLone=Char.IsHighSurrogate(tilesChar)?!(tilesIndex+1<tilesRaw.Length&&Char.IsLowSurrogate(tilesRaw[tilesIndex+1]))
            :Char.IsLowSurrogate(tilesChar)&&!(tilesIndex>0&&Char.IsHighSurrogate(tilesRaw[tilesIndex-1]));
        if(tilesChar=='"')tilesOut.Append("\\\"");else if(tilesChar=='\\')tilesOut.Append("\\\\");
        else if(tilesChar=='\b')tilesOut.Append("\\b");else if(tilesChar=='\f')tilesOut.Append("\\f");
        else if(tilesChar=='\n')tilesOut.Append("\\n");else if(tilesChar=='\r')tilesOut.Append("\\r");
        else if(tilesChar=='\t')tilesOut.Append("\\t");
        else if(tilesChar<' '||tilesLone)tilesOut.Append("\\u").Append(((int)tilesChar).ToString("x4"));
        else tilesOut.Append(tilesChar);
    }
    return tilesOut.Append('"').ToString();
};
Func<double,string> tilesJsNumber=tilesNumber=>{
    if(tilesNumber==0)return "0";
    // The shortest digits that read back as the same double, and n, the power of ten of the point: 0.d1d2... x 10^n.
    string tilesRound=Math.Abs(tilesNumber).ToString("R",System.Globalization.CultureInfo.InvariantCulture);
    int tilesE=tilesRound.IndexOfAny(new[]{'E','e'}),tilesPower=tilesE<0?0:Int32.Parse(tilesRound.Substring(tilesE+1),System.Globalization.CultureInfo.InvariantCulture);
    string tilesMantissa=tilesE<0?tilesRound:tilesRound.Substring(0,tilesE);
    int tilesPoint=tilesMantissa.IndexOf('.');
    string tilesDigits=tilesMantissa.Replace(".","");
    int tilesN=(tilesPoint<0?tilesMantissa.Length:tilesPoint)+tilesPower,tilesLead=tilesDigits.Length-tilesDigits.TrimStart('0').Length;
    tilesDigits=tilesDigits.Trim('0');tilesN-=tilesLead;
    int tilesK=tilesDigits.Length;
    string tilesWritten=tilesK<=tilesN&&tilesN<=21?tilesDigits+new string('0',tilesN-tilesK)
        :0<tilesN&&tilesN<=21?tilesDigits.Substring(0,tilesN)+"."+tilesDigits.Substring(tilesN)
        :-6<tilesN&&tilesN<=0?"0."+new string('0',-tilesN)+tilesDigits
        :tilesDigits.Substring(0,1)+(tilesK>1?"."+tilesDigits.Substring(1):"")+"e"+(tilesN-1>=0?"+":"-")+Math.Abs(tilesN-1);
    return (tilesNumber<0?"-":"")+tilesWritten;
};
Func<string,bool> tilesIndexKey=tilesName=>tilesName=="0"||tilesName.Length>0&&tilesName.Length<=10&&tilesName[0]>='1'&&tilesName[0]<='9'
    &&tilesName.All(tilesDigit=>tilesDigit>='0'&&tilesDigit<='9')&&Int64.Parse(tilesName,System.Globalization.CultureInfo.InvariantCulture)<4294967295L;
Func<JToken,string> tilesCanonical=null;
tilesCanonical=tilesValue=>tilesValue is JObject
    ?"{"+String.Join(",",((JObject)tilesValue).Properties()
        .OrderBy(tilesPart=>tilesIndexKey(tilesPart.Name)?0:1)
        .ThenBy(tilesPart=>tilesIndexKey(tilesPart.Name)?Int64.Parse(tilesPart.Name,System.Globalization.CultureInfo.InvariantCulture):0)
        .ThenBy(tilesPart=>tilesPart.Name,StringComparer.Ordinal)
        .Select(tilesPart=>tilesJsString(tilesPart.Name)+":"+tilesCanonical(tilesPart.Value)))+"}"
    :tilesValue is JArray?"["+String.Join(",",tilesValue.Select(tilesCanonical))+"]"
    :tilesValue.Type==JTokenType.String?tilesJsString((string)tilesValue)
    // Read from the written digits, which rounds a large integer to the nearest double as JavaScript does.
    :tilesValue.Type==JTokenType.Integer||tilesValue.Type==JTokenType.Float?tilesJsNumber(Double.Parse(
        tilesValue.ToString(Newtonsoft.Json.Formatting.None),System.Globalization.CultureInfo.InvariantCulture))
    :tilesValue.ToString(Newtonsoft.Json.Formatting.None);
// The fields a view reads from each row: the first name of each field path.
Func<JToken,HashSet<string>> tilesViewFields=tilesView=>{
    var tilesFound=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    foreach(var tilesPart in new[]{tilesView,tilesView?["kpi"],tilesView?["chart"],tilesView?["list"]}.OfType<JObject>()){
        foreach(string tilesName in new[]{"value","label"})if(tilesText(tilesPart[tilesName])!=null)tilesFound.Add(tilesText(tilesPart[tilesName]).Split('.')[0]);
        foreach(var tilesColumn in (tilesPart["columns"] as JArray??new JArray()).OfType<JObject>())
            if(tilesText(tilesColumn["field"])!=null)tilesFound.Add(tilesText(tilesColumn["field"]).Split('.')[0]);
    }
    return tilesFound;
};
// Changes with every change of the group assignments.
Func<string> tilesAssignedHash=()=>hash(utf8(json(registry["homeTiles"]?["assignments"]??new JArray())));
// Where a tile is: its tab alone when it has one, its place on another tab ("on", the tab, then x, y, w, h), else its
// place on the first tab.
Func<JObject,JArray> tilesAt=tilesOne=>tilesOne["tab"]!=null?new JArray((long)tilesOne["tab"])
    :tilesOne["onTab"]!=null?new JArray("on",(long)tilesOne["onTab"],(long)tilesOne["x"],(long)tilesOne["y"],(long)tilesOne["w"],(long)tilesOne["h"])
    :new JArray((long)tilesOne["x"],(long)tilesOne["y"],(long)tilesOne["w"],(long)tilesOne["h"]);
if(operation=="tiles.home"){
    // Called by the Home Tiles directive on ShellLayout.GetHomePageForUser. No access to the editor is needed: a user
    // sees the tiles assigned to their groups either way.
    var tilesCan=tilesAvailable();string tilesDrawn=Guid.NewGuid().ToString("N");string tilesAssigned=tilesAssignedHash();
    var tilesObserved=tilesCan.Count==0?null:tilesUserRead();
    // edit: whether the user may open Home Tiles, by the same rule as any app (checkApp). The directive then adds the Edit Home
    // row with editPath as its address; a user who may not gets neither.
    bool tilesEdit=tilesAllowed(tilesHomeApp);
    // promote: whether Home may offer to move a tile to a tab of its own. Only a user with a layout of their own can keep one.
    result=new JObject{["edit"]=tilesEdit,["editPath"]=tilesEdit?"javascript:"+tilesEditLoader:null,["promote"]=tilesCan.Count>0&&tilesEdit,["tiles"]=new JArray(tilesCan.Count==0?new List<JObject>():tilesEffective(tilesCan,tilesUserLayout(tilesObserved),tilesOthers(payload["page"]),tilesFreeTabs(payload["tabs"]),tilesPagesOf(payload["pages"])).Select(tilesOne=>{
        // at: where the tile is drawn, on the page drawn. revision and assigned: the stored layout and the assignments it was
        // drawn from. Home sends the address back with a layout save, which shows what the user moved and what has changed since.
        var tilesArguments=new JObject{["app"]=tilesOne["app"].DeepClone(),["tile"]=tilesOne["tile"].DeepClone(),["refresh"]=tilesOne["refresh"]?.DeepClone(),["at"]=tilesAt(tilesOne),["drawn"]=tilesDrawn,["revision"]=tilesObserved["nativeRevision"]?.DeepClone(),["assigned"]=tilesAssigned};
        return new JObject{
            ["title"]=tilesCan[tilesKey(tilesOne)]["title"].DeepClone(),
            ["x"]=tilesOne["x"].DeepClone(),["y"]=tilesOne["y"].DeepClone(),["w"]=tilesOne["w"].DeepClone(),["h"]=tilesOne["h"].DeepClone(),
            ["tab"]=tilesOne["tab"]?.DeepClone(),["onTab"]=tilesOne["onTab"]?.DeepClone(),["path"]="javascript:"+tilesLoader.Replace("__ARGS__",Convert.ToBase64String(utf8(json(tilesArguments))))
        };
    }).ToList())};
}else if(operation=="tiles.home.for"){
    // Security administrators: the Inlay tiles another user's Home shows, for a read-only preview. The user's own layout
    // and their groups' assignments are theirs. Whether the user may open each tile's app is not worked out here: that
    // check runs in Epicor security for the signed-in session, so every tile is marked access "unchecked". Nothing runs:
    // the answer has no loader, and no tile's data is read.
    string tilesFor=tilesText(payload["user"]);
    if(String.IsNullOrWhiteSpace(tilesFor))throw new Ice.BLException("Name the user whose Home to show.");
    // The user must exist. The ID is used as given: user IDs match without letter case, both here and in UserState.
    try{
        this.CallService<Ice.Contracts.UserFileSvcContract>(svc=>svc.GetByID(tilesFor));
    }catch(Ice.Common.RecordNotFoundException){throw new Ice.BLException("There is no user "+tilesFor+".");}
    tilesUser=tilesFor;
    var tilesCan=tilesAvailable();var tilesOwnFor=tilesUserLayout(tilesUserRead());
    var tilesShownFor=tilesCan.Count==0?new List<JObject>()
        :tilesEffective(tilesCan,tilesOwnFor,tilesOthers(payload["page"]),tilesFreeTabs(payload["tabs"]),tilesPagesOf(payload["pages"]));
    // highestTab: the highest tab any stored tile of the user names, shown or not, so a tab an administrator adds never
    // takes the number of a tab a tile is waiting for (one whose Kinetic save failed).
    long tilesHighestTab=((JArray)tilesOwnFor["tiles"]).OfType<JObject>().SelectMany(tilesOne=>new[]{tilesOne["tab"],tilesOne["onTab"]})
        .Where(tilesOne=>tilesOne?.Type==JTokenType.Integer).Select(tilesOne=>(long)tilesOne).DefaultIfEmpty(0).Max();
    result=new JObject{["user"]=tilesUser,["highestTab"]=tilesHighestTab,["tiles"]=new JArray(tilesShownFor.Select(tilesOne=>new JObject{
        ["app"]=tilesOne["app"].DeepClone(),["tile"]=tilesOne["tile"].DeepClone(),
        ["appName"]=tilesCan[tilesKey(tilesOne)]["appName"]?.DeepClone(),["title"]=tilesCan[tilesKey(tilesOne)]["title"].DeepClone(),
        ["x"]=tilesOne["x"].DeepClone(),["y"]=tilesOne["y"].DeepClone(),["w"]=tilesOne["w"].DeepClone(),["h"]=tilesOne["h"].DeepClone(),
        ["tab"]=tilesOne["tab"]?.DeepClone(),["onTab"]=tilesOne["onTab"]?.DeepClone(),["mode"]=tilesOne["mode"]?.DeepClone(),["access"]="unchecked"
    }).ToList())};
}else if(operation=="tiles.home.put"){
    // Called by the Home Tiles directive on ShellLayout.UpdateHomePageForUser with every tile in the first group. Only the
    // position and size of tiles the user already has are taken: a tile that is missing here is not removed, and an
    // address the user edited cannot add one.
    var tilesCan=tilesAvailable();var tilesTaken=new List<JObject>();
    var tilesObserved=tilesUserRead();var tilesOwn=tilesUserLayout(tilesObserved);string tilesDrawn=null;bool tilesCurrent=false;
    Func<string,JObject> tilesEntryOf=tilesId=>((JArray)tilesOwn["tiles"]).OfType<JObject>().FirstOrDefault(tilesOne=>String.Equals(tilesKey(tilesOne),tilesId,StringComparison.OrdinalIgnoreCase));
    var tilesSent=new Dictionary<string,JObject>(StringComparer.OrdinalIgnoreCase);var tilesMoved=new List<string>();
    // The first tab's rows, then the rows of the other ordinary tabs, each marked with its tab (onTab).
    var tilesPagesSent=tilesPagesOf(payload["pages"]);
    var tilesRowsSent=(payload["page"] as JArray??new JArray()).OfType<JObject>().Select(tilesRow=>Tuple.Create(tilesRow,(long?)null))
        .Concat((payload["pages"] as JArray??new JArray()).OfType<JObject>().Where(tilesPage=>tilesPage["tab"]?.Type==JTokenType.Integer)
            .SelectMany(tilesPage=>(tilesPage["rows"] as JArray??new JArray()).OfType<JObject>().Where(tilesRow=>tilesText(tilesRow["tile"])!=null)
                .Select(tilesRow=>Tuple.Create(tilesRow,(long?)(long)tilesPage["tab"])))).ToList();
    foreach(var tilesSentRow in tilesRowsSent){
        var tilesRow=tilesSentRow.Item1;
        JObject tilesNamed=null,tilesPlace;
        try{tilesNamed=JObject.Parse(System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(tilesText(tilesRow["tile"])??"")));}
        catch(FormatException){}catch(Newtonsoft.Json.JsonException){}
        try{tilesPlace=tilesBox(tilesRow);}catch(Ice.BLException){continue;}
        // A row on a tab of its own (tab: that group) is sent only when it is one of Inlay's.
        if(tilesRow["tab"]?.Type==JTokenType.Integer)tilesPlace["tab"]=(long)tilesRow["tab"];
        else if(tilesSentRow.Item2!=null)tilesPlace["onTab"]=tilesSentRow.Item2.Value;
        string tilesId=tilesText(tilesNamed?["app"])+"/"+tilesText(tilesNamed?["tile"]);
        if(tilesId=="/"){if(tilesPlace["tab"]==null&&tilesPlace["onTab"]==null)tilesTaken.Add(tilesPlace);continue;}
        if(!tilesCan.ContainsKey(tilesId)||tilesSent.ContainsKey(tilesId))continue;
        // A directive that sends no pages (an older one) drew a tile stored on another tab on the first tab, only for want
        // of that tab: its place there is not taken, so its tab and place stay as stored.
        if(!(payload["pages"] is JArray)&&tilesEntryOf(tilesId)?["onTab"]!=null)continue;
        tilesSent[tilesId]=tilesPlace;
        // Home does not read its page again after a save. If this page also made the last save on Home, the tile was where
        // it showed it then; otherwise it was where the page drew it.
        tilesDrawn=tilesText(tilesNamed["drawn"])??tilesDrawn;
        var tilesLast=tilesOwn["drawn"] as JObject;if(tilesDrawn==null||tilesText(tilesLast?["page"])!=tilesDrawn)tilesLast=null;
        // False when the layout or the assignments were changed elsewhere after this page last showed them.
        tilesCurrent=tilesText((tilesLast??tilesNamed)["assigned"])==tilesAssignedHash()
            &&(tilesLast!=null&&tilesLast["changed"]==null||tilesText(tilesNamed["revision"])==tilesText(tilesObserved["nativeRevision"]));
        var tilesWas=(tilesLast?["places"] as JObject)?[tilesId] as JArray??tilesNamed["at"] as JArray;
        if(tilesWas!=null&&!JToken.DeepEquals(tilesWas,tilesAt(tilesPlace)))tilesMoved.Add(tilesId);
    }
    // Home keeps only the tab groups a save sends, so a tab that is not among them is gone (removed, or emptied because
    // its tile was not on the page). Its tile goes back to the first tab, below the other Home tiles. No tabs sent (an
    // older directive): nothing is known about them.
    bool tilesTabsGone=false;
    if(payload["tabs"] is JArray&&tilesAllowed(tilesHomeApp)){
        var tilesTabsKept=new HashSet<long>(((JArray)payload["tabs"]).OfType<JObject>().Where(tilesOne=>tilesOne["tab"]?.Type==JTokenType.Integer).Select(tilesOne=>(long)tilesOne["tab"]));
        // A tab Home shows with another of Inlay's tiles on it is that tile's now.
        var tilesTabTile=tilesSent.Where(tilesOne=>tilesOne.Value["tab"]!=null).GroupBy(tilesOne=>(long)tilesOne.Value["tab"]).ToDictionary(tilesOne=>tilesOne.Key,tilesOne=>tilesOne.First().Key);
        string tilesHolder;
        foreach(var tilesEntry in ((JArray)tilesOwn["tiles"]).OfType<JObject>().Where(tilesOne=>tilesOne["tab"]!=null&&(!tilesTabsKept.Contains((long)tilesOne["tab"])
            ||tilesTabTile.TryGetValue((long)tilesOne["tab"],out tilesHolder)&&!String.Equals(tilesHolder,tilesKey(tilesOne),StringComparison.OrdinalIgnoreCase))).ToList()){
            tilesEntry.Remove("tab");tilesEntry.Remove("from");tilesEntry["y"]=0;tilesTabsGone=true;
        }
        // The same for a tile on another ordinary tab, when the directive sends those tabs: one not sent is gone.
        if(payload["pages"] is JArray)
            foreach(var tilesEntry in ((JArray)tilesOwn["tiles"]).OfType<JObject>().Where(tilesOne=>tilesOne["onTab"]!=null&&!tilesPagesSent.ContainsKey((long)tilesOne["onTab"])).ToList()){
                // A tile on the tab that is first now stays at its place there; another's tab is gone.
                if(tilesFirstTab==null||(long)tilesEntry["onTab"]!=tilesFirstTab.Value){tilesEntry.Remove("from");tilesEntry["x"]=0;tilesEntry["y"]=0;}
                tilesEntry.Remove("onTab");tilesTabsGone=true;
            }
    }
    var tilesTabs=tilesFreeTabs(payload["tabs"]);
    result=new JObject{["saved"]=false};
    // After a save and a reload every tile is where the user last saw it. A user without access to Home Tiles has no layout
    // of their own: moving a tile is refused, and any other save stores nothing.
    if(tilesMoved.Count>0)checkApp(tilesHomeApp);
    else if(!tilesCurrent||!tilesAllowed(tilesHomeApp))tilesSent.Clear();
    if(tilesSent.Count>0){
        var tilesHas=new HashSet<string>(tilesEffective(tilesCan,tilesOwn,tilesTaken,tilesTabs,tilesPagesSent).Select(tilesKey),StringComparer.OrdinalIgnoreCase);
        tilesMoved=tilesMoved.Where(tilesHas.Contains).ToList();
        // With a moved tile, those that have an entry of their own are stored as shown too. Any other tile gets an entry only
        // if it would be drawn somewhere else now; without one, an assigned tile keeps following its assignment. A new entry
        // can shift the rest, so they are checked again until no place is left to store.
        var tilesKeep=tilesSent.Keys.Where(tilesId=>tilesMoved.Count>0&&tilesHas.Contains(tilesId)&&(tilesMoved.Contains(tilesId)||tilesEntryOf(tilesId)!=null)).ToList();
        while(true){
            foreach(string tilesId in tilesKeep){
                var tilesEntry=tilesEntryOf(tilesId);
                if(tilesEntry==null){
                    tilesEntry=new JObject{["app"]=tilesCan[tilesId]["app"].DeepClone(),["tile"]=tilesCan[tilesId]["tile"].DeepClone()};
                    ((JArray)tilesOwn["tiles"]).Add(tilesEntry);
                }
                // Promote keeps the row's place and size, so a promoted tile keeps the place it had on the first tab.
                tilesEntry.Merge(tilesSent[tilesId]);if(tilesSent[tilesId]["tab"]==null)tilesEntry.Remove("tab");
                if(tilesSent[tilesId]["onTab"]==null)tilesEntry.Remove("onTab");
                tilesEntry["from"]="top";result["saved"]=true;
            }
            if(!tilesCurrent&&tilesMoved.Count==0)break;
            tilesKeep=tilesEffective(tilesCan,tilesOwn,tilesTaken,tilesTabs,tilesPagesSent).Where(tilesOne=>{
                JObject tilesPlace;if(!tilesSent.TryGetValue(tilesKey(tilesOne),out tilesPlace)||JToken.DeepEquals(tilesAt(tilesOne),tilesAt(tilesPlace)))return false;
                // Already stored there, but another Home tile covers the place or the app's sizes changed.
                var tilesEntry=tilesEntryOf(tilesKey(tilesOne));
                return tilesEntry==null||tilesEntry["from"]==null||!JToken.DeepEquals(tilesAt(tilesEntry),tilesAt(tilesPlace));
            }).Select(tilesKey).ToList();
            if(tilesKeep.Count==0)break;
        }
        if((bool)result["saved"])tilesUserWrite((JArray)tilesOwn["tiles"],(JArray)tilesOwn["removed"],tilesText(tilesObserved["nativeRevision"]),
            new JObject{["page"]=tilesDrawn,["assigned"]=tilesAssignedHash(),["places"]=new JObject(tilesSent.Select(tilesOne=>new JProperty(tilesOne.Key,tilesAt(tilesOne.Value))))});
    }
    if(tilesTabsGone&&!(bool)result["saved"]){
        tilesUserWrite((JArray)tilesOwn["tiles"],(JArray)tilesOwn["removed"],tilesText(tilesObserved["nativeRevision"]),tilesOwn["drawn"] as JObject);
        result["saved"]=true;
    }
}else if(operation=="tiles.list"){
    checkApp(tilesHomeApp);result=tilesListing();
}else if(operation=="tiles.open"){
    // What one tile needs to draw itself. runtime: the hash of the script the page already holds, if any.
    string tilesOpenId=tilesText(payload["tileId"]);var tilesOpenApp=apps[appId] as JObject;var tilesOpenVersion=tilesActive(tilesOpenApp);
    var tilesOpen=tilesDeclared(tilesOpenVersion).FirstOrDefault(tilesOne=>String.Equals((string)tilesOne["id"],tilesOpenId,StringComparison.OrdinalIgnoreCase));
    if(tilesOpen==null)throw new Ice.BLException("This tile is not available now.");
    checkApp(tilesOpenApp);
    var tilesData=tilesOpen["data"]?.DeepClone() as JObject;
    // An administrator's own query in place of the tile's (tiles.override.put). The runtime checks every read for the
    // fields the view names, because a query can change after it was checked.
    var tilesOverride=(registry["homeTiles"]?["overrides"] as JObject)?[appId+"/"+(string)tilesOpen["id"]] as JObject;
    if(tilesOverride!=null&&tilesData!=null&&(string)tilesData["source"]!="content")
        tilesData=new JObject{["source"]=tilesOverride["source"].DeepClone(),["id"]=tilesOverride["id"].DeepClone()};
    else tilesOverride=null;
    if((string)tilesData?["source"]=="function"){
        // An app's own Functions are installed under generated names; a shared library keeps its own.
        var tilesBinding=((tilesOpenVersion["bindings"] as JArray)??new JArray()).OfType<JObject>().Where(tilesOne=>
            (string)tilesOne["kind"]=="function"&&(bool?)tilesOne["owned"]==true&&(string)tilesOne["library"]==(string)tilesData["library"]).ToList();
        if(tilesBinding.Count>0){
            string tilesFunction=(string)tilesData["function"];
            tilesData["library"]=tilesBinding[0]["installedLibrary"].DeepClone();
            tilesData["function"]=tilesBinding.Select(tilesOne=>(string)tilesOne["functionEndpoints"]?[tilesFunction]
                ??((string)tilesOne["function"]==tilesFunction?(string)tilesOne["installedFunction"]:null))
                .FirstOrDefault(tilesOne=>!String.IsNullOrEmpty(tilesOne))??tilesFunction;
        }
    }
    string tilesMenu=tilesText(tilesOpen["open"]?["menuId"]),tilesTarget=tilesText(tilesOpen["open"]?["app"]);
    if(tilesTarget!=null){
        tilesMenu=null;
        // The first menu item of the target app that this user can reach and may open. None: a click does nothing.
        var tilesTargetApp=apps[tilesTarget] as JObject;
        if(tilesActive(tilesTargetApp)!=null&&tilesAllowed(tilesTargetApp)){
            Func<string,bool> tilesPasses=tilesCode=>!String.IsNullOrWhiteSpace(tilesCode)
                &&Ice.TableCache.SecurityTableCache.GetByKey(company,tilesCode)!=null&&Ice.Manager.Security.CheckSecurityAccess(tilesCode);
            tilesMenu=(string)describeAppItems(tilesTargetApp).OfType<JObject>().FirstOrDefault(tilesItem=>accessItemReachable(tilesItem)
                &&tilesPasses((string)tilesItem["securityCode"])
                &&((JArray)tilesItem["folders"]).All(tilesFolder=>tilesPasses((string)tilesFolder["securityCode"])))?["id"];
        }
    }
    string tilesModule=tilesText(tilesOpen["view"]["module"]);
    string tilesRuntimeHash=hash(utf8(tilesRuntime));
    // Providers a custom view uses: names from the app's own providers declaration, each a shared package. A revision
    // is immutable, so the page sends the revisions it already holds and gets only the others. The view gets the entry
    // script; files a provider reads later (map data, for example) are not delivered to tiles.
    var tilesProviders=new JObject();
    foreach(string tilesAlias in ((tilesOpen["view"]["providers"] as JArray)??new JArray()).Select(tilesText)){
        var tilesDeclaration=tilesOpenVersion["providers"]?[tilesAlias] as JObject;string tilesPackageAlias=tilesText(tilesDeclaration?["alias"]);
        var tilesPackage=tilesPackageAlias==null?null:resourceDeclarations(tilesOpenVersion)?[tilesPackageAlias] as JObject;
        if(tilesText(tilesDeclaration?["source"])!="shared"||tilesPackage==null)
            throw new Ice.BLException("This tile uses the provider "+tilesAlias+", which its app does not declare as a shared package.");
        var tilesSelected=selectResourceVersion(tilesPackage,true);
        // The key names the selected revision and every part of the declaration checked below, so a page that already
        // holds a key was sent text that passed these checks for this same declaration.
        string tilesHeld=tilesText(payload["providers"]?[tilesAlias]);
        string tilesSelectedKey=hash(utf8(json(new JArray((string)tilesSelected["appId"],(string)tilesSelected["revision"],
            tilesText(tilesDeclaration["root"])??"/",tilesText(tilesDeclaration["id"]),tilesText(tilesDeclaration["profile"]),
            tilesText(tilesDeclaration["contract"]),tilesText(tilesDeclaration["artifactDigest"])))));
        if(tilesHeld==tilesSelectedKey){tilesProviders[tilesAlias]=new JObject{["key"]=tilesSelectedKey};continue;}
        var tilesProviderFiles=UsePackageContext(acquireVersion(apps[(string)tilesSelected["appId"]]["versions"][(string)tilesSelected["revision"]] as JObject));
        string tilesRoot=(tilesText(tilesDeclaration["root"])??"/").TrimStart('/');
        var tilesDescriptor=parseObject(System.Text.Encoding.UTF8.GetString(tilesProviderFiles.Read(tilesRoot+"provider.json")));
        string tilesEntry=tilesText(tilesDescriptor["initialization"]?["entry"]);var tilesEntryInfo=tilesEntry==null?null:tilesDescriptor["inventory"]?[tilesEntry] as JObject;
        if(tilesText(tilesDescriptor["contract"])!="inlay/provider/1"||tilesText(tilesDescriptor["initialization"]?["kind"])!="scoped-factory"||tilesEntryInfo==null
            ||tilesEntry.StartsWith("/")||tilesEntry.Contains(".."))
            throw new Ice.BLException("The provider "+tilesAlias+" is not a provider this tile can load.");
        foreach(string tilesCheck in new[]{"id","profile"})
            if(tilesText(tilesDeclaration[tilesCheck])!=null&&tilesText(tilesDeclaration[tilesCheck])!=tilesText(tilesDescriptor[tilesCheck]))
                throw new Ice.BLException("The installed provider "+tilesAlias+" is not the one its app declares.");
        if(tilesText(tilesDeclaration["contract"])!=null&&tilesText(tilesDeclaration["contract"])!=tilesText(tilesDescriptor["apiContract"]))
            throw new Ice.BLException("The installed provider "+tilesAlias+" is not the one its app declares.");
        // A declaration that pins the provider's descriptor digest is checked as the browser's provider loader checks it.
        if(tilesText(tilesDeclaration["artifactDigest"])!=null&&hash(utf8(tilesCanonical(tilesDescriptor)))!=tilesText(tilesDeclaration["artifactDigest"]))
            throw new Ice.BLException("The installed provider "+tilesAlias+" is not the one its app declares.");
        var tilesEntryBytes=tilesProviderFiles.Read(tilesRoot+tilesEntry);
        if(tilesEntryBytes.Length!=(long?)tilesEntryInfo["bytes"]||hash(tilesEntryBytes)!=tilesText(tilesEntryInfo["sha256"]))
            throw new Ice.BLException("The provider "+tilesAlias+" failed its integrity check.");
        tilesProviders[tilesAlias]=new JObject{["key"]=tilesSelectedKey,["text"]=System.Text.Encoding.UTF8.GetString(tilesEntryBytes),
            ["descriptor"]=new JObject{["id"]=tilesDescriptor["id"]?.DeepClone(),["version"]=tilesDescriptor["version"]?.DeepClone(),
                ["profile"]=tilesDescriptor["profile"]?.DeepClone(),["apiContract"]=tilesDescriptor["apiContract"]?.DeepClone()}};
    }
    JObject tilesContent=null;
    if(tilesOpen["content"]!=null){
        var tilesStored=tilesSettings(appId,tilesOpenApp,tilesOpenVersion,null);
        tilesContent=new JObject{["fields"]=tilesOpen["content"]["fields"].DeepClone(),["values"]=tilesContentOf(tilesStored,tilesOpen),
            ["canEdit"]=admin,["hash"]=tilesStored["hash"]?.DeepClone()};
    }
    result=new JObject{
        ["appId"]=appId,["revision"]=tilesOpenApp["active"].DeepClone(),["tileId"]=tilesOpen["id"].DeepClone(),
        ["title"]=tilesOpen["title"].DeepClone(),["view"]=tilesOpen["view"].DeepClone(),["data"]=tilesData,
        ["refresh"]=tilesOpen["refresh"]?.DeepClone(),["menuId"]=tilesMenu,["size"]=tilesOpen["size"].DeepClone(),
        ["content"]=tilesContent,["providers"]=tilesProviders,
        ["fields"]=tilesOverride==null?null:new JArray(tilesViewFields(tilesOpen["view"])),
        // What a click passes on (docs/HOME-TILES.md "Open on a record"): the target app and its parameters, or the
        // Kinetic screen's value. Checked when the package was installed (tileProblem); only with a menu item to open.
        // A menu item that each row names ({ field }) is passed on as it is; the page reads it from the clicked row, and
        // the menu security in Kinetic applies when that item launches, as for a links field.
        ["open"]=tilesTarget==null&&tilesOpen["open"]?["menuId"] is JObject
            ?new JObject{["menuId"]=tilesOpen["open"]["menuId"].DeepClone(),["value"]=tilesOpen["open"]["value"]?.DeepClone()}
            :tilesMenu==null?null:tilesTarget!=null
            ?new JObject{["app"]=tilesTarget,["parameters"]=tilesOpen["open"]["parameters"]?.DeepClone()}
            :new JObject{["value"]=tilesOpen["open"]["value"]?.DeepClone()},
        ["module"]=tilesModule==null?null:System.Text.Encoding.UTF8.GetString(UsePackageContext(acquireVersion(tilesOpenVersion)).Read(tilesModule)),
        ["runtime"]=new JObject{["sha256"]=tilesRuntimeHash,["text"]=tilesText(payload["runtime"])==tilesRuntimeHash?null:tilesRuntime}
    };
}else if(operation=="tiles.edit"){
    // Edit Home: the script that opens the Home Tiles editor over the Home page, for a user who may open Home Tiles.
    // runtime: the hash of the script the page already holds, if any.
    checkApp(tilesHomeApp);
    string tilesEditHash=hash(utf8(tilesEditRuntime));
    result=new JObject{
        ["appId"]=tilesAppId,
        ["runtime"]=new JObject{["sha256"]=tilesEditHash,["text"]=tilesText(payload["runtime"])==tilesEditHash?null:tilesEditRuntime}
    };
}else if(operation=="tiles.content"){
    // A content tile's stored values, read again on each refresh.
    var tilesFound=tilesFind(appId,tilesText(payload["tileId"]));
    if(tilesFound.Item3["content"]==null)throw new Ice.BLException("This tile has no content.");
    var tilesStored=tilesSettings(appId,tilesFound.Item1,tilesFound.Item2,null);
    result=new JObject{["values"]=tilesContentOf(tilesStored,tilesFound.Item3),["canEdit"]=admin,["hash"]=tilesStored["hash"]?.DeepClone()};
}else if(operation=="tiles.content.put"){
    // An administrator's values for a content tile: every field is checked against its declared type, and the save is
    // refused if the app's settings changed since the tile read them (hash).
    var tilesFound=tilesFind(appId,tilesText(payload["tileId"]));var tilesFields=tilesFound.Item3["content"]?["fields"] as JObject;
    var tilesValues=payload["values"] as JObject;
    if(tilesFields==null)throw new Ice.BLException("This tile has no content.");
    if(tilesValues==null)throw new Ice.BLException("The content values must be an object.");
    var tilesClean=new JObject();
    Func<JToken,bool> tilesWords=tilesValue=>tilesValue?.Type==JTokenType.String&&!String.IsNullOrWhiteSpace((string)tilesValue);
    foreach(var tilesValue in tilesValues.Properties()){
        var tilesField=tilesFields[tilesValue.Name] as JObject;
        if(tilesField==null)throw new Ice.BLException("This tile has no content field "+tilesValue.Name+".");
        string tilesLabel=tilesText(tilesField["label"])??tilesValue.Name,tilesType=tilesText(tilesField["type"]);var tilesGiven=tilesValue.Value;
        if(tilesGiven.Type==JTokenType.Null)continue;
        DateTime tilesDay;
        bool tilesValid=tilesType=="number"?(tilesGiven.Type==JTokenType.Integer||tilesGiven.Type==JTokenType.Float&&!Double.IsNaN((double)tilesGiven)&&!Double.IsInfinity((double)tilesGiven))
            :tilesType=="text"?tilesGiven.Type==JTokenType.String
            :tilesType=="date"?tilesGiven.Type==JTokenType.String&&DateTime.TryParseExact((string)tilesGiven,"yyyy-MM-dd",System.Globalization.CultureInfo.InvariantCulture,System.Globalization.DateTimeStyles.None,out tilesDay)
            :tilesType=="messages"?tilesGiven is JArray&&((JArray)tilesGiven).All(tilesWords)
            :tilesType=="links"&&tilesGiven is JArray&&((JArray)tilesGiven).All(tilesLink=>{
                var tilesOne=tilesLink as JObject;if(tilesOne==null||!tilesWords(tilesOne["label"]))return false;
                if(tilesOne.Properties().Any(tilesPart=>tilesPart.Name!="label"&&tilesPart.Name!="menuId"&&tilesPart.Name!="url"))return false;
                // A link opens a Kinetic menu item or an https address, never a script.
                Uri tilesUri;
                return (tilesOne["menuId"]!=null)!=(tilesOne["url"]!=null)
                    &&(tilesOne["menuId"]==null||tilesOne["menuId"].Type==JTokenType.String&&System.Text.RegularExpressions.Regex.IsMatch((string)tilesOne["menuId"],"^[A-Za-z0-9_.-]+\\z"))
                    &&(tilesOne["url"]==null||tilesOne["url"].Type==JTokenType.String&&Uri.TryCreate((string)tilesOne["url"],UriKind.Absolute,out tilesUri)&&tilesUri.Scheme=="https");
            });
        if(!tilesValid)throw new Ice.BLException(tilesLabel+": "+(tilesType=="number"?"enter a number."
            :tilesType=="date"?"enter a date as year-month-day."
            :tilesType=="links"?"each link needs a label and either a menu item or an https address."
            :tilesType=="messages"?"each message needs text.":"enter text."));
        tilesClean[tilesValue.Name]=tilesGiven.DeepClone();
    }
    var tilesStored=tilesSettings(appId,tilesFound.Item1,tilesFound.Item2,new JObject{
        ["expectedHash"]=tilesText(payload["expectedHash"])??"",
        ["settings"]=new JObject{["tile-"+(string)tilesFound.Item3["id"]]=json(tilesClean)}});
    result=new JObject{["values"]=tilesContentOf(tilesStored,tilesFound.Item3),["canEdit"]=admin,["hash"]=tilesStored["hash"]?.DeepClone()};
}else if(operation=="tiles.override.put"){
    // An administrator's own BAQ, or another query of the same app, behind a tile, or null to go back to the tile's own.
    // It is run once now, as this administrator, and must return every field the tile's view names.
    var tilesFound=tilesFind(tilesText(payload["app"]),tilesText(payload["tile"]));string tilesOverrideKey=tilesText(payload["app"])+"/"+(string)tilesFound.Item3["id"];
    if(((string)payload["expectedHash"]??"")!=registryHash)throw new Ice.BLException("The registry changed. Refresh before making another change.");
    var tilesSource=tilesFound.Item3["data"] as JObject;
    if(tilesSource==null||(string)tilesSource["source"]=="content")throw new Ice.BLException("This tile's data cannot be replaced.");
    var tilesGivenData=payload["data"];JObject tilesStoredOverride=null;
    if(tilesGivenData!=null&&tilesGivenData.Type!=JTokenType.Null){
        string tilesKind=tilesText(tilesGivenData["source"]),tilesQueryId=tilesText(tilesGivenData["id"]);
        if(!(tilesGivenData is JObject)||((JObject)tilesGivenData).Properties().Any(tilesPart=>tilesPart.Name!="source"&&tilesPart.Name!="id")
            ||tilesKind!="baq"&&tilesKind!="query"||!System.Text.RegularExpressions.Regex.IsMatch(tilesQueryId??"","^[A-Za-z0-9_-]+\\z"))
            throw new Ice.BLException("Name a BAQ, or a query of the same app.");
        string tilesInstalled=tilesQueryId;
        if(tilesKind=="query"){
            var tilesBinding=((tilesFound.Item2["bindings"] as JArray)??new JArray()).OfType<JObject>().FirstOrDefault(tilesOne=>
                ((string)tilesOne["kind"]=="baq"||(string)tilesOne["kind"]=="ubaq")&&(string)tilesOne["id"]==tilesQueryId);
            if(tilesBinding==null)throw new Ice.BLException("The app does not declare the query "+tilesQueryId+".");
            tilesInstalled=(string)tilesBinding["installedQuery"];
        }
        var tilesReturned=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        this.CallService<Ice.Contracts.DynamicQuerySvcContract>(svc=>{
            var tilesExecution=svc.GetQueryExecutionParametersByID(tilesInstalled);
            Ice.BO.DynamicQuery.QueryResultDatasetHelper.PrepareForPaging(tilesExecution.ExecutionSetting,1,1);
            var tilesResults=svc.ExecuteByID(tilesInstalled,tilesExecution).Tables["Results"];
            if(tilesResults!=null)foreach(System.Data.DataColumn tilesColumn in tilesResults.Columns)tilesReturned.Add(tilesColumn.ColumnName);
        });
        var tilesMissing=tilesViewFields(tilesFound.Item3["view"]).Where(tilesName=>!tilesReturned.Contains(tilesName)).ToList();
        if(tilesMissing.Count>0)throw new Ice.BLException("That query does not return "+String.Join(", ",tilesMissing)+", which this tile shows. Nothing was changed.");
        tilesStoredOverride=new JObject{["source"]=tilesKind,["id"]=tilesQueryId};
    }
    var tilesHome=(registry["homeTiles"] as JObject)??new JObject{["schema"]=1,["assignments"]=new JArray()};
    var tilesOverrides=(tilesHome["overrides"] as JObject)??new JObject();
    if(tilesStoredOverride==null)tilesOverrides.Remove(tilesOverrideKey);else tilesOverrides[tilesOverrideKey]=tilesStoredOverride;
    if(tilesOverrides.Count==0)tilesHome.Remove("overrides");else tilesHome["overrides"]=tilesOverrides;
    if(tilesHome["overrides"]==null&&((tilesHome["assignments"] as JArray)??new JArray()).Count==0)registry.Remove("homeTiles");else registry["homeTiles"]=tilesHome;
    saveRegistry();
    result=tilesListing();
}else if(operation=="tiles.user.put"){
    checkApp(tilesHomeApp);
    var tilesCan=tilesAvailable();var tilesBefore=tilesUserLayout(tilesUserRead());
    var tilesGiven=payload["layout"] as JObject;
    if(!(tilesGiven?["tiles"] is JArray)||!(tilesGiven["removed"] is JArray))throw new Ice.BLException("A Home layout needs its tiles and its removed tiles.");
    var tilesSaved=new JArray();var tilesSeen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    foreach(var tilesInput in (JArray)tilesGiven["tiles"]){
        var tilesOne=tilesPlacement(tilesInput,false);
        if(!tilesSeen.Add(tilesKey(tilesOne)))throw new Ice.BLException("A tile can be placed once.");
        if(!tilesCan.ContainsKey(tilesKey(tilesOne)))throw new Ice.BLException("One of these tiles is not available to you now. Refresh and try again.");
        tilesSaved.Add(tilesOne);
    }
    // Only a default tile can be removed; a removal of a fixed one is dropped here and ignored when the page is built.
    var tilesFixed=new HashSet<string>(tilesEffective(tilesCan,tilesUserLayout(new JObject()),new List<JObject>(),null,null)
        .Where(tilesOne=>(string)tilesOne["mode"]=="fixed").Select(tilesKey),StringComparer.OrdinalIgnoreCase);
    var tilesGone=new JArray();
    foreach(var tilesInput in (JArray)tilesGiven["removed"]){
        string tilesId=tilesText(tilesInput);
        if(!System.Text.RegularExpressions.Regex.IsMatch(tilesId??"","^[a-z0-9][a-z0-9.-]*/[A-Za-z][A-Za-z0-9_-]*\\z"))
            throw new Ice.BLException("A removed tile must name its app and tile.");
        if(!tilesFixed.Contains(tilesId)&&tilesSeen.Add(tilesId))tilesGone.Add(tilesId);
    }
    // Tiles of an app that is unavailable just now (being updated, for example) keep their stored place.
    foreach(var tilesOne in ((JArray)tilesBefore["tiles"]).OfType<JObject>())
        if(!tilesCan.ContainsKey(tilesKey(tilesOne))&&tilesSeen.Add(tilesKey(tilesOne)))tilesSaved.Add(tilesOne.DeepClone());
    foreach(string tilesId in ((JArray)tilesBefore["removed"]).Select(tilesText).Where(tilesOne=>tilesOne!=null))
        if(!tilesCan.ContainsKey(tilesId)&&tilesSeen.Add(tilesId))tilesGone.Add(tilesId);
    var tilesLastDrawn=tilesBefore["drawn"] as JObject;if(tilesLastDrawn!=null)tilesLastDrawn["changed"]=true;
    tilesUserWrite(tilesSaved,tilesGone,tilesText(payload["userRevision"]),tilesLastDrawn);
    result=tilesListing();
}else{
    // tiles.site.put: the whole assignment list, saved with the registry hash the administrator's page was built from.
    var tilesInputs=payload["assignments"] as JArray;
    if(tilesInputs==null)throw new Ice.BLException("The assignments must be a list.");
    if(((string)payload["expectedHash"]??"")!=registryHash)throw new Ice.BLException("The registry changed. Refresh before making another change.");
    var tilesStoredList=new JArray();var tilesSeen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    foreach(var tilesInput in tilesInputs){
        var tilesOne=tilesPlacement(tilesInput,true);
        if(!tilesSeen.Add((tilesOne["user"]!=null?"user~"+(string)tilesOne["user"]:(string)tilesOne["group"])+"~"+tilesKey(tilesOne)))
            throw new Ice.BLException(tilesOne["user"]!=null?"A tile can be assigned to a person once.":"A tile can be assigned to a group once.");
        tilesStoredList.Add(tilesOne);
    }
    // Query overrides (tiles.override.put) are kept with the assignments.
    var tilesKeptOverrides=registry["homeTiles"]?["overrides"]?.DeepClone();
    if(tilesStoredList.Count==0&&tilesKeptOverrides==null)registry.Remove("homeTiles");
    else{registry["homeTiles"]=new JObject{["schema"]=1,["assignments"]=tilesStoredList};if(tilesKeptOverrides!=null)registry["homeTiles"]["overrides"]=tilesKeptOverrides;}
    saveRegistry();
    result=tilesListing();
}
