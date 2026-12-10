import test from 'node:test';
import assert from 'node:assert/strict';
import {describeIsolatedBrowserAudio} from '../src/isolated-browser-stereo-decoder.ts';
const asset={id:'a',name:'fixture.wav',source:'data:audio/wav;base64,AQID',duration:2/48000,sampleRate:48000,channels:2,peaks:[]};
const buffer={sampleRate:48000,length:2,numberOfChannels:2,duration:2/48000,getChannelData:()=>new Float32Array(2)} as AudioBuffer;
test('isolated decoder is lazy, snapshots metadata and passes exact encoded bytes',async()=>{
 let calls=0;
 const a={...asset};
 const descriptor=describeIsolatedBrowserAudio(a,{sampleRate:48000,async decodeAudioData(bytes){calls++;assert.deepEqual(Array.from(new Uint8Array(bytes)),[1,2,3]);return buffer;}});
 assert.equal(calls,0);
 assert.equal(descriptor.estimatedBytes,24);
 a.source='invalid';
 assert.equal(await descriptor.decode(),buffer);
 assert.equal(calls,1);
});
test('isolated decoder rejects unsupported metadata and oversized reservation before decoding',()=>{
 const decoder={sampleRate:48000,async decodeAudioData(){throw Error('unexpected decode');}};
 for(const a of [{...asset,channels:6},{...asset,duration:1801},{...asset,duration:1800},{...asset,source:'invalid'}])assert.throws(()=>describeIsolatedBrowserAudio(a,decoder));
});
test('isolated decoder rejects channel, rate and size mismatch',async()=>{
 for(const b of [{...buffer,numberOfChannels:1},{...buffer,sampleRate:44100},{...buffer,length:4}]){
  const d=describeIsolatedBrowserAudio(asset,{sampleRate:48000,async decodeAudioData(){return b as AudioBuffer;}});
  await assert.rejects(d.decode(),/reservation/);
 }
});
test('isolated decoder checks cancellation before and after native decode',async()=>{
 const controller=new AbortController();let calls=0;
 const d=describeIsolatedBrowserAudio(asset,{sampleRate:48000,async decodeAudioData(){calls++;controller.abort();return buffer;}});
 await assert.rejects(d.decode(controller.signal),{name:'AbortError'});
 await assert.rejects(d.decode(controller.signal),{name:'AbortError'});
 assert.equal(calls,1);
});
