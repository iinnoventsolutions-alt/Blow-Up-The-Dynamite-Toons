/** Isolated connected export session. Successful output remains owned until dispose. */
const {stageExtendedIpcAudio}=require('./extended-ipc-audio-staging.cjs');
const {createExtendedFfmpegSink}=require('./extended-ffmpeg-sink.cjs');
const {createExtendedExportResourceOwner}=require('./extended-export-resource-owner.cjs');
const {planExtendedExport}=require('./extended-export-capacity.cjs');
function createConnectedExtendedExport({ipc,geometry,format,resourcesPath,signal,renderFrame,encoderOptions,statfs,sinkOptions={}}){
 if(!['mp4','mov'].includes(format)||typeof renderFrame!=='function')throw new TypeError('Invalid connected export');
 const settings=Object.freeze({...geometry});
 planExtendedExport({...settings,hasAudio:true});
 const controller=new AbortController();
 const lifetime=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
 const owner=createExtendedExportResourceOwner();
 let active,started=false,settled=false,disposed=false;
 function run(){
  if(started||disposed)throw new Error('Export session unavailable');
  started=true;
  active=Promise.resolve().then(async()=>{
   lifetime.throwIfAborted();
   const audio=await stageExtendedIpcAudio({ipc,geometry:settings,signal:lifetime},statfs);
   const token=owner.register('staged audio',()=>audio.dispose());
   lifetime.throwIfAborted();
   const sink=await createExtendedFfmpegSink({...sinkOptions,resourcesPath,geometry:settings,format,audio,signal:lifetime,encoderOptions});
   owner.register('encoder and workspace',()=>sink.dispose());
   owner.transfer(token);
   for(let index=0;index<settings.frameCount;index++){
    lifetime.throwIfAborted();
    const frame=await renderFrame(index,lifetime);
    lifetime.throwIfAborted();
    await sink.writeFrame(frame);
   }
   const result=await sink.finish();
   lifetime.throwIfAborted();
   return result;
  }).catch(error=>owner.fail(error)).finally(()=>{settled=true;});
  return active;
 }
 async function dispose(){
  disposed=true;
  if(active&&!settled){controller.abort();await active.catch(()=>{});}
  await owner.dispose();
 }
 function cancel(){controller.abort();return dispose();}
 return Object.freeze({run,cancel,dispose,stats:()=>Object.freeze({started,settled,disposed,...owner.stats()})});
}
module.exports={createConnectedExtendedExport};
