oSuccess=false;oBindings="";oMessage="";
try {
 //#include app-access.cs
 // verify expects the package's enabled intent (the active, enabled version);
 // verify-disabled expects every owned schedule disabled (any other version).
 if(!new[]{"plan","stage","verify","verify-disabled","finalize","disable","delete"}.Contains(iMode))throw new Ice.BLException("Invalid schedule operation.");
 bool verifying=iMode=="verify"||iMode=="verify-disabled";
 var packageContext=UsePackageContext(iContext);
 Func<string,JObject> parseObject=json=>{using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(json))){reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;return JObject.Load(reader);}};
 var manifest=parseObject(packageContext.Manifest);
 var declared=manifest["inlay"]?["schedules"];
 if(declared!=null&&!(declared is JArray))throw new Ice.BLException("Invalid schedules.");
 var schedules=declared as JArray??new JArray();var owned=JArray.Parse(iOwned??"[]");var dependencies=JArray.Parse(iDependencies??"[]");
 if(schedules.Count>0&&!verifying){
     var u=Session.User;
     if(u==null||u.UserDisabled||!Session.SecurityManager)
         throw new Ice.BLException("Security administrator access is required to manage schedules.");
 }
 Func<string,bool> identifier=s=>System.Text.RegularExpressions.Regex.IsMatch(s??"","^[A-Za-z][A-Za-z0-9_-]*\\z");
 Func<JToken,JToken> canonical=null;
 canonical=t=>t is JObject
     ?new JObject(((JObject)t).Properties()
         .OrderBy(p=>p.Name,StringComparer.Ordinal)
         .Select(p=>new JProperty(p.Name,canonical(p.Value))))
     :t is JArray
     ?new JArray(((JArray)t).Select(canonical))
     :t.DeepClone();
 Func<JToken,string> hash=t=>{
     using(var sha=System.Security.Cryptography.SHA256.Create())
         return BitConverter.ToString(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(canonical(t).ToString(
             Newtonsoft.Json.Formatting.None
         ))))
             .Replace("-","")
             .ToLowerInvariant();
 };
 var bindings=new JArray();var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
 foreach(var item in schedules){
  string logical=(string)item["id"],agent=(string)item["agentId"],contract=(string)item["contract"];
  var frequency=item["frequency"] as JObject;
  var parameters=item["parameters"] as JObject??new JObject();
  if(!identifier(logical)
      ||!identifier(agent)
      ||!names.Add(logical)
      ||item["enabled"]?.Type!=JTokenType.Boolean
      ||frequency==null
      ||item["parameters"]!=null&&!(item["parameters"] is JObject)
      ||parameters.Properties().Any(p=>!identifier(p.Name)))
      throw new Ice.BLException("Invalid schedule declaration.");
  var dependency=dependencies.FirstOrDefault(d=>(string)d["contract"]==contract);
  if(dependency==null)throw new Ice.BLException("Schedule requires its declared Function dependency.");
  string library=(string)dependency["installedLibrary"],
      function=(string)dependency["installedFunction"]??(string)dependency["function"];
  if(!identifier(library)||!identifier(function))throw new Ice.BLException("Invalid scheduled Function binding.");
  // Owned backends change generation endpoints in place. A schedule calls the
  // stable Inlay dispatcher, which verifies the active package under its user.
  bool ownedRoute=(bool?)dependency["owned"]==true&&dependency["backendScope"]!=null;
  if(ownedRoute){
   var originalParameters=parameters;
   parameters=new JObject{
       ["iAppId"]=manifest["appId"],
       ["iLibrary"]=dependency["library"],
       ["iFunction"]=dependency["function"],
       ["iParameters"]=originalParameters.ToString(Newtonsoft.Json.Formatting.None)
   };
   library="Inlay";function="ScheduledBackend";
  }
  DateTime start;string startText=(string)item["startsAt"]??"";
  if(!System.Text.RegularExpressions.Regex.IsMatch(startText,"^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{3})?Z\\z")
      ||!DateTime.TryParse(
          startText,
          System.Globalization.CultureInfo.InvariantCulture,
          System.Globalization.DateTimeStyles.AdjustToUniversal|System.Globalization.DateTimeStyles.AssumeUniversal,
          out start
      ))
      throw new Ice.BLException("Schedule requires an exact UTC start time.");
  string kind=(string)frequency["kind"],zone="UTC";int minutes=0;var days=new HashSet<int>();
  if(!new[]{"interval","daily","weekly","once"}.Contains(kind))throw new Ice.BLException("Invalid schedule frequency.");
  if(kind=="interval"){
      if(frequency["minutes"]?.Type!=JTokenType.Integer||(int)frequency["minutes"]<1)
          throw new Ice.BLException("Invalid schedule interval.");
      minutes=(int)frequency["minutes"];
      long encodedInterval=((long)minutes/60)*10000+((long)minutes%60)*100;
      if(encodedInterval>Int32.MaxValue)
          throw new Ice.BLException("Schedule interval exceeds the native Int32 hhhmmss field representation.");
  }
  if(kind=="daily"||kind=="weekly"){
   zone=(string)frequency["timeZone"];
   string time=(string)frequency["time"];
   if(string.IsNullOrWhiteSpace(zone)
       ||!System.Text.RegularExpressions.Regex.IsMatch(time??"","^([01][0-9]|2[0-3]):[0-5][0-9]\\z"))
       throw new Ice.BLException("Schedule needs explicit local time and time zone.");
   var local=TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(start,DateTimeKind.Utc),TimeZoneInfo.FindSystemTimeZoneById(zone));
   if(local.ToString("HH:mm")!=time)throw new Ice.BLException("Schedule start does not match its declared local time.");
   if(kind=="weekly"){
       var list=frequency["days"] as JArray;
       if(list==null
           ||list.Count<1
           ||list.Count>7
           ||list.Any(d=>d.Type!=JTokenType.Integer||(int)d<0||(int)d>6)
           ||list.Any(d=>!days.Add((int)d))
           ||!days.Contains((int)local.DayOfWeek))
           throw new Ice.BLException("Weekly schedule start and weekdays do not match.");
   }
  }
  var definition=
      new JObject{["schedule"]=item.DeepClone(),["library"]=library,["function"]=function,["company"]=Session.CompanyID};
  string expected=hash(definition),marker="InlayT"+hash(new JArray(
      Session.CompanyID,(string)manifest["appId"],(string)manifest["revision"],logical,expected
  )).Substring(0,24);
  var prior=owned.FirstOrDefault(b=>(string)b["kind"]=="schedule"
      &&(string)b["installedSchedule"]==marker
      &&(string)b["agentId"]==agent
      &&(string)b["company"]==Session.CompanyID);
  if((iMode=="delete"||iMode=="disable")&&prior==null)continue;
  if(prior!=null&&(string)prior["fingerprint"]!=expected)throw new Ice.BLException("Schedule receipt differs from its package.");
  string owner=prior!=null?(string)prior["owner"]:Session.UserID;
  Func<long,Ice.Tablesets.SysAgentTableset> read=requestedScheduleNumber=>{
      Ice.Tablesets.SysAgentTableset ds=null;
      this.CallService<Ice.Contracts.SysAgentSvcContract>(svc=>{
          bool more;
          string key="AgentSchedNum = "+requestedScheduleNumber.ToString(System.Globalization.CultureInfo.InvariantCulture);
          ds=svc.GetRows(
              "AgentID = '"+agent+"'",
              requestedScheduleNumber==0?"SchedDesc = '"+marker+"'":key,
              requestedScheduleNumber==0?"AgentSchedNum = -1":key,
              requestedScheduleNumber==0?"AgentSchedNum = -1":key,
              0,
              0,
              out more
          );
          if(more)throw new Ice.BLException("Schedule readback was truncated.");
      });
      return ds;
  };
  var found=read(0);
  if(found.SysAgent.Count!=1||found.SysAgent[0].AgentID!=agent)
      throw new Ice.BLException("The declared Task Agent does not exist. Inlay does not create agents.");
  if(found.SysAgentSched.Count>1)throw new Ice.BLException("Duplicate schedule ownership markers.");
  long number=found.SysAgentSched.Count==0?0:found.SysAgentSched[0].AgentSchedNum;
  if(number>0&&prior==null)throw new Ice.BLException("Schedule exists without an ownership receipt.");
  if(number>0&&(long?)prior?["agentSchedNum"]>0&&(long)prior["agentSchedNum"]!=number)
      throw new Ice.BLException("Schedule numeric identity changed.");
  // A new schedule takes the access menu's current code when the package names a usable one, else INLAYADM
  // (administrators only). An existing one keeps its own, which an administrator may change, and it is not compared.
  string sec="";
  if(!verifying&&iMode!="disable"&&iMode!="delete")sec=appMenuCode(iMenu)??"INLAYADM";
  // Once schedules disappear after dispatch. Verify history before recognizing
  // completion; missing or ambiguous history never authorizes a second run.
  if(number==0&&kind=="once"&&(long?)prior?["agentSchedNum"]>0){
   Ice.Tablesets.SysTaskTableset history=null;
   this.CallService<Ice.Contracts.SysTaskSvcContract>(svc=>{
       bool more;
       history=svc.GetRows(
           "AgentSchedNum = "+((long)prior["agentSchedNum"]).ToString(System.Globalization.CultureInfo.InvariantCulture)
               +" AND AgentID = '"+agent+"'",
           "",
           0,
           0,
           out more
       );
       if(more)throw new Ice.BLException("One-time task history was truncated.");
   });
   if(history.SysTask.Count!=1)
       throw new Ice.BLException(
           "One-time schedule history is missing or ambiguous. Inspect before changing this version; automatic replay is refused."
       );
   var task=history.SysTask[0];
   if(task.TaskNote!=marker
       ||task.Company!=Session.CompanyID
       ||task.SubmitUser!=owner
       ||task.RunProcedure!="Ice.Internal.Task.ScheduledFunction"
       ||task.IsSystemTask
       ||!string.IsNullOrEmpty(task.ProcessID))
       throw new Ice.BLException("One-time task history ownership mismatch.");
   Func<string,string> historyValue=name=>{
       var rows=history.SysTaskParam.Where(p=>p.SysTaskNum==task.SysTaskNum&&p.ParamName==name).ToList();
       if(rows.Count!=1)throw new Ice.BLException("One-time task history parameter mismatch.");
       return rows[0].ParamCharacter;
   };
   if(historyValue("LibraryId")!=library
       ||historyValue("FunctionId")!=function
       ||hash(parseObject(historyValue("ParameterValues")))!=hash(parameters)
       ||historyValue("TaskNote")!=marker)
       throw new Ice.BLException("One-time task history differs from its declared Function.");
   if(task.TaskStatus!="COMPLETE"||task.EndedOn==null)
       throw new Ice.BLException("One-time task is not successfully complete ("+task.TaskStatus
           +"). Inspect its execution before changing this version; automatic replay is refused.");
   var completed=(JObject)prior.DeepClone();
   completed["executionState"]="complete";
   completed["observedState"]="complete";
   completed["observedEnabled"]=false;
   completed["sysTaskNum"]=task.SysTaskNum;
   completed["endedOn"]=task.EndedOn;
   bindings.Add(completed);
   activity("One-time schedule - completed and verified","complete",marker);continue;
  }
  Func<Ice.Tablesets.SysAgentTableset,string> taskFingerprint=ds=>hash(new JArray(
      ds.SysAgentTaskParam.OrderBy(p=>p.ParamName,StringComparer.Ordinal).Select(p=>new JObject{
          ["name"]=p.ParamName,["type"]=p.ParamDataType,["text"]=p.ParamCharacter,["date"]=p.ParamDate,
          ["bool"]=p.ParamLogical,["int"]=p.ParamInteger,["long"]=p.ParamLong,["decimal"]=p.ParamDecimal,
          ["token"]=p.ParamToken
      })
  ));
  Action<Ice.Tablesets.SysAgentTableset,bool> check=(ds,requireTask)=>{
   if(ds.SysAgentSched.Count!=1)throw new Ice.BLException("Owned schedule is missing.");
   var row=ds.SysAgentSched[0];
   string nativeType=kind=="interval"?"Interval":kind=="daily"?"Daily":kind=="weekly"?"Weekly":"Once";
   if(row.AgentID!=agent
       ||row.SchedDesc!=marker
       ||row.SchedType!=nativeType
       ||row.TimeZoneID!=zone
       ||kind=="interval"&&row.IntervalTime!=(minutes/60)*10000+(minutes%60)*100
       ||kind=="weekly"
           &&(row.Sundays!=days.Contains(0)
               ||row.Mondays!=days.Contains(1)
               ||row.Tuesdays!=days.Contains(2)
               ||row.Wednesdays!=days.Contains(3)
               ||row.Thursdays!=days.Contains(4)
               ||row.Fridays!=days.Contains(5)
               ||row.Saturdays!=days.Contains(6)))
       throw new Ice.BLException("Owned schedule timing has changed.");
   if(row.EffectiveDate?.Date!=start.Date||kind=="weekly"&&row.EveryNWeeks!=1)
       throw new Ice.BLException("Owned schedule effective date or recurrence has changed.");
   if(row.LastRunOn==null&&(!row.NextRunOn.HasValue||Math.Abs((row.NextRunOn.Value-start).TotalSeconds)>1))
       throw new Ice.BLException("Owned schedule initial run time has changed.");
   if((kind=="daily"||kind=="weekly")&&row.NextRunOn.HasValue){
       var localNext=TimeZoneInfo.ConvertTimeFromUtc(
           DateTime.SpecifyKind(row.NextRunOn.Value,DateTimeKind.Utc),TimeZoneInfo.FindSystemTimeZoneById(zone)
       );
       if(localNext.ToString("HH:mm")!=(string)frequency["time"]||kind=="weekly"&&!days.Contains((int)localNext.DayOfWeek))
           throw new Ice.BLException("Owned schedule local time or weekday has changed.");
   }
   if(ds.SysAgentTask.Count==0&&!requireTask)return;
   if(ds.SysAgentTask.Count!=1)throw new Ice.BLException("Schedule must contain exactly its owned task.");
   var task=ds.SysAgentTask[0];
   if(task.AgentSchedNum!=row.AgentSchedNum
       ||task.RunProcedure!="Ice.Internal.Task.ScheduledFunction"
       ||task.ParamMaintProgram!="Ice.UIProc.ScheduledFunction"
       ||task.Company!=Session.CompanyID
       ||task.TaskNote!=marker
       ||task.SubmitUser!=owner
       ||task.IsSystemTask
       ||!string.IsNullOrEmpty(task.ProcessID))
       throw new Ice.BLException("Scheduled task identity has changed.");
   Func<string,string> value=name=>{
       var rows=ds.SysAgentTaskParam.Where(p=>p.AgentTaskNum==task.AgentTaskNum&&p.ParamName==name).ToList();
       if(rows.Count!=1)throw new Ice.BLException("Scheduled task parameter identity mismatch.");
       return rows[0].ParamCharacter;
   };
   if(value("LibraryId")!=library
       ||value("FunctionId")!=function
       ||hash(parseObject(value("ParameterValues")))!=hash(parameters)
       ||value("Cur-Comp")!=Session.CompanyID
       ||new[]{"EMailTo","EMailCC","EMailBCC","FaxNumber","PrinterName","ProcessID"}.Any(p=>!string.IsNullOrEmpty(value(p))))
       throw new Ice.BLException("Scheduled Function or delivery parameters have changed.");
   if(prior?["taskFingerprint"]!=null&&(string)prior["taskFingerprint"]!=taskFingerprint(ds))
       throw new Ice.BLException("Scheduled task parameters drifted from its ownership receipt.");
  };
  var current=number==0?null:read(number);if(current!=null)check(current,false);
  var runningTasks=new JArray();
  // A running task updates its status, progress and timestamps as it works.
  // Compare only the identity and ownership fields, so a run in progress is
  // not drift; ownership changes are still refused.
  Func<Ice.Tablesets.SysTaskRow,JObject> taskIdentity=t=>new JObject{
      ["SysTaskNum"]=t.SysTaskNum,["AgentID"]=t.AgentID,["AgentSchedNum"]=t.AgentSchedNum,["TaskNote"]=t.TaskNote,
      ["Company"]=t.Company,["SubmitUser"]=t.SubmitUser,["RunProcedure"]=t.RunProcedure,["IsSystemTask"]=t.IsSystemTask,
      ["ProcessID"]=t.ProcessID
  };
  Action inspectRunning=()=>{runningTasks.Clear();if(number>0)this.CallService<Ice.Contracts.SysTaskSvcContract>(svc=>{
   var active=scanScheduleTasks(
       (size,page)=>{
           bool more;
           var rows=svc.GetRows(
               "AgentSchedNum = "+number.ToString(System.Globalization.CultureInfo.InvariantCulture)+" AND AgentID = '"
                   +agent+"' AND EndedOn IS NULL",
               "SysTaskNum = -1",
               size,
               page,
               out more
           );
           return Tuple.Create(new JArray(rows.SysTask.Select(taskIdentity)),more);
       },
       id=>{
           var exact=svc.GetByID(id);
           return exact.SysTask.Count==1?taskIdentity(exact.SysTask[0]):null;
       }
   );
   foreach(var row in active){var task=row.ToObject<Ice.Tablesets.SysTaskRow>();
    if(task.TaskNote!=marker
        ||task.Company!=Session.CompanyID
        ||task.SubmitUser!=owner
        ||task.RunProcedure!="Ice.Internal.Task.ScheduledFunction"
        ||task.IsSystemTask
        ||!string.IsNullOrEmpty(task.ProcessID))
        throw new Ice.BLException("Active scheduled task ownership mismatch.");
    var exact=svc.GetByID(task.SysTaskNum);
    if(exact.SysTask.Count!=1||exact.SysTask[0].SysTaskNum!=task.SysTaskNum)throw new Ice.BLException("Active task changed during readback.");
    task=exact.SysTask[0];
    Func<string,string> value=name=>{
        var rows=exact.SysTaskParam.Where(p=>p.SysTaskNum==task.SysTaskNum&&p.ParamName==name).ToList();
        if(rows.Count!=1)throw new Ice.BLException("Active scheduled task parameters are ambiguous.");
        return rows[0].ParamCharacter;
    };
    if(value("LibraryId")!=library
        ||value("FunctionId")!=function
        ||hash(parseObject(value("ParameterValues")))!=hash(parameters)
        ||value("TaskNote")!=marker)
        throw new Ice.BLException("Active scheduled task differs from its declared Function.");
    runningTasks.Add(new JObject{["sysTaskNum"]=task.SysTaskNum,["status"]=task.TaskStatus});
   }
  });
  // Disabling stops future dispatches only; it does not depend on what is
  // running, so it skips the running-task inventory and its scan race.
  };if(iMode!="disable")inspectRunning();
  var receipt=new JObject{
      ["kind"]="schedule",
      ["id"]=logical,
      ["installedSchedule"]=marker,
      ["agentId"]=agent,
      ["agentSchedNum"]=number,
      ["company"]=Session.CompanyID,
      ["owner"]=owner,
      ["fingerprint"]=expected,
      ["library"]=library,
      ["function"]=function,
      ["enabledIntent"]=item["enabled"],
      ["observedState"]=current==null?"missing":"present",
      ["observedEnabled"]=current?.SysAgentSched[0].Enabled??false,
      ["secCode"]=current?.SysAgentSched[0].SecCode,
      ["taskPresent"]=current?.SysAgentTask.Count==1,
      ["processing"]=current?.SysAgentSched[0].ProcessingStartedOn!=null
  };
  if(current?.SysAgentTask.Count==1)receipt["taskFingerprint"]=taskFingerprint(current);
  bindings.Add(receipt);
  receipt["runningTasks"]=runningTasks;receipt["processing"]=(bool)receipt["processing"]||runningTasks.Count>0;
  activity("Checking schedule - "+logical,"running",agent+"/"+marker);
  if(iMode=="plan")continue;if(prior==null)throw new Ice.BLException("Schedule ownership must be persisted before staging.");
  if(!verifying){current=number==0?null:read(number);if(current!=null)check(current,false);if(iMode!="disable")inspectRunning();}
  // Disabling only stops future dispatches; a run in progress finishes
  // natively. Compensation must always be able to disable.
  if(!verifying&&iMode!="disable"&&runningTasks.Count>0)
      throw new Ice.BLException(
          "The owned scheduled Function has not ended. Wait for native completion before changing or deleting its schedule."
      );
  if(iMode=="delete"){
   if(current!=null){
    check(current,current.SysAgentTask.Count>0);
    if(current.SysAgentSched[0].Enabled||current.SysAgentSched[0].ProcessingStartedOn!=null)
     throw new Ice.BLException("Disable the schedule and wait for its current run before deletion.");
    var ds=new Ice.Tablesets.SysAgentTableset();
    var row=JObject.FromObject(current.SysAgentSched[0]).ToObject<Ice.Tablesets.SysAgentSchedRow>();row.RowMod="D";ds.SysAgentSched.Add(row);
    this.CallService<Ice.Contracts.SysAgentSvcContract>(svc=>svc.Update(ref ds));
    if(read(number).SysAgentSched.Count!=0||read(number).SysAgentTask.Count!=0||read(number).SysAgentTaskParam.Count!=0)
     throw new Ice.BLException("Schedule cleanup readback failed.");
   }
   activity("Schedule - deleted and verified","complete",marker);continue;
  }
  if(iMode=="stage"){
   this.CallService<Ice.Contracts.EfxLibraryDesignerSvcContract>(svc=>{
    var lib=svc.GetLibrary(library);var f=lib.EfxFunction.FirstOrDefault(x=>x.FunctionID==function);
    if(f==null||f.Private||f.Disabled||f.Invalid||f.Notes!=(ownedRoute?"inlay.scheduled-backend.v1":contract)
      ||lib.EfxLibrary[0].Disabled||!lib.EfxLibrary[0].Published)
     throw new Ice.BLException("Scheduled Function is not published and available.");
    var args=lib.EfxFunctionSignature.Where(x=>x.FunctionID==function&&!x.Response).ToList();
    if(parameters.Properties().Any(p=>!args.Any(a=>a.ArgumentName==p.Name))||args.Any(a=>!a.Optional&&parameters[a.ArgumentName]==null))
     throw new Ice.BLException("Scheduled Function parameters do not match its signature.");
    foreach(var arg in args){
     if(parameters[arg.ArgumentName]==null)continue;var type=Type.GetType(arg.DataType,false);
     if(type==null)throw new Ice.BLException("Scheduled parameter type cannot be validated on this host: "+arg.DataType);
     parameters[arg.ArgumentName].ToObject(type);
    }
   });
   if(current==null){
    var ds=new Ice.Tablesets.SysAgentTableset();
    this.CallService<Ice.Contracts.SysAgentSvcContract>(svc=>svc.GetNewSysAgentSched(ref ds,agent));
    var row=ds.SysAgentSched[0];row.SchedDesc=marker;
    row.SchedType=kind=="interval"?"Interval":kind=="daily"?"Daily":kind=="weekly"?"Weekly":"Once";row.Enabled=false;
    row.NextRunOn=start;
    row.NextRunOnInTimeZone=TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(start,DateTimeKind.Utc),TimeZoneInfo.FindSystemTimeZoneById(zone));
    row.EffectiveDate=start.Date;row.TimeZoneID=zone;row.SecCode=sec;
    row.IntervalTime=checked((minutes/60)*10000+(minutes%60)*100);
    row.IntervalTimeHours=minutes/60;row.IntervalTimeMinutes=minutes%60;row.IntervalTimeSeconds=0;
    row.Sundays=days.Contains(0);row.Mondays=days.Contains(1);row.Tuesdays=days.Contains(2);row.Wednesdays=days.Contains(3);
    row.Thursdays=days.Contains(4);row.Fridays=days.Contains(5);row.Saturdays=days.Contains(6);
    this.CallService<Ice.Contracts.SysAgentSvcContract>(svc=>svc.Update(ref ds));
    found=read(0);if(found.SysAgentSched.Count!=1)throw new Ice.BLException("Schedule creation was not confirmed.");
    number=found.SysAgentSched[0].AgentSchedNum;current=read(number);check(current,false);
    if(current.SysAgentSched[0].Enabled)throw new Ice.BLException("New schedule was unexpectedly enabled.");
   }
   if(current.SysAgentTask.Count==0){
       if(current.SysAgentSched[0].Enabled)throw new Ice.BLException("Disable the schedule before adding its task.");
       this.CallService<Ice.Contracts.ScheduledFunctionSvcContract>(svc=>{
           var ds=svc.GetNewParameters();
           var row=ds.ScheduledFunctionParam[0];
           row.LibraryId=library;
           row.FunctionId=function;
           row.ParameterValues=parameters.ToString(Newtonsoft.Json.Formatting.None);
           row.RecurringTask=true;
           row.AgentID=agent;
           row.AgentSchedNum=number;
           row.TaskNote=marker;
           svc.SubmitToAgent(ds,agent,number,0,"Ice.UIProc.ScheduledFunction");
       });
   }
   current=read(number);
   check(current,true);
   receipt["agentSchedNum"]=number;receipt["secCode"]=current.SysAgentSched[0].SecCode;
   receipt["taskFingerprint"]=taskFingerprint(current);
   activity("Schedule - staged and verified","complete",marker);
   continue;
  }
  // A schedule that was planned but never created has nothing to disable,
  // and it satisfies "disabled"; a failed activation leaves exactly that.
  if(current==null&&(iMode=="disable"||iMode=="verify-disabled")){
      activity(iMode=="disable"?"Schedule - absent, nothing to disable":"Schedule - absent, verified disabled","complete",marker);
      continue;
  }
  if(current==null)throw new Ice.BLException("Owned schedule is missing.");check(current,true);
  if(iMode=="finalize"||iMode=="disable"){
   // Enabling waits for a dispatch to settle. Disabling does not, so that
   // compensation can always stop future runs; the enabled state is read back.
   // The wanted state and the dispatch check are decided from the row about
   // to be written: a run-once schedule the agent has just run stays off, and
   // a schedule that has started dispatching is not enabled.
   Func<Ice.Tablesets.SysAgentSchedRow,bool> wantedFor=r=>iMode=="finalize"&&(bool)item["enabled"]&&!(kind=="once"&&r.LastRunOn!=null);
   Action<Ice.Tablesets.SysAgentSchedRow> refuseDispatching=r=>{
       if(iMode=="finalize"&&r.ProcessingStartedOn!=null&&!r.Enabled&&wantedFor(r))
           throw new Ice.BLException(
               "The Task Agent is dispatching this schedule. Wait for it to settle before changing its enabled state."
           );
   };
   refuseDispatching(current.SysAgentSched[0]);
   bool wanted=wantedFor(current.SysAgentSched[0]);
   if(current.SysAgentSched[0].Enabled!=wanted){
    // Write only Enabled onto a copy read immediately before the update: the
    // Task Agent may be updating the same row. If the update is refused and a
    // readback shows the row changed underneath it (a concurrency refusal),
    // re-read and write once more. Any other refusal is reported as is.
    Action<Ice.Tablesets.SysAgentSchedRow> write=fresh=>{
        var ds=new Ice.Tablesets.SysAgentTableset();
        var row=JObject.FromObject(fresh).ToObject<Ice.Tablesets.SysAgentSchedRow>();
        row.Enabled=wanted;
        row.RowMod="U";
        ds.SysAgentSched.Add(row);
        this.CallService<Ice.Contracts.SysAgentSvcContract>(svc=>svc.Update(ref ds));
    };
    var latest=read(number);if(latest.SysAgentSched.Count!=1)throw new Ice.BLException("Owned schedule is missing.");check(latest,true);
    refuseDispatching(latest.SysAgentSched[0]);wanted=wantedFor(latest.SysAgentSched[0]);
    try{if(latest.SysAgentSched[0].Enabled!=wanted)write(latest.SysAgentSched[0]);}
    catch(Exception){
     var after=read(number);if(after.SysAgentSched.Count!=1)throw;
     var afterRow=after.SysAgentSched[0];bool wantedNow=wantedFor(afterRow);
     if(afterRow.Enabled!=wantedNow){
         if(afterRow.SysRevID==latest.SysAgentSched[0].SysRevID)throw;
         check(after,true);
         refuseDispatching(afterRow);
         wanted=wantedNow;
         write(afterRow);
     }
     else wanted=wantedNow;
    }
    current=read(number);check(current,true);if(current.SysAgentSched[0].Enabled!=wanted)throw new Ice.BLException("Schedule enabled state readback failed.");
   }
  }
  if(iMode=="verify"
      &&current.SysAgentSched[0].Enabled!=(bool)item["enabled"]
      &&!(kind=="once"&&current.SysAgentSched[0].LastRunOn!=null&&!current.SysAgentSched[0].Enabled))
      throw new Ice.BLException("Schedule enabled state differs from the active package.");
  if(iMode=="verify-disabled"&&current.SysAgentSched[0].Enabled)
      throw new Ice.BLException(
          "Schedule is enabled, but this version is not the active enabled version. Disable it or repair the app."
      );
  activity("Schedule - verified","complete",marker);
 }
 oBindings=bindings.ToString(Newtonsoft.Json.Formatting.None);oSuccess=true;
}catch(Exception ex){
    if(!(ex is Ice.BLException))Ice.Diagnostics.Log.WriteEntry("Inlay schedules: "+ex.ToString());
    oMessage=ex is Ice.BLException?ex.Message:"Schedule operation failed. Inspect native state before retrying.";
}
