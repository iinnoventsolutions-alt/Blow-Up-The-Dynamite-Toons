import {inspectEmbeddedImage,MAX_IMAGE_PIXELS} from './project-format.js';
type Entry={source:string;generation:number;pins:number;exportPins:number;image?:HTMLImageElement;ready:Promise<void>;bytes:number};
const entries=new Map<string,Entry>();
let generation=0, running=0;
type Job={entry:Entry;run:()=>Promise<void>;cancel:()=>void};
const normalQueue=new Set<Job>(),exportQueue=new Set<Job>();
const queued=new Map<Entry,Job>();
const IDLE_BYTES=64*1024*1024;
function pump(){
 while(running<2&&queued.size){
  // Export demand may promote an already queued shared image. Never
  // interrupt either of the two decoders already running.
  const job=(exportQueue.values().next().value??normalQueue.values().next().value)!;
  exportQueue.delete(job);normalQueue.delete(job);queued.delete(job.entry);running++;
  void job.run().finally(()=>{running--;pump();});
 }
}
function updateQueued(e:Entry){
 const job=queued.get(e);
 if(!job)return;
 if(!e.pins){
  queued.delete(e);normalQueue.delete(job);exportQueue.delete(job);job.cancel();
 }else if(e.exportPins&&!exportQueue.has(job)){
  normalQueue.delete(job);exportQueue.add(job);
 }else if(!e.exportPins&&!normalQueue.has(job)){
  exportQueue.delete(job);normalQueue.add(job);
 }
}
function trim(){
 let idle=0;
 for(const e of entries.values())if(!e.pins)idle+=e.bytes;
 for(const [key,e] of entries){
  if(e.pins||!e.image)continue;
  if(e.generation!==generation||idle>IDLE_BYTES){
   entries.delete(key);idle-=e.bytes;e.image.src='';
  }
 }
}
function entry(source:string,priority:boolean):Entry{
 const existing=entries.get(source);
 if(existing){existing.pins++;if(priority)existing.exportPins++;existing.generation=generation;updateQueued(existing);entries.delete(source);entries.set(source,existing);return existing;}
 let resolve!:()=>void,reject!:(error:unknown)=>void;
 const ready=new Promise<void>((ok,no)=>{resolve=ok;reject=no;});
 const e:Entry={source,generation,pins:1,exportPins:priority?1:0,ready,bytes:0};
 entries.set(source,e);
 const job:Job={entry:e,cancel(){if(entries.get(source)===e)entries.delete(source);reject(new Error('Image preparation cancelled.'));},async run(){
  let image:HTMLImageElement|undefined,timer:ReturnType<typeof setTimeout>|undefined;
  try{
   if(!e.pins)throw new Error('Image preparation cancelled.');
   inspectEmbeddedImage(source);
   image=new Image();
   image.src=source;
   await Promise.race([image.decode(),new Promise<never>((_,no)=>{timer=setTimeout(()=>no(new Error('Image decode timed out.')),6000);})]);
   const w=image.naturalWidth,h=image.naturalHeight;
   if(!w||!h||w*h>MAX_IMAGE_PIXELS)throw new Error('Invalid decoded image dimensions.');
   if(!e.pins)throw new Error('Image preparation cancelled.');
   e.image=image;e.bytes=w*h*4;resolve();
  }catch(error){
   if(image)image.src='';
   if(entries.get(source)===e)entries.delete(source);
   reject(error);
  }finally{if(timer!==undefined)clearTimeout(timer);trim();}
 }};
 queued.set(e,job);(priority?exportQueue:normalQueue).add(job);
 pump();return e;
}
export function retainImageSources(sources:Iterable<string>,priority:'normal'|'export'='normal'){
 const urgent=priority==='export';
 const owned=[...new Set(sources)].map(source=>entry(source,urgent));
 let released=false;
 return {ready:Promise.all(owned.map(e=>e.ready)).then(()=>{}),
  isReady:()=>!released&&owned.every(e=>!!e.image&&entries.get(e.source)===e),
  release(){if(released)return;released=true;
   // Immediately discard abandoned queued requests instead of letting a
   // cancelled recording leave a project-sized decode backlog.
   for(const e of owned){e.pins--;if(urgent)e.exportPins--;updateQueued(e);}
   trim();}
 };
}
export const decodedImages={
 has(source:string){return !!entries.get(source)?.image;},
 get(source:string){return entries.get(source)?.image;}
};
export function resetImageCache(){generation++;trim();}
