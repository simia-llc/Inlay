Func<System.IO.Stream,Action<long>,long> PackageSnapshotCopy(System.Data.DataSet data,long length,string sha256)
{
    var table = data?.Tables["SnapshotCopy"];
    if (data == null || data.Tables.Count != 1 || table == null || table.Rows.Count != 1 || table.Columns.Count != 4 ||
        table.Rows[0].RowState == System.Data.DataRowState.Deleted ||
        !table.Columns.Contains("ContractVersion") || table.Columns["ContractVersion"].DataType != typeof(int) ||
        !table.Columns.Contains("ByteLength") || table.Columns["ByteLength"].DataType != typeof(long) ||
        !table.Columns.Contains("Sha256") || table.Columns["Sha256"].DataType != typeof(string) ||
        !table.Columns.Contains("Copy")
            || table.Columns["Copy"].DataType != typeof(object)) throw new Ice.BLException(
                "Ferry snapshot-copy carrier is incompatible."
            );
    var row = table.Rows[0];
    if (!(row["ContractVersion"] is int version) || version != 1 || !(row["ByteLength"] is long size) || size != length ||
        !(row["Sha256"] is string digest) || digest != sha256 || !(row["Copy"] is Func<System.IO.Stream,Action<long>,long> copy))
        throw new Ice.BLException("Ferry snapshot-copy facts or method type differ.");
    return copy;
}
