const {capacity}=require('./stereo-capacity.cjs');
/** Isolated stereo staging; caller owns disposal after encoding. */
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
async function stageStereoAudio(options={}){
 return stageStereoAudioWithin(capacity.LEGACY_MAX_FRAMES,capacity.LEGACY_RAW_DEFAULT_BYTES,Infinity,options);
}
// Internal extended staging; production sink continues using stageStereoAudio.
async function stageExtendedStereoAudio(options={}){
 return stageStereoAudioWithin(capacity.STRETCH_SECONDS*capacity.SAMPLE_RATE,capacity.MAX_RAW_AUDIO_BYTES,capacity.MAX_RAW_AUDIO_BYTES,options);
}
async function stageStereoAudioWithin(maxFrames,defaultBudget,ceiling,{transport,totalFrames,signal,maxRawBytes=defaultBudget}={}){
 if(!transport||typeof transport.begin!=='function'||typeof transport.read!=='function'||typeof transport.close!=='function')throw new TypeError('Stereo transport required');
 if(!Number.isSafeInteger(totalFrames)||totalFrames<1||totalFrames>maxFrames||!Number.isSafeInteger(maxRawBytes)||maxRawBytes<1||maxRawBytes>ceiling||totalFrames*capacity.BYTES_PER_FRAME>maxRawBytes)throw new RangeError('Stereo disk budget exceeded');
 let dir,handle;
 try{
  signal?.throwIfAborted();
  const metadata=await transport.begin(totalFrames,signal);
  signal?.throwIfAborted();
  if(metadata===null)return null;
  if(!metadata||metadata.sampleRate!==capacity.SAMPLE_RATE||metadata.channels!==capacity.CHANNELS||metadata.totalFrames!==totalFrames)throw new Error('Invalid stereo metadata');
  dir=await fs.mkdtemp(path.join(os.tmpdir(),'rfdr-stereo-'));
  const audioFile=path.join(dir,'audio.f32');
  handle=await fs.open(audioFile,'wx',0o600);
  for(let startFrame=0;startFrame<totalFrames;){
   signal?.throwIfAborted();
   const chunk=await transport.read(startFrame,signal);
   signal?.throwIfAborted();
   const count=Math.min(capacity.CHUNK_FRAMES,totalFrames-startFrame);
   if(!chunk||chunk.sampleRate!==capacity.SAMPLE_RATE||chunk.channels!==capacity.CHANNELS||chunk.startFrame!==startFrame||chunk.frameCount!==count||!(chunk.samples instanceof Float32Array)||chunk.samples.length!==count*capacity.CHANNELS)throw new Error('Invalid stereo staging chunk');
   const bytes=Buffer.alloc(count*capacity.BYTES_PER_FRAME);
   for(let i=0;i<chunk.samples.length;i++){
    const sample=chunk.samples[i];
    if(!Number.isFinite(sample))throw new Error('Invalid stereo sample');
    bytes.writeFloatLE(sample,i*4);
   }
   let written=0;
   while(written<bytes.length){
    signal?.throwIfAborted();
    const result=await handle.write(bytes,written,bytes.length-written,startFrame*capacity.BYTES_PER_FRAME+written);
    if(result.bytesWritten<1)throw new Error('Incomplete stereo write');
    written+=result.bytesWritten;
   }
   startFrame+=count;
  }
  signal?.throwIfAborted();
  if((await handle.stat()).size!==totalFrames*capacity.BYTES_PER_FRAME)throw new Error('Incomplete stereo file');
  await handle.close();handle=null;
  signal?.throwIfAborted();
  const ownedDir=dir;
  return Object.freeze({audioFile,sampleRate:48000,channels:2,totalFrames,async dispose(){await fs.rm(ownedDir,{recursive:true,force:true})}});
 }catch(error){
  try{await handle?.close()}finally{if(dir)await fs.rm(dir,{recursive:true,force:true})}
  throw error;
 }finally{transport.close()}
}
module.exports={stageStereoAudio,stageExtendedStereoAudio};
