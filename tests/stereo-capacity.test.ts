import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import * as renderer from '../src/stereo-capacity.ts';
const desktop = createRequire(import.meta.url)('../desktop/stereo-capacity.cjs') as typeof renderer;
test('renderer and desktop stereo capacity contracts agree',()=>{
 assert.deepEqual(renderer.capacity,desktop.capacity);
 assert.deepEqual(renderer.capacity,{SAMPLE_RATE:48000,CHANNELS:2,BYTES_PER_SAMPLE:4,BYTES_PER_FRAME:8,CHUNK_FRAMES:48000,LEGACY_SECONDS:600,PRIMARY_SECONDS:3600,STRETCH_SECONDS:7200,LEGACY_MAX_FRAMES:28800000,MAX_RAW_AUDIO_BYTES:3221225472,LEGACY_BUFFER_BYTES:134217728,LEGACY_RAW_DEFAULT_BYTES:536870912,LEGACY_RAW_MAX_BYTES:2147483648});
});
for(const [name,contract] of [['renderer',renderer],['desktop',desktop]] as const){
 test(name+' stereo planning boundaries without PCM allocation',()=>{
  for(const [seconds,frames,bytes] of [[600,28800000,230400000],[3600,172800000,1382400000],[7200,345600000,2764800000]]){
   assert.equal(contract.planStereoFrames(seconds),frames);
   assert.equal(contract.stereoBytes(frames),bytes);
   assert.equal(contract.stereoChunkFrames(frames,frames-48000),48000);
  }
  for(const seconds of [0,-1,NaN,Infinity,7200.00001,Number.MAX_SAFE_INTEGER,0.000001])assert.throws(()=>contract.planStereoFrames(seconds),RangeError);
  for(const frames of [0,-1,1.5,NaN,Infinity,345600001,Number.MAX_SAFE_INTEGER+1,Math.floor(3221225472/8)+1])assert.throws(()=>contract.stereoBytes(frames),RangeError);
  assert.throws(()=>contract.planStereoFrames(1,44100,2),RangeError);
  assert.throws(()=>contract.planStereoFrames(1,48000,1),RangeError);
  assert.throws(()=>contract.planStereoFrames(1,48000,3),RangeError);
  assert.equal(contract.stereoChunkFrames(48005,0),48000);
  assert.equal(contract.stereoChunkFrames(48005,48000),5);
  assert.equal(contract.stereoBytes(5),40);
  for(const offset of [-1,1,48005,96000,NaN,0.5])assert.throws(()=>contract.stereoChunkFrames(48005,offset),RangeError);
 });
}
