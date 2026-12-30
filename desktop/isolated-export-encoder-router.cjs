/** D3.2: trusted encoder selection; not connected to active export IPC. */
const {packagedEncoder}=require('./isolated-ffmpeg.cjs');
const {probeMp4Mov}=require('./mp4-mov-runtime.cjs');
const fs=require('node:fs/promises');
const {constants}=require('node:fs');

// Options are supplied by trusted desktop code, never by renderer IPC.
async function selectExportEncoder(resourcesPath,format='webm',{signal,platform=process.platform,release,run}={}){
 signal?.throwIfAborted();
 if(format==='webm'){
  const binary=packagedEncoder(resourcesPath,platform);
  signal?.throwIfAborted();
  return Object.freeze({format,binary});
 }
 if(format!=='mp4'&&format!=='mov')throw new TypeError('Invalid export format');
 const result=await probeMp4Mov(resourcesPath,{signal,platform,release,run});
 signal?.throwIfAborted();
 return Object.freeze({format,binary:result.binary});
}
// The guarded production route uses a thin, architecture-specific Mach-O runtime.
// Match the actual Electron main-process architecture (x64 under Rosetta as well).
// No renderer metadata, environment override, or subprocess output selects the format.
async function nativeFrameInputForRuntime(binary,arch=process.arch){
 const cpu=arch==='x64'?0x01000007:arch==='arm64'?0x0100000c:null;
 if(cpu===null)throw new Error('Unsupported native encoder architecture');
 const file=await fs.open(binary,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const header=Buffer.alloc(32);
  const {bytesRead}=await file.read(header,0,header.length,0);
  if(bytesRead!==header.length||header.readUInt32LE(0)!==0xfeedfacf||
     header.readUInt32LE(4)!==cpu||header.readUInt32LE(12)!==2)
   throw new Error('Native encoder architecture mismatch or invalid executable');
 }finally{await file.close();}
 return arch==='x64'?'yuv420p':'rgba';
}
async function selectExtendedExportEncoder(resourcesPath,format,options={}){
 if(!['mp4','mov'].includes(format))throw new TypeError('Extended MP4/MOV only');
 const result=await selectExportEncoder(resourcesPath,format,options);
 const inputPixelFormat=await nativeFrameInputForRuntime(result.binary);
 options.signal?.throwIfAborted();
 return Object.freeze({...result,inputPixelFormat});
}
module.exports={selectExportEncoder,selectExtendedExportEncoder,nativeFrameInputForRuntime};
