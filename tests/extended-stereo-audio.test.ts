import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,stat} from 'node:fs/promises';
import {createExtendedStereoChunkSource,createStereoChunkSource,type StereoClip} from '../src/deterministic-stereo-audio.ts';
const require=createRequire(import.meta.url);
const {createExtendedStereoChunkTransport,createStereoChunkTransport}=require('../desktop/isolated-stereo-chunk-transport.cjs');
const {stageExtendedStereoAudio,stageStereoAudio}=require('../desktop/isolated-stereo-audio-staging.cjs');
const left=new Float32Array([0.25,0.5]),right=new Float32Array([-0.25,-0.5]);
const clip=(startSeconds:number):StereoClip=>({source:{sampleRate:48000,length:2,numberOfChannels:2,getChannelData:(channel:number)=>channel===0?left:right},startSeconds,trimStartSeconds:0,durationSeconds:2/48000});
function transportFor(source:NonNullable<ReturnType<typeof createExtendedStereoChunkSource>>){
 return createExtendedStereoChunkTransport(async(kind:string,data:{totalFrames?:number;startFrame?:number},signal?:AbortSignal)=>{
  if(kind==='stereo-begin')return {sampleRate:48000,channels:2,totalFrames:source.totalFrames};
  return source.readChunk(data.startFrame!,signal);
 });
}
for(const seconds of [3600,7200]){
 test('B2 extended mixer '+seconds+' seconds, late stereo and bounded chunks',()=>{
  const source=createExtendedStereoChunkSource(seconds,[clip(seconds-1)])!;
  assert.equal(source.totalFrames,seconds*48000);
  const first=source.readChunk(0),last=source.readChunk(source.totalFrames-48000);
  assert.equal(first.samples.byteLength,384000);
  assert.ok(first.samples.every(v=>v===0));
  assert.deepEqual(Array.from(last.samples.slice(0,4)),[0.25,-0.25,0.5,-0.5]);
  assert.ok(last.samples.subarray(4).every(v=>v===0));
  assert.throws(()=>source.readChunk(source.totalFrames),RangeError);
 });
}
test('B2 sequential transport, partial tail and actual disk bytes',async()=>{
 const source=createExtendedStereoChunkSource(1+2/48000,[clip(1)])!;
 const transport=transportFor(source);
 const artifact=await stageExtendedStereoAudio({transport,totalFrames:source.totalFrames});
 assert.ok(artifact);
 try{
  const bytes=await readFile(artifact.audioFile);
  assert.equal(bytes.length,48002*8);
  assert.equal(bytes.readFloatLE(48000*8),0.25);
  assert.equal(bytes.readFloatLE(48000*8+4),-0.25);
  assert.equal(bytes.readFloatLE(48000*8+8),0.5);
  assert.equal(bytes.readFloatLE(48000*8+12),-0.5);
 }finally{await artifact.dispose();}
 await assert.rejects(stat(artifact.audioFile),{code:'ENOENT'});
});
test('B2 extended transport accepts long metadata, rejects out-of-order reads',async()=>{
 const source=createExtendedStereoChunkSource(7200,[clip(7199)])!;
 const transport=transportFor(source);
 try{
  assert.equal((await transport.begin(source.totalFrames)).totalFrames,345600000);
  await assert.rejects(transport.read(48000),RangeError);
  assert.equal((await transport.read(0)).samples.length,96000);
 }finally{transport.close();}
});
test('B2 extended staging budgets and cancellation after first chunk',async()=>{
 for(const seconds of [3600,7200]){
  const source=createExtendedStereoChunkSource(seconds,[clip(seconds-1)])!;
  const totalFrames=source.totalFrames;
  await assert.rejects(stageExtendedStereoAudio({transport:transportFor(source),totalFrames,maxRawBytes:totalFrames*8-1}),RangeError);
  await assert.rejects(stageExtendedStereoAudio({transport:transportFor(source),totalFrames,maxRawBytes:3*1024**3+1}),RangeError);
  const controller=new AbortController();
  const underlying=transportFor(source);
  let reads=0,closed=false;
  const transport={begin:underlying.begin,async read(offset:number,signal:AbortSignal){
   reads++;
   if(reads===2)controller.abort();
   return underlying.read(offset,signal);
  },close(){closed=true;underlying.close();}};
  await assert.rejects(stageExtendedStereoAudio({transport,totalFrames,signal:controller.signal}),{name:'AbortError'});
  assert.equal(reads,2);
  assert.equal(closed,true);
 }
 const source=createExtendedStereoChunkSource(2/48000,[clip(0)])!;
 const recovered=await stageExtendedStereoAudio({transport:transportFor(source),totalFrames:source.totalFrames});
 try{assert.equal((await stat(recovered.audioFile)).size,16);}finally{await recovered.dispose();}
});
test('B2 legacy routes still reject extended durations',async()=>{
 assert.throws(()=>createStereoChunkSource(601,[clip(0)]),RangeError);
 assert.throws(()=>createExtendedStereoChunkSource(7201,[clip(0)]),RangeError);
 const source=createExtendedStereoChunkSource(601,[clip(0)])!;
 const legacy=createStereoChunkTransport(async()=>null);
 await assert.rejects(legacy.begin(source.totalFrames),RangeError);
 legacy.close();
 await assert.rejects(stageStereoAudio({transport:transportFor(source),totalFrames:source.totalFrames}),RangeError);
});
