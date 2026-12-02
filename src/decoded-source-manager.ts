/** B3-B1 isolated export-owned decoded source manager. No production wiring. */
import type {StereoSource} from './deterministic-stereo-audio.ts';
export const DECODED_SOURCE_BUDGET=512*1024**2;
export type SourceLease={source:StereoSource;release:()=>void};
type Entry={source:StereoSource;bytes:number;pins:number};
type Descriptor={key:string;estimatedBytes:number;decode:(signal?:AbortSignal)=>Promise<StereoSource>};
export function createDecodedSourceManager(budget=DECODED_SOURCE_BUDGET){
 if(!Number.isSafeInteger(budget)||budget<1||budget>DECODED_SOURCE_BUDGET)throw new RangeError('Invalid decoded source budget');
 const entries=new Map<string,Entry>();
 let retained=0,reserved=0,peak=0,closed=false,busy=false;
 function evict(required:number){
  for(const [key,entry] of entries){
   if(retained+required<=budget)break;
   if(entry.pins===0){entries.delete(key);retained-=entry.bytes;}
  }
  if(retained+required>budget)throw new RangeError('Decoded source budget exceeded');
 }
 function lease(key:string,entry:Entry):SourceLease{
  entry.pins++;
  let held:Entry|undefined=entry;
  return Object.freeze({
   get source(){if(!held)throw new Error('Source lease released');return held.source;},
   release(){
    const current=held;
    if(!current)return;
    held=undefined;current.pins--;
    if(closed&&current.pins===0&&entries.get(key)===current){entries.delete(key);retained-=current.bytes;}
   }
  });
 }
 return Object.freeze({
  async acquire(descriptor:Descriptor,signal?:AbortSignal):Promise<SourceLease>{
   signal?.throwIfAborted();
   if(closed||busy)throw new Error('Decoded source manager unavailable');
   const {key,estimatedBytes,decode}=descriptor;
   if(!key||!Number.isSafeInteger(estimatedBytes)||estimatedBytes<1||estimatedBytes>budget||typeof decode!=='function')throw new RangeError('Invalid decoded source descriptor');
   const cached=entries.get(key);
   if(cached){entries.delete(key);entries.set(key,cached);return lease(key,cached);}
   evict(estimatedBytes);reserved=estimatedBytes;peak=Math.max(peak,retained+reserved);busy=true;
   try{
    const source=await decode(signal);
    signal?.throwIfAborted();
    if(closed)throw new Error('Decoded source manager closed');
    if(!Number.isFinite(source.sampleRate)||source.sampleRate<=0||!Number.isSafeInteger(source.length)||source.length<1||![1,2].includes(source.numberOfChannels))throw new RangeError('Invalid decoded stereo source');
    const bytes=source.length*source.numberOfChannels*4;
    if(!Number.isSafeInteger(bytes)||bytes>estimatedBytes)throw new RangeError('Decoded source exceeds reservation');
    for(let c=0;c<source.numberOfChannels;c++){
     const data=source.getChannelData(c);
     if(!(data instanceof Float32Array)||data.length!==source.length)throw new TypeError('Invalid decoded channel');
    }
    const entry={source,bytes,pins:0};entries.set(key,entry);retained+=bytes;
    return lease(key,entry);
   }finally{reserved=0;busy=false;}
  },
  stats(){return Object.freeze({budget,retainedBytes:retained,reservedBytes:reserved,peakAccountedBytes:peak,entries:entries.size,closed});},
  dispose(){
   closed=true;
   for(const [key,entry] of entries)if(entry.pins===0){entries.delete(key);retained-=entry.bytes;}
  }
 });
}
