// Licence storage and status: where keys are stored and how a user's entitlements are decided.
// Included after licence-verify.cs and licence-genx.cs into Execute and LicenceStatus. Every local name starts with
// "ls" so it cannot shadow a name in the including Function (the Epicor compiler rejects shadowing lambda locals).
// Speed rule: reading status takes no lock, waits on no other request and makes
// no network call. It reads one XXXDef row by primary key, looks up one FileStore name (the user's Partner file) and
// reads that file (every copy only while extra copies exist; see lsPartnerLoad), reads one Task Agent row, and makes
// one ECDSA check per distinct stored key against the calling app's declared trust (lsVerifyFor).
//
// Storage is split by writer, so no user's write through Inlay can undo another's:
// - SITE: one XXXDef row, company empty, TypeCode InlayLicence, keys ("store","","site"). Written only by security
//   managers. Its row version is the Epicor compare-and-swap: a write from a stale read and a second create are
//   refused by Epicor. { "contract": "inlay-licence-site/1", "site": [ { "key", "issuer"|null, "seats":[…],
//   "addedBy", "addedAt" } ] }
// - PARTNER: one FileStore file per user, company empty, named from a hash of the user id. The name decides whose keys
//   they are; the "user" field inside is informational. { "contract": "inlay-licence-partner/1", "user": "<ID>",
//   "source", "savedAt", "keys": [ { "key", "issuer", "addedAt" } ] }. Normally there is one copy, and only its body is
//   read. Extra copies (two tabs, or a direct writer) are settled by one winner rule; a save writes the winner and
//   deletes the other copies, so the user is back to one body to read.
// - AUDIT: one XXXDef row per site change (TypeCode InlayLicenceAudit), never read by status.
// No other file is read for keys, so deleting the site row or a Partner file can never bring back keys an admin removed.
// Ordinary users may be able to write FileStore and GenXData directly. Every stored key
// is verified on each read against the asking app's trust, seats never exceed a key's signed count, and every stored value is read through lsStr, so
// a wrongly typed value reads as missing: damaged content reads as nothing, never as an error that stops status or
// prevents an admin's repair.
// Key text leaves the server only through lsKeyTexts (licence.keys, LicenceKeys), to an installed app for the keys that
// name its declared entitlements, so it can verify them with its own roots. Every other operation returns decoded details.
string lsSiteType="InlayLicence",lsAuditType="InlayLicenceAudit";
Func<byte[],string> lsHash=lsBytes=>{
    using(var lsSha=System.Security.Cryptography.SHA256.Create())
        return BitConverter.ToString(lsSha.ComputeHash(lsBytes)).Replace("-","").ToLowerInvariant();
};
// Dates stay text, as in Execute's registry reader.
// MaxDepth 64: every licence document is at most 5 deep, while a
// stored value nested 1,000 deep overflowed the stack when copied on a 256 KiB thread (the IIS worker default), which
// ends the worker process. A deeper document is refused as damaged instead (lsTryParse), never read.
Func<string,Newtonsoft.Json.Linq.JObject> lsParse=lsText=>{using(var lsReader=new Newtonsoft.Json.JsonTextReader(new System.IO.StringReader(lsText))){lsReader.DateParseHandling=Newtonsoft.Json.DateParseHandling.None;lsReader.MaxDepth=64;return Newtonsoft.Json.Linq.JObject.Load(lsReader);}};
Func<string,string> lsUserKey=lsUser=>(lsUser??"").Trim().ToUpperInvariant();
// A stored value as text, or null when it is missing or of any other type. Every stored field is read through this.
Func<Newtonsoft.Json.Linq.JToken,string> lsStr=lsToken=>lsToken!=null&&lsToken.Type==Newtonsoft.Json.Linq.JTokenType.String?(string)lsToken:null;
Func<Newtonsoft.Json.Linq.JToken,Newtonsoft.Json.Linq.JArray> lsList=lsToken=>new Newtonsoft.Json.Linq.JArray(
    (lsToken as Newtonsoft.Json.Linq.JArray??new Newtonsoft.Json.Linq.JArray()).OfType<Newtonsoft.Json.Linq.JObject>()
);
Func<string,Newtonsoft.Json.Linq.JObject> lsTryParse=lsText=>{
    if(lsText==null)return null;
    try{return lsParse(lsText);}catch(Newtonsoft.Json.JsonException){return null;}
};
// A stored key's id without deciding trust, so an entry that no longer verifies can still be named and removed.
Func<string,string> lsKeyIdOf=lsText=>{
    if(lsText==null)return null;
    try{
        var lsRaw=licBase32(lsText);
        return lsRaw.Length>64?(string)licParse(lsRaw,lsRaw.Length-64)["keyId"]:null;
    }catch(FormatException){
        return null;
    }catch(ArgumentException){
        return null;
    }
};
// Inlay decides no trust of its own. Two checks, each run once per request for the same texts:
// - lsCheck: well-formed and self-consistent (licSelfCheck), with no roots. Storage uses it: one entry per key id, the
//   admin views, Add key and Restore. It decides nothing about what a key grants.
// - lsVerifyFor: verified against one app's declared trust (its manifest's inlay.licence roots and deny). Only this
//   decides what counts for that app's status.
// Caches are keyed by the exact texts as a tuple, never by joined text (joined text would let a
// different pair share a slot with a real key). lsVerifyFor's key also holds the trust's exact JSON text.
var lsCheckMemo=new Dictionary<Tuple<string,string>,Newtonsoft.Json.Linq.JObject>();
Func<string,string,Newtonsoft.Json.Linq.JObject> lsCheck=(lsKeyText,lsIssuerText)=>{
    var lsMemoKey=Tuple.Create(lsKeyText,lsIssuerText);
    Newtonsoft.Json.Linq.JObject lsMemo;
    if(!lsCheckMemo.TryGetValue(lsMemoKey,out lsMemo)){lsMemo=licSelfCheck(lsKeyText,lsIssuerText);lsCheckMemo[lsMemoKey]=lsMemo;}
    return lsMemo;
};
var lsVerifiedFor=new Dictionary<Tuple<string,string,string>,Newtonsoft.Json.Linq.JObject>();
Func<string,string,Newtonsoft.Json.Linq.JObject,Newtonsoft.Json.Linq.JObject> lsVerifyFor=(lsKeyText,lsIssuerText,lsTrust)=>{
    var lsMemoKey=Tuple.Create(lsKeyText,lsIssuerText,lsTrust==null?"":lsTrust.ToString(Newtonsoft.Json.Formatting.None));
    Newtonsoft.Json.Linq.JObject lsMemo;
    if(!lsVerifiedFor.TryGetValue(lsMemoKey,out lsMemo)){lsMemo=licVerify(lsKeyText,lsIssuerText,lsTrust);lsVerifiedFor[lsMemoKey]=lsMemo;}
    return lsMemo;
};
Func<string,string> lsFileName=lsUser=>"Inlay.licence.v1.partner."+lsHash(System.Text.Encoding.UTF8.GetBytes(lsUserKey(lsUser))).Substring(0,32)+".json";
// Every FileStore row with an exact name, in SysRowID order, with its bytes. Used for one user's own Partner file name
// (copies there come only from that user's own races, or a direct writer aiming at that user).
Func<string,List<Tuple<Guid,byte[]>>> lsAllFiles=lsName=>{
    var lsFound=new List<Tuple<Guid,byte[]>>();
    this.CallService<Ice.Contracts.FileStoreSvcContract>(lsSvc=>{
        foreach(var lsId in lsSvc.ReadAllFilesByKey(searchFieldKey:"FileName",value:lsName)
            .Where(lsRow=>lsRow.FileName==lsName)
            .OrderBy(lsRow=>lsRow.SysRowID.ToString())
            .Select(lsRow=>lsRow.SysRowID)
            .ToList()){
            string lsFileGot;
            lsFound.Add(Tuple.Create(lsId,lsSvc.ReadAllBytes(lsId,out lsFileGot)));
        }
    });
    return lsFound;
};
Func<string,byte[],Guid> lsCreateFile=(lsName,lsBytes)=>{
    Guid lsMade=Guid.Empty;byte[] lsBack=null;
    this.CallService<Ice.Contracts.FileStoreSvcContract>(lsSvc=>{
        lsMade=lsSvc.Create(
            bytes:lsBytes,companyID:"",fileName:lsName,foreignSysRowID:Guid.Empty,relatedToSchemaName:"",
            relatedToTable:"",secCode:"SEC000",tenantID:Session.TenantID
        );
        string lsFileGot;
        lsBack=lsSvc.ReadAllBytes(lsMade,out lsFileGot);
    });
    if(lsBack==null||lsHash(lsBack)!=lsHash(lsBytes))
        throw lsUncertain("A license file read back differently; the outcome is unknown. Read the license list before trying again.");
    return lsMade;
};
// The site row as read in this request (content, revision); lsSiteForget drops it after a write.
Tuple<string,string> lsSiteRowSeen=null;
Func<Tuple<string,string>> lsSiteRow=()=>lsSiteRowSeen??(lsSiteRowSeen=lsRowRead(lsSiteType,"store","","site"));
Action lsSiteForget=()=>{lsSiteRowSeen=null;};
// Storage keeps every distinct stored copy and drops only exact repeats (the same key and issuer texts; the first is
// kept, with its seats). Copies that share a key id but differ in text are all kept: storage cannot tell a forged copy
// from the vendor's, so it never picks one. Each app's check verifies every copy against its own roots and counts, per
// key id, the first copy that verifies (lsStatus, src/licence-check.mjs): a forged copy then simply fails, the real key
// still counts, and copies never form separate seat pools.
Func<Newtonsoft.Json.Linq.JArray,Newtonsoft.Json.Linq.JArray> lsDistinctCopies=lsIn=>{
    var lsTaken=new HashSet<Tuple<string,string>>();var lsOut=new Newtonsoft.Json.Linq.JArray();
    foreach(var lsEntry in lsIn.OfType<Newtonsoft.Json.Linq.JObject>())
        if(lsTaken.Add(Tuple.Create(lsStr(lsEntry["key"]),lsStr(lsEntry["issuer"]))))lsOut.Add(lsEntry);
    return lsOut;
};
// SITE: (token, entries, damaged). The token names what was read: "site:<revision>", or "" when there is no row.
Func<Tuple<string,Newtonsoft.Json.Linq.JArray,bool>> lsSiteLoad=()=>{
    var lsRow=lsSiteRow();
    if(lsRow.Item1==null)return Tuple.Create("",new Newtonsoft.Json.Linq.JArray(),false);
    var lsDoc=lsTryParse(lsRow.Item1);
    bool lsDamaged=lsDoc==null||lsStr(lsDoc["contract"])!="inlay-licence-site/1"||!(lsDoc["site"] is Newtonsoft.Json.Linq.JArray);
    return Tuple.Create("site:"+lsRow.Item2,lsDamaged?new Newtonsoft.Json.Linq.JArray():lsDistinctCopies(lsList(lsDoc["site"])),lsDamaged);
};
// Writes the site entries if nothing changed since the caller read lsExpected. lsMark(true) is called just before the
// write starts and lsMark(false) only when the outcome rules (licence-genx.cs) show nothing was written, so a definite
// refusal is never reported as uncertain and an uncertain write never as a refusal. Answers the new token. A damaged
// row is replaced.
Func<string,Newtonsoft.Json.Linq.JArray,Action<bool>,string> lsSiteSave=(lsExpected,lsEntries,lsMark)=>{
    lsSiteForget();
    var lsNow=lsSiteLoad();
    if(lsNow.Item1!=(lsExpected??""))throw lsChanged();
    var lsDoc=new Newtonsoft.Json.Linq.JObject{["contract"]="inlay-licence-site/1",["site"]=lsDistinctCopies(lsEntries)};
    string lsRevision=lsNow.Item1.StartsWith("site:",StringComparison.Ordinal)?lsNow.Item1.Substring(5):"";
    lsMark(true);
    try{return "site:"+lsRowWrite(lsSiteType,"store","","site",lsDoc.ToString(Newtonsoft.Json.Formatting.None),lsRevision,false);}
    catch(Exception lsSiteError){if(lsIsNotWritten(lsSiteError))lsMark(false);throw;}
    finally{lsSiteForget();}
};
// PARTNER files: { contract, user, source ("user", "migration" or "superseded"), savedAt, keys }.
Func<string,Newtonsoft.Json.Linq.JArray,string,byte[]> lsPartnerBytes=
    (lsWho,lsKeys,lsSource)=>System.Text.Encoding.UTF8.GetBytes(new Newtonsoft.Json.Linq.JObject{
    ["contract"]="inlay-licence-partner/1",
    ["user"]=lsWho,
    ["source"]=lsSource,
    ["savedAt"]=DateTime.UtcNow.ToString("o"),
    ["keys"]=lsKeys
}.ToString(Newtonsoft.Json.Formatting.None));
// PARTNER: (token, keys, every copy's id with the winning copy first) for one user. The file name decides whose keys
// they are. When several copies exist (two tabs, or a direct writer), one rule picks the winner, whichever order they
// are read in: a copy the user saved beats one with source "migration", which beats an emptied one; then the latest
// savedAt; then the lowest SysRowID. A damaged copy (unreadable, another contract, or keys that are not a list) never
// wins. No file: no keys, and the token is "".
// Cost: one body when there is one copy (the normal state, since a save deletes extra copies); every copy's body when
// there are several, because the rule needs each copy's source and savedAt. Only the user whose file name was copied
// pays for that, and their next save removes the extra copies.
// The third item lists every copy as (id, hash of its bytes as read), winner first, so a save can tell whether a copy
// changed before it touches it.
Func<string,Tuple<string,Newtonsoft.Json.Linq.JArray,List<Tuple<Guid,string>>>> lsPartnerLoad=lsUser=>{
    string lsWho=lsUserKey(lsUser);
    var lsCopies=lsAllFiles(lsFileName(lsWho));
    if(lsCopies.Count==0)return Tuple.Create("",new Newtonsoft.Json.Linq.JArray(),new List<Tuple<Guid,string>>());
    Func<string,int> lsRank=lsSource=>lsSource=="user"?3:lsSource=="migration"?2:lsSource=="superseded"?1:0;
    var lsRanked=lsCopies.Select((lsCopy,lsIndex)=>{
        var lsDoc=lsTryParse(System.Text.Encoding.UTF8.GetString(lsCopy.Item2));
        bool lsValid=lsDoc!=null&&lsStr(lsDoc["contract"])=="inlay-licence-partner/1"
            &&lsDoc["keys"] is Newtonsoft.Json.Linq.JArray;
        return new{
            Id=lsCopy.Item1,
            Hash=lsHash(lsCopy.Item2),
            Doc=lsValid?lsDoc:null,
            Rank=lsValid?lsRank(lsStr(lsDoc["source"])??""):-1,
            SavedAt=lsValid?(lsStr(lsDoc["savedAt"])??""):"",
            Index=lsIndex
        };
    })
        .OrderByDescending(lsCopy=>lsCopy.Rank).ThenByDescending(lsCopy=>lsCopy.SavedAt,StringComparer.Ordinal).ThenBy(lsCopy=>lsCopy.Index).ToList();
    var lsWinner=lsRanked[0];
    var lsEntries=lsWinner.Doc==null?new List<Newtonsoft.Json.Linq.JObject>():lsList(lsWinner.Doc["keys"]).Cast<Newtonsoft.Json.Linq.JObject>().ToList();
    // Every distinct (key, issuer) copy is kept in stored order, as for site keys: sorting by the unauthenticated
    // addedAt and keeping one copy per unverified key id would let a forged copy hide the genuine one. Each check
    // verifies every copy against its own roots and counts the first that verifies per key id.
    var lsKept=lsDistinctCopies(new Newtonsoft.Json.Linq.JArray(lsEntries));
    string lsToken="partner:"
        +lsHash(System.Text.Encoding.UTF8.GetBytes(String.Join(
            "|",lsCopies.Select(lsCopy=>lsCopy.Item1.ToString()+"="+lsHash(lsCopy.Item2))
        )));
    return Tuple.Create(lsToken,lsKept,lsRanked.Select(lsCopy=>Tuple.Create(lsCopy.Id,lsCopy.Hash)).ToList());
};
// What the last Partner save did with extra copies of the user's file, for the operation
// to answer: copies (extra copies found), deleted, emptied (emptied but the delete failed: it can never win, as an
// emptied superseded copy ranks below the user's own), changed (changed by someone else since it was read, so left
// alone), failed (emptying refused, nothing written to it), unknown (an empty or delete that may or may not have landed).
Newtonsoft.Json.Linq.JObject lsPartnerCleanupSeen=null;
// Writes the session user's Partner keys if nothing changed since lsExpected, into the winning copy, and reads it back.
// That copy is now source "user" with the latest savedAt. Each other copy is then read again: one that changed since
// the load is left alone; otherwise it is emptied (marked superseded) and deleted, and each outcome is counted
// (lsPartnerCleanupSeen). Finally the file is read as status reads it: the copy this save wrote, with exactly these
// bytes, must be the one that counts; if another copy still outranks it (for example a copy dated in the future whose
// emptying failed), the save is reported as not in effect, never as done. Answers the new token. A first save that
// races another creation is settled by lsPartnerLoad's rule, in the user's favour.
Func<string,string,Newtonsoft.Json.Linq.JArray,Action<bool>,string> lsPartnerSave=(lsUser,lsExpected,lsKeys,lsMark)=>{
    string lsWho=lsUserKey(lsUser),lsName=lsFileName(lsWho);
    var lsNow=lsPartnerLoad(lsWho);
    if(lsNow.Item1!=(lsExpected??""))throw lsChanged();
    var lsBytes=lsPartnerBytes(lsWho,lsKeys,"user");var lsEmpty=lsPartnerBytes(lsWho,new Newtonsoft.Json.Linq.JArray(),"superseded");
    lsPartnerCleanupSeen=new Newtonsoft.Json.Linq.JObject{
        ["copies"]=Math.Max(0,lsNow.Item3.Count-1),["deleted"]=0,["emptied"]=0,["changed"]=0,["failed"]=0,["unknown"]=0
    };
    Action<string> lsCount=lsOutcome=>lsPartnerCleanupSeen[lsOutcome]=(int)lsPartnerCleanupSeen[lsOutcome]+1;
    lsMark(true);
    Guid lsWritten;
    if(lsNow.Item3.Count==0)lsWritten=lsCreateFile(lsName,lsBytes);
    else{
        lsWritten=lsNow.Item3[0].Item1;
        byte[] lsBack=null;
        this.CallService<Ice.Contracts.FileStoreSvcContract>(lsSvc=>{
            lsSvc.WriteAllBytes(lsWritten,lsBytes);
            string lsFileGot;lsBack=lsSvc.ReadAllBytes(lsWritten,out lsFileGot);
        });
        if(lsBack==null||lsHash(lsBack)!=lsHash(lsBytes))
            throw lsUncertain("Your Partner keys read back differently; the outcome is unknown. Read them before trying again.");
        foreach(var lsExtra in lsNow.Item3.Skip(1)){
            // The copy's bytes now: null when it cannot be read (gone, or the read failed).
            Func<byte[]> lsExtraNow=()=>{
                byte[] lsGot=null;
                try{
                    this.CallService<Ice.Contracts.FileStoreSvcContract>(lsSvc=>{
                        string lsFileGot;
                        lsGot=lsSvc.ReadAllBytes(lsExtra.Item1,out lsFileGot);
                    });
                }catch(Exception){}
                return lsGot;
            };
            var lsBefore=lsExtraNow();
            if(lsBefore==null||lsHash(lsBefore)!=lsExtra.Item2){lsCount("changed");continue;}
            bool lsEmptied;
            try{this.CallService<Ice.Contracts.FileStoreSvcContract>(lsSvc=>lsSvc.WriteAllBytes(lsExtra.Item1,lsEmpty));lsEmptied=true;}
            catch(Exception){
                var lsAfterFail=lsExtraNow();
                if(lsAfterFail!=null&&lsHash(lsAfterFail)==lsExtra.Item2){lsCount("failed");continue;}
                lsEmptied=lsAfterFail!=null&&lsHash(lsAfterFail)==lsHash(lsEmpty);
                if(!lsEmptied){lsCount("unknown");continue;}
            }
            try{this.CallService<Ice.Contracts.FileStoreSvcContract>(lsSvc=>lsSvc.Delete(lsExtra.Item1));lsCount("deleted");}
            catch(Exception){lsCount(lsExtraNow()==null?"deleted":"emptied");}
        }
    }
    var lsAfter=lsPartnerLoad(lsWho);
    if(lsAfter.Item3.Count==0||lsAfter.Item3[0].Item1!=lsWritten||lsAfter.Item3[0].Item2!=lsHash(lsBytes)){
        var lsShadowed=new Ice.BLException(
            "Your Partner keys were saved, but another copy of your Partner file still takes precedence, so the change is not in effect. Read your keys before trying again."
        );
        lsShadowed.Data["Inlay.Code"]="LICENCE_PARTNER_SHADOWED";throw lsShadowed;
    }
    return lsAfter.Item1;
};
// One audit row per site change: who, when, what, and the site entries after it (for a repair to the last good list).
// Never read by status. A failed audit write does not undo the change; the operation reports it. Answers "recorded",
// "failed" (nothing was written) or "unknown" (the record may exist).
Func<string,Newtonsoft.Json.Linq.JObject,Newtonsoft.Json.Linq.JArray,string> lsAudit=(lsWhat,lsDetail,lsAfter)=>{
    try{
        var lsWhen=DateTime.UtcNow;
        var lsRecord=new Newtonsoft.Json.Linq.JObject{
            ["contract"]="inlay-licence-audit/1",["at"]=lsWhen.ToString("o"),["user"]=Session.UserID,
            ["operation"]=lsWhat,["detail"]=lsDetail,["siteAfter"]=lsAfter
        };
        lsRowWrite(
            lsAuditType,
            lsWhen.ToString("yyyyMMddHHmmssfffffff",System.Globalization.CultureInfo.InvariantCulture),
            lsUserKey(Session.UserID),
            Guid.NewGuid().ToString("N"),
            lsRecord.ToString(Newtonsoft.Json.Formatting.None),
            "",
            true
        );
        return "recorded";
    }catch(Exception lsAuditError){return lsIsNotWritten(lsAuditError)?"failed":"unknown";}
};
// The record a restore offers, or null: the latest audit record that is not a Clear, so
// clearing a damaged row never hides the last good list. A damaged record in that place
// answers null, so a restore refuses rather than guessing.
Func<Newtonsoft.Json.Linq.JObject> lsAuditLatest=()=>{
    foreach(var lsAuditRow in lsRowAll(lsAuditType)){
        var lsRecord=lsTryParse(lsAuditRow.Item2);
        bool lsValid=lsRecord!=null&&lsStr(lsRecord["contract"])=="inlay-licence-audit/1"&&lsRecord["siteAfter"] is Newtonsoft.Json.Linq.JArray;
        if(lsValid&&lsStr(lsRecord["operation"])=="site.clear")continue;
        return lsValid?lsRecord:null;
    }
    return null;
};
// This database's site identity, from the system task agent's Ice.SysAgent row.
Func<string> lsSiteId=()=>{
    Guid lsAgent=Guid.Empty;
    this.CallService<Ice.Contracts.SysAgentSvcContract>(lsSvc=>{
        bool lsMore;var lsSet=lsSvc.GetRows("AgentID = 'SystemTaskAgent'","AgentSchedNum = -1","AgentSchedNum = -1","AgentSchedNum = -1",0,0,out lsMore);
        var lsRow=lsSet.SysAgent.FirstOrDefault(lsAgentRow=>lsAgentRow.AgentID=="SystemTaskAgent");
        if(lsRow!=null)lsAgent=lsRow.SysRowID;
    });
    if(lsAgent==Guid.Empty)throw new Ice.BLException("The system task agent is unavailable, so this database's license identity cannot be read.");
    return licSiteIdOf(lsAgent);
};
// Seats: the first `seats` positions of the stored list hold one, whatever is stored there, so at most `seats` users
// ever hold a seat, and damaging an early position never moves a later user up; 0 seats means everyone.
Func<Newtonsoft.Json.Linq.JObject,Newtonsoft.Json.Linq.JObject,string,bool> lsSeated=(lsLicence,lsEntry,lsUser)=>{
    ulong lsSeats=(ulong)lsLicence["seats"];
    if(lsSeats==0)return true;
    var lsHolders=(lsEntry["seats"] as Newtonsoft.Json.Linq.JArray??new Newtonsoft.Json.Linq.JArray()).Take(
        lsSeats>int.MaxValue?int.MaxValue:(int)lsSeats
    )
        .Select(lsSeat=>lsStr(lsSeat))
        .Where(lsSeat=>lsSeat!=null)
        .Select(lsUserKey);
    string lsMe=lsUserKey(lsUser);
    return lsMe.Length>0&&lsHolders.Contains(lsMe);
};
// The app's active manifest's inlay.licence block, or null.
Func<Newtonsoft.Json.Linq.JObject,Newtonsoft.Json.Linq.JObject> lsLicenceRule=lsApp=>{
    var lsVersion=lsApp?["versions"]?[(string)lsApp?["active"]??""] as Newtonsoft.Json.Linq.JObject;
    return lsVersion?["metadata"]?["licence"] as Newtonsoft.Json.Linq.JObject;
};
// The app's declared entitlements.
Func<Newtonsoft.Json.Linq.JObject,Newtonsoft.Json.Linq.JArray> lsDeclared=lsApp=>lsLicenceRule(lsApp)?[
    "entitlements"
] as Newtonsoft.Json.Linq.JArray
    ??new Newtonsoft.Json.Linq.JArray();
// The trust the app declares: its vendor's roots and deny list. With none declared, nothing verifies for it.
Func<Newtonsoft.Json.Linq.JObject,Newtonsoft.Json.Linq.JObject> lsAppTrust=lsApp=>{
    var lsRule=lsLicenceRule(lsApp);
    return new Newtonsoft.Json.Linq.JObject{
        ["roots"]=lsRule?["roots"] as Newtonsoft.Json.Linq.JArray??new Newtonsoft.Json.Linq.JArray(),
        ["deny"]=lsRule?["deny"] as Newtonsoft.Json.Linq.JArray??new Newtonsoft.Json.Linq.JArray()
    };
};
// The result for one user and app (contract inlay/licence/1), verified against the app's declared trust. Every listed
// entitlement has state valid or grace, and the SDK's has() is built from this list, so has() and the list cannot
// disagree. Only names a key the app's trust verifies grants can appear: storage decides only which keys are looked
// at, never what they grant.
Func<string,Newtonsoft.Json.Linq.JArray,Newtonsoft.Json.Linq.JObject,Newtonsoft.Json.Linq.JArray,Newtonsoft.Json.Linq.JArray,string,string,int,Newtonsoft.Json.Linq.JObject> lsStatus=
    (lsAppId,lsWantedNames,lsTrust,lsSiteEntries,lsPartnerEntries,lsUser,lsSite,lsDay)=>{
    var lsWanted=new HashSet<string>(
        lsWantedNames.Where(lsW=>lsW.Type==Newtonsoft.Json.Linq.JTokenType.String).Select(lsW=>(string)lsW),
        StringComparer.Ordinal
    );
    var lsBest=new Dictionary<string,Newtonsoft.Json.Linq.JObject>(StringComparer.Ordinal);
    var lsBestDay=new Dictionary<string,int>(StringComparer.Ordinal);
    bool lsNoSeat=false,lsLapsed=false;
    // Offers a counting licence (valid or grace). Site beats partner, then the latest expiry wins.
    Action<Newtonsoft.Json.Linq.JObject,string,string> lsOffer=(lsOffered,lsSource,lsOfferState)=>{
        int lsExpires=(int)lsOffered["expires"];
        foreach(var lsGrant in lsOffered["entitlements"].Select(lsE=>(string)lsE).Where(lsWanted.Contains)){
            Newtonsoft.Json.Linq.JObject lsHave;
            if(lsBest.TryGetValue(lsGrant,out lsHave)){
                bool lsHaveSite=(string)lsHave["source"]=="site",lsNewSite=lsSource=="site";
                if(lsHaveSite&&!lsNewSite)continue;
                if(lsHaveSite==lsNewSite&&lsBestDay[lsGrant]>=lsExpires)continue;
            }
            lsBest[lsGrant]=new Newtonsoft.Json.Linq.JObject{
                ["name"]=lsGrant,
                ["source"]=lsSource,
                ["licensee"]=lsOffered["licensee"],
                ["keyId"]=lsOffered["keyId"],
                ["expires"]=licDate(lsExpires),
                ["graceUntil"]=licDate(lsExpires+(int)lsOffered["graceDays"]),
                ["state"]=lsOfferState
            };
            lsBestDay[lsGrant]=lsExpires;
        }
    };
    Func<Newtonsoft.Json.Linq.JObject,bool> lsLists=lsListed=>lsListed["entitlements"].Any(lsE=>lsWanted.Contains((string)lsE));
    // Per key id, only the first stored copy that verifies for this app counts (with its seats): a forged copy fails
    // and never displaces the real key, and copies of one key never form separate seat pools.
    var lsCounted=new HashSet<string>(StringComparer.Ordinal);
    foreach(var lsEntry in lsSiteEntries.OfType<Newtonsoft.Json.Linq.JObject>()){
        var lsVerdict=lsVerifyFor(lsStr(lsEntry["key"]),lsStr(lsEntry["issuer"]),lsTrust);
        if((bool?)lsVerdict["ok"]!=true)continue;
        var lsLicence=(Newtonsoft.Json.Linq.JObject)lsVerdict["licence"];
        // Kind first, then the key id, as src/licence-check.mjs does: a Partner key misplaced in the site
        // list must not reserve its id and hide the user's own Partner copy.
        if((string)lsLicence["kind"]!="site")continue;
        if(!lsCounted.Add((string)lsLicence["keyId"]))continue;
        if(!lsLists(lsLicence))continue;
        string lsState=licState(lsLicence,lsDay,lsSite);
        if(lsState=="wrong-site")continue;
        if(lsState=="lapsed"){lsLapsed=true;continue;}
        if(!lsSeated(lsLicence,lsEntry,lsUser)){lsNoSeat=true;continue;}
        lsOffer(lsLicence,"site",lsState);
    }
    foreach(var lsEntry in lsPartnerEntries.OfType<Newtonsoft.Json.Linq.JObject>()){
        var lsVerdict=lsVerifyFor(lsStr(lsEntry["key"]),lsStr(lsEntry["issuer"]),lsTrust);
        if((bool?)lsVerdict["ok"]!=true)continue;
        var lsLicence=(Newtonsoft.Json.Linq.JObject)lsVerdict["licence"];
        if((string)lsLicence["kind"]!="partner")continue;
        if(!lsCounted.Add((string)lsLicence["keyId"]))continue;
        if(!lsLists(lsLicence))continue;
        string lsState=licState(lsLicence,lsDay,lsSite);
        if(lsState=="lapsed"){lsLapsed=true;continue;}
        lsOffer(lsLicence,"partner",lsState);
    }
    var lsResultList=new Newtonsoft.Json.Linq.JArray(lsBest.Keys.OrderBy(lsK=>lsK,StringComparer.Ordinal).Select(lsK=>lsBest[lsK]));
    string lsMode=lsBest.Values.Any(lsB=>(string)lsB["source"]=="site")?"pro":lsBest.Count>0?"partner":lsNoSeat?"no-seat":lsLapsed?"lapsed":"free";
    return new Newtonsoft.Json.Linq.JObject{["contract"]="inlay/licence/1",["appId"]=lsAppId,["mode"]=lsMode,["entitlements"]=lsResultList,["error"]=null};
};
// The stored keys an app verifies itself (contract inlay/licence-keys/1): the key and issuer
// texts of every readable stored key that lists one of the app's declared entitlements, with "seated" for this user
// (a site key with 0 seats, or this user holds one of its signed seats), plus this database's site identity and the
// server's day. Nothing here is a verdict: the app checks every key against its own vendor's roots. No other user's id
// is returned, and keys for entitlements the app does not declare are left out.
Func<string,Newtonsoft.Json.Linq.JArray,Newtonsoft.Json.Linq.JArray,Newtonsoft.Json.Linq.JArray,string,string,int,Newtonsoft.Json.Linq.JObject> lsKeyTexts=
    (lsAppId,lsWantedNames,lsSiteEntries,lsPartnerEntries,lsUser,lsSite,lsDay)=>{
    var lsWanted=new HashSet<string>(
        lsWantedNames.Where(lsW=>lsW.Type==Newtonsoft.Json.Linq.JTokenType.String).Select(lsW=>(string)lsW),
        StringComparer.Ordinal
    );
    Func<Newtonsoft.Json.Linq.JArray,string,bool,Newtonsoft.Json.Linq.JArray> lsTexts=(lsEntries,lsKind,lsWithSeat)=>{
        var lsOut=new Newtonsoft.Json.Linq.JArray();
        foreach(var lsEntry in lsEntries.OfType<Newtonsoft.Json.Linq.JObject>()){
            var lsCheckedEntry=lsCheck(lsStr(lsEntry["key"]),lsStr(lsEntry["issuer"]));
            if((bool?)lsCheckedEntry["ok"]!=true)continue;
            var lsLicence=(Newtonsoft.Json.Linq.JObject)lsCheckedEntry["licence"];
            if((string)lsLicence["kind"]!=lsKind||!lsLicence["entitlements"].Any(lsE=>lsWanted.Contains((string)lsE)))continue;
            var lsItem=new Newtonsoft.Json.Linq.JObject{
                ["key"]=lsStr(lsEntry["key"]),
                ["issuer"]=(string)lsCheckedEntry["signer"]=="issuer"?lsStr(lsEntry["issuer"]):null
            };
            if(lsWithSeat)lsItem["seated"]=lsSeated(lsLicence,lsEntry,lsUser);
            lsOut.Add(lsItem);
        }
        return lsOut;
    };
    return new Newtonsoft.Json.Linq.JObject{
        ["contract"]="inlay/licence-keys/1",
        ["appId"]=lsAppId,
        ["declared"]=new Newtonsoft.Json.Linq.JArray(lsWanted.OrderBy(lsW=>lsW,StringComparer.Ordinal)),
        ["siteId"]=lsSite,["today"]=lsDay,["site"]=lsTexts(lsSiteEntries,"site",true),["partner"]=lsTexts(lsPartnerEntries,"partner",false),["error"]=null};
};
Func<string,string,string,Newtonsoft.Json.Linq.JObject> lsKeysFree=(lsAppId,lsCode,lsMessage)=>new Newtonsoft.Json.Linq.JObject{
    ["contract"]="inlay/licence-keys/1",
    ["appId"]=lsAppId,
    ["declared"]=new Newtonsoft.Json.Linq.JArray(),
    ["siteId"]=null,
    ["today"]=null,
    ["site"]=new Newtonsoft.Json.Linq.JArray(),
    ["partner"]=new Newtonsoft.Json.Linq.JArray(),
    ["error"]=lsCode==null?null:new Newtonsoft.Json.Linq.JObject{["code"]=lsCode,["message"]=lsMessage}
};
Func<string,string,string,Newtonsoft.Json.Linq.JObject> lsFree=(lsAppId,lsCode,lsMessage)=>new Newtonsoft.Json.Linq.JObject{
    ["contract"]="inlay/licence/1",
    ["appId"]=lsAppId,
    ["mode"]="free",
    ["entitlements"]=new Newtonsoft.Json.Linq.JArray(),
    ["error"]=lsCode==null?null:new Newtonsoft.Json.Linq.JObject{["code"]=lsCode,["message"]=lsMessage}
};
// The canonical text of a key or certificate: SL1- and unbroken upper-case base32 of its bytes.
// Stored keys are always canonical, whatever spacing or case was typed.
Func<string,string> lsCanonical=lsText=>{
    const string lsAlphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";var lsOut=new System.Text.StringBuilder("SL1-");int lsAcc=0,lsBits=0;
    foreach(var lsByte in licBase32(lsText)){
        lsAcc=(lsAcc<<8)|lsByte;
        lsBits+=8;
        while(lsBits>=5){
            lsBits-=5;
            lsOut.Append(lsAlphabet[(lsAcc>>lsBits)&31]);
        }
        lsAcc&=(1<<lsBits)-1;
    }
    if(lsBits>0)lsOut.Append(lsAlphabet[(lsAcc<<(5-lsBits))&31]);
    return lsOut.ToString();
};
// Decoded details of one stored entry, for admin and owner views. Never the key text. "consistent" is the
// self-consistency check (no trust); "rootId" names the root the key depends on. What each installed app accepts is
// added by the operation (acceptedBy), from each app's declared trust.
Func<Newtonsoft.Json.Linq.JObject,string,int,Newtonsoft.Json.Linq.JObject> lsDescribe=(lsEntry,lsSite,lsDay)=>{
    var lsCheckedEntry=lsCheck(lsStr(lsEntry["key"]),lsStr(lsEntry["issuer"]));
    var lsOut=new Newtonsoft.Json.Linq.JObject{
        ["keyId"]=lsKeyIdOf(lsStr(lsEntry["key"])),
        ["consistent"]=(bool?)lsCheckedEntry["ok"]==true,
        ["addedBy"]=lsStr(lsEntry["addedBy"]),
        ["addedAt"]=lsStr(lsEntry["addedAt"])
    };
    if((bool?)lsCheckedEntry["ok"]!=true){lsOut["reason"]=lsCheckedEntry["reason"];lsOut["message"]=lsCheckedEntry["message"];return lsOut;}
    var lsChecked=lsCheckedEntry;
    lsOut["rootId"]=lsChecked["rootId"];
    var lsLicence=(Newtonsoft.Json.Linq.JObject)lsChecked["licence"];int lsExpires=(int)lsLicence["expires"];
    lsOut["keyId"]=lsLicence["keyId"];lsOut["kind"]=lsLicence["kind"];lsOut["licensee"]=lsLicence["licensee"];lsOut["orderId"]=lsLicence["orderId"];
    lsOut["entitlements"]=lsLicence["entitlements"].DeepClone();lsOut["seats"]=lsLicence["seats"];
    lsOut["issued"]=licDate((int)lsLicence["issued"]);lsOut["expires"]=licDate(lsExpires);lsOut["graceUntil"]=licDate(lsExpires+(int)lsLicence["graceDays"]);
    lsOut["state"]=licState(lsLicence,lsDay,lsSite);lsOut["signer"]=lsChecked["signer"];lsOut["issuerKeyId"]=lsChecked["issuerKeyId"];
    if((string)lsLicence["kind"]=="site")
        lsOut["assigned"]=new Newtonsoft.Json.Linq.JArray((lsEntry["seats"] as Newtonsoft.Json.Linq.JArray
            ??new Newtonsoft.Json.Linq.JArray()).Select(lsSeat=>lsStr(lsSeat)).Where(lsSeat=>lsSeat!=null));
    return lsOut;
};
// Reads a licence file (simia-licence-file/1) or a bare key from an operation payload: {file} or {key, issuer}.
Func<Newtonsoft.Json.Linq.JObject,Tuple<string,string>> lsInput=lsPayload=>{
    var lsFileIn=lsPayload["file"];
    if(lsFileIn!=null&&lsFileIn.Type==Newtonsoft.Json.Linq.JTokenType.String){
        try{
            lsFileIn=lsParse((string)lsFileIn);
        }catch(Newtonsoft.Json.JsonException){
            throw new Ice.BLException("The license file is not JSON.");
        }
    }
    if(lsFileIn is Newtonsoft.Json.Linq.JObject){
        if(lsStr(lsFileIn["contract"])!="simia-licence-file/1")throw new Ice.BLException("This is not a license file (simia-licence-file/1).");
        return Tuple.Create(lsStr(lsFileIn["key"]),lsStr(lsFileIn["issuer"]));
    }
    return Tuple.Create(lsStr(lsPayload["key"]),lsStr(lsPayload["issuer"]));
};
// Text from an unauthenticated record, made safe to show: control and format characters (line breaks, U+2028 and
// U+2029, bidirectional marks and overrides) become spaces. Nothing is cut short; the screen lays it out in a box that
// scrolls, so long text cannot push the key list out of view.
Func<string,string> lsShow=lsText=>lsText==null?null:new string(lsText.Select(lsChar=>{
    var lsKind=char.GetUnicodeCategory(lsChar);
    return lsKind==System.Globalization.UnicodeCategory.Control
        ||lsKind==System.Globalization.UnicodeCategory.Format
        ||lsKind==System.Globalization.UnicodeCategory.LineSeparator
        ||lsKind==System.Globalization.UnicodeCategory.ParagraphSeparator
        ?' '
        :lsChar;
}).ToArray());
// The latest audit record as an admin reviews it before a restore: when, who, what (shown through lsShow, since the
// record is not authenticated), and every key it would put back, one per key id as a save would keep them, decoded,
// with its seats. snapshotHash names exactly that record.
Func<Newtonsoft.Json.Linq.JObject,string,int,Newtonsoft.Json.Linq.JObject> lsSnapshot=(lsRecord,lsSite,lsDay)=>{
    var lsKeysThen=new Newtonsoft.Json.Linq.JArray(
        lsDistinctCopies(lsList(lsRecord["siteAfter"])).OfType<Newtonsoft.Json.Linq.JObject>().Select(lsEntry=>
            lsDescribe(lsEntry,lsSite,lsDay))
    );
    return new Newtonsoft.Json.Linq.JObject{
        ["at"]=lsShow(lsStr(lsRecord["at"])),
        ["user"]=lsShow(lsStr(lsRecord["user"])),
        ["operation"]=lsShow(lsStr(lsRecord["operation"])),
        ["keys"]=lsKeysThen,
        ["allConsistent"]=lsKeysThen.OfType<Newtonsoft.Json.Linq.JObject>().All(lsKey=>(bool?)lsKey["consistent"]==true),
        ["snapshotHash"]=lsHash(System.Text.Encoding.UTF8.GetBytes(lsRecord.ToString(Newtonsoft.Json.Formatting.None)))};
};
// The entries a restore writes, or a refusal: there must be a recorded list, it must be exactly the one the admin
// reviewed (snapshotHash), and every key in it must be well-formed and self-consistent.
Func<string,string,int,Tuple<Newtonsoft.Json.Linq.JArray,Newtonsoft.Json.Linq.JObject>> lsRestorePlan=(lsReviewed,lsSite,lsDay)=>{
    var lsRecord=lsAuditLatest();
    if(lsRecord==null)throw new Ice.BLException("No earlier license list is recorded, so there is nothing to restore.");
    var lsView=lsSnapshot(lsRecord,lsSite,lsDay);
    if(lsReviewed!=(string)lsView["snapshotHash"])
        throw new Ice.BLException("The recorded list changed since you reviewed it. Review it again before restoring.");
    if((bool?)lsView["allConsistent"]!=true)
        throw new Ice.BLException(
            "The recorded list holds a key that cannot be read, so it is not restored. Add or remove keys instead."
        );
    return Tuple.Create(lsDistinctCopies(lsList(lsRecord["siteAfter"])),lsView);
};
