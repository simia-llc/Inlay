(
    Func<string,
    Guid,
    (long ByteLength,string Sha256,Func<System.IO.Stream,Action<long>,long> Copy)> Open,
    Action<string,Guid> Close,
    Action Release
) PackageSnapshotSession(System.Data.DataSet data,string archiveId,bool archiveBound=false)
{
    var table=data?.Tables[archiveBound?"ArchiveEntryReader":"ArchiveSnapshotSession"];
    if(data==null||data.Tables.Count!=1||table==null||table.Rows.Count!=1||table.Columns.Count!=5||table.Rows[0].RowState==System.Data.DataRowState.Deleted)
        throw new Ice.BLException("Ferry archive snapshot-session carrier is incompatible.");
    foreach(var field in new[]{"Open","Close","Release"})
        if(!table.Columns.Contains(field)||table.Columns[field].DataType!=typeof(object))
            throw new Ice.BLException("Ferry snapshot-session method type differs.");
    if(!table.Columns.Contains("ContractVersion")
        ||table.Columns["ContractVersion"].DataType!=typeof(int)
        ||!table.Columns.Contains("ArchiveId")
        ||table.Columns["ArchiveId"].DataType!=typeof(string))
        throw new Ice.BLException("Ferry snapshot-session facts differ.");
    var row=table.Rows[0];
    if(!(row["ContractVersion"] is int version)||version!=1||!(row["ArchiveId"] is string parent)||parent!=Guid.Parse(archiveId).ToString("N")||
       !(row["Open"] is Func<string,Guid,(long ByteLength,string Sha256,Func<System.IO.Stream,Action<long>,long> Copy)> open)||
       !(row["Close"] is Action<string,Guid> close)||!(row["Release"] is Action release))throw new Ice.BLException(
           "Ferry snapshot-session contract or archive differs."
       );
    return(open,close,release);
}
