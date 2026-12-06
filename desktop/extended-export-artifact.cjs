/** Main-process-only extended MP4/MOV artifact ownership. No IPC registration. */
const fs=require('node:fs/promises');
const path=require('node:path');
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
 records.set(artifact,{directory,file,root,stat,state:'owned',pending:null});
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
function disposeExtendedArtifact(artifact){
 const r=recordFor(artifact);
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
module.exports={createExtendedArtifact,inspectExtendedArtifact,disposeExtendedArtifact};
