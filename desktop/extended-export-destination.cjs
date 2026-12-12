/** Isolated destination preflight; no file creation or production registration. */
const fs=require('node:fs/promises');
const path=require('node:path');
const {exportCapacity,validateExtendedEncodedBytes}=require('./extended-export-capacity.cjs');
const records=new WeakMap();
function sameDirectory(a,b){return b.isDirectory()&&a.dev===b.dev&&a.ino===b.ino;}
async function absent(file){
 try{await fs.lstat(file);}catch(error){if(error.code==='ENOENT')return;throw error;}
 const error=new Error('Extended export destination already exists');error.code='EEXIST';throw error;
}
async function capacity(directory,requiredBytes,signal,statfs){
 signal?.throwIfAborted();
 const stats=await statfs(directory,{bigint:true});
 signal?.throwIfAborted();
 if(typeof stats?.bavail!=='bigint'||typeof stats?.bsize!=='bigint'||stats.bavail<0n||stats.bsize<=0n)throw Error('Invalid destination filesystem capacity');
 const availableBytes=stats.bavail*stats.bsize;
 if(availableBytes<BigInt(requiredBytes)){
  const error=new Error('Insufficient destination disk space for extended export');error.code='ERR_EXPORT_DISK_SPACE';throw error;
 }
 return availableBytes;
}
async function preflightExtendedDestination({destination,format,size,signal}={},statfs=fs.statfs){
 validateExtendedEncodedBytes(size);
 if(!['mp4','mov'].includes(format)||typeof destination!=='string'||!path.isAbsolute(destination)||destination.includes('\0')||path.normalize(destination)!==destination||destination.endsWith(path.sep)||path.extname(destination).toLowerCase()!=='.'+format)throw new TypeError('Invalid extended export destination');
 signal?.throwIfAborted();
 const requestedParent=path.dirname(destination);
 // Resolve platform aliases (e.g. /var on macOS) once; operate on the canonical parent.
 const directory=await fs.realpath(requestedParent);
 const root=await fs.lstat(directory);
 if(!root.isDirectory())throw Error('Invalid destination directory');
 const file=path.join(directory,path.basename(destination));
 await absent(file);
 const requiredBytes=size+exportCapacity.RESERVE_BYTES;
 const availableBytes=await capacity(directory,requiredBytes,signal,statfs);
 const plan=Object.freeze({destination:file,directory,format,size,reserveBytes:exportCapacity.RESERVE_BYTES,requiredBytes,availableBytes});
 records.set(plan,{root,requestedParent});
 await verifyExtendedDestination(plan,{signal});
 return plan;
}
async function verifyExtendedDestination(plan,{signal,remainingBytes,checkSpace=false}={},statfs=fs.statfs){
 const record=records.get(plan);
 if(!record)throw new TypeError('Invalid extended destination plan');
 signal?.throwIfAborted();
 if(await fs.realpath(record.requestedParent)!==plan.directory||await fs.realpath(plan.directory)!==plan.directory||!sameDirectory(record.root,await fs.lstat(plan.directory)))throw Error('Extended destination directory changed');
 await absent(plan.destination);
 if(checkSpace){
  if(!Number.isSafeInteger(remainingBytes)||remainingBytes<0||remainingBytes>plan.size)throw new RangeError('Invalid remaining delivery bytes');
  await capacity(plan.directory,remainingBytes+plan.reserveBytes,signal,statfs);
  // Capacity is asynchronous; recheck identity and absence after it returns.
  await verifyExtendedDestination(plan,{signal});
 }
 signal?.throwIfAborted();
}
module.exports={preflightExtendedDestination,verifyExtendedDestination};
