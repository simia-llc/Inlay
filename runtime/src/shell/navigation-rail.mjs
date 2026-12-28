const controllers = globalThis.applicationHostRailControllers ??= new WeakMap();

export class NavigationRailController {
  constructor(documentRef) {
    this.document=documentRef;
    this.rail=documentRef.querySelector('.ep-menu-bar-container');
    this.claims=new Map();this.revealed=false;this.timer=undefined;this.applied=new Map();
    this.baseline=new Map(['transform','transition','z-index'].map(p=>[p,{value:this.rail?.style.getPropertyValue(p),priority:this.rail?.style.getPropertyPriority(p)}]));
    this.show=()=>{clearTimeout(this.timer);this.setRevealed(true);};
    this.scheduleHide=()=>{clearTimeout(this.timer);this.timer=setTimeout(()=>{if(!this.keepOpen())this.setRevealed(false);},550);};
    this.onEscape=e=>{if(e.key==='Escape'){if(this.document.activeElement===this.hotspot)this.hotspot?.blur();this.rail?.querySelector(':focus')?.blur();this.scheduleHide();}};
  }
  keepOpen(){return (this.hotspot&&this.hotspot===this.document.activeElement)||!!this.rail?.matches(':hover')||this.rail?.contains(this.document.activeElement)||!!this.document.querySelector('#Menu.active, #Search.active, #Account.active, #Notifications.active, #Help.active, #Collaborate.active');}
  setRevealed(value){this.revealed=value;if(this.rail&&this.hotspot){this.rail.style.setProperty('transform',value?'translateX(0)':'translateX(-100%)','important');this.applied.set('transform',{value:this.rail.style.getPropertyValue('transform'),priority:this.rail.style.getPropertyPriority('transform')});this.hotspot.setAttribute('aria-expanded',String(value));}}
  // The Kinetic phone layout (for example on iOS Safari) renders no rail,
  // only the hamburger menu, and the layout can change with width; so the rail
  // is looked up on each use, and auto-hide with no rail has nothing to hide.
  findRail(){if(!this.rail?.isConnected)this.rail=this.document.querySelector('.ep-menu-bar-container');return this.rail;}
  acquire(owner,mode){if(!['native','auto-hide'].includes(mode))throw Error('Navigation rail mode must be native or auto-hide');this.claims.delete(owner);this.claims.set(owner,mode);this.apply();return this.getState();}
  release(owner){this.claims.delete(owner);this.apply();}
  apply(){const mode=[...this.claims.values()].at(-1)??'native';if(mode==='native'){this.restore();return;}if(this.hotspot&&this.rail?.isConnected)return;if(this.hotspot)this.restore();if(!this.findRail())return;
    this.baseline=new Map(['transform','transition','z-index'].map(p=>[p,{value:this.rail.style.getPropertyValue(p),priority:this.rail.style.getPropertyPriority(p)}]));
    // Reclaim the native rail gutter for the entire app. Reveal changes only
    // the fixed rail transform, never content geometry, so it overlays the app.
    this.content=this.document.querySelector('.ep-content.ep-menu-bar-padding');
    if(this.content){this.contentPadding={value:this.content.style.getPropertyValue('padding-left'),priority:this.content.style.getPropertyPriority('padding-left')};this.content.style.setProperty('padding-left','0px','important');}
    this.rail.style.setProperty('transition',matchMedia('(prefers-reduced-motion: reduce)').matches?'none':'transform 180ms ease-out','important');
    this.rail.style.setProperty('z-index','10001','important');
    for(const p of ['transition','z-index'])this.applied.set(p,{value:this.rail.style.getPropertyValue(p),priority:this.rail.style.getPropertyPriority(p)});
    const edge=this.document.createElement('button');edge.id='application-host-rail-edge';edge.type='button';edge.setAttribute('aria-label','Show navigation');edge.title='Show navigation';edge.style.cssText='position:fixed;left:0;top:0;bottom:0;width:8px;padding:0;border:0;background:transparent;z-index:10002;cursor:pointer;';
    edge.addEventListener('pointerenter',this.show);edge.addEventListener('click',this.show);edge.addEventListener('focus',this.show);edge.addEventListener('pointerleave',this.scheduleHide);edge.addEventListener('blur',this.scheduleHide);
    this.hotspot=edge;this.document.body.append(edge);
    this.rail.addEventListener('pointerenter',this.show);this.rail.addEventListener('pointerleave',this.scheduleHide);this.rail.addEventListener('focusin',this.show);this.rail.addEventListener('focusout',this.scheduleHide);this.document.addEventListener('keydown',this.onEscape);
    this.observer=new MutationObserver(()=>{if(this.keepOpen())this.show();else this.scheduleHide();});this.observer.observe(this.rail,{subtree:true,attributes:true,attributeFilter:['class']});
    this.setRevealed(this.keepOpen());
  }
  restore(){clearTimeout(this.timer);this.observer?.disconnect();this.hotspot?.remove();this.hotspot=null;this.rail?.removeEventListener('pointerenter',this.show);this.rail?.removeEventListener('pointerleave',this.scheduleHide);this.rail?.removeEventListener('focusin',this.show);this.rail?.removeEventListener('focusout',this.scheduleHide);this.document.removeEventListener('keydown',this.onEscape);for(const [p,b] of this.baseline){const a=this.applied.get(p);if(!a||this.rail?.style.getPropertyValue(p)!==a.value||this.rail?.style.getPropertyPriority(p)!==a.priority)continue;if(b.value)this.rail.style.setProperty(p,b.value,b.priority);else this.rail.style.removeProperty(p);}this.applied.clear();if(this.content&&this.contentPadding&&this.content.style.getPropertyValue('padding-left')==='0px'&&this.content.style.getPropertyPriority('padding-left')==='important'){const b=this.contentPadding;if(b.value)this.content.style.setProperty('padding-left',b.value,b.priority);else this.content.style.removeProperty('padding-left');}this.content=null;this.contentPadding=null;this.revealed=true;}
  getState(){return {mode:[...this.claims.values()].at(-1)??'native',visible:!this.hotspot||this.revealed,edgeWidth:8,available:!!this.findRail()};}
}

export function navigationRail(documentRef=document){let controller=controllers.get(documentRef);if(!controller){controller=new NavigationRailController(documentRef);controllers.set(documentRef,controller);}return controller;}
