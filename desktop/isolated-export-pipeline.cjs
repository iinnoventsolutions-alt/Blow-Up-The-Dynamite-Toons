const {capacity}=require('./stereo-capacity.cjs');
/** N3.17-E isolated frame/audio-to-FFmpeg pipeline. Not registered in production Electron. */
const {isEncodedArtifact,disposeEncodedArtifact}=require('./isolated-encoded-artifact.cjs');
const {createIsolatedFfmpegSink}=require('./isolated-ffmpeg-sink.cjs');
function createIsolatedExportPipeline({resourcesPath,renderFrame,renderAudio,createStereoTransport,frameCount,sinkFactory=createIsolatedFfmpegSink,maxRawBytes=capacity.LEGACY_RAW_DEFAULT_BYTES,diskBacked=false}={}){
 if(typeof renderFrame!=='function'||typeof renderAudio!=='function'||typeof sinkFactory!=='function')throw new TypeError('Export pipeline dependencies required');
 if(!Number.isSafeInteger(frameCount)||frameCount<1||frameCount>100000)throw new RangeError('Invalid frame count');
 return async function startExport(request,{signal,report}){
  if(!signal||typeof signal.throwIfAborted!=='function'||typeof report!=='function')throw new TypeError('Invalid export context');
  signal.throwIfAborted();
  const {width,height,fps,format='webm'}=request;
  if(!['webm','mp4','mov'].includes(format))throw new TypeError('Invalid export format');
  if(format!=='webm'&&(width%2||height%2))throw new RangeError('MP4/MOV requires even dimensions');
  const frameBytes=width*height*4;
  if(!Number.isSafeInteger(frameBytes)||frameBytes<1||frameBytes>64*1024*1024)throw new RangeError('Invalid dimensions');
  const sink=await sinkFactory({resourcesPath,width,height,fps,signal,maxRawBytes,...(diskBacked?{diskBacked:true}:{}),...(format==='webm'?{}:{format})});
  let output;
  try{
   signal.throwIfAborted();report(0);
   if(format!=='webm'&&typeof createStereoTransport==='function'){
    const totalFrames=Math.round(frameCount/fps*capacity.SAMPLE_RATE);
    const transport=await createStereoTransport(request,signal);
    try{await sink.writeStereo(transport,totalFrames,signal)}finally{transport.close()}
   }else{
   const audio=await renderAudio(request,signal);
   signal.throwIfAborted();
   if(audio!==null&&(!audio||audio.sampleRate!==capacity.SAMPLE_RATE||!(audio.samples instanceof Float32Array)||audio.samples.byteLength>capacity.LEGACY_BUFFER_BYTES||audio.samples.byteLength>maxRawBytes))throw new RangeError('Invalid audio or raw disk budget');
   await sink.writeAudio(audio,signal);
   }
   for(let index=0;index<frameCount;index++){
    signal.throwIfAborted();
    const frame=await renderFrame(request,index,signal);
    signal.throwIfAborted();
    if(!frame||frame.index!==index||frame.timestampUs!==Math.round(index*1e6/fps)||!(frame.pixels instanceof Uint8Array)||frame.pixels.byteLength!==frameBytes)throw new Error('Invalid frame sequence or RGBA size');
    await sink.writeFrame(frame,signal);
    signal.throwIfAborted();report((index+1)/(frameCount+1));
   }
   signal.throwIfAborted();report((frameCount+.5)/(frameCount+1));
   output=await sink.finish(signal);
   signal.throwIfAborted();
   if(!(diskBacked&&isEncodedArtifact(output)&&output.format===format)&&(!(output instanceof Uint8Array)||output.byteLength>512*1024*1024))throw new RangeError('Invalid encoded output');
   report(1);
   return output;
  }catch(error){if(isEncodedArtifact(output))await disposeEncodedArtifact(output);throw error}
  finally{try{await sink.dispose()}catch(error){if(isEncodedArtifact(output))await disposeEncodedArtifact(output);throw error}}
 };
}
module.exports={createIsolatedExportPipeline};
