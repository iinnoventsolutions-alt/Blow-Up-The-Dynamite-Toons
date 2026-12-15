/** Isolated single-use encode-to-delivery coordinator; no production registration. */
const path=require('node:path');
const {createConnectedExtendedExport}=require('./connected-extended-export.cjs');
const {disposeExtendedArtifact}=require('./extended-export-artifact.cjs');
const {stageExtendedDelivery,recoverFailedExtendedDelivery,publishStagedDelivery,disposeStagedDelivery}=require('./extended-export-delivery.cjs');
const {createExtendedExportResourceOwner}=require('./extended-export-resource-owner.cjs');
function createConnectedExtendedDelivery({destination,deliveryStatfs,signal,onProgress=()=>{},...options}={}){
 const {format}=options;
 if(!['mp4','mov'].includes(format)||typeof destination!=='string'||!path.isAbsolute(destination)||destination.includes('\0')||path.normalize(destination)!==destination||destination.endsWith(path.sep)||path.extname(destination).toLowerCase()!=='.'+format)throw new TypeError('Invalid extended export destination');
 const controller=new AbortController();
 const lifetime=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
 const session=createConnectedExtendedExport({...options,signal:lifetime,onProgress});
 const owner=createExtendedExportResourceOwner();
 owner.register('connected export session',()=>session.dispose());
 let active,disposal,started=false,settled=false,disposed=false,published=false;
 let phase='idle';
 function run(){
  if(started||disposed)throw Error('Connected delivery unavailable');
  started=true;phase='encoding';
  active=Promise.resolve().then(async()=>{
   lifetime.throwIfAborted();
   await session.run();
   phase='transferring';onProgress('transferring',1);
   const artifact=await session.transferArtifact();
   // Register immediately, before any cancellation check or asynchronous work.
   owner.register('validated artifact',()=>disposeExtendedArtifact(artifact));
   const recovery=owner.register('failed delivery staging',()=>recoverFailedExtendedDelivery(artifact));
   lifetime.throwIfAborted();
   phase='staging';onProgress('staging',1);
   const staged=await stageExtendedDelivery({artifact,format,destination,signal:lifetime},deliveryStatfs);
   owner.register('staged delivery',()=>disposeStagedDelivery(staged));
   owner.transfer(recovery);
   lifetime.throwIfAborted();
   // The lower layer arbitrates cancellation against the exclusive link.
   phase='publishing';onProgress('publishing',1);
   const result=await publishStagedDelivery(staged,{signal:lifetime},deliveryStatfs);
   published=true;phase='cleanup';onProgress('cleanup',1);
   // Publication has committed. Cleanup errors must not misreport it as failed.
   try{await owner.dispose();}catch{/* Retain failed resources for explicit retry. */}
   return Object.freeze({...result,cleanupPending:owner.stats().owned!==0});
  }).catch(error=>{
   phase='cleanup';
   controller.abort(error);
   return owner.fail(error);
  }).finally(()=>{settled=true;phase=published?'published':'failed';});
  return active;
 }
 function dispose(){
  if(disposal)return disposal;
  disposed=true;
  // Request cancellation synchronously, but never dispose resources during handoff.
  if(!settled&&!published)controller.abort();
  disposal=Promise.resolve().then(async()=>{
   let operationFailed=false,operationError;
   if(active&&!settled){
    try{await active;}catch(error){operationFailed=true;operationError=error;}
   }
   try{await owner.dispose();}
   catch(cleanup){
    if(operationFailed)throw new AggregateError([operationError,cleanup],'Connected delivery disposal failed',{cause:operationError});
    throw cleanup;
   }
   if(operationFailed)throw operationError;
  }).finally(()=>{if(!started)phase='disposed';disposal=null;});
  return disposal;
 }
 function cancel(){return dispose();}
 return Object.freeze({run,dispose,cancel,stats:()=>{const resources=owner.stats();return Object.freeze({started,settled,disposed,published,phase,cleanupPending:resources.sealed&&resources.owned!==0,...resources});}});
}
module.exports={createConnectedExtendedDelivery};
