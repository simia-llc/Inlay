// Private, short transactional FileStore write. Execute/acquisition stay outside
// this transaction. Nontransactional writes can return changed tracked bytes
// while a separate readback still has old bytes.
oSuccess=false;oMessage="";
{
    JObject doc;
    using(var reader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(iJournal))){
        reader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;
        doc=JObject.Load(reader);
    }
    string responseId=(string)doc["responseId"];
    if((int?)doc["schema"]!=1
        ||(string)doc["company"]!=Session.CompanyID
        ||(string)doc["user"]!=Session.UserID
        ||String.IsNullOrEmpty(responseId)
        ||!(doc["acquisitions"] is JArray))
        throw new Ice.BLException("Acquisition journal identity differs.");
    Func<byte[],string> hash=bytes=>{
        using(var digest=System.Security.Cryptography.SHA256.Create())
            return BitConverter.ToString(digest.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();
    };
    string name="Inlay.acquisitions.v1."
        +hash(System.Text.Encoding.UTF8.GetBytes(
            new JArray(Session.CompanyID,Session.UserID,responseId).ToString(Newtonsoft.Json.Formatting.None)
        ))+".json";
    byte[] content=System.Text.Encoding.UTF8.GetBytes(doc.ToString(Newtonsoft.Json.Formatting.None));
    this.CallService<Ice.Contracts.FileStoreSvcContract>(svc=>{
        var matches=svc.ReadAllFilesByKey(searchFieldKey:"FileName",value:name).Where(x=>x.FileName==name).ToList();
        Guid id;
        if(String.IsNullOrEmpty(iExpectedHash)){
            if(matches.Count!=0)throw new Ice.BLException("This request already has an acquisition journal. Inspect it; do not replay its operation.");
            id=svc.Create(
                bytes:content,companyID:Session.CompanyID,fileName:name,foreignSysRowID:Guid.Empty,
                relatedToSchemaName:"",relatedToTable:"",secCode:"SEC000",tenantID:Session.TenantID
            );
        }else{
            string storedName;
            if(matches.Count!=1||hash(svc.ReadAllBytes(matches[0].SysRowID,out storedName))!=iExpectedHash)
                throw new Ice.BLException("The acquisition journal changed. Inspect before writing it.");
            id=matches[0].SysRowID;svc.WriteAllBytes(id,content);
        }
        string verifiedName;
        if(id==Guid.Empty||hash(svc.ReadAllBytes(id,out verifiedName))!=hash(content))
            throw new Ice.BLException("Acquisition journal write readback differs. Reconcile this same request.");
    });
    oSuccess=true;
}
