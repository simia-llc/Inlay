// ICE 4.3.200's contract exists at runtime but its EFx compiler does not expose
// GenXData's static types. This CallService factory works on that version;
// keep the normal native service scope.
var userStateGenxAssembly=System.Reflection.Assembly.Load("Ice.Contracts.BO.GenxData");
var userStateGenxContract=userStateGenxAssembly.GetType("Ice.Contracts.GenXDataSvcContract",true);
var userStateGenxTableset=userStateGenxAssembly.GetType("Ice.Tablesets.GenXDataTableset",true);
var userStateGenxMethods=new[]{userStateGenxContract}.Concat(userStateGenxContract.GetInterfaces()).SelectMany(t=>t.GetMethods()).ToArray();
var userStateGenxNew=userStateGenxMethods.Single(m=>m.Name=="GetNewXXXDef"
    &&m.GetParameters().Length==7
    &&m.GetParameters()[0].ParameterType==userStateGenxTableset.MakeByRefType());
var userStateGenxUpdate=userStateGenxMethods.Single(m=>m.Name=="Update"
    &&m.GetParameters().Length==1
    &&m.GetParameters()[0].ParameterType==userStateGenxTableset.MakeByRefType());
// A dynamic ref variable has an object slot; the native methods require a ref
// GenXDataTableset slot. MethodInfo supplies that exact declared native type and
// writes the returned tableset back into argument zero. Scope and transaction
// still belong to the same CallService callback.
Func<System.Reflection.MethodInfo,object,object[],object> userStateGenxByRef=(method,instance,args)=>{
    try{method.Invoke(instance,args);return args[0];}
    catch(System.Reflection.TargetInvocationException ex){
        if(ex.InnerException==null)throw;
        System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(ex.InnerException).Throw();
        throw;
    }
};
Func<object,IEnumerable<dynamic>> userStateNativeRows=value=>((System.Collections.IEnumerable)value).Cast<dynamic>();
Action<Action<dynamic>> userStateCallGenx=action=>{
    Action<object> work=instance=>action(instance);
    var factory=this.GetType().GetMethods(
        System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.Public|System.Reflection.BindingFlags.NonPublic
    ).Single(m=>m.Name=="CallService"
        &&m.IsGenericMethodDefinition
        &&m.GetGenericArguments().Length==1
        &&m.GetParameters().Length==1
        &&m.GetParameters()[0].ParameterType.IsGenericType
        &&m.GetParameters()[0].ParameterType.GetGenericTypeDefinition()==typeof(Action<>));
    try{factory.MakeGenericMethod(userStateGenxContract).Invoke(this,new object[]{work});}
    catch(System.Reflection.TargetInvocationException ex){
        if(ex.InnerException==null)throw;
        System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(ex.InnerException).Throw();
        throw;
    }
};
