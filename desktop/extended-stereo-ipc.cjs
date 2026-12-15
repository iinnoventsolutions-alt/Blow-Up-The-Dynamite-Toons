/** D8-D3-B2 isolated main-side IPC adapter; never registered automatically. */
const {randomUUID}=require('node:crypto');
const {assertTrustedSender}=require('./ipc-security.cjs');
const {createExtendedStereoChunkTransport}=require('./isolated-stereo-chunk-transport.cjs');
const REQUEST_CHANNEL='isolated-export:extended-stereo-request';
const REPLY_CHANNEL='isolated-export:extended-stereo-reply';
function createExtendedStereoIpc({ipcMain,window,pageURL,windowIsUsable,enabled=false,timeoutMs=60000}={}){
 if(!enabled)return Object.freeze({enabled:false,close(){}});
 if(!ipcMain||typeof ipcMain.on!=='function'||typeof ipcMain.removeListener!=='function'||typeof window?.webContents?.send!=='function'||typeof windowIsUsable!=='function'||typeof pageURL!=='string'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw new TypeError('Invalid extended IPC dependencies');
 let closed=false,active=null,pending=null;
 function settle(error,data){
  const p=pending;if(!p)return;
  pending=null;clearTimeout(p.timer);p.signal?.removeEventListener('abort',p.abort);
  if(error)p.reject(error);else p.resolve(data);
 }
 function onReply(event,message){
  try{assertTrustedSender(event,window,pageURL,windowIsUsable)}catch{return}
  if(!pending||!message||typeof message!=='object'||Array.isArray(message)||message.token!==pending.token||message.sessionId!==pending.sessionId||message.kind!==pending.kind)return;
  settle(message.error!==undefined?new Error('Extended renderer audio failed'):null,message.data);
 }
 ipcMain.on(REPLY_CHANNEL,onReply);
 function createSession(){
  if(closed||active)throw new Error('Extended stereo session unavailable');
  const sessionId=randomUUID();let ended=false;
  const inner=createExtendedStereoChunkTransport((kind,data,signal)=>{
   if(closed||ended||pending)throw new Error('Extended stereo request unavailable');
   signal?.throwIfAborted();
   return new Promise((resolve,reject)=>{
    const token=randomUUID();
    const abort=()=>settle(signal.reason instanceof Error?signal.reason:new Error('Extended audio aborted'));
    const timer=setTimeout(()=>settle(new Error('Extended audio response timed out')),timeoutMs);
    pending={token,sessionId,kind,signal,abort,timer,resolve,reject};
    signal?.addEventListener('abort',abort,{once:true});
    try{
     if(!windowIsUsable(window))throw new Error('Trusted window unavailable');
     window.webContents.send(REQUEST_CHANNEL,{token,sessionId,kind,...data});
    }catch(error){settle(error);}
   });
  });
  function closeSession(){
   if(ended)return;ended=true;inner.close();
   if(pending?.sessionId===sessionId)settle(new Error('Extended stereo session closed'));
   try{if(windowIsUsable(window))window.webContents.send(REQUEST_CHANNEL,{token:randomUUID(),sessionId,kind:'stereo-cancel'});}catch{}
   if(active===session)active=null;
  }
  const session=Object.freeze({
   async begin(...args){try{return await inner.begin(...args)}catch(error){closeSession();throw error}},
   async read(...args){try{return await inner.read(...args)}catch(error){closeSession();throw error}},
   close:closeSession
  });
  active=session;return session;
 }
 return Object.freeze({enabled:true,createSession,close(){if(closed)return;closed=true;active?.close();ipcMain.removeListener(REPLY_CHANNEL,onReply);},stats(){return Object.freeze({closed,active:!!active,pending:!!pending});}});
}
module.exports={createExtendedStereoIpc,REQUEST_CHANNEL,REPLY_CHANNEL};
