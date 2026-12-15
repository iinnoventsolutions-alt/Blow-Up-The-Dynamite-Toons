/** D8-D3-B3 isolated composition. Caller owns returned staged audio. */
const fs=require('node:fs/promises');
const os=require('node:os');
const {planExtendedExport}=require('./extended-export-capacity.cjs');
const {stageGuardedExtendedStereoAudio}=require('./guarded-extended-stereo-staging.cjs');
async function stageExtendedIpcAudio({ipc,geometry,signal}={},statfs=fs.statfs){
 const audioPlan=planExtendedExport({...geometry,hasAudio:true});
 signal?.throwIfAborted();
 const session=ipc.createSession();
 let closed=false,staged=null;
 const close=()=>{if(!closed){closed=true;session.close();}};
 try{
  const metadata=await session.begin(audioPlan.audioFrames,signal);
  signal?.throwIfAborted();
  const plan=metadata===null?planExtendedExport({...geometry,hasAudio:false}):audioPlan;
  if(metadata===null){
   const stats=await statfs(os.tmpdir(),{bigint:true});
   signal?.throwIfAborted();
   if(typeof stats?.bavail!=='bigint'||typeof stats?.bsize!=='bigint'||stats.bavail<0n||stats.bsize<=0n)throw new Error('Invalid filesystem capacity');
   if(stats.bavail*stats.bsize<BigInt(plan.requiredBytes)){
    const error=new Error('Insufficient temporary disk space for extended export');error.code='ERR_EXPORT_DISK_SPACE';throw error;
   }
  }else{
   staged=await stageGuardedExtendedStereoAudio({
    transport:{begin:async frames=>{if(frames!==plan.audioFrames)throw new Error('Audio plan mismatch');return metadata;},read:(...args)=>session.read(...args),close},
    totalFrames:plan.audioFrames,encodedBytes:plan.encodedBytes,reserveBytes:plan.reserveBytes,signal
   },statfs);
   if(!staged)throw new Error('Missing staged audio');
  }
  signal?.throwIfAborted();
  return Object.freeze({plan,staged,async dispose(){await staged?.dispose();}});
 }catch(error){
  try{await staged?.dispose();}catch(cleanup){throw new AggregateError([error,cleanup],'Extended audio staging cleanup failed');}
  throw error;
 }finally{close();}
}
module.exports={stageExtendedIpcAudio};
