// Reference-app fixture only. Uses native BOs to render the packaged synthetic BAQ report.
// No printer, email, routing, business-record update or host-specific reporting API.
ReportSysRowID = "";
string filter = "", query = "", title = "", printProgram = "", token = "InlayReference-" + Guid.NewGuid().ToString("N");
this.CallService<Ice.Contracts.DynamicReportSvcContract>(svc => {
    var definition = svc.GetByID(ReportId);
    query = definition.BAQReport[0].ExportID;
    title = definition.BAQReport[0].ReportTitle;
    printProgram = definition.BAQReport[0].SSRSReportName;
    var data = new Ice.BO.DynamicReportDataSet();
    Ice.DatasetAdapter.Copy(definition, data);
    filter = data.GetXml();
});
this.CallService<Ice.Contracts.BAQReportSvcContract>(svc => {
    var parameters = svc.GetNewBAQReportParam(ReportId);
    var row = parameters.BAQReportParam[0];
    row.BAQID = query; row.ReportTitle = title; row.Filter1 = filter;
    row.AutoAction = "SSRSPREVIEW"; row.SSRSRenderFormat = "PDF"; row.ReportStyleNum = 1;
    row.ArchiveCode = 1; row.DesignMode = false; row.TaskNote = token; row.SSRSEnableRouting = false;
    svc.RunDirect(parameters);
});
this.CallService<Ice.Contracts.ReportMonitorSvcContract>(svc => {
    bool more;
    var rows = svc.GetRows("RptNote = '" + token + "'", 2, 0, out more).SysRptLst;
    // Epicor 2024 leaves SysRptLst.ReportID empty for RunDirect BAQ reports.
    // Match the native report path while retaining the unique request and caller scope.
    var own = rows.FirstOrDefault(r => r.PrintProgram == printProgram && r.RptNote == token && r.UserID == Session.UserID && r.Company == Session.CompanyID);
    if (more || rows.Count != 1 || own == null) throw new Ice.BLException("Report result is not uniquely available. Inspect the native report monitor before rerunning.");
    ReportSysRowID = own.SysRowID.ToString();
});
