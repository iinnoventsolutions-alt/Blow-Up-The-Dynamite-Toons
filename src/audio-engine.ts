import { uid,type AudioAsset,type Project } from './model.ts';
import { audioWindows } from './audio-model.ts';
import {embeddedAudioPayload,MAX_AUDIO_INPUT_BYTES} from './project-format.js';
let context:AudioContext|undefined;
export const audioContext=()=>context ||= new AudioContext();
const BUDGET=512*1024*1024;
type Entry={id:string;source:string;buffer:AudioBuffer;bytes:number;pins:number;stale:boolean};
const decoded=new Set<Entry>();
let reserved=0,generation=0;
let activeSources:Map<string,string>|undefined;
let serial=Promise.resolve();
function exclusive<T>(fn:()=>Promise<T>):Promise<T>{
 const result=serial.then(fn);serial=result.then(()=>{},()=>{});return result;
}
const retained=()=>[...decoded].reduce((sum,e)=>sum+e.bytes,0);
function evict(required:number){
 for(const e of decoded){
  if(e.pins===0&&(e.stale||retained()+reserved+required>BUDGET))decoded.delete(e);
 }
 if(retained()+reserved+required>BUDGET)throw new Error('Decoded audio exceeds the 512 MB decoded-audio budget.');
}
function release(e:Entry){e.pins--;if(e.pins===0&&e.stale)decoded.delete(e);}
function audioBytes(source:string){
 const raw=atob(embeddedAudioPayload(source)),bytes=new Uint8Array(raw.length);
 for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
 return bytes.buffer;
}
function actualBytes(buffer:AudioBuffer,minDuration:number,rate:number){
 const {length,numberOfChannels,duration,sampleRate}=buffer,bytes=length*numberOfChannels*4;
 if(!Number.isSafeInteger(length)||length<1||!Number.isInteger(numberOfChannels)||numberOfChannels<1||numberOfChannels>8||
    !Number.isFinite(duration)||duration<minDuration||duration>1800||sampleRate!==rate||rate<8000||rate>192000||
    !Number.isSafeInteger(bytes)||bytes>BUDGET||Math.abs(length/rate-duration)>1/rate)throw new Error('Decoded audio exceeds this build’s duration, channel or memory limit.');
 return bytes;
}
function estimate(asset:AudioAsset,rate:number){
 if(!Number.isFinite(asset.duration)||asset.duration<1/60||asset.duration>1800||
    !Number.isInteger(asset.channels)||asset.channels<1||asset.channels>8||
    !Number.isInteger(asset.sampleRate)||asset.sampleRate<8000||asset.sampleRate>192000)
  throw new Error('Invalid audio metadata.');
 const bytes=Math.ceil(asset.duration*rate)*asset.channels*4;
 if(!Number.isSafeInteger(bytes)||bytes>BUDGET)throw new Error('This project exceeds the 512 MB decoded-audio budget.');
 return bytes;
}
function acquire(asset:AudioAsset):Promise<Entry>{
 const started=generation;
 return exclusive(async()=>{
  if(started!==generation)throw new Error('Project changed during audio preparation.');
  const ctx=audioContext(),expected=estimate(asset,ctx.sampleRate);
  embeddedAudioPayload(asset.source);
  const cached=[...decoded].find(e=>!e.stale&&e.id===asset.id&&e.source===asset.source);
  if(cached){validateMetadata(cached.buffer,asset,ctx.sampleRate);cached.pins++;return cached;}
  evict(expected);reserved=expected;
  try{
   const buffer=await ctx.decodeAudioData(audioBytes(asset.source));
   const bytes=actualBytes(buffer,1/60,ctx.sampleRate);
   validateMetadata(buffer,asset,ctx.sampleRate);
   if(started!==generation)throw new Error('Project changed during audio preparation.');
   reserved=0;evict(bytes);
   const entry:Entry={id:asset.id,source:asset.source,buffer,bytes,pins:1,stale:false};
   decoded.add(entry);return entry;
  }finally{reserved=0;}
 });
}
function validateMetadata(buffer:AudioBuffer,asset:AudioAsset,rate:number){
 actualBytes(buffer,1/60,rate);
 // Resampling may change the sample rate and round the duration by a sample.
 const tolerance=1/rate+1/asset.sampleRate;
 if(buffer.numberOfChannels!==asset.channels||Math.abs(buffer.duration-asset.duration)>tolerance)
  throw new Error('Decoded audio differs from saved media metadata.');
}
export async function importAudio(file:File,fps=24):Promise<AudioAsset>{
 if(file.size>MAX_AUDIO_INPUT_BYTES)throw new Error('Audio imports support up to 25 MB per file.');
 const bytes=await file.arrayBuffer();
 if(bytes.byteLength>MAX_AUDIO_INPUT_BYTES)throw new Error('Audio imports support up to 25 MB per file.');
 const mime:Record<string,string>={wav:'wav',mp3:'mpeg',m4a:'mp4',aac:'aac',ogg:'ogg',flac:'flac',webm:'webm'};
 const type=mime[file.name.split('.').at(-1)!.toLowerCase()];
 if(!type)throw new Error('Use WAV, MP3, M4A/AAC, OGG, FLAC or WebM audio.');
 // Construct persisted bytes from the same file read used by the decoder.
 let binary='';const data=new Uint8Array(bytes);
 for(let i=0;i<data.length;i+=8192)binary+=String.fromCharCode(...data.subarray(i,i+8192));
 const source='data:audio/'+type+';base64,'+btoa(binary);
 return exclusive(async()=>{
  const ctx=audioContext();
  for(const e of decoded)if(!e.pins)decoded.delete(e);
  evict(0);
  // No trusted duration exists before decoding an imported file. Reserve the
  // remaining managed budget and never retain an unchecked imported buffer.
  reserved=BUDGET-retained();
  try{
   const buffer=await ctx.decodeAudioData(bytes);
   const size=actualBytes(buffer,1/fps,ctx.sampleRate);
   if(size>reserved)throw new Error('Decoded audio exceeds the remaining 512 MB budget.');
   reserved=0;evict(size);
   const peaks:number[]=[],channels=Array.from({length:buffer.numberOfChannels},(_,i)=>buffer.getChannelData(i));
   for(let bin=0;bin<1024;bin++){
    const a=Math.floor(bin*buffer.length/1024),b=Math.max(a+1,Math.floor((bin+1)*buffer.length/1024));let peak=0;
    for(const ch of channels)for(let i=a;i<b;i+=Math.max(1,Math.floor((b-a)/128)))peak=Math.max(peak,Math.abs(ch[Math.min(i,ch.length-1)]));
    peaks.push(Math.min(1,Math.round(peak*10000)/10000));
   }
   return {id:uid(),name:file.name.slice(0,200),source,duration:buffer.duration,sampleRate:buffer.sampleRate,channels:buffer.numberOfChannels,peaks};
  }finally{reserved=0;}
 });
}
export function releaseUnusedAudio(assets:AudioAsset[]){
 const sources=new Map(assets.map(a=>[a.id,a.source]));
 if(activeSources&&[...activeSources].some(([id,source])=>sources.get(id)!==source))generation++;
 activeSources=sources;
 for(const e of decoded)if(sources.get(e.id)!==e.source){e.stale=true;if(!e.pins)decoded.delete(e);}
}
export function resetAudioCache(){
 generation++;activeSources=undefined;
 for(const e of decoded){e.stale=true;if(!e.pins)decoded.delete(e);}
}
export type AudioBufferLease=Map<string,AudioBuffer>&{release:()=>void};
export async function audioBuffers(p:Project):Promise<AudioBufferLease>{
 const started=generation,ids=new Set(p.audioTracks.flatMap(t=>t.clips.map(c=>c.assetId))),assets=p.audioAssets.filter(a=>ids.has(a.id));
 if(assets.reduce((n,a)=>n+estimate(a,audioContext().sampleRate),0)>BUDGET)throw new Error('This project exceeds the 512 MB decoded-audio budget. Use shorter or fewer audio files.');
 const entries:Entry[]=[],buffers=new Map<string,AudioBuffer>();
 let released=false;
 const drop=()=>{if(released)return;released=true;for(const e of entries)release(e);buffers.clear();};
 try{
  for(const asset of assets){if(started!==generation)throw new Error('Project changed during audio preparation.');const e=await acquire(asset);entries.push(e);buffers.set(asset.id,e.buffer);}
  if(started!==generation)throw new Error('Project changed during audio preparation.');
  return Object.assign(buffers,{release:drop});
 }catch(error){drop();throw error;}
}
export type AudioSchedule=(()=>void)&{update:(p:Project)=>void};
export function scheduleAudio(p:Project,ctx:BaseAudioContext,destination:AudioNode,frame:number,anchor:number,buffers:Map<string,AudioBuffer>,includeMuted=false):AudioSchedule{const sources:AudioBufferSourceNode[]=[],gains:GainNode[]=[],routes:{trackId:string;clipId:string;gain:GainNode}[]=[];for(const w of audioWindows(p,frame,includeMuted)){const buffer=buffers.get(w.clip.assetId);if(!buffer)throw new Error('Audio media is not ready.');const duration=Math.min(w.duration,buffer.duration-w.offset);if(duration<=0)continue;const source=ctx.createBufferSource(),gain=ctx.createGain();source.buffer=buffer;gain.gain.value=w.gain;source.connect(gain);gain.connect(destination);source.start(anchor+w.delay,w.offset,duration);sources.push(source);gains.push(gain);routes.push({trackId:w.track.id,clipId:w.clip.id,gain});}return Object.assign(()=>{sources.forEach(s=>{try{s.stop();}catch{}s.disconnect();});gains.forEach(g=>g.disconnect());},{update(project:Project){const solo=project.audioTracks.some(t=>t.solo);for(const r of routes){const track=project.audioTracks.find(t=>t.id===r.trackId),clip=track?.clips.find(c=>c.id===r.clipId),value=!track||!clip||track.mute||solo&&!track.solo?0:track.gain*clip.gain;r.gain.gain.cancelScheduledValues(ctx.currentTime);r.gain.gain.setTargetAtTime(value,ctx.currentTime,.008);}}});}
