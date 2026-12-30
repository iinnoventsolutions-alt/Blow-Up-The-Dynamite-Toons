import { withWebmDuration } from './webm-duration';
import { audioBuffers,scheduleAudio } from './audio-engine';
import { projectFrames,type Project } from './model';
import { retainImages } from './render';
import { paintPlayback } from './playback-render';
import { createWebmImageWindow } from './webm-image-window';
export const webmType=()=>['video/webm;codecs=vp8,opus','video/webm;codecs=vp9,opus','video/webm'].find(type=>typeof MediaRecorder!=='undefined'&&MediaRecorder.isTypeSupported(type));
export async function exportAnimatic(project:Project,signal:AbortSignal,onProgress:(n:number)=>void,onPhase?:(phase:'recording'|'finalizing')=>void):Promise<Blob>{
 const type=webmType();if(!type)throw new Error('WebM recording is unavailable in this browser. Use the desktop app or a supported Chromium browser.');
 signal.throwIfAborted();
 const ctx=new AudioContext();let stop=()=>{},releaseAudio=()=>{},recorder:MediaRecorder|undefined,raf=0,stream:MediaStream|undefined,video:MediaStream|undefined;
 let imageWindow:ReturnType<typeof createWebmImageWindow>|undefined;
 const stopScheduledAudio=()=>{const cleanup=stop;stop=()=>{};cleanup();};
 try{
  const images=imageWindow=createWebmImageWindow(project,{acquire:panel=>retainImages([panel],'export')},signal);
  await Promise.all([ctx.resume(),images.prepare()]);
  signal.throwIfAborted();
  const buffers=await audioBuffers(project);releaseAudio=buffers.release;signal.throwIfAborted();
  const width=Math.max(1,Math.min(project.width,Math.floor(1920*project.width/Math.max(project.width,project.height)))),canvas=document.createElement('canvas'),pictures:HTMLCanvasElement[]=[];
  images.beforePaint(0);
  paintPlayback(canvas,project,0,width,pictures);
  video=canvas.captureStream(project.fps);
  const videoTrack=video.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack|undefined,output=ctx.createMediaStreamDestination();
  const silentSource=ctx.createConstantSource();silentSource.offset.value=0;silentSource.connect(output);silentSource.start();
  stream=new MediaStream([...video.getVideoTracks(),...output.stream.getAudioTracks()]);
  recorder=new MediaRecorder(stream,{mimeType:type,videoBitsPerSecond:5000000,audioBitsPerSecond:192000});const recording=recorder,chunks:Blob[]=[];
  const blob=await new Promise<Blob>((resolve,reject)=>{
   let failure:Error|undefined,settled=false,completed=false;
   const settle=()=>{
    if(settled)return;settled=true;
    cancelAnimationFrame(raf);signal.removeEventListener('abort',abort);document.removeEventListener('visibilitychange',visibility);
    recording.ondataavailable=null;recording.onerror=null;recording.onstop=null;
    if(failure){chunks.length=0;reject(failure);}
    else if(!completed||!chunks.length){chunks.length=0;reject(new Error('No complete video was recorded.'));}
    else resolve(new Blob(chunks,{type:'video/webm'}));
   };
   const fail=(error:unknown)=>{
    if(settled)return;
    failure ||= error instanceof Error?error:new Error(String(error));
    cancelAnimationFrame(raf);images.dispose();chunks.length=0;
    try{stopScheduledAudio();}catch{/* Context cleanup still runs. */}
    try{if(recording.state!=='inactive')recording.stop();}
    catch{/* Still reject and run outer resource cleanup. */}
    finally{settle();}
   };
   const abort=()=>fail(new Error('Animatic export cancelled.'));
   const visibility=()=>{if(document.hidden)fail(new Error('Export stopped because the application became hidden. Keep it visible while exporting.'));};
   recording.ondataavailable=e=>{if(!failure&&e.data.size)chunks.push(e.data);};
   recording.onerror=()=>fail(new Error('Video recording failed.'));
   recording.onstop=settle;
   signal.addEventListener('abort',abort,{once:true});document.addEventListener('visibilitychange',visibility);
   try{
    signal.throwIfAborted();
    if(document.hidden)throw new Error('Keep the application visible while exporting.');
    recording.start(1000);onPhase?.('recording');signal.throwIfAborted();if(failure)throw failure;videoTrack?.requestFrame?.();
    const anchor=ctx.currentTime+.02,total=projectFrames(project),duration=total/project.fps;
    stop=scheduleAudio(project,ctx,output,0,anchor,buffers);
    let last=-1,finalizeAt:number|undefined;
    const tick=()=>{
     try{
      if(signal.aborted){abort();return;}
      const elapsed=Math.max(0,ctx.currentTime-anchor),frame=Math.min(total-1,Math.floor(elapsed*project.fps));
      if(frame!==last){
       images.beforePaint(frame);
       paintPlayback(canvas,project,frame,width,pictures);videoTrack?.requestFrame?.();last=frame;
      }
      onProgress(Math.min(1,elapsed/duration));
      if(settled)return;
      if(elapsed>=duration){
       // Give the final canvas paint a presentation opportunity before stopping.
       // stop() delivers the final dataavailable event; avoid a redundant requestData().
       if(finalizeAt===undefined){
        onPhase?.('finalizing');if(settled)return;videoTrack?.requestFrame?.();stopScheduledAudio();
        finalizeAt=performance.now()+Math.max(50,1000/project.fps);raf=requestAnimationFrame(tick);
       }else if(performance.now()>=finalizeAt){
        completed=true;if(recording.state!=='inactive')recording.stop();else settle();
       }else raf=requestAnimationFrame(tick);
      }else raf=requestAnimationFrame(tick);
     }catch(error){fail(error);}
    };
    raf=requestAnimationFrame(tick);
   }catch(error){fail(error);}
  });
  signal.throwIfAborted();
  return await withWebmDuration(blob,projectFrames(project)/project.fps);
 }finally{
  cancelAnimationFrame(raf);imageWindow?.dispose();
  try{stopScheduledAudio();}finally{
   releaseAudio();
   try{if(recorder&&recorder.state!=='inactive')recorder.stop();}finally{
    // Include a video capture created before a later setup step fails.
    for(const track of new Set([...(video?.getTracks()??[]),...(stream?.getTracks()??[])]))track.stop();
    await ctx.close();
   }
  }
 }
}
