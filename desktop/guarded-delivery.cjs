/** D8-D3-D6-C3-B: isolated composition; all dependencies supplied by trusted main code. */
const {createGuardedMainTransport}=require('./guarded-main-transport.cjs');
const {createConnectedExtendedDelivery}=require('./connected-extended-delivery.cjs');
function createGuardedDelivery({authority,owner,revision,request,createRenderer,destination,resourcesPath,encoderOptions,sinkOptions,statfs,deliveryStatfs,timeoutMs,onProgress=()=>{}}={}){
 if(typeof createRenderer!=='function')throw TypeError('Trusted renderer factory required');
 const session=authority.begin(owner,revision,request);
 let renderer,transport,delivery,operation,cleanup,started=false,settled=false,released=false,rendererClosed=false;
 function dispose(){
  if(released)return Promise.resolve();
  if(cleanup)return cleanup;
  authority.cancel(owner,session.id);
  cleanup=Promise.resolve().then(async()=>{
   await operation?.catch(()=>{});
   if(delivery)await delivery.dispose();
   if(!rendererClosed){
    if(transport)await transport.close();
    else if(renderer)await renderer.close();
    rendererClosed=true;
   }
   if(delivery&&delivery.stats().owned!==0)throw Error('Delivery cleanup incomplete');
   authority.settle(owner,session.id,{cleanupComplete:true});released=true;
  }).finally(()=>{cleanup=null;});
  return cleanup;
 }
 function run(){
  if(started||released||cleanup)throw Error('Guarded delivery unavailable');
  started=true;
  operation=Promise.resolve().then(async()=>{
   session.signal.throwIfAborted();
   renderer=await createRenderer(session.snapshot,Object.freeze({id:session.id,revision:session.revision}),session.signal);
   session.signal.throwIfAborted();
   transport=createGuardedMainTransport(session,renderer,{timeoutMs});
   delivery=createConnectedExtendedDelivery({geometry:transport.geometry,ipc:transport.ipc,renderFrame:transport.renderFrame,format:session.input.format,signal:session.signal,destination,resourcesPath,encoderOptions,sinkOptions,statfs,deliveryStatfs,onProgress:(phase,fraction)=>{try{onProgress({id:session.id,phase,fraction});}catch{/* Progress must not affect delivery. */}}});
   return delivery.run();
  }).finally(()=>{settled=true;});
  return operation;
 }
 return Object.freeze({id:session.id,run,dispose,cancel:dispose,stats:()=>Object.freeze({started,settled,released,rendererClosed,delivery:delivery?.stats()??null})});
}
module.exports={createGuardedDelivery};
