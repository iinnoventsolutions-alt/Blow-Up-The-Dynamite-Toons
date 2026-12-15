// Internal cancellation boundary for extended exports; no production registration.
// Work must honor the supplied signal and settle before dependent cleanup begins.
const {createExtendedExportCleanupCoordinator}=require('./extended-export-cleanup-coordinator.cjs');
function createExtendedExportCancellationSession({removeWorkspace,signal}={}){
 const cleanup=createExtendedExportCleanupCoordinator({removeWorkspace});
 const controller=new AbortController();
 const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
 let started=false,settled=false,active=null;
 function run(work){
  if(typeof work!=='function')throw new TypeError('Export work required');
  if(started||cleanup.stats().sealed)throw new Error('Export session unavailable');
  started=true;
  active=Promise.resolve().then(async()=>{
   try{
    combined.throwIfAborted();
    const result=await work({signal:combined,cleanup});
    combined.throwIfAborted();
    return result;
   }catch(error){
    return await cleanup.fail(error);
   }finally{settled=true}
  });
  return active;
 }
 async function cancel(reason){
  controller.abort(reason);
  if(active){
   // Preserve the work rejection, including any cleanup failure.
   await active;
  }else{
   started=true;
   try{await cleanup.fail(combined.reason)}finally{settled=true}
  }
  // Work may have completed before cancellation was requested.
  await cleanup.dispose();
 }
 async function dispose(){
  if(active&&!settled)throw new Error('Export work still active; cancel first');
  started=true;
  await cleanup.dispose();
 }
 function stats(){return Object.freeze({...cleanup.stats(),started,settled,aborted:combined.aborted})}
 return Object.freeze({run,cancel,dispose,stats,signal:combined});
}
module.exports={createExtendedExportCancellationSession};
