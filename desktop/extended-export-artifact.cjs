/** Main-process-only extended MP4/MOV artifact ownership. No IPC registration. */
const fs=require('node:fs/promises');
const path=require('node:path');
const {constants}=require('node:fs');
const {validateExtendedEncodedBytes}=require('./extended-export-capacity.cjs');
const records=new WeakMap();
function same(a,b){return a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;}
async function createExtendedArtifact({directory,format,validatedStat,signal}){
 signal?.throwIfAborted();
 if(!['mp4','mov'].includes(format)||typeof directory!=='string'||!path.isAbsolute(directory)||!validatedStat?.isFile())throw new TypeError('Invalid extended artifact acquisition');
 const root=await fs.lstat(directory);
 if(!root.isDirectory())throw Error('Invalid artifact workspace');
 const file=path.join(directory,'export.'+format);
 const stat=await fs.lstat(file);
 validateExtendedEncodedBytes(stat.size);
 if(!stat.isFile()||!same(stat,validatedStat))throw Error('Validated artifact changed');
 signal?.throwIfAborted();
 const artifact=Object.freeze({format,size:stat.size});
 records.set(artifact,{directory,file,root,stat,state:'owned',pending:null,lease:null});
 return artifact;
}
function recordFor(artifact){const r=records.get(artifact);if(!r)throw new TypeError('Invalid extended artifact');return r;}
async function inspectExtendedArtifact(artifact,format,{signal}={}){
 const r=recordFor(artifact);
 signal?.throwIfAborted();
 if(r.state!=='owned'||artifact.format!==format)throw Error('Extended artifact unavailable');
 const root=await fs.lstat(r.directory),stat=await fs.lstat(r.file);
 signal?.throwIfAborted();
 if(r.state!=='owned'||!root.isDirectory()||root.dev!==r.root.dev||root.ino!==r.root.ino||!stat.isFile()||!same(stat,r.stat))throw Error('Extended artifact changed');
 return r.file;
}
// The lease owns a verified open descriptor, never a caller-supplied path.
async function acquireExtendedArtifactLease(artifact,format,{signal}={}){
 const r=recordFor(artifact);
 signal?.throwIfAborted();
 if(r.state!=='owned'||r.lease||artifact.format!==format)throw Error('Extended artifact lease unavailable');
 const token={};r.lease=token;
 let handle,releasePending,released=false,closing=false;
 async function release(){
  if(released)return;
  closing=true;
  if(!releasePending)releasePending=Promise.resolve().then(async()=>{
   if(handle&&handle.fd!==-1)await handle.close();
   released=true;
   if(r.lease===token)r.lease=null;
  }).finally(()=>{releasePending=null;});
  return releasePending;
 }
 token.recover=()=>closing?release():Promise.reject(Error('Extended artifact delivery lease active'));
 async function verify(){
  signal?.throwIfAborted();
  if(released||closing||r.lease!==token)throw Error('Extended artifact lease unavailable');
  await inspectExtendedArtifact(artifact,format,{signal});
  const stat=await handle.stat();
  signal?.throwIfAborted();
  if(released||closing||r.lease!==token||!stat.isFile()||!same(stat,r.stat))throw Error('Extended artifact changed');
 }
 try{
  const file=await inspectExtendedArtifact(artifact,format,{signal});
  handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  await verify();
  return Object.freeze({format,size:artifact.size,async read(buffer,offset,length,position){
   signal?.throwIfAborted();
   if(released||closing||r.lease!==token)throw Error('Extended artifact lease unavailable');
   if(!Buffer.isBuffer(buffer)||![offset,length,position].every(Number.isSafeInteger)||offset<0||length<1||length>4*1024**2||offset+length>buffer.length||position<0||position+length>artifact.size)throw new RangeError('Invalid artifact read');
   const result=await handle.read(buffer,offset,length,position);
   signal?.throwIfAborted();
   return result.bytesRead;
  },verify,release});
 }catch(error){
  try{await release();}catch(cleanup){throw new AggregateError([error,cleanup],'Artifact lease acquisition cleanup failed',{cause:error});}
  throw error;
 }
}
// Recovery is permitted only after release has begun, never for a live lease.
function recoverExtendedArtifactLease(artifact){
 const r=recordFor(artifact);
 return r.lease?r.lease.recover():Promise.resolve();
}
function disposeExtendedArtifact(artifact){
 const r=recordFor(artifact);
 if(r.lease)return Promise.reject(new Error('Extended artifact delivery lease active'));
 if(r.pending)return r.pending;
 if(r.state==='disposed')return Promise.resolve();
 r.state='disposing';
 r.pending=Promise.resolve().then(async()=>{
  let root;
  try{root=await fs.lstat(r.directory);}catch(e){if(e.code!=='ENOENT')throw e;}
  if(root){
   if(!root.isDirectory()||root.dev!==r.root.dev||root.ino!==r.root.ino)throw Error('Artifact workspace replaced');
   await fs.rm(r.directory,{recursive:true,force:true});
  }
  r.state='disposed';
 }).finally(()=>{r.pending=null;});
 return r.pending;
}
module.exports={createExtendedArtifact,inspectExtendedArtifact,acquireExtendedArtifactLease,recoverExtendedArtifactLease,disposeExtendedArtifact};
