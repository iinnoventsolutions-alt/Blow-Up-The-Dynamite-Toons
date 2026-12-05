import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {join} from 'node:path';
const require=createRequire(import.meta.url);
const fs=require('node:fs/promises'),os=require('node:os');
const {stageGuardedExtendedStereoAudio}=require('../desktop/guarded-extended-stereo-staging.cjs');
const {planExtendedExportDisk}=require('../desktop/extended-export-disk-capacity.cjs');
const {createExtendedExportCancellationSession}=require('../desktop/extended-export-cancellation-session.cjs');
const totalFrames=48001,encodedBytes=1024;
const plan=planExtendedExportDisk({totalFrames,encodedBytes});
const ample=async()=>({bavail:BigInt(plan.requiredBytes),bsize:1n});
function fixture(onRead=()=>{}){
 const counts={begin:0,read:0,close:0};
 const transport={async begin(){counts.begin++;return {sampleRate:48000,channels:2,totalFrames}},
 async read(startFrame:number){counts.read++;onRead();const frameCount=Math.min(48000,totalFrames-startFrame);return {sampleRate:48000,channels:2,startFrame,frameCount,samples:new Float32Array(frameCount*2).fill(.25)}},
 close(){counts.close++}};
 return {counts,transport};
}
test('B4 integrated disk and lifecycle safeguards',async t=>{
 const sandbox=await fs.mkdtemp(join(os.tmpdir(),'extended-integrated-'));
 t.mock.method(os,'tmpdir',()=>sandbox);
 const empty=async()=>assert.deepEqual(await fs.readdir(sandbox),[]);
 async function session(){const dir=await fs.mkdtemp(join(sandbox,'workspace-'));return {dir,s:createExtendedExportCancellationSession({removeWorkspace:()=>fs.rm(dir,{recursive:true,force:true})})}}
 try{
 await t.test('B4-01 exact disk allowance and actual staged bytes with confirmed child closure',async()=>{
  const {dir,s}=await session();const f=fixture();let child:any;
  try{
   await s.run(async({signal,cleanup}:any)=>{
    const a=await stageGuardedExtendedStereoAudio({...f,totalFrames,encodedBytes,signal},ample);
    cleanup.registerStagedAudio(()=>a.dispose());
    const bytes=await fs.readFile(a.audioFile);assert.equal(bytes.length,totalFrames*8);assert.equal(bytes.readFloatLE(bytes.length-4),.25);
    child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
    cleanup.registerEncoder(child);await once(child,'spawn');
    await fs.writeFile(join(dir,'fixture.bin'),'output');
   });
   await s.dispose();assert.equal(s.stats().encoderClosed,true);assert.equal(s.stats().owned,0);
   assert.deepEqual(f.counts,{begin:1,read:2,close:1});await empty();
  }finally{if(child&&!s.stats().encoderClosed)child.kill('SIGKILL');await s.dispose()}
 });
 await t.test('B4-02 insufficient capacity prevents staging and cleans workspace',async()=>{
  const {s}=await session();const f=fixture();
  await assert.rejects(s.run(({signal}:any)=>stageGuardedExtendedStereoAudio({...f,totalFrames,encodedBytes,signal},async()=>({bavail:BigInt(plan.requiredBytes-1),bsize:1n}))),{code:'ERR_EXPORT_DISK_SPACE'});
  assert.deepEqual(f.counts,{begin:0,read:0,close:1});assert.equal(s.stats().owned,0);await empty();
 });
 await t.test('B4-03 cancellation during physical staging removes partial files and workspace',async()=>{
  const external=new AbortController();const dir=await fs.mkdtemp(join(sandbox,'workspace-'));
  const s=createExtendedExportCancellationSession({signal:external.signal,removeWorkspace:()=>fs.rm(dir,{recursive:true,force:true})});
  let reads=0;const f=fixture(()=>{if(++reads===2)external.abort()});
  await assert.rejects(s.run(({signal}:any)=>stageGuardedExtendedStereoAudio({...f,totalFrames,encodedBytes,signal},ample)),{name:'AbortError'});
  assert.deepEqual(f.counts,{begin:1,read:2,close:1});assert.equal(s.stats().owned,0);await empty();
 });
 await t.test('B4-04 staged audio cleanup failure retains physical workspace and retries',async()=>{
  const {dir,s}=await session();const f=fixture();let audioFile='',attempts=0;
  const failure=new Error('injected staged disposal failure');
  await s.run(async({signal,cleanup}:any)=>{
   const a=await stageGuardedExtendedStereoAudio({...f,totalFrames,encodedBytes,signal},ample);audioFile=a.audioFile;
   cleanup.registerStagedAudio(async()=>{if(++attempts===1)throw failure;await a.dispose()});
  });
  await assert.rejects(s.dispose(),(e:any)=>e instanceof AggregateError&&e.errors[0].cause===failure);
  assert.equal((await fs.stat(audioFile)).size,totalFrames*8);assert.ok((await fs.stat(dir)).isDirectory());assert.equal(s.stats().owned,2);
  await s.dispose();assert.equal(attempts,2);assert.equal(f.counts.close,1);await empty();
 });
 await t.test('B4-05 successful fresh session after failures',async()=>{
  const {s}=await session();const f=fixture();
  await s.run(async({signal,cleanup}:any)=>{
   const a=await stageGuardedExtendedStereoAudio({...f,totalFrames,encodedBytes,signal},ample);cleanup.registerStagedAudio(()=>a.dispose());
   assert.equal((await fs.stat(a.audioFile)).size,totalFrames*8);
  });
  await s.dispose();assert.equal(s.stats().owned,0);assert.equal(f.counts.close,1);await empty();
 });
 }finally{await fs.rm(sandbox,{recursive:true,force:true})}
});
