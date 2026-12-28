// Request-local capability only. Durable journals receive metadata, never this
// carrier or its delegate. The caller owns and disposes the carrier after acquire.
Action<IReadOnlyList<Tuple<string,string,string,long>>> UsePackageRetention(System.Data.DataSet carrier)
{
    if(carrier==null||carrier.Tables.Count!=1||!carrier.Tables.Contains("InlayPackageRetention"))
        throw new Ice.BLException("Package acquisition retention is missing.");
    var table=carrier.Tables["InlayPackageRetention"];
    var types=new Dictionary<string,Type>{{"ContractVersion",typeof(int)},{"Company",typeof(string)},{"User",typeof(string)},{"Record",typeof(object)}};
    if(table.Columns.Contains("RequestScoped"))types.Add("RequestScoped",typeof(bool));
    if(table.Columns.Contains("Discovery"))types.Add("Discovery",typeof(object));
    if(table.Rows.Count!=1||table.Columns.Count!=types.Count||table.Rows[0].RowState==System.Data.DataRowState.Deleted||
       types.Any(p=>!table.Columns.Contains(p.Key)||table.Columns[p.Key].DataType!=p.Value))
        throw new Ice.BLException("Package acquisition retention has an incompatible shape.");
    var row=table.Rows[0];
    if(table.Columns.Contains("RequestScoped")&&!(row["RequestScoped"] is bool))throw new Ice.BLException("Package acquisition mode differs.");
    if(table.Columns.Contains("Discovery")&&!(row["Discovery"] is Func<System.Data.DataSet>))
        throw new Ice.BLException("Package acquisition discovery requires a typed provider.");
    if(!(row["ContractVersion"] is int version)||version!=1||
       !(row["Company"] is string company)||company!=Session.CompanyID||
       !(row["User"] is string user)||user!=Session.UserID||
       !(row["Record"] is Action<IReadOnlyList<Tuple<string,string,string,long>>> record))
        throw new Ice.BLException("Package acquisition retention requires contract 1, the current owner and a typed recorder.");
    return entries=>
    {
        if(company!=Session.CompanyID||user!=Session.UserID)
            throw new Ice.BLException("Package acquisition retention belongs to another owner.");
        record(entries);
    };
}
// The caller's request-scoped Ferry discovery, or null when the carrier has none.
// Call only after UsePackageRetention has accepted the carrier.
Func<System.Data.DataSet> UsePackageDiscovery(System.Data.DataSet carrier)
{
    var table=carrier.Tables["InlayPackageRetention"];
    return table.Columns.Contains("Discovery")?(Func<System.Data.DataSet>)table.Rows[0]["Discovery"]:null;
}
