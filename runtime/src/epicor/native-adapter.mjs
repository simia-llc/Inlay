export class NativeAdapterError extends Error {
  constructor(code,message){super(message);this.name='NativeAdapterError';this.code=code;}
}

// Every native route is supplied by the consumer. No default tenant, screen,
// service, synthetic data or implicit authorization exists in this adapter.
export class EpicorCommunicatorAdapter {
  constructor({trans,contextReader,functionInvoker,navigator,notifier,confirmer,dataViewReader}){
    Object.assign(this,{trans,contextReader,functionInvoker,navigator,notifier,confirmer,dataViewReader});
    this.capabilities={
      context:typeof contextReader==='function',
      notifications:typeof notifier==='function',
      confirmation:typeof confirmer==='function',
      navigation:typeof navigator==='function',
      dataViewProjection:typeof dataViewReader==='function'
    };
  }
  invoke(route,payload){if(typeof this[route]!=='function')throw new NativeAdapterError('UNSUPPORTED',route+' is not configured');return this[route](payload);}
  getContext(){return this.invoke('contextReader');}
  notify(payload){return this.invoke('notifier',payload);}
  confirm(payload){return this.invoke('confirmer',payload);}
  navigate(payload){return this.invoke('navigator',payload);}
  callFunction(payload){return this.invoke('functionInvoker',payload);}
  getDataViewProjection(){return this.invoke('dataViewReader');}
  on(name,listener){
    const service=this.trans?.epEventService;
    if(!service?.on)throw new NativeAdapterError('UNSUPPORTED','Epicor event service unavailable');
    const sub=service.on(name).subscribe(listener);
    return()=>sub?.unsubscribe?.();
  }
}
