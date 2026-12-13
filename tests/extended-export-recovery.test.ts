import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createExtendedArtifact,acquireExtendedArtifactLease,recoverExtendedArtifactLease,disposeExtendedArtifact}=require('../desktop/extended-export-artifact.cjs');
const {stageExtendedDelivery,recoverFailedExtendedDelivery,publishStagedDelivery,disposeStagedDelivery}=require('../desktop/extended-export-delivery.cjs');
const space=async()=>({bavail:20n*1024n**3n,bsize:1n});
async function fixture(t:any){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'d5-recovery-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const directory=path.join(root,'source'),dest=path.join(root,'dest');
 await fs.mkdir(directory);await fs.mkdir(dest);
 const file=path.join(directory,'export.mp4'),destination=path.join(dest,'result.mp4');
 const bytes=Buffer.alloc(8192,42);await fs.writeFile(file,bytes);
 const artifact=await createExtendedArtifact({directory,format:'mp4',validatedStat:await fs.lstat(file)});
 return {root,dest,file,destination,bytes,artifact,format:'mp4'};
}
async function fresh(f:any){
 const staged=await stageExtendedDelivery(f,space);
 assert.equal((await publishStagedDelivery(staged,{},space)).published,true);
 await disposeStagedDelivery(staged);await disposeExtendedArtifact(f.artifact);
 assert.deepEqual(await fs.readFile(f.destination),f.bytes);
}
test('D5-B1.5 A02 A03 A04 acquisition and release failure recovery',async t=>{
 for(const acquisition of [true,false]){
  const f=await fixture(t);const open=fs.open;let fail=true;
  fs.open=async (...args)=>{
   const h=await open(...args);const close=h.close.bind(h);
   h.close=async()=>{if(fail)throw Error('injected close');await close();};
   if(acquisition)h.stat=async()=>{throw Error('injected stat');};
   return h;
  };
  try{
   if(acquisition)await assert.rejects(acquireExtendedArtifactLease(f.artifact,f.format),(e:any)=>e instanceof AggregateError&&e.cause.message==='injected stat');
   else{
    const lease=await acquireExtendedArtifactLease(f.artifact,f.format);
    await assert.rejects(recoverExtendedArtifactLease(f.artifact),/active/);
    await assert.rejects(lease.release(),/injected close/);
    await assert.rejects(lease.read(Buffer.alloc(1),0,1,0),/lease/);
   }
   await assert.rejects(disposeExtendedArtifact(f.artifact),/lease/);
   await assert.rejects(acquireExtendedArtifactLease(f.artifact,f.format),/lease/);
   fail=false;await Promise.all([recoverExtendedArtifactLease(f.artifact),recoverExtendedArtifactLease(f.artifact)]);
  }finally{fail=false;fs.open=open;await recoverExtendedArtifactLease(f.artifact);}
  await fresh(f);
 }
});
test('D5-B1.5 A05 A10 staging retains failed descriptor and source release',async t=>{
 const f=await fixture(t);const open=fs.open;let fail=true;
 fs.open=async (...args)=>{
  const h=await open(...args);const close=h.close.bind(h);
  h.close=async()=>{if(fail)throw Error('injected close');await close();};
  if(path.basename(String(args[0]))==='payload')h.write=async()=>{throw Error('injected write');};
  return h;
 };
 try{
  await assert.rejects(stageExtendedDelivery(f,space),(e:any)=>e instanceof AggregateError&&e.cause.message==='injected write'&&e.errors.length===3);
  await assert.rejects(stageExtendedDelivery(f,space),/pending/);
  await assert.rejects(recoverFailedExtendedDelivery(f.artifact),/incomplete/);
  await assert.rejects(disposeExtendedArtifact(f.artifact),/lease/);
 }finally{fail=false;fs.open=open;await recoverFailedExtendedDelivery(f.artifact);}
 assert.deepEqual(await fs.readdir(f.dest),[]);await fresh(f);
});
test('D5-B1.5 A06 A07 workspace cleanup retry and substituted identity refusal',async t=>{
 const f=await fixture(t);const rm=fs.rm;const controller=new AbortController();let calls=0;
 fs.rm=async()=>{throw Error('injected rm');};
 try{await assert.rejects(stageExtendedDelivery({...f,signal:controller.signal},async()=>{if(++calls===2)controller.abort();return space();}),AggregateError);}
 finally{fs.rm=rm;}
 const dir=path.join(f.dest,(await fs.readdir(f.dest))[0]);
 await fs.rename(dir,dir+'-saved');await fs.mkdir(dir);await fs.writeFile(path.join(dir,'sentinel'),'keep');
 try{await assert.rejects(recoverFailedExtendedDelivery(f.artifact),AggregateError);assert.equal(await fs.readFile(path.join(dir,'sentinel'),'utf8'),'keep');}
 finally{await fs.rm(dir,{recursive:true});await fs.rename(dir+'-saved',dir);await recoverFailedExtendedDelivery(f.artifact);}
 assert.deepEqual(await fs.readdir(f.dest),[]);await fresh(f);
});
test('D5-B1.5 A07 unknown workspace identity refuses removal',async t=>{
 const f=await fixture(t);const lstat=fs.lstat;
 fs.lstat=(async (...args:any[])=>{if(path.basename(String(args[0])).startsWith('.rfdr-delivery-'))throw Error('injected identity');return (lstat as any)(...args);}) as typeof fs.lstat;
 try{await assert.rejects(stageExtendedDelivery(f,space),AggregateError);}finally{fs.lstat=lstat;}
 const names=await fs.readdir(f.dest);assert.equal(names.length,1);
 await assert.rejects(recoverFailedExtendedDelivery(f.artifact),AggregateError);
 assert.deepEqual(await fs.readdir(f.dest),names);
 await assert.rejects(stageExtendedDelivery(f,space),/pending/);
 await disposeExtendedArtifact(f.artifact);
});
test('D5-B1.5 A08 A09 destination substitution during publication capacity',async t=>{
 const f=await fixture(t);const staged=await stageExtendedDelivery(f,space);const saved=f.dest+'-saved';
 try{
  await assert.rejects(publishStagedDelivery(staged,{},async()=>{await fs.rename(f.dest,saved);await fs.mkdir(f.dest);await fs.writeFile(f.destination,'keep');return space();}),/changed/);
  assert.equal(await fs.readFile(f.destination,'utf8'),'keep');
 }finally{await fs.rm(f.dest,{recursive:true});await fs.rename(saved,f.dest);}
 const result=await publishStagedDelivery(staged,{},space);assert.equal(result.published,true);
 await disposeStagedDelivery(staged);await disposeExtendedArtifact(f.artifact);assert.deepEqual(await fs.readFile(f.destination),f.bytes);
});
