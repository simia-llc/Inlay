// Generated from inlay-nexus.mjs by build-sdk.mjs; do not edit. Classic-script copy for pages that cannot load
// ES modules: list it before your own script and call globalThis.InlayNexus.acquireNexus(inlay).
// Write globalThis.InlayNexus, so the name is found wherever your script runs, Home tiles included.
(function (global) {
  'use strict';
  // The consumer SDK declares a dependency but never installs or activates a provider.
  const NEXUS_CONTRACT='inlay/nexus/1'
  const NEXUS_APP_ID='inlay-provider-nexus'
  const error=(code,message)=>Object.assign(Error(message),{code})
  function check(alias){
    if(typeof alias!=='string'||!/^[a-z0-9][a-z0-9._-]*$/i.test(alias)||Object.hasOwn(Object.prototype,alias))throw TypeError('Invalid Nexus alias')
  }
  function nexusManifest({alias='nexus',optional=false}={}){
    check(alias)
    return {
      packages:{[alias]:{appId:NEXUS_APP_ID,selection:'active',optional:optional===true}},
      providers:{[alias]:{source:'shared',alias,root:'/',selection:'active',id:'nexus',profile:'standard',contract:NEXUS_CONTRACT}}
    }
  }
  function addNexusToManifest(manifest,options){
    const extra=nexusManifest(options),result={...manifest}
    for(const field of ['packages','providers']){
      const existing=manifest[field]??{},[alias]=Object.keys(extra[field])
      const key=Object.keys(existing).find(k=>k.toLowerCase()===alias.toLowerCase())
      if(key && (key!==alias||Object.keys({...existing[key],...extra[field][alias]}).some(p=>existing[key]?.[p]!==extra[field][alias][p])))
        throw Error('Nexus alias conflicts with '+field+': '+alias)
      result[field]={...existing,...extra[field]}
    }
    return result
  }
  async function acquireNexus(inlay,{alias='nexus',signal}={}){
    check(alias)
    const closing=inlay?.lifecycle?.signal
    if(closing)signal=signal?AbortSignal.any([signal,closing]):closing
    signal?.throwIfAborted()
    if(typeof inlay?.ready!=='function')throw error('CAPABILITY_UNAVAILABLE','Open this application in Inlay.')
    await inlay.ready()
    signal?.throwIfAborted()
    if(typeof inlay.providers?.acquire!=='function')throw error('CAPABILITY_UNAVAILABLE','Shared providers are unavailable.')
    const lease=await inlay.providers.acquire(alias,{contract:NEXUS_CONTRACT,signal})
    const views=new Set()
    let closed=false
    function release(){
      if(closed)return
      closed=true
      signal?.removeEventListener('abort',release)
      for(const view of views){
        try{view.destroy()}catch(e){globalThis.reportError?.(e)}
      }
      lease?.release?.()
    }
    function open(){
      signal?.throwIfAborted()
      if(closed)throw error('HOST_CLOSED','Nexus lease released')
    }
    try{
      open()
      const api=lease?.api
      if(api?.contract!==NEXUS_CONTRACT||typeof api.create!=='function'||typeof lease.release!=='function')
        throw error('PROVIDER_CONTRACT','Expected '+NEXUS_CONTRACT)
      signal?.addEventListener('abort',release,{once:true})
      function owned(method,...args){
        open()
        const diagram=api[method](...args)
        if(typeof diagram?.destroy!=='function')throw error('PROVIDER_CONTRACT','Missing diagram cleanup')
        let destroyed=false
        const view=Object.freeze({...diagram,destroy(){
          if(destroyed)return
          destroyed=true
          views.delete(view)
          diagram.destroy()
        }})
        if(closed||signal?.aborted){view.destroy();open()}
        views.add(view)
        return view
      }
      const create=options=>owned('create',options)
      const createCanvas=(host,options)=>owned('createCanvas',host,options)
      const engine=Object.freeze({...api,create,createCanvas})
      return Object.freeze({contract:NEXUS_CONTRACT,descriptor:lease.descriptor,engine,release,create,createCanvas})
    }catch(e){release();throw e}
  }

  global.InlayNexus = Object.freeze({ NEXUS_CONTRACT, NEXUS_APP_ID, nexusManifest, addNexusToManifest, acquireNexus });
})(typeof globalThis !== 'undefined' ? globalThis : this);
