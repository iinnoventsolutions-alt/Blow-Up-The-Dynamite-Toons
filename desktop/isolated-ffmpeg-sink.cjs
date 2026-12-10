const {capacity}=require('./stereo-capacity.cjs');
/** Isolated streaming FFmpeg sink: bounded in-flight video frames, temporary audio only. */
const fs=require('node:fs/promises');
const {createEncodedArtifact,disposeEncodedArtifact}=require('./isolated-encoded-artifact.cjs');
const os=require('node:os');
const path=require('node:path');
const {stageStereoAudio}=require('./isolated-stereo-audio-staging.cjs');
const {spawn}=require('node:child_process');
const {selectExportEncoder}=require('./isolated-export-encoder-router.cjs');
const {buildEncodingArgs}=require('./isolated-export-encoding-profile.cjs');
async function createIsolatedFfmpegSink({resourcesPath,width,height,fps,signal,format='webm',encoderOptions,spawnProcess=spawn,maxRawBytes=capacity.LEGACY_RAW_DEFAULT_BYTES,encodeTimeoutMs=120000,maxEncodeElapsedMs=7200000,diskBacked=false}){
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<2||height<2||width*height*4>64*1024*1024)throw new RangeError('Invalid frame dimensions');
 if(!Number.isFinite(fps)||fps<=0||fps>240)throw new RangeError('Invalid fps');
 if(!Number.isSafeInteger(maxRawBytes)||maxRawBytes<1||maxRawBytes>capacity.LEGACY_RAW_MAX_BYTES)throw new RangeError('Invalid raw disk budget');
 if(!Number.isSafeInteger(encodeTimeoutMs)||encodeTimeoutMs<1||encodeTimeoutMs>600000)throw new RangeError('Invalid encode timeout');
 if(!Number.isSafeInteger(maxEncodeElapsedMs)||maxEncodeElapsedMs<encodeTimeoutMs||maxEncodeElapsedMs>14400000)throw new RangeError('Invalid overall encode timeout');
 signal?.throwIfAborted();
 if(!['webm','mp4','mov'].includes(format))throw new TypeError('Invalid export format');
 if(format!=='webm'&&(width%2||height%2))throw new RangeError('MP4/MOV requires even dimensions');
 // Encoder options are trusted desktop dependencies, never request metadata.
 const {binary}=await selectExportEncoder(resourcesPath,format,{...encoderOptions,signal});
 signal?.throwIfAborted();
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rfdr-n315-'));
 const audioFile=path.join(dir,'audio.f32'),output=path.join(dir,'export.'+format);
 let artifact=null,handedOff=false;
 let staged=null,audioChannels=1,audioBusy=false;
 let closed=false,count=0,hasAudio=false,child,completion,stopTimer,overallTimer,removeAbort=()=>{},failure=null;
 function ensure(s){if(closed)throw Error('Sink disposed');signal?.throwIfAborted();s?.throwIfAborted();if(failure)throw failure}
 function launch(s){
  const args=buildEncodingArgs({format,width,height,fps,hasAudio,audioFile:staged?.audioFile??audioFile,output,audioChannels});
  child=spawnProcess(binary,args,{shell:false,stdio:['pipe','ignore','pipe'],windowsHide:true});
  // A cancelled/killed FFmpeg process can emit EPIPE after a write callback settles.
  // Keep a lifetime listener so late pipe errors never escape to Electron's main process.
  child.stdin.on('error',error=>{if(!signal?.aborted&&!s?.aborted&&!closed&&!failure)failure=error});
  let stderr='';
  child.stderr?.on('data',b=>{stderr=(stderr+b.toString()).slice(-4096)});
  completion=new Promise((resolve,reject)=>{
   let done=false;
   const finish=(err)=>{if(done)return;done=true;clearTimeout(stopTimer);clearTimeout(overallTimer);removeAbort();if(err){failure=err;reject(err)}else resolve()};
   const abort=()=>{child.kill('SIGKILL');finish(new Error('FFmpeg export aborted'))};
   signal?.addEventListener('abort',abort,{once:true});s?.addEventListener('abort',abort,{once:true});
   removeAbort=()=>{signal?.removeEventListener('abort',abort);s?.removeEventListener('abort',abort)};
   const timeout=()=>{child.kill('SIGKILL');finish(new Error('FFmpeg export timed out'))};
   // Extended exports renew the inactivity watchdog only after a successful frame write.
   // A separate wall-clock ceiling bounds even continuously progressing jobs.
   stopTimer=setTimeout(timeout,encodeTimeoutMs);
   if(format!=='webm')overallTimer=setTimeout(timeout,maxEncodeElapsedMs);
   child.on('error',finish);
   child.on('close',code=>finish(code===0?null:new Error('FFmpeg export failed: '+stderr)));
   if(signal?.aborted||s?.aborted)abort();
  });
  // The process may fail before finish(); keep the rejection handled until awaited.
  completion.catch(()=>{});
 }
 return {
  async writeStereo(transport,totalFrames,s){
   ensure(s);if(format==='webm'||child||count||hasAudio||audioBusy)throw Error('Invalid stereo staging state');
   audioBusy=true;
   try{staged=await stageStereoAudio({transport,totalFrames,signal:s??signal,maxRawBytes});ensure(s);hasAudio=staged!==null;audioChannels=hasAudio?2:1;}
   catch(error){failure=error;await staged?.dispose();staged=null;throw error}
   finally{audioBusy=false}
  },
  async writeAudio(audio,s){
   ensure(s);if(child||count||audioBusy||hasAudio)throw Error('Audio must precede streamed frames');
   if(audio===null)return;
   if(audio.sampleRate!==capacity.SAMPLE_RATE||!(audio.samples instanceof Float32Array)||audio.samples.byteLength>capacity.LEGACY_BUFFER_BYTES||audio.samples.byteLength>maxRawBytes)throw Error('Invalid audio format');
   await fs.writeFile(audioFile,Buffer.from(audio.samples.buffer,audio.samples.byteOffset,audio.samples.byteLength),{flag:'wx'});hasAudio=true;
  },
  async writeFrame(frame,s){
   ensure(s);if(audioBusy)throw Error('Audio staging pending');
   if(frame.index!==count||frame.pixels.byteLength!==width*height*4)throw Error('Invalid frame order or RGBA size');
   // Streamed video is piped with backpressure, not stored on disk.
   // Bound a single in-flight frame; do not cap cumulative streamed bytes.
   if(frame.pixels.byteLength>maxRawBytes)throw new RangeError('Raw video frame budget exceeded');
   if(!child)launch(s);
   ensure(s);
   const bytes=Buffer.from(frame.pixels.buffer,frame.pixels.byteOffset,frame.pixels.byteLength);
   // The write callback provides backpressure, preventing unbounded queued frames.
   await new Promise((resolve,reject)=>{
    const onError=e=>{child.stdin.removeListener('error',onError);reject(e)};
    child.stdin.once('error',onError);
    child.stdin.write(bytes,e=>{child.stdin.removeListener('error',onError);e?reject(e):resolve()});
   });
   ensure(s);count++;
   if(format!=='webm')stopTimer.refresh();
  },
  async finish(s){
   ensure(s);if(count<1)throw Error('No video frames');
   child.stdin.end();
   await completion;ensure(s);
   const stat=await fs.stat(output);if(stat.size>512*1024*1024)throw new RangeError('Encoded output budget exceeded');
   if(diskBacked){
    artifact=await createEncodedArtifact({directory:dir,format});
    ensure(s);
    await staged?.dispose();staged=null;
    ensure(s);
    handedOff=true;
    return artifact;
   }
   return new Uint8Array(await fs.readFile(output));
  },
  async dispose(){
   if(closed)return;closed=true;
   if(child&&child.exitCode===null)child.kill('SIGKILL');
   clearTimeout(stopTimer);clearTimeout(overallTimer);removeAbort();
   try{await staged?.dispose()}finally{if(!handedOff){if(artifact)await disposeEncodedArtifact(artifact);else await fs.rm(dir,{recursive:true,force:true})}} 
  }
 };
}
module.exports={createIsolatedFfmpegSink};
