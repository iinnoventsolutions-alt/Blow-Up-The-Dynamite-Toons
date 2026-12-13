import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {createExtendedFfmpegSink}=require('../desktop/extended-ffmpeg-sink.cjs');
const {planExtendedExport,exportCapacity}=require('../desktop/extended-export-capacity.cjs');
const encoder=process.argv[2];
assert.equal(process.platform,'darwin');assert.equal(process.arch,'arm64');assert.ok(encoder&&path.isAbsolute(encoder));
const version=spawnSync(encoder,['-version'],{encoding:'utf8',timeout:10000});
assert.equal(version.status,0);assert.match(version.stdout,/ffmpeg version (?:n)?7\.1\.5\b/);assert.match(version.stdout,/--disable-everything/);
const geometry={width:320,height:180,fps:24,frameCount:25};
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'native-extended-sink-'));
let failures=0,serial=0;
async function check(id,fn){try{await fn();console.log(id+' PASS');}catch(e){failures++;console.error(id+' FAIL: '+e.stack);}}
async function run(format,hasAudio,{signal,cancel,injectOversize=false}={}){
 const plan=planExtendedExport({...geometry,hasAudio});
 const audioFile=path.join(dir,'audio-'+(++serial)+'.f32');
 let staged=null,releases=0,output,child,sink,oversizedObserved=false;
 if(hasAudio){const pcm=Buffer.alloc(plan.rawAudioBytes);for(let i=0;i<plan.audioFrames;i++){pcm.writeFloatLE(.15*Math.sin(i*2*Math.PI*440/48000),i*8);pcm.writeFloatLE(.15*Math.sin(i*2*Math.PI*660/48000),i*8+4);}await fs.writeFile(audioFile,pcm);staged={audioFile,sampleRate:48000,channels:2,totalFrames:plan.audioFrames};}
 const audio={plan,staged,async dispose(){releases++;await fs.rm(audioFile,{force:true});}};
 try{
  sink=await createExtendedFfmpegSink({geometry,format,audio,signal,selectEncoder:async()=>({binary:encoder}),spawnProcess:(binary,args,options)=>{
   output=args.at(-1);const i=args.indexOf('-fs');assert.ok(i>=0);assert.equal(args[i+1],String(exportCapacity.MAX_ENCODED_BYTES));
   child=spawn(binary,args,options);return child;
  },statOutput:async file=>{
   const stat=await fs.lstat(file);
   // Inject a post-encoder over-ceiling snapshot; the native encoder still uses the real 12 GiB -fs.
   if(injectOversize&&child?.exitCode===0){oversizedObserved=true;return {isFile:()=>true,size:exportCapacity.MAX_ENCODED_BYTES+1};}
   return stat;
  }});
  const encode=async()=>{
   for(let index=0;index<geometry.frameCount;index++){
    const pixels=Buffer.alloc(geometry.width*geometry.height*4);
    for(let i=0;i<pixels.length;i+=4){pixels[i]=(index*9)%256;pixels[i+1]=90;pixels[i+2]=140;pixels[i+3]=255;}
    await sink.writeFrame({index,pixels});
    if(cancel&&index===0)cancel();
   }
   return sink.finish();
  };
  if(cancel){await assert.rejects(encode(),{name:'AbortError'});assert.equal(sink.stats().finished,false);}
  else if(injectOversize){await assert.rejects(encode(),/Extended encoded output ceiling exceeded or invalid file/);assert.equal(oversizedObserved,true);assert.equal(child?.exitCode,0);assert.equal(sink.stats().finished,false);console.log(JSON.stringify({nativeEncoderExit:child.exitCode,injectedBytes:exportCapacity.MAX_ENCODED_BYTES+1,ceiling:exportCapacity.MAX_ENCODED_BYTES}));}
  else{const result=await encode();assert.equal(result.format,format);assert.equal(result.bytes,(await fs.stat(result.output)).size);assert.equal(sink.stats().finished,true);assert.equal(sink.stats().processClosed,true);assert.equal(releases,1);console.log(JSON.stringify({format,hasAudio,bytes:result.bytes}));}
 }finally{
  if(sink)await sink.dispose();else await audio.dispose();
  assert.equal(releases,1);if(output)await assert.rejects(fs.stat(path.dirname(output)),{code:'ENOENT'});
  await assert.rejects(fs.stat(audioFile),{code:'ENOENT'});
 }
}
try{
 for(const [id,format,audio] of [['N01','mp4',false],['N02','mp4',true],['N03','mov',false],['N04','mov',true]])await check(id,()=>run(format,audio));
 await check('N05',()=>run('mp4',false,{injectOversize:true}));
 await check('N06',async()=>{const c=new AbortController();await run('mov',true,{signal:c.signal,cancel:()=>c.abort()});});
 await check('N07',()=>run('mp4',true));
}finally{await fs.rm(dir,{recursive:true,force:true});}
console.log('Native extended sink acceptance: '+(7-failures)+'/7');if(failures)process.exitCode=1;
