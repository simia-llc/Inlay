// Native BAQ import can succeed while omitting or reserializing UBAQ directives.
// Preserve an exact observed footprint and use the native editor Update path for
// owned, reviewed partial imports. Successful verification stays unchanged.
Func<byte[],JArray> queryBpmRows=content=>{
    var rows=new JArray();
    using(var zip=new System.IO.Compression.ZipArchive(new System.IO.MemoryStream(content),System.IO.Compression.ZipArchiveMode.Read)){
        var part=zip.GetEntry("BpMethodDataset");if(part==null)return rows;
        var doc=new System.Xml.XmlDocument{XmlResolver=null};
        using(var input=part.Open())
            using(var reader=System.Xml.XmlReader.Create(
                input,
                new System.Xml.XmlReaderSettings{
                    DtdProcessing=System.Xml.DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=0
                }
            ))
                doc.Load(reader);
        foreach(System.Xml.XmlNode node in doc.DocumentElement.ChildNodes){
            if(node.NodeType!=System.Xml.XmlNodeType.Element||node.LocalName=="schema")continue;
            var row=new JObject{["table"]=node.LocalName};
            foreach(System.Xml.XmlNode field in node.ChildNodes)
                if(field.NodeType==System.Xml.XmlNodeType.Element)row[field.LocalName]=field.InnerText;
            rows.Add(row);
        }
    }return rows;
};
// Partial ownership keeps destination identities. Semantic package comparison
// deliberately ignores those fields and cannot serve as an ownership snapshot.
Func<JToken,JToken> snapshotCanonical=null;
snapshotCanonical=token=>{
    if(token is JObject)
        return new JObject(((JObject)token).Properties()
            .Where(p=>!new[]{"RowMod","SysRevID","BitFlag"}.Contains(p.Name))
            .OrderBy(p=>p.Name,StringComparer.Ordinal)
            .Select(p=>new JProperty(p.Name,snapshotCanonical(p.Value))));
    if(token is JArray)
        return new JArray(((JArray)token).Select(snapshotCanonical).OrderBy(
            t=>t.ToString(Newtonsoft.Json.Formatting.None),StringComparer.Ordinal
        ));
    return token.Type==JTokenType.String?new JValue(((string)token).Replace("\r\n","\n")):token.DeepClone();
};
Func<byte[],object,string> queryNativeSnapshot=(content,dataset)=>hash(System.Text.Encoding.UTF8.GetBytes(snapshotCanonical(
    new JObject{["query"]=JToken.FromObject(dataset),["bpm"]=queryBpmRows(content)}
).ToString(Newtonsoft.Json.Formatting.None)));
Action<byte[],string,string,string> restoreQueryBpm=(content,sourceCompany,logical,target)=>{
    var sourceRows=queryBpmRows(content);string from="Ice."+queryObject(sourceCompany,logical)+".",to="Ice."+queryObject(Session.CompanyID,target)+".";
    Func<JObject,JObject> bind=original=>{
        var row=(JObject)original.DeepClone();row.Remove("table");
        string method=(string)row["BpMethodCode"];
        if((string)row["Source"]!="DQ"||method==null||!method.StartsWith(from,StringComparison.Ordinal))
            throw new Ice.BLException("UBAQ repair contains a foreign method.");
        row["BpMethodCode"]=to+method.Substring(from.Length);
        if(row["Company"]!=null)row["Company"]=Session.CompanyID;
        if(row["BusinessObject"]!=null)row["BusinessObject"]=queryObject(Session.CompanyID,target);
        if(row["VisibilityScope"]!=null)row["VisibilityScope"]=2;
        if(!string.IsNullOrEmpty((string)row["TypeInfo"])){
            var info=JObject.Parse((string)row["TypeInfo"]);
            if(info["query"]!=null){
                info["query"]=target;
                info["company"]=Session.CompanyID;
            }
            row["TypeInfo"]=info.ToString(Newtonsoft.Json.Formatting.None);
        }
        return row;
    };
    var restored=new List<Tuple<string,JObject[]>>();
    foreach(var methodGroup in sourceRows.OfType<JObject>().Where(r=>(string)r["table"]=="BpDirective").GroupBy(r=>(string)r["BpMethodCode"])){
        string method=to+methodGroup.Key.Substring(from.Length);
        this.CallService<Ice.Contracts.BpMethodSvcContract>(svc=>{
            bool more;var current=svc.GetRowsEx("DQ","BpMethodCode = '"+method.Replace("'","''")+"'","",0,0,out more);
            if(more||current.BpMethod.Count>1)throw new Ice.BLException("UBAQ method readback is incomplete or ambiguous.");
            var declarations=methodGroup.Select(bind).ToArray();
            if(current.BpDirective.Any(r=>!declarations.Any(d=>(string)d["Name"]==r.Name
                &&(int)d["DirectiveType"]==r.DirectiveType)))
                throw new Ice.BLException("UBAQ has an additional native directive. Repair stopped without changing it.");
            foreach(var expected in declarations){
                var matches=current.BpDirective.Where(r=>r.Name==(string)expected["Name"]&&r.DirectiveType==(int)expected["DirectiveType"]).ToList();
                if(matches.Count>1)throw new Ice.BLException("UBAQ directive identity is ambiguous.");
                var changes=new Ice.Tablesets.BpMethodTableset();
                if(current.BpMethod.Count==0){
                    var sourceMethod=sourceRows.OfType<JObject>().Single(r=>(string)r["table"]=="BpMethod"&&(string)r["BpMethodCode"]==methodGroup.Key);
                    var parentData=bind(sourceMethod);parentData.Remove("SysRowID");parentData.Remove("SysRevID");
                    var parent=parentData.ToObject<Ice.Tablesets.BpMethodRow>();parent.RowMod="A";changes.BpMethod.Add(parent);
                    foreach(var argument in sourceRows.OfType<JObject>().Where(r=>(string)r["table"]=="BpArgument"
                        &&(string)r["BpMethodCode"]==methodGroup.Key)){
                        var argData=bind(argument);
                        argData.Remove("SysRowID");
                        argData.Remove("SysRevID");
                        var arg=argData.ToObject<Ice.Tablesets.BpArgumentRow>();
                        arg.RowMod="A";
                        changes.BpArgument.Add(arg);
                    }
                }else{
                    var parent=JObject.FromObject(current.BpMethod[0]).ToObject<Ice.Tablesets.BpMethodRow>();parent.RowMod="";changes.BpMethod.Add(parent);
                    foreach(var argument in current.BpArgument){
                        var arg=JObject.FromObject(argument).ToObject<Ice.Tablesets.BpArgumentRow>();
                        arg.RowMod="";
                        changes.BpArgument.Add(arg);
                    }
                }
                var desired=(JObject)expected.DeepClone();
                // Identity and compiler state come from the destination. Never
                // mark a directive current as a substitute for native compilation.
                foreach(string key in new[]{"DirectiveID","SysRowID","SysRevID","RowMod","IsUpToDate","CompilerDiagnostics"})desired.Remove(key);
                Ice.Tablesets.BpDirectiveRow row;
                if(matches.Count==1){
                    var before=JObject.FromObject(matches[0]).ToObject<Ice.Tablesets.BpDirectiveRow>();before.RowMod="";changes.BpDirective.Add(before);
                    var merged=JObject.FromObject(matches[0]);
                    foreach(var property in desired.Properties())merged[property.Name]=property.Value.DeepClone();
                    row=merged.ToObject<Ice.Tablesets.BpDirectiveRow>();
                    row.RowMod="U";
                    changes.BpDirective.Add(row);
                }else{
                    svc.GetNewBpDirectiveEx(ds:ref changes,source:"DQ",bpMethodCode:method,directiveType:(int)expected["DirectiveType"]);
                    var fresh=changes.BpDirective.Single();
                    var merged=JObject.FromObject(fresh);
                    foreach(var property in desired.Properties())merged[property.Name]=property.Value.DeepClone();
                    row=merged.ToObject<Ice.Tablesets.BpDirectiveRow>();
                    row.RowMod="A";
                    changes.BpDirective.Clear();
                    changes.BpDirective.Add(row);
                }
                row.IsUpToDate=false;
                // Native compilation can close its own BO connection. Isolate
                // that writer from the BAQ readback/Function service context.
                using(var updateContext=Ice.Services.ContextFactory.CreateContext<Ice.IceContext>())
                using(var writer=Ice.Assemblies.ServiceRenderer.GetService<Ice.Contracts.BpMethodSvcContract>(updateContext))writer.Update(ref changes);
                current=svc.GetRowsEx("DQ","BpMethodCode = '"+method.Replace("'","''")+"'","",0,0,out more);
                if(more)throw new Ice.BLException("UBAQ directive repair readback was truncated.");
                if(current.BpDirective.Count(r=>r.Name==(string)expected["Name"]
                    &&r.DirectiveType==(int)expected["DirectiveType"])!=1)
                    throw new Ice.BLException("UBAQ directive "+(string)expected["Name"]
                        +" was not saved. Inspect the retained partial import.");
            }
            restored.Add(Tuple.Create(method,declarations));
        });
    }
    // Compile only after every directive is restored, so a compile failure leaves the complete package content in
    // place and the install's receipt can record it. Update saves a row but does not compile a directive whose
    // content is unchanged, which is the case when the BAQ import already brought it, so each method's outdated
    // directives are recompiled explicitly, once. RecompileDirectives does not cover updatable-BAQ methods, so the
    // method-level call is used; it returns one entry per directive that failed.
    var failures=new List<string>();
    foreach(var entry in restored){
        List<Ice.Contracts.BO.BpMethod.DirectiveCompileError> compileErrors;
        using(var compileContext=Ice.Services.ContextFactory.CreateContext<Ice.IceContext>())
        using(var compiler=Ice.Assemblies.ServiceRenderer.GetService<Ice.Contracts.BpMethodSvcContract>(compileContext))
            compileErrors=compiler.UpdateDirectivesByMethod(
                "DQ",
                entry.Item1,
                new Ice.Contracts.BO.BpMethod.DirectiveUpdateInfo{
                    GroupName="",
                    NewGroupName="",
                    Process=Ice.Contracts.BO.BpMethod.DirectiveProcess.Recompile,
                    DirectivesState=Ice.Contracts.BO.BpMethod.DirectiveState.Outdated,
                    DirectivesScope=Ice.Contracts.BO.BpMethod.OwnedBy.CurrentCompany
                }
            );
        foreach(var error in (compileErrors??new List<Ice.Contracts.BO.BpMethod.DirectiveCompileError>()).Where(e=>e!=null))
            failures.Add(error.DirectiveName+" did not compile: "+error.CompileError);
    }
    // Every restored directive must read back enabled, current and without diagnostics.
    foreach(var entry in restored)this.CallService<Ice.Contracts.BpMethodSvcContract>(svc=>{
        bool more;var current=svc.GetRowsEx("DQ","BpMethodCode = '"+entry.Item1.Replace("'","''")+"'","",0,0,out more);
        if(more)throw new Ice.BLException("UBAQ directive repair readback was truncated.");
        foreach(var expected in entry.Item2){
            string name=(string)expected["Name"];
            var saved=current.BpDirective.Where(r=>r.Name==name&&r.DirectiveType==(int)expected["DirectiveType"]).ToList();
            bool clean=saved.Count==1&&saved[0].IsEnabled&&saved[0].IsUpToDate&&string.IsNullOrEmpty(saved[0].CompilerDiagnostics);
            if(!clean&&!failures.Any(f=>f.StartsWith(name+" ",StringComparison.Ordinal)))failures.Add(name+" is not compiled and enabled");
        }
    });
    if(failures.Count>0)
        throw new Ice.BLException("UBAQ directives did not compile and enable cleanly: "+string.Join("; ",failures)
            +". Inspect the retained partial import.");
};
