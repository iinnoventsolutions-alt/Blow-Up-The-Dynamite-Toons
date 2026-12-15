import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {makeProject} from '../src/model.ts';
import {createExtendedRendererAudioSession} from '../src/extended-renderer-audio-session.ts';
import {createExtendedStereoDispatcher} from '../src/extended-stereo-dispatcher.ts';
const require=createRequire(import.meta.url);
const {createExtendedStereoIpc,REPLY_CHANNEL}=require('../desktop/extended-stereo-ipc.cjs');
const {stageExtendedIpcAudio}=require('../desktop/extended-ipc-audio-staging.cjs');
const {planExtendedExport}=require('../desktop/extended-export-capacity.cjs');
const geometry={width:1920,height:1080,fps:24,frameCount:25};
function harness(){
 const p=makeProject('Staging',1920,1080,24);p.scenes[0].panels[0].duration=25;
 p.audioAssets=[{id:'a',name:'a.wav',source:'data:audio/wav;base64,AQID',duration:1,sampleRate:48000,channels:2,peaks:[]}];
 p.audioTracks=[{id:'t',name:'Audio',gain:1,mute:false,solo:false,clips:[{id:'c',assetId:'a',name:'a',start:0,offset:0,duration:24,gain:1}]}];
 let reads=0,decodes=0,hook=()=>{};
 const decoder={sampleRate:48000,async decodeAudioData(){decodes++;return {sampleRate:48000,length:48000,numberOfChannels:2,duration:1,getChannelData:(c:number)=>new Float32Array(48000).fill(c?-.25:.25)} as AudioBuffer;}};
 const ipcMain=new EventEmitter(),pageURL='file:///trusted/index.html';
 const webContents={mainFrame:{url:pageURL},send(_channel:string,m:any){if(m.kind==='stereo-chunk'){reads++;hook();}void dispatcher.handle(m);}};
 const dispatcher=createExtendedStereoDispatcher(()=>createExtendedRendererAudioSession(p,decoder),m=>ipcMain.emit(REPLY_CHANNEL,{sender:webContents,senderFrame:webContents.mainFrame},structuredClone(m)));
 const ipc=createExtendedStereoIpc({ipcMain,window:{webContents},pageURL,windowIsUsable:()=>true,enabled:true});
 return {p,ipc,dispatcher,counts:()=>({reads,decodes}),setHook(fn:()=>void){hook=fn;},close(){ipc.close();dispatcher.close();}};
}
const capacity=(bytes:number)=>async()=>({bavail:BigInt(bytes),bsize:1n});
const audioPlan=planExtendedExport({...geometry,hasAudio:true});
const silentPlan=planExtendedExport({...geometry,hasAudio:false});
test('D3-B3 connected physical PCM staging, disk boundary, silent and cancellation recovery',async()=>{
 const sandbox=await fs.mkdtemp(path.join(os.tmpdir(),'d3-b3-'));
 const old=process.env.TMPDIR;process.env.TMPDIR=sandbox;
 const h=harness();
 try{
  const run=await stageExtendedIpcAudio({ipc:h.ipc,geometry},capacity(audioPlan.requiredBytes));
  try{
   assert.deepEqual(run.plan,audioPlan);
   assert.equal((await fs.stat(run.staged.audioFile)).size,400000);
   const bytes=await fs.readFile(run.staged.audioFile);
   assert.equal(bytes.readFloatLE(0),.25);assert.equal(bytes.readFloatLE(4),-.25);
   assert.equal(bytes.readFloatLE(383992),.25);assert.equal(bytes.readFloatLE(384000),0);
   assert.equal(bytes.readFloatLE(399996),0);
   assert.deepEqual(h.counts(),{reads:2,decodes:1});
   assert.equal(h.dispatcher.stats().active,false);
  }finally{await run.dispose();}
  assert.deepEqual(await fs.readdir(sandbox),[]);
  await assert.rejects(stageExtendedIpcAudio({ipc:h.ipc,geometry},capacity(audioPlan.requiredBytes-1)),{code:'ERR_EXPORT_DISK_SPACE'});
  assert.deepEqual(h.counts(),{reads:2,decodes:1});
  assert.equal(h.ipc.stats().active,false);
  h.p.audioTracks[0].mute=true;
  const silent=await stageExtendedIpcAudio({ipc:h.ipc,geometry},capacity(silentPlan.requiredBytes));
  assert.equal(silent.staged,null);assert.deepEqual(silent.plan,silentPlan);await silent.dispose();
  await assert.rejects(stageExtendedIpcAudio({ipc:h.ipc,geometry},capacity(silentPlan.requiredBytes-1)),{code:'ERR_EXPORT_DISK_SPACE'});
  assert.deepEqual(h.counts(),{reads:2,decodes:1});
  h.p.audioTracks[0].mute=false;
  const controller=new AbortController();let reads=0;
  h.setHook(()=>{if(++reads===2)controller.abort();});
  await assert.rejects(stageExtendedIpcAudio({ipc:h.ipc,geometry,signal:controller.signal},capacity(audioPlan.requiredBytes)),{name:'AbortError'});
  assert.deepEqual(await fs.readdir(sandbox),[]);
  assert.equal(h.ipc.stats().pending,false);assert.equal(h.dispatcher.stats().active,false);
  h.setHook(()=>{});
  const fresh=await stageExtendedIpcAudio({ipc:h.ipc,geometry},capacity(audioPlan.requiredBytes));
  try{assert.equal((await fs.stat(fresh.staged.audioFile)).size,400000);}finally{await fresh.dispose();}
  assert.deepEqual(await fs.readdir(sandbox),[]);
 }finally{h.close();if(old===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=old;await fs.rm(sandbox,{recursive:true,force:true});}
});
