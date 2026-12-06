/** Isolated single-use encode-to-delivery coordinator; no production registration. */
const path=require('node:path');
const {createConnectedExtendedExport}=require('./connected-extended-export.cjs');
const {disposeExtendedArtifact}=require('./extended-export-artifact.cjs');
const {stageExtendedDelivery,recoverFailedExtendedDelivery,publishStagedDelivery,disposeStagedDelivery}=require('./extended-export-delivery.cjs');
const {createExtendedExportResourceOwner}=require('./extended-export-resource-owner.cjs');
function createConnectedExtendedDelivery({destination,deliveryStatfs,signal,...options}={}){
 const {format}=options;
 if(!['mp4','mov'].includes(format)||typeof destination!=='string'||!path.isAbsolute(destination)||destination.includes('\0')||path.normalize(destination)!==destination||destination.endsWith(path.sep)||path.extname(destination).toLowerCase()!=='.'+format)throw new TypeError('Invalid extended export destination');
 const controller=new AbortController();
 const lifetime=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
 const session=createConnectedExtendedExport({...options,signal:lifetime});
 const owner=createExtendedExportResourceOwner();
 owner.register('connected export session',()=>session.dispose());
 let active,disposal,started=false,settled=false,disposed=false,published=false;
 function run(){
  if(started||disposed)throw Error('Connected delivery unavailable');
  started=true;
  active=Promise.resolve().then(async()=>{
   lifetime.throwIfAborted();
   await session.run();
   const artifact=await session.transferArtifact();
   // Register immediately, before any cancellation check or asynchronous work.
   owner.register('validated artifact',()=>disposeExtendedArtifact(artifact));
   const recovery=owner.register('failed delivery staging',()=>recoverFailedExtendedDelivery(artifact));
   lifetime.throwIfAborted();
   const staged=await stageExtendedDelivery({artifact,format,destination,signal:lifetime},deliveryStatfs);
   owner.register('staged delivery',()=>disposeStagedDelivery(staged));
   owner.transfer(recovery);
   lifetime.throwIfAborted();
   const result=await publishStagedDelivery(staged,{signal:lifetime},deliveryStatfs);
   published=true;
   // Publication has committed. Cleanup errors must not misreport it as failed.
   let cleanupPending=false;
   try{await owner.dispose();}catch{cleanupPending=true;}
   return Object.freeze({...result,cleanupPending});
  }).catch(error=>{
   controller.abort(error);
   return owner.fail(error);
  }).finally(()=>{settled=true;});
  return active;
 }
 function dispose(){
  if(disposal)return disposal;
  disposed=true;
  disposal=Promise.resolve().then(async()=>{
   let operationFailed=false,operationError;
   if(active&&!settled){
    if(!published)controller.abort();
    try{await active;}catch(error){operationFailed=true;operationError=error;}
   }
   try{await owner.dispose();}
   catch(cleanup){
    if(operationFailed)throw new AggregateError([operationError,cleanup],'Connected delivery disposal failed',{cause:operationError});
    throw cleanup;
   }
   if(operationFailed)throw operationError;
  }).finally(()=>{disposal=null;});
  return disposal;
 }
 function cancel(){if(!published)controller.abort();return dispose();}
 return Object.freeze({run,dispose,cancel,stats:()=>Object.freeze({started,settled,disposed,published,...owner.stats()})});
}
module.exports={createConnectedExtendedDelivery};
