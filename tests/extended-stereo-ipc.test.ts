import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {makeProject} from '../src/model.ts';
import {createExtendedRendererAudioSession} from '../src/extended-renderer-audio-session.ts';
import {createExtendedStereoDispatcher} from '../src/extended-stereo-dispatcher.ts';
const {createExtendedStereoIpc,REQUEST_CHANNEL,REPLY_CHANNEL}=createRequire(import.meta.url)('../desktop/extended-stereo-ipc.cjs');
function harness(seconds=2,timeoutMs=1000){
 const ipcMain=new EventEmitter(),pageURL='file:///trusted/index.html';
 const p=makeProject('IPC',1920,1080,24);p.scenes[0].panels[0].duration=seconds*24;
 p.audioAssets=[{id:'a',name:'a.wav',source:'data:audio/wav;base64,AQID',duration:1,sampleRate:48000,channels:2,peaks:[]}];
 p.audioTracks=[{id:'t',name:'Audio',gain:1,mute:false,solo:false,clips:[{id:'c',assetId:'a',name:'a',start:0,offset:0,duration:24,gain:1}]}];
 const decoder={sampleRate:48000,async decodeAudioData(){return {sampleRate:48000,length:48000,numberOfChannels:2,duration:1,getChannelData:(c:number)=>new Float32Array(48000).fill(c?-.25:.25)} as AudioBuffer;}};
 let intercept:(m:any)=>boolean=()=>false;
 const webContents={mainFrame:{url:pageURL},send(channel:string,m:any){assert.equal(channel,REQUEST_CHANNEL);if(!intercept(m))void dispatcher.handle(m);}};
 const event={sender:webContents,senderFrame:webContents.mainFrame};
 const dispatcher=createExtendedStereoDispatcher(()=>createExtendedRendererAudioSession(p,decoder),m=>ipcMain.emit(REPLY_CHANNEL,event,structuredClone(m)));
 const ipc=createExtendedStereoIpc({ipcMain,window:{webContents},pageURL,windowIsUsable:()=>true,enabled:true,timeoutMs});
 return {ipc,ipcMain,dispatcher,event,p,setIntercept(fn:typeof intercept){intercept=fn;},close(){ipc.close();dispatcher.close();}};
}
test('D3-B2 extended IPC sequential PCM, silent tail and recovery',async()=>{
 const h=harness();
 try{
  const s=h.ipc.createSession();assert.throws(()=>h.ipc.createSession());
  assert.equal((await s.begin(96000)).totalFrames,96000);
  assert.deepEqual(Array.from((await s.read(0)).samples.slice(0,4)),[.25,-.25,.25,-.25]);
  assert.equal((await s.read(48000)).samples.some(Boolean),false);
  s.close();assert.equal(h.dispatcher.stats().active,false);
  h.p.audioTracks[0].mute=true;
  const fresh=h.ipc.createSession();assert.equal(await fresh.begin(96000),null);fresh.close();
 }finally{h.close();}
 assert.equal(h.ipcMain.listenerCount(REPLY_CHANNEL),0);
});
test('D3-B2 extended IPC 60 and 120 minute metadata',async()=>{
 for(const seconds of [3600,7200]){
  const h=harness(seconds);try{const s=h.ipc.createSession();assert.equal((await s.begin(seconds*48000)).totalFrames,seconds*48000);s.close();}finally{h.close();}
 }
});
test('D3-B2 rejects untrusted and mismatched replies, validates payload',async()=>{
 const h=harness();try{
  h.setIntercept(m=>{
   if(m.kind==='stereo-cancel')return false;
   const reply={...m,data:{sampleRate:48000,channels:2,totalFrames:96000}};
   h.ipcMain.emit(REPLY_CHANNEL,{...h.event,sender:{}},reply);
   h.ipcMain.emit(REPLY_CHANNEL,h.event,{...reply,token:'wrong'});
   h.ipcMain.emit(REPLY_CHANNEL,h.event,{...reply,sessionId:'wrong'});
   assert.equal(h.ipc.stats().pending,true);
   h.ipcMain.emit(REPLY_CHANNEL,h.event,{...reply,data:{sampleRate:44100,channels:2,totalFrames:96000}});
   return true;
  });
  await assert.rejects(h.ipc.createSession().begin(96000),/metadata/);
  assert.equal(h.ipc.stats().active,false);
 }finally{h.close();}
});
test('D3-B2 abort and timeout clear pending requests and allow fresh session',async()=>{
 const h=harness(2,20);try{
  h.setIntercept(m=>m.kind!=='stereo-cancel');
  const controller=new AbortController(),s=h.ipc.createSession();
  const pending=s.begin(96000,controller.signal);controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(h.ipc.stats().pending,false);
  await assert.rejects(h.ipc.createSession().begin(96000),/timed out/);
  h.setIntercept(()=>false);
  const fresh=h.ipc.createSession();assert.equal((await fresh.begin(96000)).totalFrames,96000);fresh.close();
 }finally{h.close();}
});
test('D3-B2 malformed PCM and close during pending request',async()=>{
 const h=harness();try{
  const s=h.ipc.createSession();await s.begin(96000);
  h.setIntercept(m=>{if(m.kind!=='stereo-chunk')return false;h.ipcMain.emit(REPLY_CHANNEL,h.event,{...m,data:{sampleRate:48000,channels:2,startFrame:0,frameCount:48000,samples:new Float32Array(96000).fill(NaN)}});return true;});
  await assert.rejects(s.read(0),/sample/);
  assert.equal(h.dispatcher.stats().active,false);
  h.setIntercept(m=>m.kind!=='stereo-cancel');
  const pending=h.ipc.createSession().begin(96000);h.ipc.close();
  await assert.rejects(pending,/closed/);
  assert.equal(h.ipcMain.listenerCount(REPLY_CHANNEL),0);
 }finally{h.close();}
});
