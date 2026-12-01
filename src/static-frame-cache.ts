import {canReusePreviousFrame,type FrameReuseState} from './static-frame-reuse.ts';
import type {N36RenderedFrame} from './deterministic-artwork-renderer.ts';

/** One retained pixel buffer, owned by one export. Clear invalidates pending work. */
export function createStaticFrameCache(){
 let previous:FrameReuseState|undefined,pixels:Uint8ClampedArray|undefined;
 let generation=0,busy=false;
 let wireSession:string|undefined;
 function bindSession(id:string|undefined){if(wireSession!==id){clear();wireSession=id;}}
 function clear(){generation++;previous=undefined;pixels=undefined;}
 return {clear,bindSession,async render(state:FrameReuseState, timestampUs:number, render:()=>Promise<N36RenderedFrame>,signal?:AbortSignal):Promise<N36RenderedFrame & {reused?:true}>{
  if(busy){clear();throw new Error('Concurrent cached frame request');}
  busy=true;
  const epoch=generation;
  try{
   signal?.throwIfAborted();
   const saved={...state,camera:{...state.camera}};
   if(pixels&&canReusePreviousFrame(previous,saved)){
    previous=saved;
    return {index:state.index,timestampUs,width:state.width,height:state.height,pixels:new Uint8ClampedArray(pixels),reused:true};
   }
   previous=undefined;pixels=undefined;
   const frame=await render();
   signal?.throwIfAborted();
   if(epoch!==generation)throw new Error('Frame cache cleared');
   if(frame.index!==state.index||frame.timestampUs!==timestampUs||frame.width!==state.width||frame.height!==state.height||frame.pixels.byteLength!==state.width*state.height*4)throw new Error('Invalid cached frame');
   if(!state.transitionActive&&frame.pixels.byteLength<=64*1024*1024){previous=saved;pixels=new Uint8ClampedArray(frame.pixels);}
   return frame;
  }catch(error){clear();throw error;}finally{busy=false;}
 }};
}
export type StaticFrameCache=ReturnType<typeof createStaticFrameCache>;
