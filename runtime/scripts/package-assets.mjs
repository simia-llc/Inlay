import { buildZip } from './zip-builder.mjs';
import { sha256, safePath } from '../src/providers/package-integrity.mjs';
import { readOfflineZip as readZip } from './offline-zip.mjs';
import { assembleAssets } from '../src/providers/asset-assembly.mjs';
// Reusable offline packager. Assets are already bundled; no regex module rewriting.
export async function packageAssets({appId,revision,html,js,css,presentation}){
  if(!/^[a-z0-9][a-z0-9.-]*$/.test(appId)||!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(revision))throw Error('Invalid application/revision identity');
  for(const slot of ['<!--HOST_APP_CSS-->','<!--HOST_APP_JS-->'])
    if(String(html).split(slot).length!==2)throw Error('Exactly one assembly slot required: '+slot);
  const files={'index.html':Buffer.from(html),'app.css':Buffer.from(css),'app.js':Buffer.from(js)};
  const manifest={format:1,protocol:1,loader:1,backend:1,appId,revision,entrypoint:'index.html',files:{}};
  if(presentation!==undefined){
    if(!presentation||typeof presentation!=='object'||Array.isArray(presentation))
      throw Error('Invalid manifest presentation');
    manifest.presentation=structuredClone(presentation);
  }
  for(const [n,b]of Object.entries(files))manifest.files[n]={bytes:b.length,sha256:await sha256(b)};
  files['manifest.json']=Buffer.from(JSON.stringify(manifest));const variants={};
  for(const [variant,method]of [['store',0],['deflate',8]]){
    const bytes=buildZip(files,method);
    variants[variant]=
      {bytes,descriptor:{appId,revision,variant,byteLength:bytes.length,sha256:await sha256(bytes),method,compressionLevel:method===8?6:null}};
  }
  return {manifest,variants};
}

export async function packageAssetTree({appId,revision,files,slots,data=[],presentation,limits}){
  if(!/^[a-z0-9][a-z0-9.-]*$/.test(appId)||!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(revision))throw Error('Invalid application/revision identity');
  const assets=Object.create(null),manifest={format:2,protocol:1,loader:2,backend:1,appId,revision,entrypoint:'index.html',files:{},slots,data};
  if(presentation!==undefined)manifest.presentation=structuredClone(presentation);
  for(const [name,value] of Object.entries(files)){
    if(!safePath(name)||name==='manifest.json')throw Error('Invalid asset path');
    const bytes=Buffer.from(value);assets[name]=bytes;manifest.files[name]={bytes:bytes.length,sha256:await sha256(bytes)};
  }
  assets['manifest.json']=Buffer.from(JSON.stringify(manifest));
  const variants={};
  for(const [variant,method] of [['store',0],['deflate',8]]){
    const bytes=buildZip(assets,method);
    // Closed-output preflight uses maintained ZIP64 tooling and pure validators.
    const decoded=await readZip(bytes,limits);await assembleAssets(decoded,manifest);
    variants[variant]={bytes,descriptor:{appId,revision,variant,byteLength:bytes.length,sha256:await sha256(bytes),method,compressionLevel:method===8?6:null}};
  }
  return {manifest,variants};
}
