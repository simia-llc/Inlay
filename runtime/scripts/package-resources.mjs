import { validatePackageKind } from '../src/providers/resource-contract.mjs';
import { buildZip } from './zip-builder.mjs';
import { sha256,safePath } from '../src/providers/package-integrity.mjs';
import { readOfflineZip as readZip } from './offline-zip.mjs';
export async function packageResources({appId,revision,files,limits,inlay = { name: appId, framework: 2 },packages}){
 if(!/^[a-z0-9][a-z0-9.-]*$/.test(appId)||appId.startsWith('inlay.')||!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(revision))throw Error('Invalid package identity');
 const manifest={
   format:2,
   protocol:1,
   loader:2,
   backend:1,
   kind:'resources',
   appId,
   revision,
   entrypoint:null,
   inlay:{name:appId,framework:2,...inlay},
   ...(packages === undefined ? {} : {packages}),
   files:{}
 },
   assets=Object.create(null);
 for(const [name,value]of Object.entries(files)){
   if(!safePath(name)||name==='manifest.json')throw Error('Invalid asset path');
   const bytes=Buffer.from(value);
   assets[name]=bytes;
   manifest.files[name]={bytes:bytes.length,sha256:await sha256(bytes)};
 }
 validatePackageKind(manifest);
 assets['manifest.json']=Buffer.from(JSON.stringify(manifest));const bytes=buildZip(assets,8);await readZip(bytes,limits);
 return {manifest,bytes,descriptor:{appId,revision,variant:'deflate',byteLength:bytes.length,sha256:await sha256(bytes),method:8,compressionLevel:6}};
}
