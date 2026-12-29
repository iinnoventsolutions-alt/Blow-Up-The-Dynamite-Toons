const fs=require('node:fs/promises');
const path=require('node:path');
const {atomicWrite}=require('./persistence.cjs');
const validPath=p=>typeof p==='string'&&p.length<=4096&&!p.includes('\0')&&path.isAbsolute(p)&&path.normalize(p)===p;
function createExportDestinations({filePath,io=fs,write=atomicWrite}){
 let queue=Promise.resolve(),directory;
 let loaded=false;
 async function load(){
  if(loaded)return;
  loaded=true;
  let handle;
  try{
   handle=await io.open(filePath,'r');
   const info=await handle.stat();
   if(!info.isFile()||info.size>8192)return;
   const buffer=Buffer.alloc(8193);
   const {bytesRead}=await handle.read(buffer,0,buffer.length,0);
   if(bytesRead>8192)return;
   const value=JSON.parse(buffer.subarray(0,bytesRead).toString('utf8'));
   if(validPath(value?.directory))directory=value.directory;
  }catch{}finally{try{await handle?.close()}catch{}}
 }
 async function suggest(baseName){
  // This is a suggestion, never a destination authorization.
  if(typeof baseName!=='string'||path.basename(baseName)!==baseName||/[\\/\0]/.test(baseName))return baseName;
  await queue;
  await load();
  try{if(directory&&(await io.stat(directory)).isDirectory())return path.join(directory,baseName);}catch{}
  return baseName;
 }
 function remember(destination){
  if(!validPath(destination))return Promise.resolve();
  const target=path.dirname(destination);
  if(!validPath(target))return Promise.resolve();
  const next=queue.then(async()=>{
   try{
    if(!(await io.stat(target)).isDirectory())return;
    loaded=true;directory=target;
    await write(filePath,JSON.stringify({directory:target}));
   }catch{/* Preference storage must not turn a completed export into a failure. */}
  });
  queue=next.catch(()=>{});
  return queue;
 }
 return Object.freeze({suggest,remember});
}
module.exports={createExportDestinations};
