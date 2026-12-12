import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createExtendedArtifact,acquireExtendedArtifactLease,inspectExtendedArtifact,disposeExtendedArtifact}=require('../desktop/extended-export-artifact.cjs');
const {preflightExtendedDestination,verifyExtendedDestination}=require('../desktop/extended-export-destination.cjs');
const {stageExtendedDelivery,publishStagedDelivery,disposeStagedDelivery}=require('../desktop/extended-export-delivery.cjs');
const reserve=1024**3;
const space=async()=>({bavail:BigInt(20*reserve),bsize:1n});
const low=async()=>({bavail:BigInt(reserve-1),bsize:1n});
async function fixture(t,format='mp4'){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'delivery-test-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const directory=path.join(root,'source'),dest=path.join(root,'dest');
 await fs.mkdir(directory);await fs.mkdir(dest);
 const file=path.join(directory,'export.'+format),destination=path.join(dest,'result.'+format);
 const bytes=Buffer.alloc(4*1024**2+123,37);bytes[bytes.length-1]=99;
 await fs.writeFile(file,bytes);
 const artifact=await createExtendedArtifact({directory,format,validatedStat:await fs.lstat(file)});
 return {root,dest,file,bytes,artifact,format,destination};
}
async function empty(f){assert.deepEqual(await fs.readdir(f.dest),[]);}
async function workspace(f){return path.join(f.dest,(await fs.readdir(f.dest)).find(n=>n.startsWith('.rfdr-delivery-'))!);}
test('D4-C A01 A02 exclusive lease, bounds, mutation and release',async t=>{
 const f=await fixture(t);
 const lease=await acquireExtendedArtifactLease(f.artifact,f.format);
 try{
  await assert.rejects(acquireExtendedArtifactLease(f.artifact,f.format),/lease/);
  await assert.rejects(disposeExtendedArtifact(f.artifact),/lease/);
  await assert.rejects(lease.read(Buffer.alloc(8),0,8,f.bytes.length),/Invalid/);
  assert.equal(await lease.read(Buffer.alloc(8),0,8,0),8);
  await fs.appendFile(f.file,'x');
  await assert.rejects(lease.verify(),/changed/);
 }finally{await lease.release();}
 await lease.release();
 await assert.rejects(lease.read(Buffer.alloc(8),0,8,0),/lease/);
 await disposeExtendedArtifact(f.artifact);
});
test('D4-C A03 A04 destination validation and capacity',async t=>{
 const f=await fixture(t);
 for(const destination of ['relative.mp4',f.destination+'.mov',f.dest+'/../dest/result.mp4',f.dest+'/bad\0.mp4']){
  await assert.rejects(preflightExtendedDestination({...f,destination,size:f.bytes.length},space),/Invalid/);
 }
 await assert.rejects(preflightExtendedDestination({...f,size:f.bytes.length},low),{code:'ERR_EXPORT_DISK_SPACE'});
 const plan=await preflightExtendedDestination({...f,size:f.bytes.length},space);
 assert.equal(plan.requiredBytes,f.bytes.length+reserve);
 await assert.rejects(verifyExtendedDestination(plan,{checkSpace:true,remainingBytes:0},low),{code:'ERR_EXPORT_DISK_SPACE'});
 await fs.symlink(f.file,f.destination);
 await assert.rejects(preflightExtendedDestination({...f,size:f.bytes.length},space),{code:'EEXIST'});
});
test('D4-C A05 A08 multi-chunk verified MP4 and MOV publication',async t=>{
 for(const format of ['mp4','mov']){
  const f=await fixture(t,format);
  const staged=await stageExtendedDelivery(f,space);
  assert.equal(staged.sha256,createHash('sha256').update(f.bytes).digest('hex'));
  assert.equal(staged.size,f.bytes.length);
  await assert.rejects(fs.lstat(f.destination),{code:'ENOENT'});
  const result=await publishStagedDelivery(staged,{},space);
  assert.equal(result.published,true);assert.equal(result.cleanupPending,false);
  assert.deepEqual(await fs.readFile(f.destination),f.bytes);
  assert.deepEqual(await fs.readdir(f.dest),[path.basename(f.destination)]);
  await assert.rejects(publishStagedDelivery(staged,{},space),/unavailable/);
  await disposeStagedDelivery(staged);
  await disposeExtendedArtifact(f.artifact);
  assert.deepEqual(await fs.readFile(f.destination),f.bytes);
 }
});
test('D4-C A06 injected write failure and readback corruption',async t=>{
 const f=await fixture(t);
 const open=fs.open;
 for(const mode of ['write','corrupt']){
  fs.open=async (...args)=>{
   const h=await open(...args);
   if(path.basename(String(args[0]))==='payload'){
    if(mode==='write')h.write=async()=>{throw Error('injected write failure');};
    else {const read=h.read.bind(h);h.read=async (...a)=>{const r=await read(...a);if(r.bytesRead)a[0][0]^=1;return r;};}
   }
   return h;
  };
  try{await assert.rejects(stageExtendedDelivery(f,space),mode==='write'?/injected write/:/integrity mismatch/);}
  finally{fs.open=open;}
  await empty(f);await inspectExtendedArtifact(f.artifact,f.format);
 }
});
test('D4-C A04 A07 mid-copy capacity loss and cancellation recovery',async t=>{
 const f=await fixture(t);
 for(const mode of ['space','cancel']){
  let calls=0;const controller=new AbortController();
  const capacity=async()=>{if(++calls===3){if(mode==='cancel')controller.abort();else return low();}return space();};
  await assert.rejects(stageExtendedDelivery({...f,signal:controller.signal},capacity),mode==='cancel'?{name:'AbortError'}:{code:'ERR_EXPORT_DISK_SPACE'});
  await empty(f);await inspectExtendedArtifact(f.artifact,f.format);
 }
 const staged=await stageExtendedDelivery(f,space);await disposeStagedDelivery(staged);await empty(f);
});
test('D4-C A09 A10 no overwrite, concurrent publication, cancellation boundary',async t=>{
 const f=await fixture(t);const staged=await stageExtendedDelivery(f,space);
 const controller=new AbortController();controller.abort();
 await assert.rejects(publishStagedDelivery(staged,{signal:controller.signal},space),{name:'AbortError'});
 const link=fs.link;
 fs.link=async (a,b)=>{await fs.writeFile(b,'existing',{flag:'wx'});return link(a,b);};
 try{await assert.rejects(publishStagedDelivery(staged,{},space),{code:'EEXIST'});}finally{fs.link=link;}
 assert.equal(await fs.readFile(f.destination,'utf8'),'existing');await fs.unlink(f.destination);
 const late=new AbortController();
 fs.link=async(a,b)=>{await link(a,b);late.abort();};
 try{
  const pending=publishStagedDelivery(staged,{signal:late.signal},space);
  await assert.rejects(publishStagedDelivery(staged,{},space),/unavailable/);
  await assert.rejects(disposeStagedDelivery(staged),/active/);
  assert.equal((await pending).published,true);
 }finally{fs.link=link;}
 assert.deepEqual(await fs.readFile(f.destination),f.bytes);
});
test('D4-C A11 post-publication cleanup failure and retry',async t=>{
 const f=await fixture(t);const staged=await stageExtendedDelivery(f,space);
 const rm=fs.rm;fs.rm=async()=>{throw Error('injected cleanup failure');};
 try{assert.equal((await publishStagedDelivery(staged,{},space)).cleanupPending,true);}
 finally{fs.rm=rm;}
 await disposeStagedDelivery(staged);await disposeStagedDelivery(staged);
 assert.deepEqual(await fs.readdir(f.dest),[path.basename(f.destination)]);
 assert.deepEqual(await fs.readFile(f.destination),f.bytes);
});
test('D4-C A12 staged substitution and unsupported hard link',async t=>{
 const f=await fixture(t);const staged=await stageExtendedDelivery(f,space);
 const link=fs.link;fs.link=async()=>{throw Object.assign(Error('unsupported'),{code:'ENOTSUP'});};
 try{await assert.rejects(publishStagedDelivery(staged,{},space),{code:'ENOTSUP'});}finally{fs.link=link;}
 const dir=await workspace(f);await fs.rename(dir,dir+'-saved');await fs.mkdir(dir);
 await assert.rejects(publishStagedDelivery(staged,{},space),/replaced/);
 await assert.rejects(disposeStagedDelivery(staged),/replaced/);
 await fs.rmdir(dir);await fs.rename(dir+'-saved',dir);
 await disposeStagedDelivery(staged);await empty(f);
 await inspectExtendedArtifact(f.artifact,f.format);
});
