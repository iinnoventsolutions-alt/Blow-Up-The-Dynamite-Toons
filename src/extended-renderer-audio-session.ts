/** D8-D3-B1: isolated renderer session; no IPC or production registration. */
import type {Project} from './model.ts';
import {projectFrames} from './model.ts';
import {planExtendedExport} from './extended-export-capacity.ts';
import {createIsolatedBrowserStereoSource} from './isolated-browser-stereo-decoder.ts';
type Decoder=Pick<BaseAudioContext,'sampleRate'|'decodeAudioData'>;
export function createExtendedRendererAudioSession(project:Project,decoder:Decoder,options:{budget?:number;signal?:AbortSignal}={}){
 const lifetime=new AbortController();
 const signal=options.signal?AbortSignal.any([options.signal,lifetime.signal]):lifetime.signal;
 signal.throwIfAborted();
 const scale=Math.min(1,1920/Math.max(project.width,project.height));
 const plan=planExtendedExport({width:Math.floor(project.width*scale/2)*2,height:Math.floor(project.height*scale/2)*2,fps:project.fps,frameCount:projectFrames(project),hasAudio:false});
 const source=createIsolatedBrowserStereoSource(project,decoder,{budget:options.budget,signal});
 let started=false,closed=false,busy=false,next=0;
 const close=()=>{if(closed)return;closed=true;options.signal?.removeEventListener('abort',close);lifetime.abort();source?.dispose();};
 options.signal?.addEventListener('abort',close,{once:true});
 if(options.signal?.aborted)close();
 function ensure(){signal.throwIfAborted();if(closed)throw new Error('Audio session closed');}
 return Object.freeze({
  begin(totalFrames:number){
   ensure();
   if(started||totalFrames!==plan.audioFrames)throw new RangeError('Invalid audio session begin');
   started=true;
   return source?Object.freeze({sampleRate:48000 as const,channels:2 as const,totalFrames}):null;
  },
  async read(startFrame:number,requestSignal?:AbortSignal){
   ensure();
   if(!started||!source||busy||startFrame!==next||next>=plan.audioFrames)throw new Error('Invalid audio session read');
   busy=true;
   try{
    const chunk=await source.readChunk(startFrame,requestSignal);
    ensure();requestSignal?.throwIfAborted();
    next+=chunk.frameCount;
    return chunk;
   }catch(error){close();throw error;}
   finally{busy=false;}
  },
  close,
  stats(){return Object.freeze({started,closed,busy,next,totalFrames:plan.audioFrames,decoded:source?.stats()??null});}
 });
}
