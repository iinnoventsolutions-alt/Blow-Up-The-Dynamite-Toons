import test from 'node:test';
import assert from 'node:assert/strict';
import {createAsyncExtendedStereoChunkSource} from '../src/async-extended-stereo-audio.ts';
import {createExtendedStereoChunkSource} from '../src/deterministic-stereo-audio.ts';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const require=createRequire(import.meta.url);
const {createExtendedStereoChunkTransport}=require('../desktop/isolated-stereo-chunk-transport.cjs');
const {stageExtendedStereoAudio}=require('../desktop/isolated-stereo-audio-staging.cjs');
test('async mixer matches synchronous PCM with lazy acquisition and eviction',async()=>{
 const source={sampleRate:24000,length:4,numberOfChannels:2,getChannelData:(c:number)=>new Float32Array(c?[0.25,-0.5,0.125,0.75]:[0.5,0.25,-0.25,0.125])};
 const clips=[{startSeconds:1-2/48000,trimStartSeconds:1/48000,durationSeconds:6/48000,gain:0.7},{startSeconds:1,trimStartSeconds:0,durationSeconds:8/48000,gain:0.3}];
 let decodes=0;
 const asyncSource=createAsyncExtendedStereoChunkSource(2,clips.map((clip,i)=>({...clip,descriptor:{key:String(i),estimatedBytes:32,async decode(){decodes++;return source;}}})),{budget:32})!;
 const syncSource=createExtendedStereoChunkSource(2,clips.map(clip=>({...clip,source})))!;
 try{
  assert.equal(decodes,0);
  for(const offset of [0,48000])assert.deepEqual((await asyncSource.readChunk(offset)).samples,syncSource.readChunk(offset).samples);
  assert.equal(decodes,2);
  assert.equal(asyncSource.stats().peakAccountedBytes,32);
 }finally{asyncSource.dispose();}
 assert.equal(asyncSource.stats().retainedBytes,0);
});
test('async mixer feeds B2 transport and staging',async()=>{
 const source=createAsyncExtendedStereoChunkSource(2/48000,[{startSeconds:0,trimStartSeconds:0,durationSeconds:2/48000,descriptor:{key:'a',estimatedBytes:16,async decode(){return {sampleRate:48000,length:2,numberOfChannels:2,getChannelData:(c:number)=>new Float32Array(c?[-0.25,-0.5]:[0.25,0.5])};}}}])!;
 const inner=createExtendedStereoChunkTransport(async(kind:string,data:{startFrame:number},signal?:AbortSignal)=>kind==='stereo-begin'?{sampleRate:48000,channels:2,totalFrames:source.totalFrames}:source.readChunk(data.startFrame,signal));
 const transport={begin:inner.begin,read:inner.read,close(){inner.close();source.dispose();}};
 const artifact=await stageExtendedStereoAudio({transport,totalFrames:source.totalFrames});
 try{const bytes=await readFile(artifact.audioFile);assert.equal(bytes.length,16);assert.deepEqual([0,4,8,12].map(i=>bytes.readFloatLE(i)),[0.25,-0.25,0.5,-0.5]);}finally{await artifact.dispose();}
 assert.equal(source.stats().retainedBytes,0);
});
