import {createGuardedProgress,type GuardedProgress} from './guarded-export-progress.ts';
import type {Project} from './model.ts';
import {guardedProjectPreparation} from './guarded-project-preparation.ts';
export class ExportCleanupPending extends Error {
 readonly sessionId:string;
 constructor(sessionId:string,cause:unknown){super('Export failed; cleanup remains pending.',{cause});this.sessionId=sessionId;this.name='ExportCleanupPending';}
}
export class PublishedCleanupPending extends Error {
 readonly sessionId:string;
 constructor(sessionId:string){super('Video exported; cleanup remains pending.');this.sessionId=sessionId;this.name='PublishedCleanupPending';}
}
type Channel=NonNullable<NonNullable<Window['desktop']>['guardedExport']>;
export async function guardedDialogExport(project:Project,format:'mp4'|'mov',channel:Pick<Channel,'prepare'|'start'|'cancelPreparation'>&Partial<Pick<Channel,'onProgress'>>,signal:AbortSignal,onProgress?:(progress:GuardedProgress)=>void,stem?:string){
 if(signal.aborted)return false;
 const snapshot=guardedProjectPreparation(project,format,stem);
 const prepared=await channel.prepare(snapshot.text,snapshot.request);
 if(!prepared)return false;
 const id=prepared.id;
 if(signal.aborted){try{await channel.cancelPreparation(id);}catch(error){throw new ExportCleanupPending(id,error);}return false;}
 let cancellation:Promise<void>|undefined;
 const cancel=()=>{cancellation=channel.cancelPreparation(id);void cancellation.catch(()=>{});};
 const unsubscribe=onProgress&&channel.onProgress?.(createGuardedProgress(id,update=>{if(!signal.aborted)onProgress(update);}));
 signal.addEventListener('abort',cancel,{once:true});
 try{
  let result:{published?:boolean;cleanupPending?:boolean;cancelled?:boolean}|undefined;
  try{result=await channel.start(id) as typeof result;}catch(error){
   // A failed operation may still own resources; retry release, preserving the original error.
   try{if(cancellation)await cancellation.catch(()=>channel.cancelPreparation(id));else await channel.cancelPreparation(id);}catch{throw new ExportCleanupPending(id,error);}
   throw error;
  }
  if(result?.published===true&&result.cleanupPending){
   // Retry only the retained session, never the export itself.
   try{await channel.cancelPreparation(id);}catch{throw new PublishedCleanupPending(id);}
  }
  return result?.cancelled!==true;
 }finally{
  unsubscribe?.();
  signal.removeEventListener('abort',cancel);
  if(cancellation)await cancellation.catch(()=>{});
 }
}
