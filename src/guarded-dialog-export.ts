import {createGuardedProgress,type GuardedProgress} from './guarded-export-progress.ts';
import type {Project} from './model.ts';
import {guardedProjectPreparation} from './guarded-project-preparation.ts';
type Channel=NonNullable<NonNullable<Window['desktop']>['guardedExport']>;
export async function guardedDialogExport(project:Project,format:'mp4'|'mov',channel:Pick<Channel,'prepare'|'start'|'cancelPreparation'>&Partial<Pick<Channel,'onProgress'>>,signal:AbortSignal,onProgress?:(progress:GuardedProgress)=>void){
 signal.throwIfAborted();
 const snapshot=guardedProjectPreparation(project,format);
 const prepared=await channel.prepare(snapshot.text,snapshot.request);
 if(!prepared)return false;
 const id=prepared.id;
 if(signal.aborted){await channel.cancelPreparation(id);signal.throwIfAborted();}
 let cancellation:Promise<void>|undefined;
 const cancel=()=>{cancellation=channel.cancelPreparation(id);void cancellation.catch(()=>{});};
 const unsubscribe=onProgress&&channel.onProgress?.(createGuardedProgress(id,update=>{if(!signal.aborted)onProgress(update);}));
 signal.addEventListener('abort',cancel,{once:true});
 try{
  await channel.start(id);
  return true;
 }finally{
  unsubscribe?.();
  signal.removeEventListener('abort',cancel);
  if(cancellation)await cancellation;
 }
}
