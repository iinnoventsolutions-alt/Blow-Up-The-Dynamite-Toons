import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {createConnectedExtendedDelivery}=require('../../desktop/connected-extended-delivery.cjs');
const encoder=process.argv[2], output=process.argv[3];
assert.equal(process.platform,'darwin','Native macOS required');
assert.equal(process.arch,'arm64','Native ARM64 Node required');
assert.ok(encoder&&path.isAbsolute(encoder),'Absolute FFmpeg binary required');
assert.ok(output&&path.isAbsolute(output),'Absolute output directory required');
assert.equal(execFileSync('lipo',['-archs',encoder],{encoding:'utf8'}).trim(),'arm64');
assert.match(execFileSync(encoder,['-version'],{encoding:'utf8'}),/^ffmpeg version 7\.1\.5\b/);

await fs.mkdir(output,{recursive:true});
const destinationRoot=await fs.mkdtemp(path.join(output,'D5-D-'));
const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'d5-d-native-'));
const oldTmp=process.env.TMPDIR;
process.env.TMPDIR=temporary;
const geometry={width:320,height:180,fps:24,frameCount:25};
let passed=0;
const destination=format=>path.join(destinationRoot,'delivery.'+format);
const sha256=async file=>createHash('sha256').update(await fs.readFile(file)).digest('hex');
async function leftovers(){
 assert.deepEqual(await fs.readdir(temporary),[],'Temporary export resources remain');
 assert.deepEqual((await fs.readdir(destinationRoot)).filter(x=>x.startsWith('.rfdr-delivery-')),[],'Staged delivery resources remain');
}
function create(format,silent,options={}){
 const {destination:target=destination(format),...overrides}=options;
 return createConnectedExtendedDelivery({
  format,geometry,destination:target,
  ipc:{createSession(){return {
   async begin(totalFrames){return silent?null:{sampleRate:48000,channels:2,totalFrames};},
   async read(startFrame){
    const frameCount=Math.min(48000,50000-startFrame);
    const samples=new Float32Array(frameCount*2);
    for(let i=0;i<frameCount;i++){
     samples[i*2]=0.2*Math.sin(2*Math.PI*440*(i+startFrame)/48000);
     samples[i*2+1]=0.2*Math.sin(2*Math.PI*660*(i+startFrame)/48000);
    }
    return {sampleRate:48000,channels:2,startFrame,frameCount,samples};
   },close(){}
  };}},
  renderFrame:async index=>{
   const pixels=new Uint8Array(geometry.width*geometry.height*4);
   for(let i=0;i<pixels.length;i+=4){
    pixels[i]=(index*9)%256;pixels[i+1]=(i/4)%256;pixels[i+2]=140;pixels[i+3]=255;
   }
   return {index,pixels};
  },
  sinkOptions:{selectEncoder:async()=>({binary:encoder})},
  ...overrides
 });
}
async function check(id,run){
 try{await run();passed++;console.log(id+' PASS');}
 catch(error){console.error(id+' FAIL',error);throw error;}
}
async function publish(format,silent){
 const target=destination(format);
 const c=create(format,silent);
 try{
  const result=await c.run();
  assert.equal(result.published,true);
  assert.equal(result.cleanupPending,false);
  assert.equal(result.format,format);
  assert.equal(result.destination,await fs.realpath(target));
  assert.ok(result.size>0);
  assert.equal(result.size,(await fs.stat(target)).size);
  assert.equal(result.sha256,await sha256(target));
  assert.equal(c.stats().phase,'published');
  await c.dispose();
  assert.equal(c.stats().owned,0);
  await leftovers();
  console.log('MEDIA '+format+' '+(silent?'silent':'stereo')+' '+target+' bytes='+result.size+' sha256='+result.sha256);
 }finally{await c.dispose();}
 return target;
}
try{
 await check('D01 native runtime integrity',async()=>{
  assert.match(execFileSync(encoder,['-encoders'],{encoding:'utf8'}),/h264_videotoolbox/);
  assert.match(execFileSync(encoder,['-encoders'],{encoding:'utf8'}),/\baac\b/);
 });
 await check('D02 silent MP4',async()=>{await publish('mp4',true);});
 await check('D03 stereo MP4',async()=>{await fs.unlink(destination('mp4'));await publish('mp4',false);});
 await check('D04 silent MOV',async()=>{await publish('mov',true);});
 await check('D05 stereo MOV',async()=>{await fs.unlink(destination('mov'));await publish('mov',false);});
 await check('D06 cancellation and recovery',async()=>{
  const controller=new AbortController();
  const cancelled=create('mp4',true,{signal:controller.signal,
   renderFrame:async(index,signal)=>{
    if(index===0)controller.abort();
    signal.throwIfAborted();
    return {index,pixels:new Uint8Array(geometry.width*geometry.height*4)};
   }});
  await fs.unlink(destination('mp4'));
  try{await assert.rejects(cancelled.run(),{name:'AbortError'});}
  finally{await cancelled.dispose();}
  assert.equal(cancelled.stats().owned,0);
  await leftovers();
  await publish('mp4',true);
 });
 await check('D07 existing destination protection',async()=>{
  const target=destination('mov'),sentinel=await sha256(target);
  const c=create('mov',true);
  try{await assert.rejects(c.run(),{code:'EEXIST'});}
  finally{await c.dispose();}
  assert.equal(await sha256(target),sentinel);
  assert.equal(c.stats().owned,0);
  await leftovers();
 });
 await check('D08 cleanup and capacity protection',async()=>{
  const target=path.join(destinationRoot,'no-space.mov');
  const c=create('mov',false,{destination:target,deliveryStatfs:async()=>({bavail:0n,bsize:1n})});
  try{await assert.rejects(c.run(),{code:'ERR_EXPORT_DISK_SPACE'});}
  finally{await c.dispose();}
  await assert.rejects(fs.stat(target),{code:'ENOENT'});
  assert.equal(c.stats().owned,0);
  await leftovers();
 });
 await check('D09 repeated publication and resource lifecycle',async()=>{
  await fs.unlink(destination('mp4'));
  await publish('mp4',false);
  await fs.unlink(destination('mov'));
  await publish('mov',false);
  await leftovers();
 });
 console.log('D8-D3-D5-D native integrated acceptance: '+passed+'/9 PASS');
 console.log('OUTPUT='+destinationRoot);
 console.log('MANUAL: Open delivery.mp4 and delivery.mov; confirm video/audio and playback.');
}finally{
 if(oldTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=oldTmp;
 await fs.rm(temporary,{recursive:true,force:true});
}
