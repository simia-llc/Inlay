// Licence verification, contract simia-licence/1. Pure code: no service calls, no storage.
// Included into Functions that need it. Every local name starts with "lic" so it cannot shadow a name in the
// including Function (the Epicor compiler rejects shadowing lambda locals, C# 7.3 rules).
// Inlay decides no trust of its own: trust belongs to the apps. Every verification takes the trust
// the caller accepts: {"roots":[{"id","publicKey"}],"deny":[ids]}, publicKey the base64 of the P-256 point X||Y. An
// app's own server code includes this file and passes its vendor's roots from its own code; Inlay passes the roots an
// app declares in its manifest, for its status answer and the admin screen. The same rules run in JavaScript
// (src/licence-verify.mjs), and both pass the shared vectors.
System.Text.RegularExpressions.Regex licIdPattern=new System.Text.RegularExpressions.Regex(
    @"^[A-Za-z0-9._-]+\z",System.Text.RegularExpressions.RegexOptions.CultureInvariant
);
System.Text.RegularExpressions.Regex licEntitlementPattern=new System.Text.RegularExpressions.Regex(
    @"^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+\z",System.Text.RegularExpressions.RegexOptions.CultureInvariant
);
System.Text.RegularExpressions.Regex licSitePattern=new System.Text.RegularExpressions.Regex(
    @"^[0-9a-f]{64}\z",System.Text.RegularExpressions.RegexOptions.CultureInvariant
);
Func<string,byte[]> licHexBytes=licHex=>{
    if(licHex==null||licHex.Length%2!=0)throw new FormatException("hex");
    var licOut=new byte[licHex.Length/2];
    for(int licI=0;licI<licOut.Length;licI++)licOut[licI]=Convert.ToByte(licHex.Substring(licI*2,2),16);
    return licOut;
};
// Text form: ASCII space, tab, CR and LF around the key are ignored; the prefix SL1- in any
// ASCII case; after it, those four characters and hyphens are ignored, ASCII a-z read as A-Z, 0 as O and 1 as I. Nothing
// else is folded (no Unicode case folding, no other spaces). Base32 must be canonical: unused trailing bits are zero.
Func<string,byte[]> licBase32=licText=>{
    if(licText==null)throw new FormatException("A license key is text.");
    string licTrimmed=licText.Trim(' ','\t','\r','\n');
    if(licTrimmed.Length<4
        ||!((licTrimmed[0]=='S'||licTrimmed[0]=='s')&&(licTrimmed[1]=='L'||licTrimmed[1]=='l')&&licTrimmed[2]=='1'&&licTrimmed[3]=='-'))
        throw new FormatException("A license key starts with SL1-.");
    var licOut=new List<byte>();int licAcc=0,licBits=0;
    foreach(char licRaw in licTrimmed.Substring(4)){
        if(licRaw==' '||licRaw=='-'||licRaw=='\t'||licRaw=='\r'||licRaw=='\n')continue;
        char licCh=licRaw>='a'&&licRaw<='z'?(char)(licRaw-32):licRaw;
        if(licCh=='0')licCh='O';else if(licCh=='1')licCh='I';
        int licValue=licCh>='A'&&licCh<='Z'?licCh-'A':licCh>='2'&&licCh<='7'?licCh-'2'+26:-1;
        if(licValue<0)throw new FormatException("The license key has a character that is not base32.");
        licAcc=(licAcc<<5)|licValue;licBits+=5;
        if(licBits>=8){licBits-=8;licOut.Add((byte)((licAcc>>licBits)&0xFF));licAcc&=(1<<licBits)-1;}
    }
    if(licBits>=5||licAcc!=0)throw new FormatException("The license key ends with stray bits.");
    return licOut.ToArray();
};
// One payload. Throws FormatException on anything that breaks a rule.
Func<byte[],int,Newtonsoft.Json.Linq.JObject> licParse=(licBytes,licEnd)=>{
    int licAt=0;
    var licUtf8=new System.Text.UTF8Encoding(false,true);
    Func<int,byte[]> licTake=licN=>{
        if(licN<0||licEnd-licAt<licN)throw new FormatException("The license key is cut short.");
        var licPart=new byte[licN];
        Array.Copy(licBytes,licAt,licPart,0,licN);
        licAt+=licN;
        return licPart;
    };
    Func<int> licU8=()=>licTake(1)[0];
    Func<int> licU16=()=>{var licB=licTake(2);return (licB[0]<<8)|licB[1];};
    Func<ulong> licVarint=()=>{
        ulong licValue=0;int licShift=0;
        while(true){
            int licB=licU8();
            if(licShift==63&&(licB&0xFE)!=0)throw new FormatException("A number in the license key is too large.");
            licValue|=(ulong)(licB&0x7F)<<licShift;
            if((licB&0x80)==0){if(licB==0&&licShift>0)throw new FormatException("A number in the license key is not in shortest form.");return licValue;}
            licShift+=7;
        }
    };
    Func<string> licStr=()=>{
        ulong licLength=licVarint();
        if(licLength>(ulong)(licEnd-licAt))throw new FormatException("The license key is cut short.");
        string licValue;
        try{
            licValue=licUtf8.GetString(licTake((int)licLength));
        }catch(ArgumentException){
            throw new FormatException("The license key has text that is not UTF-8.");
        }
        if(licValue.Any(Char.IsControl))throw new FormatException("The license key has a control character.");
        return licValue;
    };
    Func<string> licId=()=>{
        string licValue=licStr();
        if(!licIdPattern.IsMatch(licValue))
            throw new FormatException("A license id is empty or has a character it may not have.");
        return licValue;
    };
    if(licU8()!=1)throw new FormatException("This license key format is not supported.");
    int licKind=licU8();
    if(licKind<1||licKind>3)throw new FormatException("This kind of license key is not supported.");
    var licDoc=new Newtonsoft.Json.Linq.JObject{["kind"]=licKind==1?"site":licKind==2?"partner":"issuer",["kindNumber"]=licKind};
    licDoc["signerKeyId"]=licId();licDoc["keyId"]=licId();
    int licIssued=licU16(),licExpires=licU16();
    if(licExpires<licIssued)throw new FormatException("The license key expires before it is issued.");
    licDoc["issued"]=licIssued;licDoc["expires"]=licExpires;
    if(licKind==3){
        int licAllowed=licU8();
        if(licAllowed==0||(licAllowed&~3)!=0)throw new FormatException("The issuing certificate allows no valid kind.");
        licDoc["allowedKinds"]=licAllowed;licDoc["maxTermDays"]=licU16();licDoc["maxGraceDays"]=licU16();
        licDoc["publicKey"]=Convert.ToBase64String(licTake(64));
    }else{
        string licOrder=licStr();
        if(licOrder.Length!=0&&!licIdPattern.IsMatch(licOrder))throw new FormatException("The order id has a character it may not have.");
        string licLicensee=licStr();
        if(licLicensee.Length==0)throw new FormatException("The license names no licensee.");
        string licSite=licStr();
        if(licKind==1?!licSitePattern.IsMatch(licSite):licSite.Length!=0)
            throw new FormatException(licKind==1?"The site key has no valid site identity.":"A partner key names no site.");
        ulong licSeats=licVarint();
        if(licKind==2&&licSeats!=0)throw new FormatException("A partner key has no seats.");
        int licGrace=licU16();
        ulong licCount=licVarint();
        if(licCount<1)throw new FormatException("The license grants no entitlement.");
        var licNames=new Newtonsoft.Json.Linq.JArray();string licPrevious=null;
        for(ulong licN=0;licN<licCount;licN++){
            string licName=licStr();
            if(!licEntitlementPattern.IsMatch(licName))throw new FormatException("An entitlement name is not valid.");
            if(licPrevious!=null&&String.CompareOrdinal(licPrevious,licName)>=0)throw new FormatException("Entitlements are not sorted, or one is repeated.");
            licNames.Add(licName);licPrevious=licName;
        }
        licDoc["orderId"]=licOrder;
        licDoc["licensee"]=licLicensee;
        licDoc["siteId"]=licSite;
        licDoc["seats"]=new Newtonsoft.Json.Linq.JValue(licSeats);
        licDoc["graceDays"]=licGrace;
        licDoc["entitlements"]=licNames;
    }
    if(licAt!=licEnd)throw new FormatException("The license key has bytes after its last field.");
    return licDoc;
};
// ECDSA P-256, SHA-256, IEEE P1363 r||s, over "simia-licence/1" 0x00 payload. A bad point or signature is false, never an error.
Func<byte[],byte[],byte[],bool> licEcdsa=(licPublic,licPayload,licSignature)=>{
    if(licPublic==null||licPublic.Length!=64||licSignature==null||licSignature.Length!=64)return false;
    var licPrefix=System.Text.Encoding.ASCII.GetBytes("simia-licence/1\0");
    var licSigned=new byte[licPrefix.Length+licPayload.Length];
    Array.Copy(licPrefix,licSigned,licPrefix.Length);Array.Copy(licPayload,0,licSigned,licPrefix.Length,licPayload.Length);
    try{
        var licQ=new System.Security.Cryptography.ECPoint{X=licPublic.Take(32).ToArray(),Y=licPublic.Skip(32).ToArray()};
        using(var licKey=System.Security.Cryptography.ECDsa.Create(new System.Security.Cryptography.ECParameters{
            Curve=System.Security.Cryptography.ECCurve.NamedCurves.nistP256,Q=licQ
        }))
            return licKey.VerifyData(licSigned,licSignature,System.Security.Cryptography.HashAlgorithmName.SHA256);
    }catch(Exception){return false;}// An off-curve or malformed key throws from ECDsa.Create; it is a refusal, never an error.
};
// A root's public key from the caller's trust: 64 bytes, or null when it is not usable (then it verifies nothing).
// One encoding rule everywhere (src/licence-p256.mjs rootKeyBytes): canonical
// padded base64 of exactly 64 bytes, 86 characters then "==", no whitespace and no URL-safe alphabet. Manifest
// validation uses this too.
Func<Newtonsoft.Json.Linq.JObject,byte[]> licRootKey=licR=>{
    var licText=licR==null?null:licR["publicKey"];
    if(licText==null||licText.Type!=Newtonsoft.Json.Linq.JTokenType.String)return null;
    string licValue=(string)licText;
    if(!System.Text.RegularExpressions.Regex.IsMatch(
        licValue,@"^[A-Za-z0-9+/]{86}==\z",System.Text.RegularExpressions.RegexOptions.CultureInvariant
    ))
        return null;
    try{
        var licBytes=Convert.FromBase64String(licValue);
        return licBytes.Length==64&&Convert.ToBase64String(licBytes)==licValue?licBytes:null;
    }catch(FormatException){
        return null;
    }
};
Func<string,string,Newtonsoft.Json.Linq.JObject> licRefuse=(licReason,licMessage)=>new Newtonsoft.Json.Linq.JObject{
    ["ok"]=false,["reason"]=licReason,["message"]=licMessage
};
// Verifies a licence key (text form), with its issuing certificate when it has one, against the caller's trust
// (its roots and deny list). Answers {ok:true, licence:{…}, signer:"root"|"issuer", issuerKeyId} or
// {ok:false, reason, message}. Reasons: MALFORMED, UNTRUSTED, BAD_SIGNATURE, DENIED, CHAIN. With no trust, nothing verifies.
Func<string,string,Newtonsoft.Json.Linq.JObject,Newtonsoft.Json.Linq.JObject> licVerify=(licKeyText,licIssuerText,licTrust)=>{
    var licRoots=(licTrust==null?null:licTrust["roots"] as Newtonsoft.Json.Linq.JArray)??new Newtonsoft.Json.Linq.JArray();
    var licDeny=(licTrust==null?null:licTrust["deny"] as Newtonsoft.Json.Linq.JArray)??new Newtonsoft.Json.Linq.JArray();
    Func<string,Newtonsoft.Json.Linq.JObject> licRoot=licWanted=>licRoots.OfType<Newtonsoft.Json.Linq.JObject>().FirstOrDefault(licR=>
        String.Equals((string)licR["id"],licWanted,StringComparison.Ordinal));
    Func<string,bool> licDenied=licWanted=>licDeny.Any(licD=>licD.Type==Newtonsoft.Json.Linq.JTokenType.String
        &&String.Equals((string)licD,licWanted,StringComparison.Ordinal));
    byte[] licKeyBytes;Newtonsoft.Json.Linq.JObject licKeyDoc;
    try{
        licKeyBytes=licBase32(licKeyText);
        if(licKeyBytes.Length<=64)throw new FormatException("The license key is cut short.");
        licKeyDoc=licParse(licKeyBytes,licKeyBytes.Length-64);
    }catch(FormatException licError){return licRefuse("MALFORMED",licError.Message);}
    if((int)licKeyDoc["kindNumber"]==3)return licRefuse("MALFORMED","An issuing certificate is not a license.");
    string licKeyId=(string)licKeyDoc["keyId"],licSigner=(string)licKeyDoc["signerKeyId"];
    if(licDenied(licKeyId))return licRefuse("DENIED","This license key has been withdrawn.");
    var licPayload=licKeyBytes.Take(licKeyBytes.Length-64).ToArray();
    var licSignature=licKeyBytes.Skip(licKeyBytes.Length-64).ToArray();
    var licDirect=licRoot(licSigner);
    if(licDirect!=null){
        if(!licEcdsa(licRootKey(licDirect),licPayload,licSignature))return licRefuse("BAD_SIGNATURE","The license key's signature does not match.");
        return new Newtonsoft.Json.Linq.JObject{["ok"]=true,["licence"]=licKeyDoc,["signer"]="root",["issuerKeyId"]=null};
    }
    if(String.IsNullOrWhiteSpace(licIssuerText))return licRefuse("UNTRUSTED","The license key was signed by a key this Inlay does not trust.");
    byte[] licCertBytes;Newtonsoft.Json.Linq.JObject licCert;
    try{
        licCertBytes=licBase32(licIssuerText);
        if(licCertBytes.Length<=64)throw new FormatException("The issuing certificate is cut short.");
        licCert=licParse(licCertBytes,licCertBytes.Length-64);
    }catch(FormatException licError){return licRefuse("MALFORMED","Issuing certificate: "+licError.Message);}
    if((int)licCert["kindNumber"]!=3)return licRefuse("CHAIN","The issuer is not an issuing certificate.");
    string licCertId=(string)licCert["keyId"];
    if(licDenied(licCertId))return licRefuse("DENIED","The issuing certificate has been withdrawn.");
    if(licRoot(licCertId)!=null)return licRefuse("CHAIN","An issuing certificate may not use a root key's id.");
    var licCertRoot=licRoot((string)licCert["signerKeyId"]);
    if(licCertRoot==null)return licRefuse("CHAIN","The issuing certificate was not signed by a trusted root.");
    if(!licEcdsa(licRootKey(licCertRoot),licCertBytes.Take(licCertBytes.Length-64).ToArray(),licCertBytes.Skip(licCertBytes.Length-64).ToArray()))
        return licRefuse("BAD_SIGNATURE","The issuing certificate's signature does not match.");
    if(!String.Equals(licSigner,licCertId,StringComparison.Ordinal))return licRefuse("CHAIN","The license key was not signed by this issuing certificate.");
    if(!licEcdsa(Convert.FromBase64String((string)licCert["publicKey"]),licPayload,licSignature))
        return licRefuse("BAD_SIGNATURE","The license key's signature does not match.");
    if(((int)licCert["allowedKinds"]&(int)licKeyDoc["kindNumber"])==0)return licRefuse("CHAIN","The issuing certificate may not sign this kind of license.");
    int licIssued=(int)licKeyDoc["issued"];
    if(licIssued<(int)licCert["issued"]||licIssued>(int)licCert["expires"])
        return licRefuse("CHAIN","The license key was issued outside its certificate's dates.");
    if((int)licKeyDoc["expires"]-licIssued>(int)licCert["maxTermDays"])return licRefuse("CHAIN","The license key runs longer than its certificate allows.");
    // A leaked issuing key cannot stretch a short term with a long grace.
    if((int)licKeyDoc["graceDays"]>(int)licCert["maxGraceDays"])return licRefuse("CHAIN","The license key's grace runs longer than its certificate allows.");
    return new Newtonsoft.Json.Linq.JObject{["ok"]=true,["licence"]=licKeyDoc,["signer"]="issuer",["issuerKeyId"]=licCertId};
};
// Without any roots: is the key well-formed, and, with an issuing certificate, is the chain from the certificate to the
// key consistent (kind, signer, the certificate's key over the licence, dates, term, grace)? Answers the same shape as
// licVerify plus rootId, the root the key depends on, for display. Not trust: anyone can make a self-consistent key.
Func<string,string,Newtonsoft.Json.Linq.JObject> licSelfCheck=(licKeyText,licIssuerText)=>{
    byte[] licKeyBytes;Newtonsoft.Json.Linq.JObject licKeyDoc;
    try{
        licKeyBytes=licBase32(licKeyText);
        if(licKeyBytes.Length<=64)throw new FormatException("The license key is cut short.");
        licKeyDoc=licParse(licKeyBytes,licKeyBytes.Length-64);
    }catch(FormatException licError){return licRefuse("MALFORMED",licError.Message);}
    if((int)licKeyDoc["kindNumber"]==3)return licRefuse("MALFORMED","An issuing certificate is not a license.");
    string licSigner=(string)licKeyDoc["signerKeyId"];
    // A certificate that cannot be read, or that did not sign the key, is ignored, as licVerify never reads it for a
    // root-signed key; so every key that verifies for some trust is self-consistent.
    var licAsRoot=new Newtonsoft.Json.Linq.JObject{["ok"]=true,["licence"]=licKeyDoc,["signer"]="root",["issuerKeyId"]=null,["rootId"]=licSigner};
    if(String.IsNullOrWhiteSpace(licIssuerText))return licAsRoot;
    byte[] licCertBytes;Newtonsoft.Json.Linq.JObject licCert;
    try{
        licCertBytes=licBase32(licIssuerText);
        if(licCertBytes.Length<=64)throw new FormatException("The issuing certificate is cut short.");
        licCert=licParse(licCertBytes,licCertBytes.Length-64);
    }catch(FormatException){return licAsRoot;}
    string licCertId=(string)licCert["keyId"];
    if(!String.Equals(licSigner,licCertId,StringComparison.Ordinal))return licAsRoot;
    if((int)licCert["kindNumber"]!=3)return licRefuse("CHAIN","The issuer is not an issuing certificate.");
    if(!licEcdsa(
        Convert.FromBase64String((string)licCert["publicKey"]),
        licKeyBytes.Take(licKeyBytes.Length-64).ToArray(),
        licKeyBytes.Skip(licKeyBytes.Length-64).ToArray()
    ))
        return licRefuse("BAD_SIGNATURE","The license key's signature does not match.");
    if(((int)licCert["allowedKinds"]&(int)licKeyDoc["kindNumber"])==0)return licRefuse("CHAIN","The issuing certificate may not sign this kind of license.");
    int licIssued=(int)licKeyDoc["issued"];
    if(licIssued<(int)licCert["issued"]||licIssued>(int)licCert["expires"])
        return licRefuse("CHAIN","The license key was issued outside its certificate's dates.");
    if((int)licKeyDoc["expires"]-licIssued>(int)licCert["maxTermDays"])return licRefuse("CHAIN","The license key runs longer than its certificate allows.");
    if((int)licKeyDoc["graceDays"]>(int)licCert["maxGraceDays"])return licRefuse("CHAIN","The license key's grace runs longer than its certificate allows.");
    return new Newtonsoft.Json.Linq.JObject{
        ["ok"]=true,
        ["licence"]=licKeyDoc,
        ["signer"]="issuer",
        ["issuerKeyId"]=licCertId,
        ["rootId"]=(string)licCert["signerKeyId"]
    };
};
// Whole UTC days since 1970-01-01, from the Epicor server clock.
Func<DateTime,int> licToday=licNow=>(int)((licNow.ToUniversalTime().Ticks-new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc).Ticks)/TimeSpan.TicksPerDay);
Func<int,string> licDate=licDay=>new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc).AddDays(licDay).ToString(
    "yyyy-MM-dd",System.Globalization.CultureInfo.InvariantCulture
);
// A verified licence's state on a day: wrong-site, valid, grace or lapsed. Sums are ints, never u16.
Func<Newtonsoft.Json.Linq.JObject,int,string,string> licState=(licDoc,licDay,licSiteId)=>{
    if((string)licDoc["kind"]=="site"&&!String.Equals((string)licDoc["siteId"],licSiteId,StringComparison.Ordinal))return "wrong-site";
    int licExpires=(int)licDoc["expires"];
    if(licDay<=licExpires)return "valid";
    if(licDay<=licExpires+(int)licDoc["graceDays"])return "grace";
    return "lapsed";
};
// The site identity: lowercase hex SHA-256 of "inlay-site/1\n" + the Ice.SysAgent row's SysRowID ("D" format).
Func<Guid,string> licSiteIdOf=licAgent=>{
    using(var licSha=System.Security.Cryptography.SHA256.Create())
        return BitConverter.ToString(licSha.ComputeHash(System.Text.Encoding.UTF8.GetBytes("inlay-site/1\n"
            +licAgent.ToString("D"))))
            .Replace("-","")
            .ToLowerInvariant();
};
