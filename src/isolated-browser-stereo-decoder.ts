/** Internal acceptance adapter only. Never uses the playback decoded cache. */
import type {AudioAsset,Project} from './model.ts';
import {createAsyncProjectStereoChunkSource} from './async-extended-stereo-audio.ts';
import {DECODED_SOURCE_BUDGET} from './decoded-source-manager.ts';
type Decoder=Pick<BaseAudioContext,'sampleRate'|'decodeAudioData'>;
const MAX_INPUT=25*1024*1024;
export function describeIsolatedBrowserAudio(asset:AudioAsset,decoder:Decoder){
 const {id,source,duration,channels}=asset;
 const rate=decoder.sampleRate;
 if(!id||!Number.isFinite(duration)||duration<=0||duration>1800||![1,2].includes(channels)||!Number.isFinite(rate)||rate<=0)throw new RangeError('Invalid isolated audio metadata');
 // Allow one output frame of resampling rounding. Metadata is not a trusted allocation bound.
 const estimatedBytes=(Math.ceil(duration*rate)+1)*channels*4;
 if(!Number.isSafeInteger(estimatedBytes)||estimatedBytes>DECODED_SOURCE_BUDGET)throw new RangeError('Decoded source exceeds budget');
 const comma=source.indexOf(',');
 if(comma<0||!/^data:audio\/[a-z0-9.+-]+;base64$/i.test(source.slice(0,comma)))throw new TypeError('Invalid audio data URI');
 const encoded=source.slice(comma+1);
 if(encoded.length>4*Math.ceil(MAX_INPUT/3))throw new RangeError('Audio input exceeds limit');
 return {key:id,estimatedBytes,async decode(signal?:AbortSignal){
  signal?.throwIfAborted();
  const raw=atob(encoded);
  if(raw.length>MAX_INPUT)throw new RangeError('Audio input exceeds limit');
  const bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  const buffer=await decoder.decodeAudioData(bytes.buffer);
  signal?.throwIfAborted();
  if(buffer.sampleRate!==rate||buffer.numberOfChannels!==channels||buffer.duration>1800||buffer.length*channels*4>estimatedBytes)throw new RangeError('Decoded audio differs from reservation');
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
