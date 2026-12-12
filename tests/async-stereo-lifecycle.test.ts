import test from 'node:test';
import assert from 'node:assert/strict';
import {createAsyncExtendedStereoChunkSource} from '../src/async-extended-stereo-audio.ts';
import {createExtendedStereoChunkSource} from '../src/deterministic-stereo-audio.ts';
const pcm=(value=0.25)=>({sampleRate:48000,length:2,numberOfChannels:2,getChannelData:(c:number)=>new Float32Array([c?-value:value,c?-value:value])});
const clip=(key:string,startSeconds=0,value=0.25)=>({startSeconds,trimStartSeconds:0,durationSeconds:2/48000,descriptor:{key,estimatedBytes:16,async decode(){return pcm(value);}}});
test('B3 lifecycle: repeated eviction and overlapping clips preserve ordered Float32 accumulation',async()=>{
 const clips=[clip('a',0,0.25),clip('b',0,0.5),clip('a',0,0.25),clip('a',1,0.25),clip('a',1,0.25)];
 const calls:string[]=[];
 const source=createAsyncExtendedStereoChunkSource(3,clips.map(c=>({...c,descriptor:{...c.descriptor,async decode(){calls.push(c.descriptor.key);return c.descriptor.decode();}}})),{budget:16})!;
 const reference=createExtendedStereoChunkSource(3,clips.map((c,i)=>({...c,source:pcm(i===1?0.5:0.25)})))!;
 try{
  for(const offset of [0,48000,96000]){
   assert.deepEqual((await source.readChunk(offset)).samples,reference.readChunk(offset).samples);
   assert.ok(source.stats().retainedBytes+source.stats().reservedBytes<=16);
  }
  assert.deepEqual(calls,['a','b','a']);
  assert.equal(source.stats().peakAccountedBytes,16);
 }finally{source.dispose();}
 assert.equal(source.stats().retainedBytes,0);
});
test('B3 lifecycle: cancellation between chunks releases retained sources',async()=>{
 const controller=new AbortController();
 const source=createAsyncExtendedStereoChunkSource(2,[clip('a')],{signal:controller.signal})!;
 await source.readChunk(0);
 assert.equal(source.stats().retainedBytes,16);
 controller.abort();
 await assert.rejects(source.readChunk(48000),{name:'AbortError'});
 assert.equal(source.stats().retainedBytes,0);
 assert.equal(source.stats().closed,true);
});
test('B3 lifecycle: cancellation during pending decode and concurrent read rejection',async()=>{
 const controller=new AbortController();
 let finish!:()=>void;
 const gate=new Promise<void>(resolve=>{finish=resolve;});
 const c=clip('a');
 const source=createAsyncExtendedStereoChunkSource(2,[{...c,descriptor:{...c.descriptor,async decode(){await gate;return pcm();}}}])!;
 const pending=source.readChunk(0,controller.signal);
 assert.equal(source.stats().reservedBytes,16);
 await assert.rejects(source.readChunk(48000),/Concurrent/);
 controller.abort();finish();
 await assert.rejects(pending,{name:'AbortError'});
 assert.equal(source.stats().reservedBytes,0);
 assert.equal(source.stats().retainedBytes,0);
 assert.equal(source.stats().closed,true);
});
test('B3 lifecycle: invalid decoded source closes session and fresh session recovers',async()=>{
 const c=clip('b');
 const source=createAsyncExtendedStereoChunkSource(2,[clip('a'),{...c,descriptor:{...c.descriptor,estimatedBytes:8}}],{budget:32})!;
 await assert.rejects(source.readChunk(0),/reservation/);
 assert.equal(source.stats().retainedBytes,0);
 assert.equal(source.stats().reservedBytes,0);
 await assert.rejects(source.readChunk(0),{name:'AbortError'});
 const fresh=createAsyncExtendedStereoChunkSource(2,[clip('a')])!;
 try{assert.deepEqual(Array.from((await fresh.readChunk(0)).samples.slice(0,4)),[0.25,-0.25,0.25,-0.25]);}finally{fresh.dispose();}
});
test('B3 lifecycle: 60 and 120 minute late audio and partial final chunk',async()=>{
 for(const seconds of [3600,7200-1/48000]){
  let calls=0;
  const start=Math.floor(seconds)-1;
  const c=clip('late',start);
  const source=createAsyncExtendedStereoChunkSource(seconds,[{...c,descriptor:{...c.descriptor,async decode(){calls++;return pcm();}}}])!;
  try{
   assert.equal((await source.readChunk(0)).samples.some(Boolean),false);
   assert.equal(calls,0);
   assert.equal((await source.readChunk(start*48000)).samples[0],0.25);
   const last=Math.floor((source.totalFrames-1)/48000)*48000;
   const tail=await source.readChunk(last);
   assert.equal(tail.frameCount,source.totalFrames-last);
   assert.equal(calls,1);
  }finally{source.dispose();}
 }
});
