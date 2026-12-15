import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import * as renderer from '../src/extended-export-capacity.ts';
const require=createRequire(import.meta.url);
const desktop=require('../desktop/extended-export-capacity.cjs') as typeof renderer;
const {planExtendedExportDisk}=require('../desktop/extended-export-disk-capacity.cjs');
const base={width:1920,height:1080,fps:60,frameCount:432000,hasAudio:true};
test('D3-A capacity contract parity and approved constants',()=>{
 assert.deepEqual(renderer.exportCapacity,desktop.exportCapacity);
 assert.deepEqual(renderer.exportCapacity,{MAX_SECONDS:7200,MAX_VIDEO_FRAMES:432000,MAX_ENCODED_BYTES:12884901888,MAX_RAW_AUDIO_BYTES:3221225472,RESERVE_BYTES:1073741824,HEADROOM_PERCENT:30,MAX_EDGE:1920,MAX_FRAME_BYTES:67108864,MAX_ENCODE_ELAPSED_MS:14400000,ENCODE_IDLE_MS:120000});
 for(const fps of [12,24,25,30,48,50,60])for(const seconds of [600,3600,7200])for(const hasAudio of [true,false]){
  const input={...base,fps,frameCount:fps*seconds,hasAudio};
  assert.deepEqual(renderer.planExtendedExport(input),desktop.planExtendedExport(input));
 }
});
for(const [name,c] of [['renderer',renderer],['desktop',desktop]] as const){
 test(name+' duration, frame and dimension boundaries',()=>{
  assert.equal(c.planExtendedExport(base).seconds,7200);
  assert.equal(c.planExtendedExport({...base,frameCount:1}).seconds,1/60);
  for(const input of [{frameCount:432001},{frameCount:0},{frameCount:1.5},{fps:59},{fps:0},{fps:Infinity},{fps:241},{width:1922},{width:1919},{height:0},{height:NaN},{hasAudio:undefined}]){
   assert.throws(()=>c.planExtendedExport({...base,...input} as typeof base),RangeError);
  }
 });
 test(name+' bitrate tiers, stereo bytes and disk planning',()=>{
  for(const [width,height,bitrate] of [[854,480,2500000],[1280,720,5000000],[1920,1080,10000000],[1080,1920,10000000]]){
   for(const seconds of [600,3600,7200]){
    const p=c.planExtendedExport({...base,width,height,frameCount:seconds*60});
    assert.equal(p.videoBitrate,bitrate);
    assert.equal(p.audioBitrate,320000);
    assert.equal(p.rawAudioBytes,seconds*48000*8);
    assert.equal(p.encodedBytes,Math.ceil((bitrate+320000)*seconds*1.3/8));
    assert.equal(p.requiredBytes,planExtendedExportDisk({totalFrames:p.audioFrames,encodedBytes:p.encodedBytes}).requiredBytes);
   }
  }
  const silent=c.planExtendedExport({...base,hasAudio:false});
  assert.equal(silent.rawAudioBytes,0);
  assert.equal(silent.audioBitrate,0);
  assert.equal(silent.encodedBytes,11700000000);
  assert.equal(silent.requiredBytes,silent.encodedBytes+1073741824);
 });
 test(name+' encoded output hard boundary without allocation',()=>{
  for(const n of [1,536870912,12884901888])assert.equal(c.validateExtendedEncodedBytes(n),n);
  for(const n of [0,-1,1.5,NaN,Infinity,12884901889,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>c.validateExtendedEncodedBytes(n),RangeError);
 });
}
