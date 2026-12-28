import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { verifyFrameworkInstallation } from './framework-verification.mjs';
import { libraryDescription } from './release-name.mjs';
const sha = value => createHash('sha256').update(value).digest('hex');
// Shown in place of any Inlay app, and of Applications, in a company where Inlay is not installed yet.
export const SETUP_REQUIRED_MESSAGE = 'Inlay is not set up for this company yet. Ask an administrator to run Simia Setup.';
// The installation carrier library.
const identities = {
  v2: { carrierLibrary: 'InlayCarrier', carrierGlobalId: 'c16209dc-2328-428c-afeb-04c836cadd38' }
};
export async function buildFrameworkInstallation({ root, profile, hostLibrary, hostGlobalId, payload, target, editorGuid, hostEntry }) {
  const parsed = JSON.parse(payload), config = JSON.parse(parsed.content);
  if (!identities[profile] || typeof parsed.loader !== 'string' || !parsed.loader || !config.release || !config.transport)
    throw Error('Invalid framework build assets/profile');
  // The launch asset (read by GetContent on every app start) is loader and
  // content only. Inlay's active host entry template is a separate company
  // file, delivered by its own carrier function and pinned here by bytes and
  // sha256; FrameworkSetup installs and inspects it, NativeApps reads it.
  if (parsed.hostEntry !== undefined) throw Error('The host entry template must not ride in the launch asset');
  const hostEntryText = hostEntry ? JSON.stringify(hostEntry) : undefined;
  const descriptor = {
    schema: 'inlay/framework-assets/1', profile, hostLibrary, hostGlobalId, ...identities[profile],
    version: config.release.version, bytes: Buffer.byteLength(payload), sha256: sha(payload),
    ...(hostEntry
      ? { hostEntry: {
        contract: hostEntry.contract, id: hostEntry.id, digest: hostEntry.digest,
        bytes: Buffer.byteLength(hostEntryText), sha256: sha(hostEntryText)
      } }
      : {}) };
  const quote = JSON.stringify, read = async name => (await readFile(resolve(root,name),'utf8')).replace(/\r\n/g,'\n');
  // Function replacers: a string replacement would expand $&, $' and $` inside the inserted C# source.
  const helpers = (await read('server/framework-assets.cs')).replace('__DESCRIPTOR__',()=>quote(quote(descriptor)));
  const settings = await read('server/installation-settings.cs');
  const setupCode = (await read('server/framework-setup.cs')).replace('__ASSET_HELPERS__',()=>helpers).replace('__INSTALLATION_SETTINGS__',()=>settings);
  // Inlay has no setup screen: the Simia installer runs FrameworkSetup for each company. Until it has, GetContent
  // answers with a loader that only reports that, so every caller shows the message in place of the app.
  const setupRequiredLoader = `throw Object.assign(new Error(${quote(SETUP_REQUIRED_MESSAGE)}),{code:'INLAY_SETUP_REQUIRED'});`;
  const setupRequiredConfig = { library: hostLibrary, profile, sha256: descriptor.sha256, release: config.release, ...(editorGuid ? { editorGuid } : {}) };
  const getContentCode =
    `oJavaScript="";oContent="";\n${helpers}\nvar result=fwRead(Session.CompanyID);if((string)result.Item1["state"]=="verified"){var assets=result.Item2;oJavaScript=(string)assets["loader"];var data=Newtonsoft.Json.Linq.JObject.Parse((string)assets["content"]);data["launch"]=iAppId;oContent=data.ToString(Newtonsoft.Json.Formatting.None);}else{oJavaScript=${quote(setupRequiredLoader)};var data=Newtonsoft.Json.Linq.JObject.Parse(${quote(quote(setupRequiredConfig))});data["launch"]=iAppId;data["setupRequired"]=true;oContent=data.ToString(Newtonsoft.Json.Formatting.None);}`;
  const signature=(Response,fields)=>fields.map(([ArgumentName,DataType],i)=>({
    Response,ArgumentName,DataType,ParameterID:i+1,Order:i+1,Optional:false,Description:''
  }));
  const functions = [
    {
      FunctionID:'GetContent',
        code:getContentCode,
        notes:quote(descriptor),
        inputs:[['iAppId','System.String']],
        outputs:[['oJavaScript','System.String'],['oContent','System.String']]
    },
    {
      FunctionID:'FrameworkSetup', code:setupCode, notes:'inlay/framework-setup/1',
        inputs:[['iRequest','System.String']], outputs:[['oReceipt','System.String']]
    }
  ].map(f=>({
    FunctionID:f.FunctionID,Description:'Inlay '+f.FunctionID,Kind:2,RequireTransaction:false,SingleRowMode:false,
      Private:false,Disabled:false,Invalid:false,Notes:f.notes,Body:quote({
      Code:f.code,
        Usings:'using System;\r\nusing System.Linq;\r\nusing System.Collections.Generic;\r\nusing Newtonsoft.Json.Linq;'
    }),FunctionSignature:[...signature(false,f.inputs),...signature(true,f.outputs)]
  }));
  const carrier = {
    Mode:'Backup',
    Version:target.packageVersion,
    SystemCode:'ERP',
    LibraryId:descriptor.carrierLibrary,
    Library:{
      OriginalID:descriptor.carrierLibrary,
      Description:libraryDescription('installation carrier'),
      GlobalID:descriptor.carrierGlobalId,
      EpicorVersion:target.epicorVersion,
      Revision:1,
      Published:false,
      Private:false,
      Disabled:false,
      Mode:0,
      AllowCustomCodeWidgets:false,
      AllowCustomCodeFunctions:true,
      DirectDBAccess:0,
      Owner:target.owner,
      OwnedByCompany:target.company,
      Functions:[{
        FunctionID:'Payload',
          Description:'Release payload, cleared after verified company setup',
          Kind:2,
          RequireTransaction:false,
          SingleRowMode:false,
          Private:false,
          Disabled:false,
          Invalid:false,
          Notes:payload,
          Body:quote({Code:'oMarker="inlay/framework-carrier/1";',Usings:'using System;'}),
          FunctionSignature:signature(true,[['oMarker','System.String']])
      },
    ...(hostEntryText
      ? [{
        FunctionID:'HostEntry',
          Description:'Host entry template, cleared after verified company setup',
          Kind:2,
          RequireTransaction:false,
          SingleRowMode:false,
          Private:false,
          Disabled:false,
          Invalid:false,
          Notes:hostEntryText,
          Body:quote({Code:'oMarker="inlay/framework-carrier/1";',Usings:'using System;'}),
          FunctionSignature:signature(true,[['oMarker','System.String']])
      }]
      : [])],
      LibraryReferences:[],
      LibraryMappings:[{Company:target.company,Allowed:true}]}};
  await verifyFrameworkInstallation({descriptor,carrier,core:{LibraryId:hostLibrary,Library:{GlobalID:hostGlobalId,Functions:functions}}});
  return {descriptor,functions,carrier,getContentCode,setupCode,setupRequiredLoader};
}
