import test from 'node:test';
import assert from 'node:assert/strict';
import {retainImageSources,decodedImages,resetImageCache} from '../src/image-cache.ts';
import {audioBuffers,resetAudioCache,releaseUnusedAudio} from '../src/audio-engine.ts';
import {makeProject,makePanel,type AudioAsset} from '../src/model.ts';
import {makeAudioTrack,makeAudioClip} from '../src/audio-model.ts';
import {deflateSync} from 'node:zlib';
// Distinct valid PNG headers with one IDAT and IEND; the mock does not decode pixels.
function imageSource(value:number){
 const u32=(n:number)=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
 const chunk=(type:string,data:Buffer)=>{const body=Buffer.concat([Buffer.from(type),data]);let crc=0xffffffff;for(const byte of body){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return Buffer.concat([u32(data.length),body,u32((crc^0xffffffff)>>>0)]);};
 const header=Buffer.from([0,0,0,1,0,0,0,1,8,2,0,0,0]);
 return 'data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.from([0,value,0,0]))),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}
test('IM06/07: image queue has two active jobs, deduplicates and drops stale results',async()=>{
 const original=globalThis.Image;
 const pending:(()=>void)[]=[];let calls=0;
 class MockImage{src='';naturalWidth=1;naturalHeight=1;decode(){calls++;return new Promise<void>(resolve=>pending.push(resolve));}}
 globalThis.Image=MockImage as unknown as typeof Image;
 const a=imageSource(1),b=imageSource(2),c=imageSource(3);
 const first=retainImageSources([a,b,c]),duplicate=retainImageSources([a]);
 try{
  assert.equal(calls,2);
  pending.shift()!();await duplicate.ready;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,3);
  pending.shift()!();pending.shift()!();
  await first.ready;
  assert.equal(decodedImages.has(a),true);
  first.release();duplicate.release();resetImageCache();
  assert.equal(decodedImages.has(a),false);
  const stale=retainImageSources([a]);stale.release();resetImageCache();
  pending.shift()!();await assert.rejects(stale.ready,/cancelled/);
  assert.equal(decodedImages.has(a),false);
 }finally{first.release();duplicate.release();resetImageCache();globalThis.Image=original;}
});
test('AU03–07: actual metadata, deduplicated admission, source replacement and stale completion',async()=>{
 const original=globalThis.AudioContext;let calls=0,mode='good',finish:(()=>void)|undefined;
 const buffer=(channels=1)=>({length:48000,numberOfChannels:channels,duration:1,sampleRate:48000}) as AudioBuffer;
 class MockContext{sampleRate=48000;async decodeAudioData(){calls++;if(mode==='wait')await new Promise<void>(resolve=>finish=resolve);return buffer(mode==='bad'?2:1);}}
 globalThis.AudioContext=MockContext as unknown as typeof AudioContext;
 const p=makeProject(),asset:AudioAsset={id:'sr1-audio',name:'audio.wav',source:'data:audio/wav;base64,AA==',duration:1,sampleRate:44100,channels:1,peaks:[0]};
 p.audioAssets.push(asset);const track=makeAudioTrack('Audio');track.clips.push(makeAudioClip(asset,p.fps,0));p.audioTracks.push(track);
 releaseUnusedAudio(p.audioAssets);
 try{
  const [one,two]=await Promise.all([audioBuffers(p),audioBuffers(p)]);
  assert.equal(calls,1);assert.equal(one.get(asset.id),two.get(asset.id));one.release();two.release();
  const changed=structuredClone(p);changed.audioAssets[0].source='data:audio/wav;base64,AQ==';
  releaseUnusedAudio(changed.audioAssets);mode='bad';
  await assert.rejects(audioBuffers(changed),/metadata/);
  mode='good';const recovered=await audioBuffers(changed);assert.equal(calls,3);recovered.release();
  const stale=structuredClone(changed);stale.audioAssets[0].source='data:audio/wav;base64,Ag==';
  releaseUnusedAudio(stale.audioAssets);mode='wait';
  const request=audioBuffers(stale);
  await new Promise(resolve=>setImmediate(resolve));assert.ok(finish);
  resetAudioCache();finish!();
  await assert.rejects(request,/Project changed/);
 }finally{resetAudioCache();globalThis.AudioContext=original;}
});
