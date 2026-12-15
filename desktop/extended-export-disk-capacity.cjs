// Internal planning only; no production export route uses this module.
const fs=require('node:fs/promises');
const path=require('node:path');
const {stereoBytes}=require('./stereo-capacity.cjs');
const DEFAULT_RESERVE_BYTES=1024**3;
function bytes(value,name,minimum=0){
 if(!Number.isSafeInteger(value)||value<minimum)throw new RangeError('Invalid '+name);
 return value;
}
function planExtendedExportDisk({totalFrames,encodedBytes,reserveBytes=DEFAULT_RESERVE_BYTES}={}){
 const rawAudioBytes=stereoBytes(totalFrames);
 bytes(encodedBytes,'encoded allowance',1);
 bytes(reserveBytes,'safety reserve',DEFAULT_RESERVE_BYTES);
 const requiredBytes=bytes(rawAudioBytes+encodedBytes+reserveBytes,'total disk allowance',1);
 return Object.freeze({rawAudioBytes,encodedBytes,reserveBytes,requiredBytes});
}
async function preflightExtendedExportDisk({directory,totalFrames,encodedBytes,reserveBytes,signal}={},statfs=fs.statfs){
 const plan=planExtendedExportDisk({totalFrames,encodedBytes,reserveBytes});
 if(typeof directory!=='string'||!path.isAbsolute(directory))throw new TypeError('Absolute temporary directory required');
 signal?.throwIfAborted();
 const stats=await statfs(directory,{bigint:true});
 signal?.throwIfAborted();
 if(typeof stats?.bavail!=='bigint'||typeof stats?.bsize!=='bigint'||stats.bavail<0n||stats.bsize<=0n)throw new Error('Invalid filesystem capacity');
 const availableBytes=stats.bavail*stats.bsize;
 if(availableBytes<BigInt(plan.requiredBytes)){
  const error=new Error('Insufficient temporary disk space for extended export');
  error.code='ERR_EXPORT_DISK_SPACE';
  throw error;
 }
 return Object.freeze({...plan,availableBytes});
}
module.exports={DEFAULT_RESERVE_BYTES,planExtendedExportDisk,preflightExtendedExportDisk};
