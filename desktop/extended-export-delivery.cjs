/** Isolated bounded delivery staging. Exclusive publication; no production registration. */
const fs=require('node:fs/promises');
const path=require('node:path');
const {constants}=require('node:fs');
const {createHash}=require('node:crypto');
const {acquireExtendedArtifactLease,recoverExtendedArtifactLease}=require('./extended-export-artifact.cjs');
const {preflightExtendedDestination,verifyExtendedDestination}=require('./extended-export-destination.cjs');
const CHUNK=4*1024**2;
const records=new WeakMap();
const stagingAttempts=new WeakMap();
function same(a,b){return a.dev===b.dev&&a.ino===b.ino;}
async function removeWorkspace(directory,root){
 const current=await fs.lstat(directory).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
 if(!current)return;
 if(!current.isDirectory()||!same(root,current))throw Error('Delivery workspace replaced');
 await fs.rm(directory,{recursive:true,force:true});
}
// Keep failed attempts reachable by the source artifact until cleanup succeeds.
function recoverFailedExtendedDelivery(artifact){
 const a=stagingAttempts.get(artifact);
 if(!a)return Promise.resolve();
 if(a.active)return Promise.reject(Error('Delivery staging active'));
 if(a.pending)return a.pending;
 a.pending=Promise.resolve().then(async()=>{
  await a.cleanup();
  stagingAttempts.delete(artifact);
 }).finally(()=>{a.pending=null;});
 return a.pending;
}
async function stageExtendedDelivery({artifact,format,destination,signal}={},statfs=fs.statfs){
 if(!artifact||typeof artifact!=='object')throw new TypeError('Invalid extended artifact');
 if(stagingAttempts.has(artifact))throw Error('Delivery staging or recovery pending');
 let lease,directory,root,handle,plan,file,finalStat,digest;
 let failure,failed=false,sourcePending=false;
 async function closeResources(){
  const errors=[];
  if(handle)try{if(handle.fd!==-1)await handle.close();handle=null;}catch(e){errors.push(e);}
  if(sourcePending)try{
   if(lease)await lease.release();else await recoverExtendedArtifactLease(artifact);
   sourcePending=false;
  }catch(e){errors.push(e);}
  return errors;
 }
 async function removePartial(){
  if(!directory)return;
  if(!root)throw Error('Delivery workspace identity unavailable; refusing removal');
  await removeWorkspace(directory,root);
  directory=null;
 }
 const attempt={active:true,pending:null,async cleanup(){
  const errors=await closeResources();
  if(!handle)try{await removePartial();}catch(e){errors.push(e);}
  if(errors.length)throw new AggregateError(errors,'Delivery staging recovery incomplete');
 }};
 stagingAttempts.set(artifact,attempt);
 try{
  try{lease=await acquireExtendedArtifactLease(artifact,format,{signal});sourcePending=true;}
  catch(error){
   // Only acquisition's own cleanup failure can leave a recoverable lease.
   if(error instanceof AggregateError&&error.message==='Artifact lease acquisition cleanup failed')sourcePending=true;
   throw error;
  }
  plan=await preflightExtendedDestination({destination,format,size:lease.size,signal},statfs);
  await verifyExtendedDestination(plan,{signal});
  directory=await fs.mkdtemp(path.join(plan.directory,'.rfdr-delivery-'));
  root=await fs.lstat(directory);
  if(!root.isDirectory())throw Error('Invalid delivery workspace');
  file=path.join(directory,'payload');
  handle=await fs.open(file,constants.O_CREAT|constants.O_EXCL|constants.O_RDWR|constants.O_NOFOLLOW,0o600);
  const initial=await handle.stat();
  const buffer=Buffer.allocUnsafe(CHUNK);
  const sourceHash=createHash('sha256');
  let position=0;
  while(position<lease.size){
   await verifyExtendedDestination(plan,{signal,remainingBytes:lease.size-position,checkSpace:true},statfs);
   const length=Math.min(CHUNK,lease.size-position);
   const n=await lease.read(buffer,0,length,position);
   if(n<1||n>length)throw Error('Unexpected artifact read length');
   sourceHash.update(buffer.subarray(0,n));
   let written=0;
   while(written<n){
    signal?.throwIfAborted();
    const {bytesWritten}=await handle.write(buffer,written,n-written,position+written);
    if(bytesWritten<1||bytesWritten>n-written)throw Error('Incomplete delivery write');
    written+=bytesWritten;
   }
   position+=n;
  }
  await lease.verify();
  await handle.sync();
  const before=await handle.stat();
  if(!before.isFile()||!same(initial,before)||before.size!==lease.size)throw Error('Invalid staged delivery size');
  const copyHash=createHash('sha256');
  for(let offset=0;offset<lease.size;){
   signal?.throwIfAborted();
   const {bytesRead}=await handle.read(buffer,0,Math.min(CHUNK,lease.size-offset),offset);
   if(bytesRead<1)throw Error('Incomplete staged delivery read');
   copyHash.update(buffer.subarray(0,bytesRead));offset+=bytesRead;
  }
  digest=sourceHash.digest('hex');
  if(copyHash.digest('hex')!==digest)throw Error('Staged delivery integrity mismatch');
  await lease.verify();
  await verifyExtendedDestination(plan,{signal,remainingBytes:0,checkSpace:true},statfs);
  finalStat=await fs.lstat(file);
  if(!finalStat.isFile()||!same(before,finalStat)||finalStat.size!==before.size||finalStat.mtimeMs!==before.mtimeMs||finalStat.ctimeMs!==before.ctimeMs)throw Error('Staged delivery changed');
  const currentRoot=await fs.lstat(directory);
  if(!currentRoot.isDirectory()||!same(root,currentRoot))throw Error('Delivery workspace replaced');
  signal?.throwIfAborted();
 }catch(e){failed=true;failure=e;}
 const cleanup=await closeResources();
 if(failed||cleanup.length||signal?.aborted){
  if(!failed)failure=signal?.reason??Error('Delivery staging cleanup failed');
  if(!handle)try{await removePartial();}catch(e){cleanup.push(e);}
  attempt.active=false;
  if(!handle&&!sourcePending&&!directory)stagingAttempts.delete(artifact);
  if(cleanup.length)throw new AggregateError([failure,...cleanup],'Delivery staging failed',{cause:failure});
  throw failure;
 }
 stagingAttempts.delete(artifact);
 const staged=Object.freeze({format,size:lease.size,sha256:digest});
 records.set(staged,{plan,directory,root,file,stat:finalStat,pending:null,disposed:false,publishing:null,published:false,disposing:false});
 return staged;
}
// link() is the commitment point: never remove the final destination on cleanup.
function publishStagedDelivery(staged,{signal}={},statfs=fs.statfs){
 const r=records.get(staged);
 if(!r)return Promise.reject(new TypeError('Invalid staged delivery'));
 if(r.disposed||r.disposing||r.publishing||r.published)return Promise.reject(Error('Staged delivery publication unavailable'));
 r.publishing=Promise.resolve().then(async()=>{
  await verifyExtendedDestination(r.plan,{signal,remainingBytes:0,checkSpace:true},statfs);
  const root=await fs.lstat(r.directory);
  if(!root.isDirectory()||!same(root,r.root))throw Error('Delivery workspace replaced');
  const stat=await fs.lstat(r.file);
  if(!stat.isFile()||!same(stat,r.stat)||stat.size!==r.stat.size||stat.mtimeMs!==r.stat.mtimeMs||stat.ctimeMs!==r.stat.ctimeMs)throw Error('Staged delivery changed');
  await verifyExtendedDestination(r.plan,{signal});
  // Recheck source identity after the final destination verification.
  const finalRoot=await fs.lstat(r.directory),finalFile=await fs.lstat(r.file);
  if(!finalRoot.isDirectory()||!same(finalRoot,r.root))throw Error('Delivery workspace replaced');
  if(!finalFile.isFile()||!same(finalFile,r.stat)||finalFile.size!==r.stat.size||finalFile.mtimeMs!==r.stat.mtimeMs||finalFile.ctimeMs!==r.stat.ctimeMs)throw Error('Staged delivery changed');
  signal?.throwIfAborted();
  await fs.link(r.file,r.plan.destination);
  r.published=true;
  // Once committed, cancellation cannot turn success into failure.
  let cleanupPending=false;
  try{await removeWorkspace(r.directory,r.root);r.disposed=true;}
  catch{cleanupPending=true;}
  return Object.freeze({destination:r.plan.destination,format:staged.format,size:staged.size,sha256:staged.sha256,published:true,cleanupPending});
 }).finally(()=>{r.publishing=null;});
 return r.publishing;
}
function disposeStagedDelivery(staged){
 const r=records.get(staged);
 if(!r)throw new TypeError('Invalid staged delivery');
 if(r.publishing)return Promise.reject(Error('Staged delivery publication active'));
 if(r.pending)return r.pending;
 if(r.disposed)return Promise.resolve();
 r.disposing=true;
 r.pending=removeWorkspace(r.directory,r.root).then(()=>{r.disposed=true;}).finally(()=>{r.pending=null;});
 return r.pending;
}
module.exports={stageExtendedDelivery,publishStagedDelivery,disposeStagedDelivery,recoverFailedExtendedDelivery};
