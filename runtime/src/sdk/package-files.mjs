// Immutable, read-only package filesystem. Bytes are verified by the provider
// before the child starts. Returned byte arrays are independent copies.
export class PackageFiles {
  #entries;
  constructor(entries=globalThis.applicationPackageAssets??{}){
    this.#entries=Object.freeze(Object.fromEntries(Object.entries(entries).map(([path,value])=>[
      path,value instanceof Uint8Array?value.slice():value
    ])));
  }
  resolve(path,base='/'){
    if(typeof path!=='string'||typeof base!=='string'||/[\\\0?#%:]/.test(path+base))throw Error('Invalid package path');
    const parts=[];
    for(const part of (path.startsWith('/')?path:base.replace(/\/$/,'')+'/'+path).split('/')){
      if(!part||part==='.')continue;
      if(part==='..'){if(!parts.length)throw Error('Package path escapes root');parts.pop();}
      else parts.push(part);
    }
    return '/'+parts.join('/');
  }
  #key(path,base){return this.resolve(path,base).slice(1);}
  exists(path,base='/'){
    const key=this.#key(path,base);
    return key===''||Object.hasOwn(this.#entries,key)||Object.keys(this.#entries).some(n=>n.startsWith(key+'/'));
  }
  stat(path,base='/'){
    const key=this.#key(path,base),value=this.#entries[key];
    if(Object.hasOwn(this.#entries,key))
      return Object.freeze({
        path:'/'+key,name:key.split('/').at(-1),type:'file',bytes:value instanceof Uint8Array?value.byteLength:value.length*3/4-(
          value.endsWith('==')?2:value.endsWith('=')?1:0
        )
      });
    if(this.exists('/'+key))return Object.freeze({path:key?'/'+key:'/',name:key.split('/').at(-1)||'',type:'directory'});
    throw Error('Package file not found: /'+key);
  }
  list(path='/',{recursive=false,base='/'}={}){
    const directory=this.stat(path,base);if(directory.type!=='directory')throw Error('Not a package directory');
    const prefix=directory.path==='/'?'':directory.path.slice(1)+'/',names=new Set();
    for(const name of Object.keys(this.#entries)){
      if(!name.startsWith(prefix))continue;
      const rest=name.slice(prefix.length);
      if(recursive)names.add(name);
      else names.add(prefix+rest.split('/')[0]);
    }
    return [...names].sort().map(name=>this.stat('/'+name));
  }
  readBytes(path,{base='/'}={}){
    const key=this.#key(path,base);if(!Object.hasOwn(this.#entries,key))throw Error('Package file not found: /'+key);
    const value=this.#entries[key];
    return value instanceof Uint8Array?value.slice():Uint8Array.from(atob(value),c=>c.charCodeAt(0));
  }
  readText(path,options){return new TextDecoder('utf-8',{fatal:true}).decode(this.readBytes(path,options));}
  readJSON(path,options){return JSON.parse(this.readText(path,options));}
  dataURL(path,{base='/',mime='application/octet-stream'}={}){
    if(!/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i.test(mime))throw Error('Invalid MIME type');
    const key=this.#key(path,base);if(!Object.hasOwn(this.#entries,key))throw Error('Package file not found: /'+key);
    let value=this.#entries[key];
    if(value instanceof Uint8Array){
      let binary='';
      for(let at=0;at<value.length;at+=16384)binary+=String.fromCharCode(...value.subarray(at,at+16384));
      value=btoa(binary);
    }
    return 'data:'+mime+';base64,'+value;
  }
}
