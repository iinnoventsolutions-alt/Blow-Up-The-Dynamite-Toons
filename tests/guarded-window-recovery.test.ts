import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import rpc from '../desktop/guarded-renderer-ipc.cjs';
import recovery from '../desktop/guarded-window-recovery.cjs';
const {createGuardedRendererIpc,REQUEST,REPLY}=rpc;
const identity={id:'session',revision:'revision'};
function fixture(){
 const ipcMain=new EventEmitter(),messages:any[]=[];
 const pageURL='file:///app/index.html',mainFrame={url:pageURL};
 const window={webContents:{mainFrame,send(channel:string,message:any){assert.equal(channel,REQUEST);messages.push(message);}}};
 const c=createGuardedRendererIpc({ipcMain,window,pageURL,windowIsUsable:()=>true,isPackaged:false,platform:'darwin',developmentOptIn:true,timeoutMs:1000});
 return {c,ipcMain,messages,event:{sender:window.webContents,senderFrame:mainFrame}};
}
test('guarded renderer exit rejects pending request and releases without impossible acknowledgement',async()=>{
 const {c,ipcMain,messages,event}=fixture();
 const r=await c.createRenderer({},identity,new AbortController().signal);
 const pending=r.beginAudio({...identity,totalFrames:48000});
 c.disconnect();await assert.rejects(pending,/disconnected/);
 ipcMain.emit(REPLY,event,{...messages[0],ok:true,data:null});
 await c.dispose();assert.equal(messages.length,1);assert.equal(ipcMain.listenerCount(REPLY),0);
 await assert.rejects(c.createRenderer({},identity,new AbortController().signal),/unavailable/);
});
test('guarded renderer exit during close permits cleanup retry',async()=>{
 const {c,messages}=fixture();
 const r=await c.createRenderer({},identity,new AbortController().signal);
 const pending=r.beginAudio({...identity,totalFrames:48000});
 const rejected=assert.rejects(pending,/closing/);
 const closing=r.close();await rejected;await new Promise<void>(resolve=>setImmediate(resolve));
 assert.equal(messages.at(-1).kind,'close');
 c.disconnect();await assert.rejects(closing,/disconnected/);
 await c.dispose();assert.equal(c.stats().active,false);
});
test('retirement queue retains failed cleanup and retries before replacement',async()=>{
 const q=recovery.createGuardedWindowRecovery();let attempts=0,disconnects=0;
 await assert.rejects(q.retire(Promise.resolve({disconnect(){disconnects++;},async dispose(){if(++attempts===1)throw Error('Cleanup failed');}})),/Cleanup failed/);
 assert.equal(q.stats().pending,1);
 await q.recover();assert.equal(q.stats().pending,0);assert.equal(attempts,2);assert.equal(disconnects,1);
});
test('retirement queue serializes concurrent recovery without duplicate disposal',async()=>{
 const q=recovery.createGuardedWindowRecovery();let releases=0;
 await Promise.all([q.retire(Promise.resolve({async dispose(){releases++;}})),q.recover(),q.recover()]);
 assert.equal(releases,1);assert.equal(q.stats().pending,0);
});
test('failed initialization does not poison later replacement recovery',async()=>{
 const q=recovery.createGuardedWindowRecovery();
 await q.retire(Promise.reject(Error('Initialization failed')));
 await q.recover();assert.equal(q.stats().pending,0);
});
