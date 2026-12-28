import { ShellController } from './shell-controller.mjs';
import { navigationRail } from './navigation-rail.mjs';
import { menuTheme } from './menu-theme.mjs';

// Shared element/property claims prevent one host restoring another host's styles.
const claims = globalThis.applicationHostStyleClaims ??= new Map();
const menuClaims = globalThis.applicationHostMenuClaims ??= new WeakMap();
function setMenu(doc,owner,open){let claim=menuClaims.get(doc);if(!claim){if(open===null)return;claim={baseline:!!doc.querySelector('#Menu.active'),owners:new Map()};menuClaims.set(doc,claim);}const current=!!doc.querySelector('#Menu.active');claim.owners.delete(owner);if(open!==null)claim.owners.set(owner,open);if(open===null&&claim.last!==undefined&&current!==claim.last){claim.baseline=current;claim.last=undefined;if(!claim.owners.size)menuClaims.delete(doc);return;}const desired=[...claim.owners.values()].at(-1)??claim.baseline,toggle=doc.getElementById('Menu');if(toggle&&!toggle.classList.contains('ep-disabled')&&toggle.classList.contains('active')!==desired)toggle.click();claim.last=desired;if(!claim.owners.size)menuClaims.delete(doc);}
function setClaim(element, property, owner, value) {
  if(!element)return;
  let properties=claims.get(element);if(!properties)claims.set(element,properties=new Map());
  let entry=properties.get(property);
  if(!entry)properties.set(property,entry={value:element.style.getPropertyValue(property),priority:element.style.getPropertyPriority(property),owners:new Map()});
  if(value===null)entry.owners.delete(owner);else {entry.owners.delete(owner);entry.owners.set(owner,value);}
  if(value===null&&entry.last&&(element.style.getPropertyValue(property)!==entry.last.value||element.style.getPropertyPriority(property)!==entry.last.priority)){entry.value=element.style.getPropertyValue(property);entry.priority=element.style.getPropertyPriority(property);entry.last=null;if(!entry.owners.size){properties.delete(property);if(!properties.size)claims.delete(element);}return;}
  const values=[...entry.owners.values()];
  if(values.length)element.style.setProperty(property,values.at(-1)==='baseline'?(entry.value||'revert'):values.at(-1),'important');
  else {if(entry.value)element.style.setProperty(property,entry.value,entry.priority);else element.style.removeProperty(property);properties.delete(property);if(!properties.size)claims.delete(element);}
  if(values.length)entry.last={value:element.style.getPropertyValue(property),priority:element.style.getPropertyPriority(property)};
}
function visible(element){for(let e=element;e;e=e.parentElement){const s=getComputedStyle(e);if(s.display==='none'||s.visibility==='hidden'||s.visibility==='collapse')return false;}return !!element;}

export class EpicorShellController extends ShellController {
  constructor({root,owner,documentRef=document}) {
    super({support:{titleBar:true,overflowMenu:true,environmentInfo:true,mainMenu:!!documentRef.querySelector('#Menu:not(.ep-disabled)')}});
    this.root=root;this.document=documentRef;this.owner=owner;this.touched=new Map();
    this.originalMenuOpen=!!documentRef.querySelector('#Menu.active');this.menuChanged=false;
    this.rail=navigationRail(documentRef);
    this.theme=menuTheme(documentRef);
    this.nativeListeners=new Set();this.active=true;this.requested={};
  }
  onChange(listener){this.nativeListeners.add(listener);return()=>this.nativeListeners.delete(listener);}
  notify(){const state=this.getState();for(const listener of this.nativeListeners)listener(state);}
  releaseShared(){this.theme.release(this.owner);this.rail.release(this.owner);const indicator=this.elements().environmentInfo;if(indicator)setClaim(indicator,'display',this.owner,null);setMenu(this.document,this.owner,null);}
  async setActive(active){if(this.active===active)return;if(!active&&this.requested.mainMenu)this.requested.mainMenu={...this.requested.mainMenu,open:this.getState().effective.mainMenu.open};this.active=active;if(!active)this.releaseShared();else{const token=[...this.claims.keys()].at(-1);if(token)await this.configure(token,this.requested);}this.notify();}
  elements(){return {titleBar:this.root.querySelector('#ep-view-header'),overflowMenu:this.root.querySelector('#ep-view-header .ep-action-dropdown'),environmentInfo:this.document.getElementById('epShell-epIndicator')};}
  async configure(token,requested={}) {
    if(!this.claims.has(token))throw Error('Shell ownership token is not active');
    const elements=this.elements();for(const [name,e] of Object.entries(elements))this.support[name]=!!e;
    const req=structuredClone(requested), unsupported=[];
    Object.assign(this.requested,structuredClone(requested));
    if(!this.active)for(const key of ['menuTheme','navigationRail','environmentInfo','mainMenu'])delete req[key];
    if(req.menuTheme){this.theme.acquire(this.owner,req.menuTheme.mode,req.menuTheme.tokens);delete req.menuTheme;}
    if(req.navigationRail){this.rail.acquire(this.owner,req.navigationRail.mode);if(req.navigationRail.mode==='auto-hide'&&!this.rail.findRail())unsupported.push('navigationRail');delete req.navigationRail;}
    if(req.mainMenu?.mode==='docked'){unsupported.push('mainMenu');delete req.mainMenu;}
    const result=super.configure(token,req);
    for(const [name,e] of Object.entries(elements))if(e&&result.applied[name]){setClaim(e,'display',this.owner,result.applied[name].visible?'baseline':'none');this.touched.set(e,'display');}
    if(result.applied.mainMenu){
      const toggle=this.document.getElementById('Menu'),desired=!!result.applied.mainMenu.open;
      setMenu(this.document,this.owner,desired);
      // Native UI settling has no arbitrary deadline. Releasing the owner or
      // removing the toggle cancels this wait; the operation is never replayed.
      while(this.claims.has(token)&&toggle.isConnected!==false&&toggle.classList.contains('active')!==desired)await new Promise(r=>setTimeout(r,25));
      if(toggle.classList.contains('active')!==desired)throw Error('Native menu did not reach requested state');
      if(desired){const panel=this.document.querySelector('.ep-shell-menu-panel');panel?.animate?.([{transform:'translateX(-100%)'},{transform:'translateX(0)'}],{duration:180,easing:'ease-out'});}
    }
    result.unsupported.push(...unsupported);result.effective=this.getState().effective;
    if(requested.navigationRail&&this.active)result.applied.navigationRail=this.rail.getState();
    if(requested.menuTheme&&this.active)result.applied.menuTheme=this.theme.getState();
    result.requested=structuredClone(requested);result.deferred=this.active?[]:Object.keys(requested).filter(k=>['menuTheme','navigationRail','environmentInfo','mainMenu'].includes(k));this.notify();
    return result;
  }
  getState(){const state=super.getState();if(this.root){for(const [name,e] of Object.entries(this.elements()))if(e)state.effective[name]={visible:visible(e)};state.effective.mainMenu={mode:'overlay',open:!!this.document.querySelector('#Menu.active')};state.effective.navigationRail=this.rail.getState();state.effective.menuTheme=this.theme.getState();state.supported.menuTheme=true;state.supported.navigationRail=!!this.rail.findRail();state.active=this.active;}return state;}
  release(token){const removed=super.release(token);if(removed){this.releaseShared();for(const [e,p] of this.touched)setClaim(e,p,this.owner,null);this.touched.clear();this.requested={};this.notify();}return removed;}
}
