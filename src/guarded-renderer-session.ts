/** D8-D3-D6-C2-B: isolated combined renderer lifetime; no IPC registration. */
import type {Project} from './model.ts';
import {createGuardedRendererFrames,type GuardedFrameIdentity,type GuardedFrameRequest} from './guarded-renderer-frames.ts';
import {createExtendedRendererAudioSession} from './extended-renderer-audio-session.ts';
type Decoder=Parameters<typeof createExtendedRendererAudioSession>[1];
type Options=NonNullable<Parameters<typeof createGuardedRendererFrames>[2]>&{budget?:number};
export function createGuardedRendererSession(project:Project,identity:GuardedFrameIdentity,decoder:Decoder,options:Options={}){
 const snapshot=structuredClone(project),bound=Object.freeze({...identity});
 const controller=new AbortController();
 const signal=options.signal?AbortSignal.any([options.signal,controller.signal]):controller.signal;
 signal.throwIfAborted();
 const video=createGuardedRendererFrames(snapshot,bound,{signal,render:options.render});
 const audio=createExtendedRendererAudioSession(snapshot,decoder,{signal,budget:options.budget});
 let busy=false;
 function close(){controller.abort();video.close();audio.close();}
 function guard(request:GuardedFrameIdentity){
  signal.throwIfAborted();
  if(request.id!==bound.id||request.revision!==bound.revision)throw Error('Stale renderer request');
  if(busy)throw Error('Concurrent renderer request');
 }
 async function run<T>(request:GuardedFrameIdentity,operation:()=>T|Promise<T>):Promise<T>{
  guard(request);busy=true;
  try{const result=await operation();signal.throwIfAborted();return result;}
  catch(error){close();throw error;}
  finally{busy=false;}
 }
 return Object.freeze({
  frame:(request:GuardedFrameRequest)=>run(request,()=>video.frame(request)),
  beginAudio:(request:GuardedFrameIdentity&{totalFrames:number})=>run(request,()=>audio.begin(request.totalFrames)),
  readAudio:(request:GuardedFrameIdentity&{startFrame:number})=>run(request,()=>audio.read(request.startFrame,signal)),
  close,
  stats:()=>Object.freeze({closed:signal.aborted,busy,video:video.stats(),audio:audio.stats()})
 });
}
