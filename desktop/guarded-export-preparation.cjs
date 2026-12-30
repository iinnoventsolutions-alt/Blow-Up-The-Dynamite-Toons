/** C4-B3-B: trusted snapshot and destination preparation, without starting encoding. */
const path=require('node:path');
const {validateExportRequest}=require('./isolated-export-ipc-contract.cjs');
function createGuardedPreparation({runtime,dialog,window,authenticate,exportDestinations}){
 let pending=false,prepared=null,closed=false,running=false,cancelling=null,released=false,started=false,lastReleased=null,cancelRequested=false,preparedDestination=null;
 async function prepare(event,text,request){
  authenticate(event);
  if(closed||pending||prepared||running||cancelling)throw Error('Export preparation unavailable');
  const input=validateExportRequest(request,{allowMp4Mov:true});
  if(!['mp4','mov'].includes(input.format))throw Error('Extended format required');
  pending=true;
  try{
   const revision=runtime.publish(event,text);
   const defaultPath=exportDestinations?await exportDestinations.suggest(input.outputName):input.outputName;
   authenticate(event);if(closed)throw Error('Export preparation closed');
   const result=await dialog.showSaveDialog(window,{defaultPath,filters:[{name:input.format.toUpperCase(),extensions:[input.format]}]});
   authenticate(event);
   if(closed)throw Error('Export preparation closed');
   if(result.canceled)return null;
   const destination=result.filePath;
   if(typeof destination!=='string'||!path.isAbsolute(destination)||path.normalize(destination)!==destination||path.extname(destination)!=='.'+input.format)throw Error('Invalid export destination');
   const session=runtime.begin(event,revision,input,destination);
   prepared=session;preparedDestination=destination;released=false;started=false;cancelRequested=false;
   return {id:session.id};
  }finally{pending=false;}
 }
 function take(event,id){authenticate(event);if(closed||started||running||cancelling||!prepared||prepared.id!==id)throw Error('Unknown preparation');const session=prepared;prepared=null;return session;}
 function release(event,id){
  if(released)return Promise.resolve();
  if(cancelling)return cancelling;
  cancelling=Promise.resolve().then(()=>runtime.cancel(event,id)).then(()=>{released=true;}).finally(()=>{cancelling=null;});
  return cancelling;
 }
 async function cancel(event,id){
  authenticate(event);
  if(!closed&&lastReleased===id&&prepared?.id!==id)return;
  if(closed||!prepared||prepared.id!==id)throw Error('Unknown preparation');
  cancelRequested=true;
  await release(event,id);
  if(!running&&prepared?.id===id){lastReleased=id;prepared=null;}
 }
 async function start(event,id){
  authenticate(event);
  if(closed||started||running||cancelling||!prepared||prepared.id!==id)throw Error('Unknown preparation');
  const session=prepared,destination=preparedDestination;running=true;started=true;
  try{
   let result, failure, failed=false;
   try{result=await session.run();}catch(error){failure=error;failed=true;}
   try{await release(event,id);}catch(cleanup){
    if(!failed&&result?.published===true){await exportDestinations?.remember(destination);return {...result,cleanupPending:true};}
    if(!failed)throw cleanup;
    throw new AggregateError([failure,cleanup],'Export cleanup incomplete',{cause:failure});
   }
   lastReleased=id;prepared=null;
   if(failed){
    if(cancelRequested&&failure?.name==='AbortError')return {cancelled:true};
    throw failure;
   }
   if(result?.published===true)await exportDestinations?.remember(destination);
   return result?.published===true?{...result,cleanupPending:false}:result;
  }finally{running=false;}
 }
 function close(){closed=true;prepared=null;}
 return Object.freeze({prepare,take,start,cancel,close});
}
module.exports={createGuardedPreparation};
