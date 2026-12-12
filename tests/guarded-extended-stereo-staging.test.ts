import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';
const require=createRequire(import.meta.url);
const fs=require('node:fs/promises');
const os=require('node:os');
const {stageGuardedExtendedStereoAudio}=require('../desktop/guarded-extended-stereo-staging.cjs');
const {stageStereoAudio}=require('../desktop/isolated-stereo-audio-staging.cjs');
const totalFrames=48001;
const ample=async()=>({bavail:10n*1024n**3n,bsize:1n});
function fixture(onRead=()=>{}){
 const counts={begin:0,read:0,close:0};
 const transport={
  async begin(){counts.begin++;return {sampleRate:48000,channels:2,totalFrames}},
  async read(startFrame:number){counts.read++;onRead();const frameCount=Math.min(48000,totalFrames-startFrame);return {sampleRate:48000,channels:2,startFrame,frameCount,samples:new Float32Array(frameCount*2).fill(.25)}},
  close(){counts.close++}
 };
 return {counts,options:{transport,totalFrames,encodedBytes:1024}};
}
test('B2 guarded staging failure and recovery suite',async t=>{
 const sandbox=await fs.mkdtemp(join(os.tmpdir(),'guarded-staging-test-'));
 t.mock.method(os,'tmpdir',()=>sandbox);
 const empty=async()=>assert.deepEqual(await fs.readdir(sandbox),[]);
 try{
 await t.test('B2-T01 successful physical staging',async()=>{
  const f=fixture();const artifact=await stageGuardedExtendedStereoAudio(f.options,ample);
  try{const data=await fs.readFile(artifact.audioFile);assert.equal(data.length,totalFrames*8);assert.equal(data.readFloatLE(0),.25);assert.equal(data.readFloatLE(data.length-4),.25);assert.deepEqual(f.counts,{begin:1,read:2,close:1});}
  finally{await artifact.dispose()}await empty();
 });
 await t.test('B2-T02 insufficient space before transport begin',async()=>{
  const f=fixture();await assert.rejects(stageGuardedExtendedStereoAudio(f.options,async()=>({bavail:0n,bsize:1n})),{code:'ERR_EXPORT_DISK_SPACE'});
  assert.deepEqual(f.counts,{begin:0,read:0,close:1});await empty();
 });
 await t.test('B2-T03 inspection failure closes transport',async()=>{
  const f=fixture();const failure=new Error('statfs failed');await assert.rejects(stageGuardedExtendedStereoAudio(f.options,async()=>{throw failure}),e=>e===failure);
  assert.deepEqual(f.counts,{begin:0,read:0,close:1});await empty();
 });
 await t.test('B2-T04 invalid raw budget',async()=>{
  const f=fixture();await assert.rejects(stageGuardedExtendedStereoAudio({...f.options,maxRawBytes:8},ample),RangeError);
  assert.deepEqual(f.counts,{begin:0,read:0,close:1});await empty();
 });
 for(const [id,code] of [['B2-T05','ENOSPC'],['B2-T06','EDQUOT']]){
 await t.test(id+' '+code+' and B2-T07 partial file cleanup',async st=>{
  const f=fixture();const originalOpen=fs.open;let writes=0;let partialBytes=0;
  const mock=st.mock.method(fs,'open',async(...args:any[])=>{
   const handle=await originalOpen(...args);const originalWrite=handle.write.bind(handle);
   st.mock.method(handle,'write',async(...writeArgs:any[])=>{
    if(++writes===2){partialBytes=(await handle.stat()).size;throw Object.assign(new Error(code),{code});}
    return originalWrite(...writeArgs);
   });return handle;
  });
  try{await assert.rejects(stageGuardedExtendedStereoAudio(f.options,ample),(error:unknown)=>{
   assert.ok(error instanceof Error);
   assert.equal((error as NodeJS.ErrnoException).code,'ERR_EXPORT_DISK_SPACE');
   assert.ok(error.cause instanceof Error);
   assert.equal((error.cause as NodeJS.ErrnoException).code,code);
   return true;
  });}
  finally{mock.mock.restore()}
  assert.equal(writes,2);assert.equal(partialBytes,48000*8);assert.equal(f.counts.close,1);await empty();
 });
 }
 await t.test('B2-T08 cancellation before and during staging',async()=>{
  const before=new AbortController();before.abort();const a=fixture();
  await assert.rejects(stageGuardedExtendedStereoAudio({...a.options,signal:before.signal},ample),{name:'AbortError'});
  assert.deepEqual(a.counts,{begin:0,read:0,close:1});await empty();
  const during=new AbortController();let reads=0;const b=fixture(()=>{if(++reads===2)during.abort()});
  await assert.rejects(stageGuardedExtendedStereoAudio({...b.options,signal:during.signal},ample),{name:'AbortError'});
  assert.deepEqual(b.counts,{begin:1,read:2,close:1});await empty();
 });
 await t.test('B2-T09 recovery after failures',async()=>{
  const f=fixture();const artifact=await stageGuardedExtendedStereoAudio(f.options,ample);
  try{assert.equal((await fs.stat(artifact.audioFile)).size,totalFrames*8);assert.equal(f.counts.close,1);}
  finally{await artifact.dispose()}await empty();
 });
 await t.test('B2-T10 legacy staging bypasses new preflight',async st=>{
  const f=fixture();const mock=st.mock.method(fs,'statfs',async()=>{assert.fail('legacy must not inspect capacity')});
  try{const artifact=await stageStereoAudio(f.options);try{assert.equal((await fs.stat(artifact.audioFile)).size,totalFrames*8);}finally{await artifact.dispose()}}
  finally{mock.mock.restore()}assert.equal(f.counts.close,1);await empty();
 });
 }finally{await fs.rm(sandbox,{recursive:true,force:true})}
});
