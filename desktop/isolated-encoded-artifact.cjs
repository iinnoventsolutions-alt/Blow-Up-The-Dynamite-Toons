/** Main-process-only encoded output ownership. Never expose artifacts through IPC. */
const fs=require('node:fs/promises');
const path=require('node:path');
const records=new WeakMap();
const MAX_BYTES=512*1024*1024;
async function createEncodedArtifact({directory,format}){
 if(!['webm','mp4','mov'].includes(format)||!path.isAbsolute(directory))throw new TypeError('Invalid artifact location');
 const file=path.join(directory,'export.'+format);
 const stat=await fs.lstat(file);
 if(!stat.isFile()||stat.size<1||stat.size>MAX_BYTES)throw new RangeError('Invalid encoded output');
 const artifact=Object.freeze({format,size:stat.size});
 records.set(artifact,{file,directory,stat,disposal:null});
 return artifact;
}
function isEncodedArtifact(value){return records.has(value)}
async function inspectEncodedArtifact(artifact,format){
 const record=records.get(artifact);
 if(!record||record.disposal||artifact.format!==format)throw new TypeError('Invalid encoded artifact');
 const stat=await fs.lstat(record.file);
 if(record.disposal||!stat.isFile()||stat.size!==artifact.size||stat.dev!==record.stat.dev||stat.ino!==record.stat.ino||stat.mtimeMs!==record.stat.mtimeMs)throw new Error('Encoded artifact changed');
 return record.file;
}
function disposeEncodedArtifact(artifact){
 const record=records.get(artifact);
 if(!record)throw new TypeError('Invalid encoded artifact');
 if(!record.disposal)record.disposal=fs.rm(record.directory,{recursive:true,force:true});
 return record.disposal;
}
module.exports={createEncodedArtifact,isEncodedArtifact,inspectEncodedArtifact,disposeEncodedArtifact};
