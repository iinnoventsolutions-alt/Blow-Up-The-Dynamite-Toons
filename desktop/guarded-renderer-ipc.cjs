/** C4-A: isolated authenticated renderer RPC; explicit registration only. */
const {randomUUID}=require('node:crypto');
const {assertTrustedSender}=require('./ipc-security.cjs');
const {guardedExecutionAllowed}=require('./guarded-route-policy.cjs');
const REQUEST='guarded-export:renderer-request',REPLY='guarded-export:renderer-reply';
function createGuardedRendererIpc({ipcMain,window,pageURL,windowIsUsable,isPackaged,platform,developmentOptIn,productionAuthorized,timeoutMs=30000}={}){
 if(!guardedExecutionAllowed({isPackaged,platform,developmentOptIn,productionAuthorized}))return Object.freeze({enabled:false,dispose(){}});
 if(!ipcMain||typeof ipcMain.on!=='function'||typeof ipcMain.removeListener!=='function'||typeof window?.webContents?.send!=='function'||typeof pageURL!=='string'||typeof windowIsUsable!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw TypeError('Invalid guarded IPC dependencies');
 let active=null,pending=null,disposed=false,rendererGone=false;
 // Called only by trusted main lifecycle events, never by renderer IPC.
 function disconnect(){rendererGone=true;settle(Error('Guarded renderer disconnected'));}
 function settle(error,data){
  const p=pending;if(!p)return;
  pending=null;clearTimeout(p.timer);p.signal?.removeEventListener('abort',p.abort);
  if(error)p.reject(error);else p.resolve(data);
 }
 function reply(event,message){
  try{assertTrustedSender(event,window,pageURL,windowIsUsable);}catch{return;}
  if(!pending||!message||message.token!==pending.token||message.id!==pending.id||message.revision!==pending.revision||message.kind!==pending.kind)return;
  settle(message.ok===true?null:Error('Guarded renderer operation failed'),message.data);
 }
 ipcMain.on(REPLY,reply);
 async function createRenderer(snapshot,identity,signal){
  if(disposed||rendererGone||active)throw Error('Guarded renderer unavailable');
  const {id,revision}=identity;
  if(typeof id!=='string'||!id||typeof revision!=='string'||!revision)throw TypeError('Invalid renderer identity');
  signal?.throwIfAborted();
  let closed=false,closing,opened=false,attempted=false;
  function request(kind,data,lifetime=signal){
   if(disposed||rendererGone||pending||closed)throw Error('Guarded IPC unavailable');
   lifetime?.throwIfAborted();
   return new Promise((resolve,reject)=>{
    const token=randomUUID(),abort=()=>settle(lifetime.reason??Error('Export aborted'));
    const timer=setTimeout(()=>settle(Error('Guarded IPC timeout')),timeoutMs);
    pending={token,id,revision,kind,signal:lifetime,abort,timer,resolve,reject};
    lifetime?.addEventListener('abort',abort,{once:true});
    try{if(!windowIsUsable(window))throw Error('Trusted window unavailable');window.webContents.send(REQUEST,{token,id,revision,kind,data});}catch(error){settle(error);}
   });
  }
  function bound(r){if(r?.id!==id||r?.revision!==revision)throw Error('Stale guarded identity');}
  function close(){
   if(closed)return Promise.resolve();
   if(closing)return closing;
   settle(Error('Guarded renderer closing'));
   // Cleanup must be acknowledged even after the export signal is aborted.
   closing=Promise.resolve().then(()=>attempted&&!rendererGone?request('close',null,new AbortController().signal):undefined).then(()=>{closed=true;active=null;}).finally(()=>{closing=null;});
   return closing;
  }
  const renderer=Object.freeze({frame(r){bound(r);return request('frame',{index:r.index});},async beginAudio(r){bound(r);if(!opened){attempted=true;await request('open',snapshot);opened=true;}return request('beginAudio',{totalFrames:r.totalFrames});},readAudio(r){bound(r);return request('readAudio',{startFrame:r.startFrame});},close});
  active=renderer;
  return renderer;
 }
 async function dispose(){
  if(disposed)return;
  await active?.close();
  disposed=true;ipcMain.removeListener(REPLY,reply);
 }
 return Object.freeze({enabled:true,createRenderer,disconnect,dispose,stats:()=>Object.freeze({active:!!active,pending:!!pending,disposed})});
}
module.exports={createGuardedRendererIpc,REQUEST,REPLY};
