/** D8-D3-C1: isolated extended MP4/MOV sink. No production registration. */
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {selectExportEncoder}=require('./isolated-export-encoder-router.cjs');
const {buildEncodingArgs}=require('./isolated-export-encoding-profile.cjs');
const {exportCapacity,planExtendedExport,validateExtendedEncodedBytes}=require('./extended-export-capacity.cjs');
const {createExtendedExportProcessLifecycle}=require('./extended-export-process-lifecycle.cjs');
async function createExtendedFfmpegSink({resourcesPath,geometry,format,audio,signal,encoderOptions,spawnProcess=spawn,selectEncoder=selectExportEncoder,idleMs=exportCapacity.ENCODE_IDLE_MS,elapsedMs=exportCapacity.MAX_ENCODE_ELAPSED_MS,terminationMs=5000}){
 if(!Number.isSafeInteger(idleMs)||idleMs<1||idleMs>exportCapacity.ENCODE_IDLE_MS||!Number.isSafeInteger(elapsedMs)||elapsedMs<idleMs||elapsedMs>exportCapacity.MAX_ENCODE_ELAPSED_MS||!Number.isSafeInteger(terminationMs)||terminationMs<1||terminationMs>5000)throw new RangeError('Invalid lifecycle timeout');
 if(!['mp4','mov'].includes(format))throw new Error('Extended MP4/MOV only');
 const {width,height,fps,frameCount}=geometry;
 const plan=planExtendedExport({...geometry,hasAudio:!!audio?.staged});
 if(!audio||typeof audio.dispose!=='function'||Object.keys(plan).some(k=>audio.plan?.[k]!==plan[k]))throw new Error('Invalid staged audio plan');
 if(audio.staged){
  const a=audio.staged;
  if(a.sampleRate!==48000||a.channels!==2||a.totalFrames!==plan.audioFrames||!path.isAbsolute(a.audioFile)||(await fs.stat(a.audioFile)).size!==plan.rawAudioBytes)throw new Error('Invalid staged PCM');
 }
 signal?.throwIfAborted();
 const {binary}=await selectEncoder(resourcesPath,format,{...encoderOptions,signal});
 signal?.throwIfAborted();
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'rfdr-extended-'));
 const output=path.join(directory,'export.'+format);
 let child,lifecycle,completion,failure,count=0,busy=false,finished=false,closed=false,disposal;
 let idleTimer,elapsedTimer,termination,active,audioDisposed=false;
 let rejectStop;
 const stopped=new Promise((_,reject)=>{rejectStop=reject;});stopped.catch(()=>{});
 function clearTimers(){clearTimeout(idleTimer);clearTimeout(elapsedTimer);}
 function stop(error){failure??=error;clearTimers();rejectStop(failure);if(lifecycle&&!termination){termination=lifecycle.terminate();termination.catch(()=>{});} }
 const onAbort=()=>stop(signal.reason??new Error('Export aborted'));
 function resetIdle(){clearTimeout(idleTimer);idleTimer=setTimeout(()=>stop(new Error('Encoder inactivity timeout')),idleMs);}
 async function releaseAudio(){if(!audioDisposed){await audio.dispose();audioDisposed=true;}}
 function ensure(){signal?.throwIfAborted();if(failure)throw failure;if(closed||finished)throw new Error('Extended sink unavailable');}
 function launch(){
  const args=buildEncodingArgs({format,width,height,fps,hasAudio:!!audio.staged,audioChannels:2,audioFile:audio.staged?.audioFile,output});
  child=spawnProcess(binary,args,{shell:false,stdio:['pipe','ignore','pipe'],windowsHide:true});
  lifecycle=createExtendedExportProcessLifecycle(child,{timeoutMs:terminationMs});
  resetIdle();elapsedTimer=setTimeout(()=>stop(new Error('Encoder elapsed timeout')),elapsedMs);
  child.stdin.on('error',e=>{failure??=e;});
  let stderr='';
  child.stderr?.on('data',b=>{stderr=(stderr+b.toString()).slice(-4096);});
  completion=new Promise((resolve,reject)=>{
   child.on('error',e=>{failure??=e;reject(e);});
   child.once('close',code=>{clearTimers();if(code===0)resolve();else{failure??=new Error('FFmpeg failed: '+stderr);reject(failure);}});
  });
  completion.catch(()=>{});
 }
 async function writeFrameInner(frame){
  ensure();if(busy||count>=frameCount||frame.index!==count||!(frame.pixels instanceof Uint8Array)||frame.pixels.byteLength!==width*height*4)throw new Error('Invalid extended frame');
  busy=true;
  try{
   if(!child)launch();
   const bytes=Buffer.from(frame.pixels.buffer,frame.pixels.byteOffset,frame.pixels.byteLength);
   await Promise.race([stopped,new Promise((resolve,reject)=>child.stdin.write(bytes,e=>e?reject(e):resolve()))]);
   ensure();count++;resetIdle();
  }catch(e){failure??=e;throw e;}finally{busy=false;}
 }
 async function finishInner(){
  ensure();if(busy||count!==frameCount)throw new Error('Incomplete extended video');
  busy=true;
  try{
   child.stdin.end();await Promise.race([completion,stopped]);ensure();
   const stat=await fs.stat(output);if(!stat.isFile())throw new Error('Invalid encoded file');
   validateExtendedEncodedBytes(stat.size);
   await releaseAudio();ensure();finished=true;signal?.removeEventListener('abort',onAbort);
   return Object.freeze({output,bytes:stat.size,format});
  }catch(e){failure??=e;throw e;}finally{busy=false;}
 }
 function track(work){const p=work();if(busy){active=p;p.finally(()=>{if(active===p)active=null;}).catch(()=>{});}return p;}
 function writeFrame(frame){return busy?Promise.reject(new Error('Extended sink busy')):track(()=>writeFrameInner(frame));}
 function finish(){return busy?Promise.reject(new Error('Extended sink busy')):track(finishInner);}
 signal?.addEventListener('abort',onAbort,{once:true});if(signal?.aborted)onAbort();
 function dispose(){
  if(disposal)return disposal;
  closed=true;signal?.removeEventListener('abort',onAbort);stop(new Error('Sink disposed'));
  disposal=Promise.resolve().then(async()=>{
   if(termination){try{await termination;}finally{termination=null;}}else await lifecycle?.terminate();
   await active?.catch(()=>{});
   await releaseAudio();
   await fs.rm(directory,{recursive:true,force:true});
  }).catch(e=>{disposal=null;throw e;});
  return disposal;
 }
 return Object.freeze({writeFrame,finish,dispose,stats:()=>Object.freeze({count,finished,closed,processClosed:lifecycle?.stats().closed??true})});
}
module.exports={createExtendedFfmpegSink};
