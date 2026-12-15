/** D8-D3-D6-C3-A: trusted main-side transport seam; no IPC registration. */
const {createExtendedStereoChunkTransport}=require('./isolated-stereo-chunk-transport.cjs');
const {planExtendedExport}=require('./extended-export-capacity.cjs');
function createGuardedMainTransport(session,renderer,{timeoutMs=30000}={}){
 if(!session?.signal||!session.id||!session.revision||!renderer||!['frame','beginAudio','readAudio','close'].every(k=>typeof renderer[k]==='function'))throw TypeError('Invalid guarded transport dependencies');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw RangeError('Invalid transport timeout');
 const {id,revision,frameCount,input:{width,height,fps}}=session;
 const geometry=Object.freeze({width,height,fps,frameCount});
 const plan=planExtendedExport({...geometry,hasAudio:true});
 const controller=new AbortController(),signal=AbortSignal.any([session.signal,controller.signal]);
 const identity=Object.freeze({id,revision});
 let busy=false,next=0,audioCreated=false,audioClosed=false,audioComplete=false,audioTotal=0,audioNext=0,closed=false;
 async function invoke(method,data,requestSignal){
  if(closed||busy)throw Error('Guarded transport unavailable');
  const lifetime=requestSignal?AbortSignal.any([signal,requestSignal]):signal;
  lifetime.throwIfAborted();busy=true;
  let timer,abort;
  try{
   const deadline=new Promise((_,reject)=>{abort=()=>reject(lifetime.reason);lifetime.addEventListener('abort',abort,{once:true});timer=setTimeout(()=>reject(Error('Guarded renderer timeout')),timeoutMs);});
   const result=await Promise.race([deadline,Promise.resolve().then(()=>{lifetime.throwIfAborted();return renderer[method]({...identity,...data});})]);
   lifetime.throwIfAborted();return result;
  }catch(error){controller.abort(error);throw error;}
  finally{clearTimeout(timer);lifetime.removeEventListener('abort',abort);busy=false;}
 }
 const stereo=createExtendedStereoChunkTransport((kind,data,s)=>invoke(kind==='stereo-begin'?'beginAudio':'readAudio',data,s));
 const ipc=Object.freeze({createSession(){
  if(closed||audioCreated)throw Error('Guarded audio session unavailable');
  audioCreated=true;
  return Object.freeze({
   async begin(total,s){try{if(total!==plan.audioFrames)throw Error('Audio plan mismatch');const result=await stereo.begin(total,s);audioTotal=result?.totalFrames??0;audioComplete=result===null;return result;}catch(error){controller.abort(error);throw error;}},
   async read(start,s){try{const result=await stereo.read(start,s);audioNext+=result.frameCount;audioComplete=audioNext===audioTotal;return result;}catch(error){controller.abort(error);throw error;}},
   close(){audioClosed=true;stereo.close();}
  });
 }});
 async function renderFrame(index,s){
  if(!audioClosed||!audioComplete||index!==next||next>=frameCount)throw Error('Invalid guarded frame sequence');
  try{
   const f=await invoke('frame',{index},s);
   if(!f||f.id!==id||f.revision!==revision||f.index!==index||f.width!==width||f.height!==height||f.timestampUs!==Math.round(index*1e6/fps)||!(f.pixels instanceof Uint8Array)||f.pixels.byteLength!==width*height*4)throw Error('Invalid guarded frame reply');
   next++;return {index,timestampUs:f.timestampUs,pixels:new Uint8Array(f.pixels)};
  }catch(error){controller.abort(error);throw error;}
 }
 let closing;
 function close(){
  if(closing)return closing;
  closed=true;controller.abort();stereo.close();
  closing=Promise.resolve().then(()=>renderer.close()).catch(error=>{closing=null;throw error;});
  return closing;
 }
 return Object.freeze({geometry,ipc,renderFrame,close,stats:()=>Object.freeze({closed,busy,next,audioComplete,audioClosed,aborted:signal.aborted})});
}
module.exports={createGuardedMainTransport};
