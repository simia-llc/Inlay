// Inlay's typed Ferry consumer adapter. No archive parsing or provider state access.
int packageFerryCalls = 0;
var packageFerryTimings = new List<Tuple<string,string,long,bool>>();
System.Data.DataSet PackageFerry(string operation, string plugin, JObject options)
{
    packageFerryCalls++;
    using (var request = new System.Data.DataSet()) {
    var fields = (JObject)(options ?? new JObject()).DeepClone();
    if (plugin != null) fields["plugin"] = plugin;
    Action<JObject,string> add = null;
    add = (value,path) => {
        var table = request.Tables.Add(path); var row = table.NewRow();
        foreach (var field in value.Properties()) {
            if (!System.Text.RegularExpressions.Regex.IsMatch(field.Name,"^[A-Za-z][A-Za-z0-9]*\\z")) throw new Ice.BLException("Invalid Ferry field.");
            var name = char.ToUpperInvariant(field.Name[0])+field.Name.Substring(1);
            if (field.Value is JObject child) { add(child,path=="Request"?name:path+"__"+name); continue; }
            var type = field.Value.Type;
            if (!new[]{JTokenType.String,JTokenType.Integer,JTokenType.Boolean,JTokenType.Null}.Contains(type))
                throw new Ice.BLException("Ferry package request requires scalar records.");
            table.Columns.Add(name,type==JTokenType.Integer?typeof(long):type==JTokenType.Boolean?typeof(bool):typeof(string));
            row[name] = type==JTokenType.Null?DBNull.Value:((JValue)field.Value).Value;
        }
        table.Rows.Add(row);
    };
    add(fields,"Request");
    var dispatchClock = System.Diagnostics.Stopwatch.StartNew(); bool dispatchSucceeded = false;
    try {
    var result = this.EfxLib.Ferry.Dispatch(operation,request,"");
    if (!result.Item3) {
        var error = new Ice.BLException("Ferry "+result.Item4+": "+result.Item5);
        error.Data["Ferry.Code"] = result.Item4; error.Data["Ferry.Uncertain"] = result.Item8;
        error.Data["Ferry.EpicorMessage"] = result.Item6;
        error.Data["Ferry.ErrorData"] = result.Item10==null?"":Newtonsoft.Json.JsonConvert.SerializeObject(result.Item10);
        throw error;
    }
    if (result.Item1 == null) throw new Ice.BLException("Ferry returned no DataSet.");
    if (operation == "list") {
        var table=result.Item1.Tables["Result"] ?? result.Item1.Tables.Add("Result");
        if(!table.Columns.Contains("NextCursor"))table.Columns.Add("NextCursor",typeof(string));
        if(table.Rows.Count==0)table.Rows.Add(table.NewRow());
        if(table.Rows.Count!=1)throw new Ice.BLException("Ambiguous Ferry listing result.");
        table.Rows[0]["NextCursor"]=result.Item9??"";
    }
    dispatchSucceeded = true;
    return result.Item1;
    } finally {
        packageFerryTimings.Add(Tuple.Create(
            operation, (string)options?["pluginOperation"] ?? "", dispatchClock.ElapsedMilliseconds, dispatchSucceeded
        ));
    }
    }
}

JObject PackageFerryRow(System.Data.DataRow row)
{
    var value = new JObject();
    foreach (System.Data.DataColumn column in row.Table.Columns) {
        var parts = column.ColumnName.Split(new[]{"__"},StringSplitOptions.None); var owner = value;
        for (int i=0;i<parts.Length;i++) {
            if (String.IsNullOrEmpty(parts[i])) throw new Ice.BLException("Invalid Ferry result column.");
            var name = char.ToLowerInvariant(parts[i][0])+parts[i].Substring(1);
            if (i==parts.Length-1) owner[name] = row.IsNull(column)?JValue.CreateNull():JToken.FromObject(row[column]);
            else { if (!(owner[name] is JObject)) owner[name] = new JObject(); owner = (JObject)owner[name]; }
        }
    }
    return value;
}

JObject PackageFerryResult(System.Data.DataSet data)
{
    var table = data.Tables["Result"];
    if (table == null || table.Rows.Count != 1 || table.Rows[0].RowState == System.Data.DataRowState.Deleted)
        throw new Ice.BLException("Ferry returned an ambiguous result.");
    return PackageFerryRow(table.Rows[0]);
}
