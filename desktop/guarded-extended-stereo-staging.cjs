// Internal guarded entry point; legacy and existing isolated staging remain unchanged.
const os=require('node:os');
const {capacity}=require('./stereo-capacity.cjs');
const {preflightExtendedExportDisk}=require('./extended-export-disk-capacity.cjs');
const {stageExtendedStereoAudio}=require('./isolated-stereo-audio-staging.cjs');
async function stageGuardedExtendedStereoAudio({transport,totalFrames,encodedBytes,reserveBytes,signal,maxRawBytes=capacity.MAX_RAW_AUDIO_BYTES}={},statfs){
 if(!transport||typeof transport.begin!=='function'||typeof transport.read!=='function'||typeof transport.close!=='function')throw new TypeError('Stereo transport required');
 try{
  if(!Number.isSafeInteger(maxRawBytes)||maxRawBytes<1||maxRawBytes>capacity.MAX_RAW_AUDIO_BYTES||totalFrames*capacity.BYTES_PER_FRAME>maxRawBytes)throw new RangeError('Stereo disk budget exceeded');
  await preflightExtendedExportDisk({directory:os.tmpdir(),totalFrames,encodedBytes,reserveBytes,signal},statfs);
  signal?.throwIfAborted();
 }catch(error){
  transport.close();
  throw error;
 }
 try{
  return await stageExtendedStereoAudio({transport,totalFrames,signal,maxRawBytes});
 }catch(error){
  if(error?.code==='ENOSPC'||error?.code==='EDQUOT'){
   const failure=new Error('Temporary disk space exhausted during extended audio staging',{cause:error});
   failure.code='ERR_EXPORT_DISK_SPACE';
   throw failure;
  }
  throw error;
 }
}
module.exports={stageGuardedExtendedStereoAudio};
