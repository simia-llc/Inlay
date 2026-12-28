// Licence rows in XXXDef (GenXData), database-wide (empty company). Included before licence-store.cs into Execute and
// LicenceStatus. Three parts: the outcome rules (top), the native GenXData calls (between the @@native markers), and
// lsRowWrite (bottom), which decides what a failed write means. A store test harness replaces only
// the native part with an in-memory version, so the outcome rules and lsRowWrite run in the harness exactly as here.
//
// Outcome rules: a write is reported as definitely not written only on native
// evidence: a refusal Inlay raised before calling the Epicor write, the Epicor duplicate-create refusal, or a row read
// after the failure that shows our write did not commit (an update whose row still has the revision we read, or a
// create of a key only this request knows whose row does not exist). Anything else after a write was attempted is "outcome unknown"
// (LICENCE_UNCERTAIN): different content in the row afterwards proves nothing, because another writer may have
// written after ours landed.
Func<Exception,Exception> lsNotWritten=lsNwError=>{lsNwError.Data["Inlay.NotWritten"]=true;return lsNwError;};
Func<Exception,bool> lsIsNotWritten=lsNwError=>lsNwError.Data.Contains("Inlay.NotWritten");
// The changed-meanwhile refusal. It is definite: nothing was written.
Func<Exception> lsChanged=()=>{
    var lsChangedError=new Ice.BLException("The license list changed. Refresh before making another change.");
    lsChangedError.Data["Inlay.Code"]="LICENCE_STALE";
    return lsNotWritten(lsChangedError);
};
// A write that may or may not have landed. The code ends in _UNCERTAIN, so Execute's error envelope says uncertain
// and callers read before they retry.
Func<string,Exception> lsUncertain=lsUncertainText=>{
    var lsUncertainError=new Ice.BLException(lsUncertainText);
    lsUncertainError.Data["Inlay.Code"]="LICENCE_UNCERTAIN";
    return lsUncertainError;
};
// The Epicor duplicate-create refusal is known by its exception type, never by its (localisable) message.
Func<Exception,bool> lsGxConflict=lsGxError=>lsGxError.GetType().Name=="DuplicateRecordException";
// @@native-begin (the store test harness replaces this part with an in-memory version)
// GenXData is bound by reflection on every Epicor version: 4.3.200's Function compiler does not expose its static
// types (server/legacy-genx-service.cs), and one code path keeps the versions alike.
// GenXData behaviour this code relies on: a second create of the same identity is refused
// (DuplicateRecordException), an update from a stale read is refused ("Row has been modified by another user"), and
// DeleteByID with an empty company deletes nothing, so a row is deleted by sending it with RowMod "D".
// After a refused duplicate create, every later GenXData write in the same request fails too (on 11.3 and
// 12.1; the next request is unaffected). So a refusal ends the operation at once: lsRowWrite throws and
// nothing in the licence operations writes after it.
// The binding is made on first use, never while the including Function starts: a binding failure then fails only the
// licence call that needed it (inside its own error handling), not every Execute request, and LicenceStatus still
// answers Free with an error.
Type lsGxContract=null,lsGxTableset=null;System.Reflection.MethodInfo lsGxNew=null,lsGxUpdate=null;
Action lsGxBind=()=>{
    if(lsGxUpdate!=null)return;
    var lsGxAssembly=System.Reflection.Assembly.Load("Ice.Contracts.BO.GenxData");
    var lsGxContractType=lsGxAssembly.GetType("Ice.Contracts.GenXDataSvcContract",true);
    var lsGxTablesetType=lsGxAssembly.GetType("Ice.Tablesets.GenXDataTableset",true);
    var lsGxMethods=new[]{lsGxContractType}.Concat(lsGxContractType.GetInterfaces()).SelectMany(lsGxType=>lsGxType.GetMethods()).ToArray();
    var lsGxNewMethod=lsGxMethods.Single(lsGxM=>lsGxM.Name=="GetNewXXXDef"
        &&lsGxM.GetParameters().Length==7
        &&lsGxM.GetParameters()[0].ParameterType==lsGxTablesetType.MakeByRefType());
    var lsGxUpdateMethod=lsGxMethods.Single(lsGxM=>lsGxM.Name=="Update"
        &&lsGxM.GetParameters().Length==1
        &&lsGxM.GetParameters()[0].ParameterType==lsGxTablesetType.MakeByRefType());
    lsGxContract=lsGxContractType;lsGxTableset=lsGxTablesetType;lsGxNew=lsGxNewMethod;lsGxUpdate=lsGxUpdateMethod;
};
Func<System.Reflection.MethodInfo,object,object[],object> lsGxByRef=(lsGxMethod,lsGxInstance,lsGxArgs)=>{
    try{lsGxMethod.Invoke(lsGxInstance,lsGxArgs);return lsGxArgs[0];}
    catch(System.Reflection.TargetInvocationException lsGxEx){
        if(lsGxEx.InnerException==null)throw;
        System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(lsGxEx.InnerException).Throw();
        throw;
    }
};
Func<object,IEnumerable<dynamic>> lsGxRows=lsGxValue=>((System.Collections.IEnumerable)lsGxValue).Cast<dynamic>();
Action<Action<dynamic>> lsGxCall=lsGxAction=>{
    lsGxBind();
    Action<object> lsGxWork=lsGxInstance=>lsGxAction(lsGxInstance);
    var lsGxFactory=this.GetType().GetMethods(
        System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.Public|System.Reflection.BindingFlags.NonPublic
    ).Single(lsGxM=>lsGxM.Name=="CallService"
        &&lsGxM.IsGenericMethodDefinition
        &&lsGxM.GetGenericArguments().Length==1
        &&lsGxM.GetParameters().Length==1
        &&lsGxM.GetParameters()[0].ParameterType.IsGenericType
        &&lsGxM.GetParameters()[0].ParameterType.GetGenericTypeDefinition()==typeof(Action<>));
    try{lsGxFactory.MakeGenericMethod(lsGxContract).Invoke(this,new object[]{lsGxWork});}
    catch(System.Reflection.TargetInvocationException lsGxEx){
        if(lsGxEx.InnerException==null)throw;
        System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(lsGxEx.InnerException).Throw();
        throw;
    }
};
// One row by identity (TypeCode, Key1, Key2, Key3; company empty, product EP). Answers (content, revision), or
// (null, "") when there is no row. The revision is the row's SysRevID as text.
Func<string,string,string,string,Tuple<string,string>> lsRowRead=(lsRowType,lsRowKey1,lsRowKey2,lsRowKey3)=>{
    dynamic lsRowSet=null;
    lsGxCall(lsGxSvc=>{try{lsRowSet=lsGxSvc.GetByID("","EP",lsRowType,"",lsRowKey1,lsRowKey2,lsRowKey3);}catch(Ice.Common.RecordNotFoundException){}});
    if(lsRowSet==null)return Tuple.Create((string)null,"");
    var lsRowList=lsGxRows((object)lsRowSet.XXXDef).ToList();
    if(lsRowList.Count==0)return Tuple.Create((string)null,"");
    dynamic lsRowFound=lsRowList[0];
    return Tuple.Create((string)lsRowFound.Content,((object)lsRowFound.SysRevID).ToString());
};
// Every row of one TypeCode as (Key1, content), Key1 descending (audit rows use a UTC timestamp as Key1).
Func<string,List<Tuple<string,string>>> lsRowAll=lsRowType=>{
    var lsAllRows=new List<Tuple<string,string>>();
    lsGxCall(lsGxSvc=>{
        bool lsGxMore;
        dynamic lsGxSet=lsGxSvc.GetRows("Company='' and ProductID='EP' and TypeCode='"+lsRowType+"'",0,0,out lsGxMore);
        foreach(dynamic lsGxRow in lsGxRows((object)lsGxSet.XXXDef))lsAllRows.Add(Tuple.Create((string)lsGxRow.Key1,(string)lsGxRow.Content));
    });
    return lsAllRows.OrderByDescending(lsAllRow=>lsAllRow.Item1,StringComparer.Ordinal).ToList();
};
// Creates a row. Any exception comes from the Epicor create (or the binding).
Action<string,string,string,string,string> lsRowCreate=(lsRowType,lsRowKey1,lsRowKey2,lsRowKey3,lsRowContent)=>{
    lsGxCall(lsGxSvc=>{
        object lsRowNewSet=System.Activator.CreateInstance(lsGxTableset);
        lsRowNewSet=lsGxByRef(lsGxNew,(object)lsGxSvc,new object[]{lsRowNewSet,"","EP",lsRowType,"",lsRowKey1,lsRowKey2});
        dynamic lsRowNew=lsGxRows((object)((dynamic)lsRowNewSet).XXXDef).Single();
        lsRowNew.Key3=lsRowKey3;lsRowNew.Content=lsRowContent;lsRowNew.RowMod="A";
        lsGxByRef(lsGxUpdate,(object)lsGxSvc,new object[]{lsRowNewSet});
    });
};
// Updates a row still at the revision the caller read. A missing row or another revision is refused before the Epicor
// write is called (lsChanged, not written); any other exception comes from the Epicor update.
Action<string,string,string,string,string,string> lsRowUpdate=(lsRowType,lsRowKey1,lsRowKey2,lsRowKey3,lsRowContent,lsRowExpected)=>{
    lsGxCall(lsGxSvc=>{
        dynamic lsRowSet;
        try{lsRowSet=lsGxSvc.GetByID("","EP",lsRowType,"",lsRowKey1,lsRowKey2,lsRowKey3);}catch(Ice.Common.RecordNotFoundException){throw lsChanged();}
        var lsRowList=lsGxRows((object)lsRowSet.XXXDef).ToList();
        if(lsRowList.Count==0)throw lsChanged();
        dynamic lsRowCurrent=lsRowList[0];
        if(((object)lsRowCurrent.SysRevID).ToString()!=lsRowExpected)throw lsChanged();
        lsRowCurrent.Content=lsRowContent;lsRowCurrent.RowMod="U";
        lsGxByRef(lsGxUpdate,(object)lsGxSvc,new object[]{(object)lsRowSet});
    });
};
// @@native-end
// Writes a row when it is still at the revision the caller read ("" means it must not exist yet), reads it back, and
// answers the new revision. A failure is classified by the outcome rules above. lsRowKeyFresh: the row's key was made
// new by this request (an audit row's GUID), so no other writer can have created or deleted that row.
Func<string,string,string,string,string,string,bool,string> lsRowWrite=(lsRowType,lsRowKey1,lsRowKey2,lsRowKey3,lsRowContent,lsRowExpected,lsRowKeyFresh)=>{
    bool lsRowCreating=String.IsNullOrEmpty(lsRowExpected);
    try{
        if(lsRowCreating)lsRowCreate(lsRowType,lsRowKey1,lsRowKey2,lsRowKey3,lsRowContent);
        else lsRowUpdate(lsRowType,lsRowKey1,lsRowKey2,lsRowKey3,lsRowContent,lsRowExpected);
    }catch(Exception lsRowError){
        if(lsIsNotWritten(lsRowError))throw;
        if(lsRowCreating&&lsGxConflict(lsRowError))throw lsChanged();
        Tuple<string,string> lsRowNow=null;
        try{lsRowNow=lsRowRead(lsRowType,lsRowKey1,lsRowKey2,lsRowKey3);}catch(Exception){}
        // Native evidence that nothing committed: the update left the revision we read, or a create of a fresh key left no
        // row. A create of a shared key (the site row) that left no row is not evidence:
        // another writer may have deleted a row this create committed, so it stays uncertain.
        if(lsRowNow!=null&&(lsRowCreating?lsRowKeyFresh&&lsRowNow.Item1==null:lsRowNow.Item2==lsRowExpected))throw lsNotWritten(lsRowError);
        throw lsUncertain("The license list may have been saved before an error; the outcome is unknown. Read the license list before trying again.");
    }
    // A read-back that fails after a write Epicor accepted is uncertain too: the write may stand.
    Tuple<string,string> lsRowBack;
    try{lsRowBack=lsRowRead(lsRowType,lsRowKey1,lsRowKey2,lsRowKey3);}
    catch(Exception){
        throw lsUncertain("The license list was saved but could not be read back; the outcome is unknown. Read the license list before trying again.");
    }
    if(lsRowBack.Item1!=lsRowContent)
        throw lsUncertain("The license list read back differently; the outcome is unknown. Read the license list before trying again.");
    return lsRowBack.Item2;
};
