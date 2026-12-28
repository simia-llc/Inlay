export function createBackendHandoff({ root, appId, navigation, lifecycle }) {
  let banner, required=false;
  lifecycle.api.defer(()=>banner?.remove(),{label:'backend-handoff'});
  return Object.freeze({ status:()=>required?'reload-required':'current',
    observe(failure){
      if(failure.code!=='BACKEND_RELOAD_REQUIRED'||lifecycle.api.signal.aborted)return;
      required=true;if(banner)return;
      banner=root.ownerDocument.createElement('aside');banner.setAttribute('role','status');banner.dataset.inlayBackendUpdate='';
      // The failed call is never retried or sent to the new version's code; the person checks it in the updated app.
      const text=root.ownerDocument.createElement('p');
      text.textContent=
        'This app was updated while you had it open, so your last action did not run. Your unsaved work is still here. Open the updated app to continue, and check there whether that action still needs doing.';
      const button=root.ownerDocument.createElement('button');button.textContent='Open updated app';button.type='button';
      button.onclick=async()=>{
        button.disabled=true;
        try{
          const result=await navigation.openApp({appId,disposition:'preserve',lifetime:'independent'});
          if(result.status==='unsupported')
            text.textContent=
              'The updated app cannot open beside this one here. Copy or save your work from this window, then open the app again from its menu.';
        }catch{
          text.textContent=
            'The updated app could not be opened. Your work in this window is still here, and nothing was run again.';
        }finally{
          button.disabled=false;
        }
      };
      banner.append(text,button);root.append(banner);
    }
  });
}
