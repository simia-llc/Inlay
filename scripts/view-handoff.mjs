// View-body source for the host hand-off (docs/HOST-HANDOFF.md). Every Inlay
// view body that starts regions defines announce(phase, open, launchers) with
// this text. It expects `trans` and a per-transaction `state` object in scope,
// and the bundled bootstrap client as `bootstrap`.
//   announce('open', open, launchers) returns open()'s task, started with the
//   claiming host's adapter when a host claimed the screen.
//   announce('close') announces the close of the current screen.
// A re-fired onLoad on a screen that is still open does not announce again; it
// reuses that screen's adapter. A failure inside the hand-off never stops the
// screen: it is logged and the screen opens normally.
export function handoffSource({ bootstrap = 'bootstrap', kind, appId = "''", regions }) {
  return `const announce=(phase,open,launchers)=>{`
    + `if(phase==='close'){try{${bootstrap}.offerHandoff({phase,kind:'${kind}',appId:${appId},regions:${regions},trans,screen:state.screen});}catch(error){console.error('Inlay hand-off',error);}state.screen=undefined;return;}`
    + `state.closed=false;let screen=state.screen;`
    + `if(!screen||screen.signal.aborted||screen.appId!==${appId}){screen=undefined;try{screen=state.screen=${bootstrap}.offerHandoff({phase,kind:'${kind}',appId:${appId},regions:${regions},trans});}catch(error){console.error('Inlay hand-off',error);state.screen=undefined;}}`
    + `const task=open(screen?.adapter);screen?.settle(task,launchers);return task;};`;
}
