/** D8-D3-C1: isolated extended MP4/MOV sink. No production registration. */
const fs=require('node:fs/promises');
const {createExtendedArtifact,disposeExtendedArtifact}=require('./extended-export-artifact.cjs');
const os=require('node:os');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {validateExtendedContainer}=require('./extended-mp4-mov-combined-validator.cjs');
const {selectExtendedExportEncoder}=require('./isolated-export-encoder-router.cjs');
const {rgbaToYuv420p}=require('./native-yuv420p.cjs');
const {buildEncodingArgs}=require('./isolated-export-encoding-profile.cjs');
const {exportCapacity,planExtendedExport,validateExtendedEncodedBytes}=require('./extended-export-capacity.cjs');
const {createExtendedExportProcessLifecycle}=require('./extended-export-process-lifecycle.cjs');
async function createExtendedFfmpegSink({resourcesPath,geometry,format,audio,signal,encoderOptions,spawnProcess=spawn,selectEncoder=selectExtendedExportEncoder,idleMs=exportCapacity.ENCODE_IDLE_MS,elapsedMs=exportCapacity.MAX_ENCODE_ELAPSED_MS,terminationMs=5000,monitorMs=1000,statfs=fs.statfs,statOutput=fs.lstat,maxEncodedBytes=exportCapacity.MAX_ENCODED_BYTES}){
 if(!Number.isSafeInteger(maxEncodedBytes)||maxEncodedBytes<1||maxEncodedBytes>exportCapacity.MAX_ENCODED_BYTES)throw new RangeError('Invalid encoded output ceiling');
 if(!Number.isSafeInteger(idleMs)||idleMs<1||idleMs>exportCapacity.ENCODE_IDLE_MS||!Number.isSafeInteger(elapsedMs)||elapsedMs<idleMs||elapsedMs>exportCapacity.MAX_ENCODE_ELAPSED_MS||!Number.isSafeInteger(terminationMs)||terminationMs<1||terminationMs>5000)throw new RangeError('Invalid lifecycle timeout');
 if(!Number.isSafeInteger(monitorMs)||monitorMs<1||monitorMs>1000)throw new RangeError('Invalid monitoring interval');
 if(!['mp4','mov'].includes(format))throw new Error('Extended MP4/MOV only');
 geometry=Object.freeze({...geometry});
 const {width,height,fps,frameCount}=geometry;
 const validationAbort=new AbortController();
 const plan=planExtendedExport({...geometry,hasAudio:!!audio?.staged});
 if(!audio||typeof audio.dispose!=='function'||Object.keys(plan).some(k=>audio.plan?.[k]!==plan[k]))throw new Error('Invalid staged audio plan');
 if(audio.staged){
  const a=audio.staged;
  if(a.sampleRate!==48000||a.channels!==2||a.totalFrames!==plan.audioFrames||!path.isAbsolute(a.audioFile)||(await fs.stat(a.audioFile)).size!==plan.rawAudioBytes)throw new Error('Invalid staged PCM');
 }
 signal?.throwIfAborted();
 // Only the trusted desktop encoder selection controls the internal input format.
 const {binary,inputPixelFormat='rgba'}=await selectEncoder(resourcesPath,format,{...encoderOptions,signal});
 if(!['rgba','yuv420p'].includes(inputPixelFormat))throw new Error('Invalid native encoder input format');
 signal?.throwIfAborted();
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'rfdr-extended-'));
 const output=path.join(directory,'export.'+format);
 let child,lifecycle,completion,failure,count=0,busy=false,finished=false,closed=false,disposal;
 let validatedStat,artifact,handedOff=false;
 let monitorTimer,monitorWork,monitorStopped=false,inputEnded=false;
 let idleTimer,elapsedTimer,termination,active,audioDisposed=false;
 let rejectStop;
 const stopped=new Promise((_,reject)=>{rejectStop=reject;});stopped.catch(()=>{});
 function clearTimers(){clearTimeout(idleTimer);clearTimeout(elapsedTimer);clearTimeout(monitorTimer);monitorStopped=true;}
 function stop(error){failure??=error;validationAbort.abort(failure);clearTimers();rejectStop(failure);if(lifecycle&&!termination){termination=lifecycle.terminate();termination.catch(()=>{});} }
 const onAbort=()=>stop(signal.reason??new Error('Export aborted'));
 function resetIdle(){clearTimeout(idleTimer);idleTimer=setTimeout(()=>stop(new Error('Encoder inactivity timeout')),idleMs);}
 async function releaseAudio(){if(!audioDisposed){await audio.dispose();audioDisposed=true;}}
 function ensure(){signal?.throwIfAborted();if(failure)throw failure;if(closed||finished)throw new Error('Extended sink unavailable');}
 async function checkCapacity(){
  let stat;
  try{stat=await statOutput(output);}catch(e){if(e.code!=='ENOENT')throw e;}
  if(stat&&(!stat.isFile()||stat.size>maxEncodedBytes))throw new Error('Extended encoded output ceiling exceeded or invalid file');
  const space=await statfs(directory,{bigint:true});
  if(typeof space?.bavail!=='bigint'||typeof space?.bsize!=='bigint'||space.bavail<0n||space.bsize<=0n)throw new Error('Invalid filesystem capacity');
  if(space.bavail*space.bsize<BigInt(exportCapacity.RESERVE_BYTES))throw new Error('Extended export disk reserve exhausted');
 }
 function scheduleMonitor(){
  if(monitorStopped)return;
  monitorTimer=setTimeout(()=>{
   monitorWork=checkCapacity().catch(e=>{if(!failure)stop(e);}).finally(()=>{monitorWork=null;scheduleMonitor();});
  },monitorMs);
 }
 function launch(){
  const profile=buildEncodingArgs({format,width,height,fps,hasAudio:!!audio.staged,audioChannels:2,audioFile:audio.staged?.audioFile,output,inputPixelFormat});
  const args=Object.freeze([...profile.slice(0,-1),'-fs',String(maxEncodedBytes),profile.at(-1)]);
  child=spawnProcess(binary,args,{shell:false,stdio:['pipe','ignore','pipe'],windowsHide:true});
  lifecycle=createExtendedExportProcessLifecycle(child,{timeoutMs:terminationMs});
  resetIdle();elapsedTimer=setTimeout(()=>stop(new Error('Encoder elapsed timeout')),elapsedMs);
  scheduleMonitor();
  child.stdin.on('error',e=>stop(e));
  let stderr='';
  child.stderr?.on('data',b=>{stderr=(stderr+b.toString()).slice(-4096);});
  completion=new Promise((resolve,reject)=>{
   child.on('error',e=>{stop(e);reject(e);});
   child.once('close',code=>{clearTimers();if(code===0&&inputEnded)resolve();else{stop(new Error('FFmpeg failed or closed early: '+stderr));reject(failure);}});
  });
  completion.catch(()=>{});
 }
 async function writeFrameInner(frame){
  ensure();if(busy||count>=frameCount||frame.index!==count||!(frame.pixels instanceof Uint8Array)||frame.pixels.byteLength!==width*height*4)throw new Error('Invalid extended frame');
  busy=true;
  try{
   if(!child){await Promise.race([stopped,checkCapacity()]);ensure();launch();}
   const bytes=inputPixelFormat==='yuv420p'
    ?await rgbaToYuv420p(frame.pixels,width,height,ensure)
    :Buffer.from(frame.pixels.buffer,frame.pixels.byteOffset,frame.pixels.byteLength);
   ensure();
   await Promise.race([stopped,new Promise((resolve,reject)=>child.stdin.write(bytes,e=>e?reject(e):resolve()))]);
   ensure();count++;resetIdle();
  }catch(e){stop(e);throw e;}finally{busy=false;}
 }
 async function finishInner(){
  ensure();if(busy||count!==frameCount)throw new Error('Incomplete extended video');
  busy=true;
  try{
   inputEnded=true;child.stdin.end();await Promise.race([completion,stopped]);ensure();
   await monitorWork;await checkCapacity();ensure();
   const stat=await fs.lstat(output);if(!stat.isFile())throw new Error('Invalid encoded file');
   validateExtendedEncodedBytes(stat.size);
   if(stat.size>maxEncodedBytes)throw Error('Extended encoded output ceiling exceeded');
   const validated=await validateExtendedContainer(output,{geometry,hasAudio:!!audio.staged,signal:validationAbort.signal});
   ensure();
   const finalStat=await fs.lstat(output);
   if(!finalStat.isFile()||validated.bytes!==stat.size||finalStat.size!==stat.size||finalStat.dev!==stat.dev||finalStat.ino!==stat.ino||finalStat.mtimeMs!==stat.mtimeMs||finalStat.ctimeMs!==stat.ctimeMs)throw Error('Encoded file changed during validation');
   await releaseAudio();ensure();validatedStat=finalStat;finished=true;signal?.removeEventListener('abort',onAbort);
   return Object.freeze({output,bytes:stat.size,format});
  }catch(e){stop(e);throw e;}finally{busy=false;}
 }
 function track(work){const p=work();if(busy){active=p;p.finally(()=>{if(active===p)active=null;}).catch(()=>{});}return p;}
 function writeFrame(frame){return busy?Promise.reject(new Error('Extended sink busy')):track(()=>writeFrameInner(frame));}
 function finish(){return busy?Promise.reject(new Error('Extended sink busy')):track(finishInner);}
 signal?.addEventListener('abort',onAbort,{once:true});if(signal?.aborted)onAbort();
 async function transferInner(){
  signal?.throwIfAborted();
  if(!finished||closed||failure||handedOff||!validatedStat||!lifecycle?.stats().closed)throw Error('Extended artifact transfer unavailable');
  busy=true;
  try{
   artifact=await createExtendedArtifact({directory,format,validatedStat,signal});
   signal?.throwIfAborted();
   if(closed||failure)throw Error('Extended artifact transfer interrupted');
   handedOff=true;
   return artifact;
  }finally{busy=false;}
 }
 function transferArtifact(){return busy?Promise.reject(new Error('Extended sink busy')):track(transferInner);}
 function dispose(){
  if(disposal)return disposal;
  closed=true;signal?.removeEventListener('abort',onAbort);stop(new Error('Sink disposed'));
  disposal=Promise.resolve().then(async()=>{
   if(termination){try{await termination;}finally{termination=null;}}else await lifecycle?.terminate();
   await active?.catch(()=>{});
   await monitorWork;
   await releaseAudio();
   if(!handedOff){if(artifact)await disposeExtendedArtifact(artifact);else await fs.rm(directory,{recursive:true,force:true});}
  }).catch(e=>{disposal=null;throw e;});
  return disposal;
 }
 return Object.freeze({writeFrame,finish,transferArtifact,dispose,stats:()=>Object.freeze({count,finished,closed,processClosed:lifecycle?.stats().closed??true})});
}
module.exports={createExtendedFfmpegSink};
