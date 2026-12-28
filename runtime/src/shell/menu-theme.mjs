const themes=globalThis.applicationHostMenuThemes??=new WeakMap();
const dark={background:'#171c24',surface:'#222a36',foreground:'#eef2f7',muted:'#a7b3c3',hover:'#344258',accent:'#84bfff',focus:'#f6c85f'};
export function themeTokens(mode,tokens={}){if(!['native','dark','app-match'].includes(mode))throw Error('Unsupported menu theme');const result={...dark};if(mode==='app-match')for(const [k,v]of Object.entries(tokens)){if(!Object.hasOwn(dark,k)||typeof v!=='string'||!/^#[0-9a-f]{6}$/i.test(v))throw Error('Theme tokens must be named six-digit hex colors');result[k]=v;}return result;}
export class MenuThemeController {
  constructor(doc){this.document=doc;this.claims=new Map();}
  acquire(owner,mode,tokens){const colors=themeTokens(mode,tokens);this.claims.delete(owner);this.claims.set(owner,{mode,colors});this.apply();return this.getState();}
  release(owner){this.claims.delete(owner);this.apply();}
  apply(){const value=[...this.claims.values()].at(-1);this.style?.remove();this.style=null;if(!value||value.mode==='native')return;const c=value.colors,s=this.document.createElement('style');s.dataset.applicationHostTheme='';
    const scope=':is(.ep-menu-bar-container,ep-shell-menu-panel)';
    s.textContent=`${scope}{color:${c.foreground}!important;background:${c.background}!important;color-scheme:dark;} ${scope} :is(.ep-menu-bar-item,.k-treeview-item,.k-item,.k-link,.k-tabstrip-items,.k-content,.k-textbox,input){background-color:${c.background}!important;color:${c.foreground}!important;border-color:${c.surface}!important;} ${scope} :is(a,button,li,.k-link):hover{background-color:${c.hover}!important;color:${c.foreground}!important;} ${scope} :is(.active,.k-selected,.k-state-selected){background-color:${c.surface}!important;color:${c.accent}!important;} ${scope} :is(.ep-disabled,.k-disabled,:disabled){color:${c.muted}!important;opacity:.65;} ${scope} :focus-visible{outline:2px solid ${c.focus}!important;outline-offset:-2px;}`;
    s.textContent=s.textContent.replace('a,button,li,.k-link','a,button,.ep-menu-bar-item,.k-link');
    s.textContent+=` ${scope} :is(span,i,svg,a,label){color:${c.foreground}!important;} ep-shell-menu-panel :is(div,span){background-color:transparent!important;} ep-shell-menu-panel input{background:${c.surface}!important;color:${c.foreground}!important;} ep-shell-menu-panel input::placeholder{color:${c.muted}!important;} ${scope} :is(.k-treeview-leaf,.k-link):hover{background:${c.hover}!important;} ${scope} :is(.active,.k-selected,.k-active)>span{color:${c.accent}!important;} ${scope} :is(.ep-disabled,.k-disabled,:disabled) *{color:${c.muted}!important;}`;
    s.textContent+=` .ep-menu-bar-container .ep-menu-bar-item.active :is(i,span,svg){color:${c.accent}!important;fill:currentColor!important;}`;
    // Epicor ships both variants. Use its transparent white asset on our dark
    // palettes; removing this owned stylesheet restores the native selection.
    s.textContent+=` ep-shell-menu-panel .ep-panel-logo:has(img.ep-logo-white) img.ep-logo{display:none!important;} ep-shell-menu-panel .ep-panel-logo img.ep-logo-white{display:block!important;width:150px!important;height:auto!important;max-height:46px!important;object-fit:contain!important;}`;
    this.document.head.append(s);this.style=s;
  }
  getState(){return {mode:[...this.claims.values()].at(-1)?.mode??'native'};}
}
export function menuTheme(doc=document){let controller=themes.get(doc);if(!controller){controller=new MenuThemeController(doc);themes.set(doc,controller);}return controller;}
