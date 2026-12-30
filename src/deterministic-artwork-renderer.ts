/**
 * N3.6 isolated, read-only artwork-frame feasibility seam.
 * Uses the accepted playback painter rather than a second drawing engine.
 * No production exporter imports this module. No encoding or audio decoding.
 */
import type {Project} from './model.ts';
import {retainImages} from './render.ts';
import {paintPlayback} from './playback-render.ts';
import {resolveArtworkFrame} from './deterministic-artwork-frame.ts';

export interface N36RenderedFrame {
  index:number;
  timestampUs:number;
  width:number;
  height:number;
  pixels:Uint8ClampedArray;
}
export async function renderIsolatedProjectFrame(
  project:Project,
  index:number,
  options:{width?:number;height?:number;signal?:AbortSignal}={},
):Promise<N36RenderedFrame>{
  const {signal}=options;
  signal?.throwIfAborted();
  const width=options.width??Math.min(project.width,1920);
  if(!Number.isSafeInteger(width)||width<1||width>2400)throw new RangeError('Invalid isolated render width.');
  const frame=resolveArtworkFrame(project,index,signal);
  if(typeof document==='undefined')throw new Error('N3.6 requires a browser canvas environment.');
  const {from,to}=frame;
  // Prepare exactly the visible panel(s); a transition needs both.
  const lease=retainImages([from,...(to?[to]:[])]);
  try{await lease.ready;
  signal?.throwIfAborted();
  const canvas=document.createElement('canvas');
  paintPlayback(canvas,project,index,width,[]);
  signal?.throwIfAborted();
  let output=canvas;
  if(options.height!==undefined){
    if(!Number.isSafeInteger(options.height)||options.height<2||options.height>1920)throw new RangeError('Invalid isolated render height.');
    if(canvas.height!==options.height){output=document.createElement('canvas');output.width=width;output.height=options.height;output.getContext('2d')!.drawImage(canvas,0,0,width,options.height);}
  }
  const pixels=output.getContext('2d',{willReadFrequently:true})?.getImageData(0,0,output.width,output.height);
  if(!pixels)throw new Error('Canvas pixels unavailable.');
  signal?.throwIfAborted();
  return {index,timestampUs:frame.timestampUs,width:output.width,height:output.height,pixels:new Uint8ClampedArray(pixels.data)};
  }finally{lease.release();}
}
