// Internal extended-export process lifecycle. Attach immediately after spawn.
// A kill request, exitCode, or error event alone does not confirm stdio closure.
function createExtendedExportProcessLifecycle(child,{timeoutMs=5000}={}){
 if(!child||typeof child.once!=='function'||typeof child.on!=='function'||typeof child.removeListener!=='function'||typeof child.kill!=='function')throw new TypeError('Child process required');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>600000)throw new RangeError('Invalid termination confirmation timeout');
 let closed=false,pending=null,lastError=null;
 const waiters=new Set();
 function onError(error){lastError=error}
 function onClose(){
  closed=true;
  child.removeListener('error',onError);
  for(const confirm of waiters)confirm();
 }
 child.on('error',onError);
 child.once('close',onClose);
 function terminate(){
  if(closed)return Promise.resolve();
  if(pending)return pending;
  // Install shared promise before invoking the process or any callbacks.
  pending=Promise.resolve().then(()=>{
   if(closed)return;
   return new Promise((resolve,reject)=>{
    let timer;
    function finish(error){
     clearTimeout(timer);
     waiters.delete(confirm);
     if(error)reject(error);else resolve();
    }
    function confirm(){finish()}
    waiters.add(confirm);
    timer=setTimeout(()=>{
     const error=new Error('Encoder closure not confirmed before timeout',{cause:lastError??undefined});
     error.code='ERR_EXPORT_PROCESS_CLOSE_TIMEOUT';
     finish(error);
    },timeoutMs);
    try{
     if(child.exitCode==null&&child.signalCode==null){
      // A false return can race natural exit; still require close confirmation.
      child.kill('SIGKILL');
     }
    }catch(error){
     if(!closed)finish(error);
    }
   });
  }).finally(()=>{pending=null});
  return pending;
 }
 function stats(){return Object.freeze({closed,pending:pending!==null})}
 return Object.freeze({terminate,stats});
}
module.exports={createExtendedExportProcessLifecycle};
