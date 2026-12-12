/** D8-D3-D6-C2-A: isolated renderer-side snapshot/frame adapter. No IPC registration. */
import type {Project} from './model.ts';
import {projectFrames} from './model.ts';
import type {renderIsolatedProjectFrame} from './deterministic-artwork-renderer.ts';
import {extendedExportProfile} from './export-capabilities.ts';
export interface GuardedFrameIdentity {id:string;revision:string}
export interface GuardedFrameRequest extends GuardedFrameIdentity {index:number}
export function createGuardedRendererFrames(project:Project,identity:GuardedFrameIdentity,options:{signal?:AbortSignal;render?:typeof renderIsolatedProjectFrame}={}){
 const snapshot=structuredClone(project),{id,revision}=identity;
 if(typeof id!=='string'||!id||typeof revision!=='string'||!revision)throw new TypeError('Invalid session identity');
 const profile=extendedExportProfile(snapshot,true);
 if(!profile.eligible||projectFrames(snapshot)!==profile.frames)throw new Error('Ineligible renderer snapshot');
 const controller=new AbortController();
 const signal=options.signal?AbortSignal.any([options.signal,controller.signal]):controller.signal;
 const render:typeof renderIsolatedProjectFrame=options.render??(async(project,index,options)=>{const {renderIsolatedProjectFrame}=await import('./deterministic-artwork-renderer.ts');return renderIsolatedProjectFrame(project,index,options);});
 let next=0,busy=false;
 async function frame(request:GuardedFrameRequest){
  signal.throwIfAborted();
  if(request.id!==id||request.revision!==revision)throw new Error('Stale renderer request');
  if(busy||request.index!==next||next>=profile.frames)throw new Error('Invalid frame sequence');
  busy=true;
  try{
   const index=next;
   const result=await render(snapshot,index,{width:profile.outputWidth,height:profile.outputHeight,signal});
   signal.throwIfAborted();
   if(result.index!==index||result.timestampUs!==Math.round(index*1e6/profile.fps)||result.width!==profile.outputWidth||result.height!==profile.outputHeight||!(result.pixels instanceof Uint8ClampedArray)||result.pixels.byteLength!==profile.outputWidth*profile.outputHeight*4)throw new Error('Invalid rendered frame');
   next++;
   return {id,revision,index,timestampUs:result.timestampUs,width:result.width,height:result.height,pixels:new Uint8Array(result.pixels)};
  }catch(error){controller.abort(error);throw error}
  finally{busy=false}
 }
 return Object.freeze({frame,close:()=>controller.abort(),stats:()=>Object.freeze({next,busy,closed:signal.aborted})});
}
