import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import rpc from '../desktop/guarded-renderer-ipc.cjs';
const {createGuardedRendererIpc,REQUEST,REPLY}=rpc;
function setup(overrides={}){
 const ipcMain=new EventEmitter(),messages:any[]=[];
 const pageURL='file:///app/index.html',mainFrame={url:pageURL};
 const window={webContents:{mainFrame,send(channel:string,message:any){assert.equal(channel,REQUEST);messages.push(message);}}};
 const event={sender:window.webContents,senderFrame:mainFrame};
 const c=createGuardedRendererIpc({ipcMain,window,pageURL,windowIsUsable:()=>true,isPackaged:false,platform:'darwin',developmentOptIn:true,timeoutMs:1000,...overrides});
 const reply=(m:any,data:any=null,e:any=event)=>ipcMain.emit(REPLY,e,{...m,ok:true,data});
 return {c,ipcMain,messages,event,reply};
}
const identity={id:'session',revision:'revision'};
const tick=()=>new Promise<void>(r=>setImmediate(r));
test('guarded IPC fails closed outside explicit Mac development opt-in',()=>{
 for(const options of [{isPackaged:true},{platform:'win32'},{developmentOptIn:false}]){
  const {c,ipcMain}=setup(options);assert.equal(c.enabled,false);assert.equal(ipcMain.listenerCount(REPLY),0);
 }
});
test('guarded IPC authenticates sender frame and correlates token identity and kind',async()=>{
 const {c,messages,event,reply,ipcMain}=setup();
 const r=await c.createRenderer({id:'project'},identity,new AbortController().signal);
 const pending=r.beginAudio({...identity,totalFrames:48000});
 const open=messages[0];assert.equal(open.kind,'open');
 reply(open,null,{...event,sender:{}});reply(open,null,{...event,senderFrame:{url:event.senderFrame.url}});
 reply({...open,token:'wrong'});reply({...open,revision:'wrong'});reply({...open,kind:'wrong'});
 assert.equal(c.stats().pending,true);reply(open);await tick();
 assert.equal(messages[1].kind,'beginAudio');reply(messages[1]);assert.equal(await pending,null);
 assert.throws(()=>r.frame({...identity,id:'wrong',index:0}),/Stale/);
 const close=r.close();await tick();reply(messages[2]);await close;await c.dispose();
 assert.equal(ipcMain.listenerCount(REPLY),0);
});
test('guarded IPC cancellation retains renderer until acknowledged cleanup',async()=>{
 const {c,messages,reply}=setup(),controller=new AbortController();
 const r=await c.createRenderer({},identity,controller.signal);
 const pending=r.beginAudio({...identity,totalFrames:48000});
 controller.abort();await assert.rejects(pending,{name:'AbortError'});
 assert.equal(c.stats().active,true);
 const close=r.close();await tick();assert.equal(messages.at(-1).kind,'close');reply(messages.at(-1));await close;
 assert.equal(c.stats().active,false);await c.dispose();
});
test('guarded IPC timeout permits explicit close retry',async()=>{
 const {c,messages,reply}=setup({timeoutMs:20});
 const r=await c.createRenderer({},identity,new AbortController().signal);
 await assert.rejects(r.beginAudio({...identity,totalFrames:48000}),/timeout/);
 await assert.rejects(r.close(),/timeout/);assert.equal(c.stats().active,true);
 const close=r.close();await tick();reply(messages.at(-1));await close;await c.dispose();
});
