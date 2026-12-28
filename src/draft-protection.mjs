// Failures remain visible until a confirmed successor protects the current
// generation. No transient toast can imply recovery is healthy again.
export function createDraftProtection({ root, lifecycle }) {
  const statuses = new Map(), actions = new Map(), urls = new Set(), windowRef = root.ownerDocument.defaultView; let banner;
  const observer = new windowRef.MutationObserver(() => { if (banner && !banner.isConnected && !lifecycle.api.signal.aborted) root.append(banner); });
  observer.observe(root, { childList: true });
  lifecycle.api.defer(
    () => {
      observer.disconnect();
      banner?.remove();
      statuses.clear();
      actions.clear();
      for (const url of urls) windowRef.URL.revokeObjectURL(url);
      urls.clear();
    },
    { label: 'draft-protection' }
  );
  return (value, controls) => {
    if (lifecycle.api.signal.aborted) return;
    statuses.set(value.branchId, value);
    actions.set(value.branchId, controls);
    const failed = [...statuses.values()].filter(status => status.failure);
    if (!failed.length) { const previous = banner; banner = undefined; previous?.remove(); return; }
    if (!banner) {
      banner = root.ownerDocument.createElement('aside');
      banner.setAttribute('role', 'status');
      banner.setAttribute('aria-live', 'polite');
      banner.dataset.inlayDraftWarning = '';
      root.append(banner);
    }
    banner.textContent = failed.some(status => !status.protected)
      ? 'Recovery protection failed. Some edits exist only in this session. Keep this app open; use the app’s save or draft export, or retry its checkpoint.'
      : 'Browser recovery is protected, but server draft synchronization is pending. Keep the local recovery copy until synchronization is confirmed.';
    const button=(label,action)=>{
      const node=root.ownerDocument.createElement('button');
      node.textContent=label;
      node.type='button';
      node.onclick=()=>Promise.resolve()
        .then(action)
        .catch(()=>{
          if (!lifecycle.api.signal.aborted && banner) {
            const notice=root.ownerDocument.createElement('p');
            notice.textContent=
              'The recovery action could not complete. Keep this session open and use the app’s save or export.';
            banner.append(notice);
          }
        });
      banner.append(node);
    };
    button('Retry checkpoints',()=>Promise.allSettled(failed.map(status=>actions.get(status.branchId)?.retry())));
    button('Export last checkpoints',async()=>{
      const records=await Promise.all(failed.map(status=>actions.get(status.branchId)?.export()));
      if(lifecycle.api.signal.aborted)return;
      if (!records.some(record => record != null)) throw Error('No readable checkpoint');
      const url=windowRef.URL.createObjectURL(new windowRef.Blob([JSON.stringify({records},null,2)],{type:'application/json'}));
      urls.add(url);
      const link=root.ownerDocument.createElement('a');
      link.href=url;
      link.download='inlay-recovery.json';
      root.append(link);
      try{link.click();}finally{link.remove();}
      });
  };
}
