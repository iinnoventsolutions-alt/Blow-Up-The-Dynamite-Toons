import test from 'node:test';
import assert from 'node:assert/strict';
import {makeProject,type Project} from '../src/model.ts';
import {createGuardedRendererSession} from '../src/guarded-renderer-session.ts';
const identity={id:'session',revision:'revision'};
function fixture(){
 const p=makeProject('Combined renderer',1920,1080,24);
 p.scenes[0].panels[0].duration=48;
 p.audioAssets=[{id:'a',name:'a.wav',source:'data:audio/wav;base64,AQID',duration:1,sampleRate:48000,channels:2,peaks:[]}];
 p.audioTracks=[{id:'t',name:'Audio',gain:1,mute:false,solo:false,clips:[{id:'c',assetId:'a',name:'a',start:0,offset:0,duration:24,gain:1}]}];
 return p;
}
const buffer={sampleRate:48000,length:48000,numberOfChannels:2,duration:1,getChannelData:(c:number)=>new Float32Array(48000).fill(c?-.25:.25)} as AudioBuffer;
const decoder={sampleRate:48000,async decodeAudioData(){return buffer;}};
const render=async(p:Project,index:number)=>({index,timestampUs:Math.round(index*1e6/p.fps),width:p.width,height:p.height,pixels:new Uint8ClampedArray(p.width*p.height*4)});
test('combined renderer shares snapshot and rejects stale audio identity',async()=>{
 const p=fixture(),s=createGuardedRendererSession(p,identity,decoder,{render});
 try{
  p.width=1280;p.audioTracks[0].mute=true;
  await assert.rejects(s.beginAudio({...identity,revision:'stale',totalFrames:96000}),/Stale/);
  assert.equal((await s.beginAudio({...identity,totalFrames:96000}))?.channels,2);
  assert.deepEqual(Array.from((await s.readAudio({...identity,startFrame:0})).samples.slice(0,4)),[.25,-.25,.25,-.25]);
  assert.equal((await s.frame({...identity,index:0})).width,1920);
  assert.equal((await s.readAudio({...identity,startFrame:48000})).samples.some(Boolean),false);
 }finally{s.close();}
 assert.equal(s.stats().audio.decoded?.retainedBytes,0);
});
test('combined renderer supports silent project and closes both transports on failure',async()=>{
 const p=fixture();p.audioTracks[0].mute=true;
 const s=createGuardedRendererSession(p,identity,decoder,{render});
 assert.equal(await s.beginAudio({...identity,totalFrames:96000}),null);
 await s.frame({...identity,index:0});
 await assert.rejects(s.frame({...identity,index:2}),/sequence/);
 assert.equal(s.stats().closed,true);assert.equal(s.stats().audio.closed,true);
});
test('combined renderer cancellation during decode rejects concurrent video and releases reservations',async()=>{
 let release!:()=>void;const gate=new Promise<void>(r=>{release=r});
 const s=createGuardedRendererSession(fixture(),identity,{...decoder,async decodeAudioData(){await gate;return buffer;}},{render});
 await s.beginAudio({...identity,totalFrames:96000});
 const pending=s.readAudio({...identity,startFrame:0});
 await assert.rejects(s.frame({...identity,index:0}),/Concurrent/);
 s.close();release();
 await assert.rejects(pending,{name:'AbortError'});
 assert.equal(s.stats().audio.decoded?.reservedBytes,0);
 assert.equal(s.stats().audio.decoded?.retainedBytes,0);
 assert.equal(s.stats().video.closed,true);
});

test('P4-D guarded renderer opens 60-minute silent and stereo snapshots',async()=>{
 for(const silent of [true,false]){
  const p=fixture();p.scenes[0].panels[0].duration=86400;
  if(silent){p.audioAssets=[];p.audioTracks=[];}
  const s=createGuardedRendererSession(p,identity,decoder,{render});
  try{
   const audio=await s.beginAudio({...identity,totalFrames:172800000});
   if(silent)assert.equal(audio,null);
   else{
    assert.equal(audio?.totalFrames,172800000);
    assert.deepEqual(Array.from((await s.readAudio({...identity,startFrame:0})).samples.slice(0,4)),[.25,-.25,.25,-.25]);
   }
   assert.equal((await s.frame({...identity,index:0})).width,1920);
  }finally{s.close();}
  assert.equal(s.stats().closed,true);
  assert.equal(s.stats().audio.decoded?.retainedBytes??0,0);
 }
});
test('P4-D guarded renderer rejects snapshots above 60 minutes',()=>{
 const p=fixture();p.scenes[0].panels[0].duration=86401;
 assert.throws(()=>createGuardedRendererSession(p,identity,decoder,{render}),/Ineligible renderer snapshot/);
});
