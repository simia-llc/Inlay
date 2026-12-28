// Native-only callback carrier; caller ownership lasts through AcquirePackage.
// An optional request-scoped discovery delegate lets every acquisition in one
// request reuse a single Ferry plugins.list answer; each acquisition still checks it.
System.Data.DataSet CreatePackageRetention(
    Action<IReadOnlyList<Tuple<string,string,string,long>>> record,
    bool requestScoped=false,
    Func<System.Data.DataSet> discover=null
)
{
    if(record==null)throw new Ice.BLException("Package acquisition retention is required.");
    var carrier=new System.Data.DataSet("InlayNativeRetention");
    var table=carrier.Tables.Add("InlayPackageRetention");
    table.Columns.Add("ContractVersion",typeof(int));
    table.Columns.Add("Company",typeof(string));table.Columns.Add("User",typeof(string));
    table.Columns.Add("Record",typeof(object));
    table.Columns.Add("RequestScoped",typeof(bool));
    if(discover!=null)table.Columns.Add("Discovery",typeof(object));
    var row=table.Rows.Add(1,Session.CompanyID,Session.UserID,record,requestScoped);
    if(discover!=null)row["Discovery"]=discover;
    return carrier;
}
