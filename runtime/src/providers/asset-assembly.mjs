import { safePath, sha256 } from './package-integrity.mjs';

// Format 2 uses explicit ordered slots, not a general URL/module rewriter.
export async function assembleAssets(files, manifest, { decorate } = {}) {
  const names=Object.keys(manifest.files??{});
  if(files.size!==names.length+1||names.includes('manifest.json')||!names.includes('index.html'))throw Error('PACKAGE_ASSET_SET');
  for(const name of names){
    const info=manifest.files[name],bytes=files.get(name);
    if(!safePath(name)||!bytes||info.bytes!==bytes.length||info.sha256!==await sha256(bytes))throw Error('PACKAGE_ASSET_HASH: '+name);
  }
  const text=name=>new TextDecoder('utf-8',{fatal:true}).decode(files.get(name));
  let html=text('index.html');
  const used=new Set(['index.html']), slots=new Set();
  if(!Array.isArray(manifest.slots))throw Error('PACKAGE_ASSEMBLY_SLOT');
  for(const entry of manifest.slots){
    if(!entry
      ||!/^HOST_[A-Z0-9_]+$/.test(entry.name)
      ||slots.has(entry.name)
      ||!['script','style'].includes(entry.type)
      ||!Array.isArray(entry.files)
      ||!entry.files.length)
      throw Error('PACKAGE_ASSEMBLY_SLOT');
    slots.add(entry.name);
    const slot='<!--'+entry.name+'-->';
    if(html.split(slot).length!==2)throw Error('PACKAGE_ASSEMBLY_SLOT');
    const content=entry.files.map(name=>{
      if(!names.includes(name)||used.has(name)||!name.endsWith(entry.type==='script'?'.js':'.css'))throw Error('PACKAGE_ASSET_SET');
      used.add(name);return text(name);
    }).join(entry.type==='script'?'\n;\n':'\n');
    html=html.replace(
      slot,
      ()=>entry.type==='script'
        ?'<script>'+content.replace(/<\/script/gi,'<\\/script')+'</script>'
        :'<style>'+content.replace(/<\/style/gi,'<\\/style')+'</style>'
    );
  }
  // Data stays out of protocol messages. Consumers decode approved binary assets
  // only when needed; no Blob URLs, network requests or CSP policy changes.
  const data=Object.create(null);
  if(manifest.data!==undefined&&!Array.isArray(manifest.data))throw Error('PACKAGE_ASSET_SET');
  const declaredData=new Set();
  for(const name of manifest.data??[]){
    if(!names.includes(name)||used.has(name)||declaredData.has(name))throw Error('PACKAGE_ASSET_SET');
    declaredData.add(name);
  }
  // All verified files are addressable, including non-startup pages/templates.
  // Slot membership controls execution, not file visibility.
  for(const name of [...names,'manifest.json']){
    const bytes=files.get(name);let binary='';
    for(let n=0;n<bytes.length;n+=16384)binary+=String.fromCharCode(...bytes.subarray(n,n+16384));
    data[name]=btoa(binary);
  }
  if(html.includes('<!--HOST_'))throw Error('PACKAGE_ASSET_SET');
  const slot='<!--PACKAGE_DATA-->';
  if(html.split(slot).length!==2)throw Error('PACKAGE_ASSEMBLY_SLOT');
  const assetScript='<script>globalThis.applicationPackageAssets=Object.freeze('+JSON.stringify(data).replace(/</g,'\\u003c')+');</script>';
  const assembled=html.replace(slot,()=>assetScript);
  return decorate?decorate(assembled,{assetScript}):assembled;
}
