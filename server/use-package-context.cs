// Request-scoped Inlay carrier. This helper is embedded in private consumers;
// it validates the boundary once, not in every component's business logic.
(string Manifest, Func<string,byte[]> Read, Func<string,System.IO.Stream,Action<long>,long> Copy,
 Func<System.Data.DataSet> Close) UsePackageContext(System.Data.DataSet carrier)
{
    if (carrier == null || carrier.Tables.Count != 1 || !carrier.Tables.Contains("InlayPackage"))
        throw new Ice.BLException("Inlay package context is missing.");
    var table = carrier.Tables["InlayPackage"];
    var types = new Dictionary<string,Type> { {"ContractVersion",typeof(int)}, {"Manifest",typeof(string)},
        {"Read",typeof(object)}, {"Copy",typeof(object)}, {"Close",typeof(object)} };
    if (table.Rows.Count != 1 || table.Columns.Count != types.Count || table.Rows[0].RowState == System.Data.DataRowState.Deleted ||
        types.Any(p => !table.Columns.Contains(p.Key) || table.Columns[p.Key].DataType != p.Value))
        throw new Ice.BLException("Inlay package context has an incompatible shape.");
    var row = table.Rows[0];
    if (!(row["ContractVersion"] is int version) || version != 1 || !(row["Manifest"] is string manifest) ||
        !(row["Read"] is Func<string,byte[]> read) ||
        !(row["Copy"] is Func<string,System.IO.Stream,Action<long>,long> copy) ||
        !(row["Close"] is Func<System.Data.DataSet> close))
        throw new Ice.BLException("Inlay package context requires contract 1 and typed native methods.");
    return (manifest, read, copy, close);
}
