/** Main-owned retirement queue; failed disconnection and disposal remain retryable. */
function createGuardedWindowRecovery(){
 const retired=new Set();
 let tail=Promise.resolve();
 function retire(binding){
  const entry={binding:Promise.resolve(binding),disconnected:false};
  // Disconnect promptly when initialization resolves, independently of queued disposal.
  entry.disconnect=entry.binding.then(runtime=>{runtime.disconnect?.();entry.disconnected=true;});
  void entry.disconnect.catch(()=>{});
  retired.add(entry);
  return recover();
 }
 function recover(){
  // Capture before chaining: a later runtime may itself await this operation.
  const batch=[...retired];
  const operation=tail.then(async()=>{
   for(const entry of batch){
    if(!retired.has(entry))continue;
    // Only initialization rejection means no runtime was returned.
    const runtime=await entry.binding.catch(()=>null);
    if(runtime){
     if(!entry.disconnected){
      const attempt=entry.disconnect;
      entry.disconnect=null;
      if(attempt)await attempt;
      else{runtime.disconnect?.();entry.disconnected=true;}
     }
     await runtime.dispose();
    }
    retired.delete(entry);
   }
  });
  tail=operation.catch(()=>{});
  return operation;
 }
 return Object.freeze({retire,recover,stats:()=>Object.freeze({pending:retired.size})});
}
module.exports={createGuardedWindowRecovery};
