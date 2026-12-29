/** Internal acceptance adapter only. Never uses the playback decoded cache. */
import type {AudioAsset,Project} from './model.ts';
import {createAsyncProjectStereoChunkSource} from './async-extended-stereo-audio.ts';
import {DECODED_SOURCE_BUDGET} from './decoded-source-manager.ts';
type Decoder=Pick<BaseAudioContext,'sampleRate'|'decodeAudioData'>;
import {embeddedAudioPayload,MAX_AUDIO_INPUT_BYTES as MAX_INPUT} from './project-format.js';
export function describeIsolatedBrowserAudio(asset:AudioAsset,decoder:Decoder){
 const {id,source,duration,channels}=asset;
 const rate=decoder.sampleRate;
 if(!id||!Number.isFinite(duration)||duration<=0||duration>1800||![1,2].includes(channels)||!Number.isFinite(rate)||rate<=0)throw new RangeError('Invalid isolated audio metadata');
 // Allow one output frame of resampling rounding. Metadata is not a trusted allocation bound.
 const estimatedBytes=(Math.ceil(duration*rate)+1)*channels*4;
 if(!Number.isSafeInteger(estimatedBytes)||estimatedBytes>DECODED_SOURCE_BUDGET)throw new RangeError('Decoded source exceeds budget');
 const encoded=embeddedAudioPayload(source);
 return {key:id,estimatedBytes,async decode(signal?:AbortSignal){
  signal?.throwIfAborted();
  const raw=atob(encoded);
  if(raw.length>MAX_INPUT)throw new RangeError('Audio input exceeds limit');
  const bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  const buffer=await decoder.decodeAudioData(bytes.buffer);
  signal?.throwIfAborted();
  if(buffer.sampleRate!==rate||buffer.numberOfChannels!==channels||!Number.isSafeInteger(buffer.length)||buffer.length<1||!Number.isFinite(buffer.duration)||buffer.duration<=0||buffer.duration>1800||Math.abs(buffer.duration-duration)>2/rate||buffer.length*channels*4>estimatedBytes)throw new RangeError('Decoded audio differs from reservation');
  return buffer;
 }};
}
export function createIsolatedBrowserStereoSource(project:Project,decoder:Decoder,options:{budget?:number;signal?:AbortSignal}={}){
 return createAsyncProjectStereoChunkSource(project,id=>{
  const asset=project.audioAssets.find(a=>a.id===id);
  if(!asset)throw new Error('Missing audio asset');
  return describeIsolatedBrowserAudio(asset,decoder);
 },options);
}
