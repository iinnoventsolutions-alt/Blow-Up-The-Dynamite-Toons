/** Main-owned retirement queue; failed disposal remains retryable. */
function createGuardedWindowRecovery(){
 const retired=new Set();
 let tail=Promise.resolve();
 function retire(binding){
  const entry={binding:Promise.resolve(binding).then(runtime=>{runtime.disconnect?.();return runtime;})};
  void entry.binding.catch(()=>{});
  retired.add(entry);
  return recover();
 }
 function recover(){
  const operation=tail.then(async()=>{
   for(const entry of retired){
    // Initialization rejection has no returned runtime to dispose.
    const runtime=await entry.binding.catch(()=>null);
    if(runtime)await runtime.dispose();
    retired.delete(entry);
   }
  });
  tail=operation.catch(()=>{});
  return operation;
 }
 return Object.freeze({retire,recover,stats:()=>Object.freeze({pending:retired.size})});
}
module.exports={createGuardedWindowRecovery};
