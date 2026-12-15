/** Isolated connected export session. Successful output remains owned until dispose. */
const {disposeExtendedArtifact}=require('./extended-export-artifact.cjs');
const {stageExtendedIpcAudio}=require('./extended-ipc-audio-staging.cjs');
const {createExtendedFfmpegSink}=require('./extended-ffmpeg-sink.cjs');
const {createExtendedExportResourceOwner}=require('./extended-export-resource-owner.cjs');
const {planExtendedExport}=require('./extended-export-capacity.cjs');
async function requestFrame(renderFrame,index,signal){
 signal.throwIfAborted();
 let timer,onAbort;
 const deadline=new Promise((_,reject)=>{
  onAbort=()=>reject(signal.reason);
  signal.addEventListener('abort',onAbort,{once:true});
  timer=setTimeout(()=>reject(new Error('Extended frame response timeout')),30000);
 });
 try{return await Promise.race([deadline,Promise.resolve().then(()=>{signal.throwIfAborted();return renderFrame(index,signal);})]);}
 finally{clearTimeout(timer);signal.removeEventListener('abort',onAbort);}
}
function createConnectedExtendedExport({ipc,geometry,format,resourcesPath,signal,renderFrame,encoderOptions,statfs,sinkOptions={},onProgress=()=>{}}){
 if(!['mp4','mov'].includes(format)||typeof renderFrame!=='function')throw new TypeError('Invalid connected export');
 const settings=Object.freeze({...geometry});
 planExtendedExport({...settings,hasAudio:true});
 const controller=new AbortController();
 const lifetime=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
 const owner=createExtendedExportResourceOwner();
 let active,disposal,sink,transferPending,started=false,settled=false,disposed=false,completed=false,transferred=false;
 function run(){
  if(started||disposed)throw new Error('Export session unavailable');
  started=true;
  active=Promise.resolve().then(async()=>{
   lifetime.throwIfAborted();
   onProgress('audio',0);
   const audio=await stageExtendedIpcAudio({ipc,geometry:settings,signal:lifetime},statfs);
   const token=owner.register('staged audio',()=>audio.dispose());
   lifetime.throwIfAborted();
   sink=await createExtendedFfmpegSink({...sinkOptions,resourcesPath,geometry:settings,format,audio,signal:lifetime,encoderOptions});
   owner.register('encoder and workspace',()=>sink.dispose());
   owner.transfer(token);
   onProgress('frames',0);
   for(let index=0;index<settings.frameCount;index++){
    lifetime.throwIfAborted();
    const frame=await requestFrame(renderFrame,index,lifetime);
    lifetime.throwIfAborted();
    await sink.writeFrame(frame);
    onProgress('frames',(index+1)/settings.frameCount);
   }
   onProgress('finalizing',1);
   const result=await sink.finish();
   lifetime.throwIfAborted();
   completed=true;
   return result;
  }).catch(error=>{controller.abort(error);return owner.fail(error);}).finally(()=>{settled=true;});
  return active;
 }
 function transferArtifact(){
  if(!settled||!completed||disposed||transferred||transferPending)return Promise.reject(new Error('Connected artifact transfer unavailable'));
  transferPending=Promise.resolve().then(async()=>{
   lifetime.throwIfAborted();
   if(disposed)throw Error('Connected artifact transfer interrupted');
   const artifact=await sink.transferArtifact();
   // Register immediately: cancellation after sink handoff must not orphan output.
   const token=owner.register('validated artifact',()=>disposeExtendedArtifact(artifact));
   lifetime.throwIfAborted();
   if(disposed)throw Error('Connected artifact transfer interrupted');
   owner.transfer(token);
   transferred=true;
   return artifact;
  }).finally(()=>{transferPending=null;});
  return transferPending;
 }
 function dispose(){
  if(disposal)return disposal;
  disposed=true;
  disposal=Promise.resolve().then(async()=>{
   // Preserve the active operation rejection while still retrying cleanup.
   let operationFailed=false,operationError;
   if(active&&!settled){
    controller.abort();
    try{await active;}catch(error){operationFailed=true;operationError=error;}
   }
   await transferPending?.catch(()=>{});
   try{await owner.dispose();}
   catch(cleanup){
    if(operationFailed)throw new AggregateError([operationError,cleanup],'Extended export disposal failed',{cause:operationError});
    throw cleanup;
   }
   if(operationFailed)throw operationError;
  }).finally(()=>{disposal=null;});
  return disposal;
 }
 function cancel(){controller.abort();return dispose();}
 return Object.freeze({run,transferArtifact,cancel,dispose,stats:()=>Object.freeze({started,settled,disposed,...owner.stats()})});
}
module.exports={createConnectedExtendedExport};
