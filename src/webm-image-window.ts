import {allPanels,type Panel,type Project} from './model.ts';

/** Current outgoing panel, its adjacent successor (also the transition input),
 * and one additional successor. This bounds export-owned panel references,
 * not the project's capacity or browser-native memory usage. */
export const WEBM_IMAGE_WINDOW_PANELS=3;
type PanelLease={ready:Promise<void>;isReady:()=>boolean;release:()=>void};
type ImageProvider={acquire:(panel:Panel)=>PanelLease};
type Owned={lease:PanelLease;settled:Promise<void>;failure?:Error};
const asError=(error:unknown)=>error instanceof Error?error:new Error(String(error));
export function createWebmImageWindow(project:Project,provider:ImageProvider,signal:AbortSignal){
 const panels=allPanels(project).map(e=>e.panel);
 const ends:number[]=[];
 const indices=new Map<string,number>();
 let total=0;
 for(const [i,panel] of panels.entries()){
  if(!panel.id||indices.has(panel.id)||!Number.isSafeInteger(panel.duration)||panel.duration<1)
   throw new Error('Invalid panel timeline for WebM image preparation.');
  indices.set(panel.id,i);total+=panel.duration;
  if(!Number.isSafeInteger(total))throw new Error('Invalid WebM frame count.');
  ends.push(total);
 }
 if(!panels.length)throw new Error('WebM requires at least one panel.');
 const transitions=new Map<number,{start:number;end:number}>();
 for(const t of project.transitions){
  const i=indices.get(t.fromId),j=indices.get(t.toId);
  if(i===undefined||j!==i+1||transitions.has(i)||!Number.isInteger(t.duration)||t.duration<2||t.duration>panels[i].duration)
   throw new Error('Invalid transition for WebM image preparation.');
  transitions.set(i,{start:ends[i]-t.duration,end:ends[i]});
 }
 const owned=new Map<number,Owned>();
 let cursor=0,lastFrame=-1,disposed=false,started=false,prepared=false;
 let rejectCancellation:((error:unknown)=>void)|undefined;
 function release(index:number){
  const item=owned.get(index);
  if(!item)return;
  owned.delete(index);item.lease.release();
 }
 function dispose(){
  if(disposed)return;
  disposed=true;
  signal.removeEventListener('abort',onAbort);
  for(const index of owned.keys())release(index);
  rejectCancellation?.(signal.aborted?signal.reason:new Error('WebM image preparation disposed.'));
 }
 function onAbort(){dispose();}
 function assertActive(){
  signal.throwIfAborted();
  if(disposed)throw new Error('WebM image preparation disposed.');
 }
 function update(frame:number){
  assertActive();
  if(!Number.isSafeInteger(frame)||frame<lastFrame||frame<0||frame>=total)
   throw new Error('Invalid WebM image preparation frame.');
  lastFrame=frame;
  while(frame>=ends[cursor])cursor++;
  const limit=Math.min(panels.length,cursor+WEBM_IMAGE_WINDOW_PANELS);
  // Release departing panels before acquiring new ones. Shared sources are
  // reference counted by the provider; surviving panels remain pinned.
  for(const index of owned.keys())if(index<cursor||index>=limit)release(index);
  for(let index=cursor;index<limit;index++){
   if(owned.has(index))continue;
   const panel=panels[index],lease=provider.acquire(panel);
   const item:Owned={lease,settled:Promise.resolve()};
   // Observe failures even if a lookahead panel is never painted. Abandoned
   // leases cannot poison a later window or cause unhandled rejections.
   item.settled=lease.ready;
   void item.settled.catch(error=>{item.failure=asError(error);});
   if(disposed){lease.release();assertActive();}
   owned.set(index,item);
  }
 }
 function checkFailures(){
  for(const item of owned.values())if(item.failure)
   throw new Error('WebM image preparation failed: '+item.failure.message);
 }
 function checkRequired(index:number){
  const item=owned.get(index);
  if(!item||!item.lease.isReady())
   throw new Error('WebM image preparation could not keep up with recording. No incomplete video was saved. Please retry.');
 }
 return {
  async prepare(){
   assertActive();
   if(started)throw new Error('WebM image preparation already started.');
   started=true;
   signal.addEventListener('abort',onAbort,{once:true});
   try{
    update(0);
    const cancelled=new Promise<never>((_,reject)=>{rejectCancellation=reject;});
    await Promise.race([Promise.all([...owned.values()].map(item=>item.settled)),cancelled]);
    assertActive();checkFailures();
    for(const index of owned.keys())checkRequired(index);
    prepared=true;
   }catch(error){dispose();throw error;}
   finally{rejectCancellation=undefined;}
  },
  /** Synchronous guard immediately before the existing real-time paint call.
   * Never await a decode here: a deadline miss is a controlled export failure,
   * not a frozen/blank frame or an extension of the audio clock. */
  beforePaint(frame:number){
   try{
    if(!prepared)throw new Error('WebM images have not been prepared.');
    assertActive();checkFailures();update(frame);checkFailures();checkRequired(cursor);
    const transition=transitions.get(cursor);
    if(transition&&frame>=transition.start&&frame<transition.end)checkRequired(cursor+1);
   }catch(error){dispose();throw error;}
  },
  dispose
 };
}
