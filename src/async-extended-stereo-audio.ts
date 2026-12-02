/** Internal asynchronous extended mixer; no production route registration. */
import {capacity,planStereoFrames,stereoChunkFrames} from './stereo-capacity.ts';
import {accumulateStereoClip,type StereoClip,type StereoChunk,type StereoSource} from './deterministic-stereo-audio.ts';
import {createDecodedSourceManager} from './decoded-source-manager.ts';
import {audioWindows} from './audio-model.ts';
import {projectFrames,type Project} from './model.ts';
type Descriptor={key:string;estimatedBytes:number;decode:(signal?:AbortSignal)=>Promise<StereoSource>};
export type AsyncStereoClip=Omit<StereoClip,'source'>&{descriptor:Descriptor};
function frames(seconds:number){
 const n=Math.round(seconds*capacity.SAMPLE_RATE);
 if(!Number.isFinite(seconds)||seconds<0||!Number.isSafeInteger(n))throw new RangeError('Invalid audio time');
 return n;
}
export function createAsyncExtendedStereoChunkSource(durationSeconds:number,clips:readonly AsyncStereoClip[],options:{budget?:number;signal?:AbortSignal}={}){
 const totalFrames=planStereoFrames(durationSeconds);
 options.signal?.throwIfAborted();
 if(!clips.length)return null;
 const snapshot=clips.map(({descriptor,...clip})=>{
  const start=frames(clip.startSeconds),duration=frames(clip.durationSeconds);
  frames(clip.trimStartSeconds);
  if(!Number.isSafeInteger(start+duration)||!Number.isFinite(clip.gain??1)||(clip.gain??1)<0)throw new RangeError('Invalid clip window');
  return {clip,descriptor:{...descriptor},start,end:Math.min(totalFrames,start+duration)};
 });
 const manager=createDecodedSourceManager(options.budget);
 const lifetime=new AbortController();
 let busy=false;
 const dispose=()=>{lifetime.abort();manager.dispose();};
 return Object.freeze({
  sampleRate:48000 as const,channels:2 as const,totalFrames,
  stats:manager.stats,dispose,
  async readChunk(startFrame:number,requestSignal?:AbortSignal):Promise<StereoChunk>{
   const signal=AbortSignal.any([lifetime.signal,...(options.signal?[options.signal]:[]),...(requestSignal?[requestSignal]:[])]);
   if(signal.aborted){dispose();signal.throwIfAborted();}
   if(busy)throw new Error('Concurrent stereo chunk read');
   const frameCount=stereoChunkFrames(totalFrames,startFrame);
   busy=true;
   try{
    const samples=new Float32Array(frameCount*capacity.CHANNELS);
    for(const item of snapshot){
     signal.throwIfAborted();
     if(item.start>=startFrame+frameCount||item.end<=startFrame||item.end<=item.start)continue;
     const lease=await manager.acquire(item.descriptor,signal);
     try{
      signal.throwIfAborted();
      accumulateStereoClip(totalFrames,{...item.clip,source:lease.source},startFrame,frameCount,samples,signal);
     }finally{lease.release();}
    }
    signal.throwIfAborted();
    return {sampleRate:48000,channels:2,startFrame,frameCount,samples,durationSeconds:frameCount/capacity.SAMPLE_RATE};
   }catch(error){dispose();throw error;}
   finally{busy=false;}
  }
 });
}
export function createAsyncProjectStereoChunkSource(project:Project,describe:(assetId:string)=>Descriptor,options:{budget?:number;signal?:AbortSignal}={}){
 options.signal?.throwIfAborted();
 const windows=audioWindows(project,0);
 if(!windows.length)return null;
 const descriptors=new Map<string,Descriptor>();
 const clips=windows.map(w=>{
  const id=w.clip.assetId;
  if(!project.audioAssets.some(a=>a.id===id))throw new Error('Missing audio asset');
  let descriptor=descriptors.get(id);
  if(!descriptor){descriptor={...describe(id),key:id};descriptors.set(id,descriptor);}
  return {descriptor,startSeconds:w.delay,trimStartSeconds:w.offset,durationSeconds:w.duration,gain:w.gain};
 });
 return createAsyncExtendedStereoChunkSource(projectFrames(project)/project.fps,clips,options);
}
