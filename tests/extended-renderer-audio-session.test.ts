import test from 'node:test';
import assert from 'node:assert/strict';
import {makeProject} from '../src/model.ts';
import {createExtendedRendererAudioSession} from '../src/extended-renderer-audio-session.ts';
function fixture(seconds=2){
 const p=makeProject('Extended renderer',1920,1080,24);
 p.scenes[0].panels[0].duration=seconds*24;
 p.audioAssets=[{id:'a',name:'a.wav',source:'data:audio/wav;base64,AQID',duration:1,sampleRate:48000,channels:2,peaks:[]}];
 p.audioTracks=[{id:'t',name:'Audio',gain:1,mute:false,solo:false,clips:[{id:'c',assetId:'a',name:'a',start:0,offset:0,duration:24,gain:1}]}];
 return p;
}
const buffer={sampleRate:48000,length:48000,numberOfChannels:2,duration:1,getChannelData:(c:number)=>new Float32Array(48000).fill(c?-.25:.25)} as AudioBuffer;
const decoder={sampleRate:48000,async decodeAudioData(){return buffer;}};
test('D3-B1 sequential renderer session, lazy stereo decode and snapshot',async()=>{
 const p=fixture();let calls=0;
 const s=createExtendedRendererAudioSession(p,{...decoder,async decodeAudioData(){calls++;return buffer;}});
 try{
  await assert.rejects(s.read(0),/Invalid/);
  assert.throws(()=>s.begin(1),RangeError);
  assert.deepEqual(s.begin(96000),{sampleRate:48000,channels:2,totalFrames:96000});
  assert.throws(()=>s.begin(96000),RangeError);
  assert.equal(calls,0);p.audioAssets[0].source='invalid';p.audioTracks[0].mute=true;
  await assert.rejects(s.read(48000),/Invalid/);
  assert.deepEqual(Array.from((await s.read(0)).samples.slice(0,4)),[.25,-.25,.25,-.25]);
  assert.equal(calls,1);
  assert.equal((await s.read(48000)).samples.some(Boolean),false);
  await assert.rejects(s.read(96000),/Invalid/);
 }finally{s.close();s.close();}
 assert.equal(s.stats().decoded?.retainedBytes,0);
});
test('D3-B1 extended duration metadata and silent sessions',async()=>{
 for(const seconds of [3600,7200]){
  const p=fixture(seconds);
  const s=createExtendedRendererAudioSession(p,decoder);
  try{assert.equal(s.begin(seconds*48000)?.totalFrames,seconds*48000);}finally{s.close();}
  p.audioTracks[0].mute=true;
  const silent=createExtendedRendererAudioSession(p,decoder);
  try{assert.equal(silent.begin(seconds*48000),null);await assert.rejects(silent.read(0),/Invalid/);}finally{silent.close();}
 }
 assert.throws(()=>createExtendedRendererAudioSession(fixture(7201),decoder),RangeError);
});
test('D3-B1 external abort releases retained decoder entries',async()=>{
 const controller=new AbortController();
 const s=createExtendedRendererAudioSession(fixture(),decoder,{signal:controller.signal});
 s.begin(96000);await s.read(0);
 assert.equal(s.stats().decoded?.retainedBytes,384000);
 controller.abort();
 assert.equal(s.stats().closed,true);
 assert.equal(s.stats().decoded?.retainedBytes,0);
 await assert.rejects(s.read(48000),{name:'AbortError'});
});
test('D3-B1 cancellation during decode, concurrent read and recovery',async()=>{
 let release!:()=>void;
 const gate=new Promise<void>(r=>{release=r;});
 const s=createExtendedRendererAudioSession(fixture(),{...decoder,async decodeAudioData(){await gate;return buffer;}});
 s.begin(96000);
 const pending=s.read(0);
 await assert.rejects(s.read(0),/Invalid/);
 s.close();release();
 await assert.rejects(pending,{name:'AbortError'});
 assert.equal(s.stats().decoded?.reservedBytes,0);
 assert.equal(s.stats().decoded?.retainedBytes,0);
 const fresh=createExtendedRendererAudioSession(fixture(),decoder);
 try{fresh.begin(96000);assert.equal((await fresh.read(0)).samples[0],.25);}finally{fresh.close();}
});
test('D3-B1 partial tail and decode failure cleanup',async()=>{
 const p=fixture();p.scenes[0].panels[0].duration=25;
 const s=createExtendedRendererAudioSession(p,decoder);
 try{s.begin(50000);await s.read(0);assert.equal((await s.read(48000)).frameCount,2000);}finally{s.close();}
 const bad=createExtendedRendererAudioSession(fixture(),{...decoder,async decodeAudioData(){throw Error('decode failed');}});
 bad.begin(96000);await assert.rejects(bad.read(0),/decode failed/);
 assert.equal(bad.stats().closed,true);assert.equal(bad.stats().decoded?.reservedBytes,0);
});
