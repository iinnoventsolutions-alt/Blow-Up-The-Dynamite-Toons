/** C4-B3-B: trusted snapshot and destination preparation, without starting encoding. */
const path=require('node:path');
const {validateExportRequest}=require('./isolated-export-ipc-contract.cjs');
function createGuardedPreparation({runtime,dialog,window,authenticate}){
 let pending=false,prepared=null,closed=false;
 async function prepare(event,text,request){
  authenticate(event);
  if(closed||pending||prepared)throw Error('Export preparation unavailable');
  const input=validateExportRequest(request,{allowMp4Mov:true});
  if(!['mp4','mov'].includes(input.format))throw Error('Extended format required');
  pending=true;
  try{
   const revision=runtime.publish(event,text);
   const result=await dialog.showSaveDialog(window,{defaultPath:input.outputName,filters:[{name:input.format.toUpperCase(),extensions:[input.format]}]});
   authenticate(event);
   if(closed)throw Error('Export preparation closed');
   if(result.canceled)return null;
   const destination=result.filePath;
   if(typeof destination!=='string'||!path.isAbsolute(destination)||path.normalize(destination)!==destination||path.extname(destination)!=='.'+input.format)throw Error('Invalid export destination');
   const session=runtime.begin(event,revision,input,destination);
   prepared=session;
   return {id:session.id};
  }finally{pending=false;}
 }
 function take(event,id){authenticate(event);if(closed||!prepared||prepared.id!==id)throw Error('Unknown preparation');const session=prepared;prepared=null;return session;}
 async function cancel(event,id){authenticate(event);if(!prepared||prepared.id!==id)throw Error('Unknown preparation');await runtime.cancel(event,id);prepared=null;}
 function close(){closed=true;prepared=null;}
 return Object.freeze({prepare,take,cancel,close});
}
module.exports={createGuardedPreparation};
