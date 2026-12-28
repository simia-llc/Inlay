// Shown when an app opens and Inlay holds unsaved work from earlier sessions of it. The person picks one to restore;
// the others are kept. The app still checks the chosen work before it uses it. Identifiers stay in a collapsed
// Technical details area.
export function chooseDraftRecovery({ root, records, schemaVersion, signal }) {
  signal.throwIfAborted();
  const doc=root.ownerDocument,dialog=doc.createElement('dialog'),heading=doc.createElement('h2'),
    note=doc.createElement('p'),label=doc.createElement('label'),list=doc.createElement('select'),
    details=doc.createElement('details'),summary=doc.createElement('summary'),detail=doc.createElement('pre');
  heading.textContent='Restore unsaved work?';
  note.textContent=records.length===1
    ?'This app has unsaved work from an earlier session. Restore it, or cancel to start without it; it stays available either way.'
    :`This app has unsaved work from ${records.length} earlier sessions. Choose one to restore; the others stay available.`;
  label.textContent='Unsaved work';label.append(list);
  for(const [index,record]of records.entries()){
    const option=doc.createElement('option');
    option.value=String(index);
    option.textContent=`Session ${index+1} · app version ${record.sourceRevision}`
      +(record.schemaVersion===schemaVersion?'':' · saved by another version of this app');
    list.append(option);
  }
  summary.textContent='Technical details';details.append(summary,detail);
  const update=()=>{
    const record=records[Number(list.value)];
    detail.textContent=record
      ?JSON.stringify(
        {
          sessionId:record.sessionId,sequence:record.sequence,documentKey:record.documentKey,
            baseRevision:record.baseRevision,schemaVersion:record.schemaVersion,branchId:record.branchId,
            checkpointId:record.checkpointId
        },
        null,
        2
      )
      :'No unsaved work can be restored.';
  };
  update();
  list.onchange=update;
  dialog.append(heading,note,...(records.length>1?[label]:[]),details);
  return new Promise(resolve=>{
    let closed=false;
    const finish=value=>{
      if(closed)return;
      closed=true;
      signal.removeEventListener('abort',cancel);
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    const cancel=()=>finish({status:'cancelled'});
    const select=doc.createElement('button');
    select.textContent='Restore';
    select.disabled=!records.length;
    select.onclick=()=>finish({status:'selected',candidate:structuredClone(records[Number(list.value)])});
    const dismiss=doc.createElement('button');
    dismiss.textContent='Cancel';
    dismiss.onclick=cancel;
    dialog.append(select,dismiss);
    dialog.addEventListener('cancel',event=>{
      event.preventDefault();
      cancel();
    });
    signal.addEventListener('abort',cancel,{once:true});
    root.append(dialog);
    try{dialog.showModal();}catch{cancel();}
  });
}
