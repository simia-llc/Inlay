export function exportSupportSnapshot({ support, root, lifecycle, windowRef = root.ownerDocument.defaultView }) {
  lifecycle.api.signal.throwIfAborted();
  const doc=root.ownerDocument,dialog=doc.createElement('dialog'),title=doc.createElement('h2'),
    note=doc.createElement('p'),choices=doc.createElement('div'),preview=doc.createElement('textarea'),
    status=doc.createElement('p');
  title.textContent='Export support report';
  note.textContent=
    'The report holds technical details about this app and this page. Tick any optional section to add it; the preview shows exactly what will be copied or downloaded.';
  preview.readOnly=true;
  preview.setAttribute('aria-label','Report preview');
  preview.style.cssText='width:min(70vw,850px);height:45vh;display:block';
  status.setAttribute('role','status');
  const inputs=[];
  for(const section of support.extras()){
    const label=doc.createElement('label'),input=doc.createElement('input');
    input.type='checkbox';
    input.checked=false;
    label.append(input,doc.createTextNode(section.description));
    choices.append(label,doc.createElement('br'));
    inputs.push({input,id:section.id});
  }
  let report=support.prepareExport(),unsubscribe,closed=false;const urls=new Set(),result={clipboardCopied:false,downloadRequested:false};
  const update=()=>{preview.value=report.json();};update();
  const button=(text,handler)=>{const node=doc.createElement('button');node.type='button';node.textContent=text;node.onclick=handler;return node;};
  const download=()=>{
    if(closed)return;
    const url=windowRef.URL.createObjectURL(new windowRef.Blob([report.json()],{type:'application/json'}));
    urls.add(url);
    const link=doc.createElement('a');
    link.href=url;
    link.download='inlay-support.json';
    dialog.append(link);
    try{
      link.click();
      result.downloadRequested=true;
      status.textContent='Download requested. Saving the file is controlled by your browser.';
    }finally{
      link.remove();
    }
  };
  // Ticking or clearing an optional section rebuilds the preview at once, so what is shown is always what is copied
  // or downloaded. A copy that the browser blocks downloads nothing by itself; the message names Download report.
  const rebuild=()=>{
    report.cancel();
    unsubscribe?.();
    report=support.prepareExport({include:inputs.filter(value=>value.input.checked).map(value=>value.id)});
    unsubscribe=report.subscribe(update);
    update();
  };
  for(const {input} of inputs)input.onchange=rebuild;
  dialog.append(title,note,choices,preview,status,
    button('Copy report',async()=>{
      try{
        await windowRef.navigator.clipboard.writeText(report.json());
        result.clipboardCopied=true;
        status.textContent='Report copied.';
      }catch{
        status.textContent='This page cannot copy to the clipboard. Select Download report to save the report as a file.';
      }
    }),button('Download report',download));
  return new Promise((resolve,reject)=>{
    const close=()=>{
      if(closed)return;
      closed=true;
      report.cancel();
      unsubscribe?.();
      lifecycle.api.signal.removeEventListener('abort',close);
      dialog.close();
      dialog.remove();
      for(const url of urls)windowRef.URL.revokeObjectURL(url);
      resolve(result);
    };
    dialog.append(button('Close',close));
    dialog.addEventListener('cancel',event=>{
      event.preventDefault();
      close();
    });
    lifecycle.api.signal.addEventListener('abort',close,{once:true});
    root.append(dialog);
    try {
      dialog.showModal();
    } catch (error) {
      closed=true;
      report.cancel();
      unsubscribe?.();
      lifecycle.api.signal.removeEventListener('abort',close);
      dialog.remove();
      reject(error);
    }
  });
}
