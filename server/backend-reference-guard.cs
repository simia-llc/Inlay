// Unsaved metadata query, bound to one target. No top/offset/fetch row cap.
// Replaces GetLibrary on every visible library without saving a BAQ or changing
// a consumer. DynamicQuery native authorization still applies.
foreach(var targetId in prepared.Select(p=>(string)p["target"]).Distinct(StringComparer.OrdinalIgnoreCase)){
    var query=Newtonsoft.Json.JsonConvert.DeserializeObject<Ice.Tablesets.DynamicQueryTableset>(@"__BACKEND_REFERENCE_QUERY__");
    foreach(var row in query.DynamicQuery){row.Company=Session.CompanyID;row.AuthorID=Session.UserID;}
    foreach(var row in query.QuerySubQuery)row.Company=Session.CompanyID;
    foreach(var row in query.QueryTable)row.Company=Session.CompanyID;
    foreach(var row in query.QueryField)row.Company=Session.CompanyID;
    foreach(var row in query.QueryWhereItem)row.Company=Session.CompanyID;
    foreach(var row in query.QueryParameter)row.Company=Session.CompanyID;
    foreach(var row in query.QueryCtrl)row.Company=Session.CompanyID;
    var parameters=new Ice.Tablesets.QueryExecutionTableset();
    var parameter=(Ice.Tablesets.ExecutionParameterRow)parameters.ExecutionParameter.NewRow();
    parameter.ParameterID="Library";
    parameter.ParameterValue=targetId;
    parameter.ValueType="nvarchar";
    parameter.IsEmpty=false;
    parameters.ExecutionParameter.Add(parameter);
    System.Data.DataSet found=null;
    this.CallService<Ice.Contracts.DynamicQuerySvcContract>(service=>found=service.Execute(query,parameters));
    if(found?.Tables["Errors"]?.Rows.Count>0)throw inlayMessage("Backend reference metadata query failed. No backend change was started.");
    var references=found?.Tables["Results"];
    if(references==null||!references.Columns.Contains("Library")||!references.Columns.Contains("ReferencedLibrary"))
        throw inlayMessage("Backend reference metadata is incomplete. No backend change was started.");
    foreach(System.Data.DataRow reference in references.Rows){
        string referenced=Convert.ToString(reference["ReferencedLibrary"]),consumer=Convert.ToString(reference["Library"]);
        if(!string.Equals(referenced,targetId,StringComparison.OrdinalIgnoreCase)||string.IsNullOrEmpty(consumer))
            throw inlayMessage("Backend reference query returned a different identity. No backend change was started.");
        if(!string.Equals(consumer,targetId,StringComparison.OrdinalIgnoreCase))
            throw inlayMessage("Backend "+targetId+" has a foreign native library reference from "+consumer
                +". Resolve that consumer before changing or deleting the app-owned backend.");
    }
    var scheduleQuery=Newtonsoft.Json.JsonConvert.DeserializeObject<Ice.Tablesets.DynamicQueryTableset>(@"__BACKEND_SCHEDULE_QUERY__");
    foreach(var row in scheduleQuery.DynamicQuery){row.Company=Session.CompanyID;row.AuthorID=Session.UserID;}
    foreach(var row in scheduleQuery.QuerySubQuery)row.Company=Session.CompanyID;
    foreach(var row in scheduleQuery.QueryTable)row.Company=Session.CompanyID;
    foreach(var row in scheduleQuery.QueryField)row.Company=Session.CompanyID;
    foreach(var row in scheduleQuery.QueryWhereItem)row.Company=Session.CompanyID;
    foreach(var row in scheduleQuery.QueryParameter)row.Company=Session.CompanyID;
    foreach(var row in scheduleQuery.QueryCtrl)row.Company=Session.CompanyID;
    System.Data.DataSet schedulesFound=null;
    this.CallService<Ice.Contracts.DynamicQuerySvcContract>(service=>schedulesFound=service.Execute(scheduleQuery,parameters));
    if(schedulesFound?.Tables["Results"]==null||schedulesFound.Tables["Errors"]?.Rows.Count>0)
        throw inlayMessage("Native schedule references could not be verified. No backend change was started.");
    if(schedulesFound.Tables["Results"].Rows.Count>0)
        throw inlayMessage("Backend "+targetId
            +" is directly referenced by a native schedule. Route that consumer through Inlay.ScheduledBackend before changing or deleting this backend.");
}
