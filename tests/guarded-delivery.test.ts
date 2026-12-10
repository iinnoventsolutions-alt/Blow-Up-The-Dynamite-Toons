import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {fixture}=require('./fixtures/extended-container-fixture.cjs');
const {createGuardedIntegration}=require('../desktop/guarded-extended-integration.cjs');
const {createGuardedDelivery}=require('../desktop/guarded-delivery.cjs');
const geometry={width:2,height:2,fps:24,frameCount:25};
const space=async()=>({bavail:100000000000n,bsize:1n});
async function sandbox(work:any){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'guarded-delivery-'));
 const temp=path.join(root,'temp'),dest=path.join(root,'dest');await fs.mkdir(temp);await fs.mkdir(dest);
 const old=process.env.TMPDIR;process.env.TMPDIR=temp;
 try{await work({temp,dest});}finally{if(old===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=old;await fs.rm(root,{recursive:true,force:true});}
}
function setup(f:any,format='mp4',silent=true,overrides:any={}){
 const project={id:'p',...geometry};
 const authority=createGuardedIntegration({isPackaged:false,platform:'darwin',developmentOptIn:true,capabilities:{mp4:true,mov:true},parseProject:JSON.parse,inspectProject:(p:any)=>p});
 const owner={},revision=authority.publish(owner,JSON.stringify(project));
 const request={projectId:'p',width:2,height:2,fps:24,format,outputName:'result.'+format};
 const destination=path.join(f.dest,request.outputName),bytes=fixture(geometry,!silent);
 let closes=0,frames=0,reads=0;
 const options={authority,owner,revision,request,destination,statfs:space,deliveryStatfs:space,
 createRenderer(snapshot:any,identity:any){
  assert.deepEqual(snapshot,project);assert.equal(identity.revision,revision);
  return {
   async beginAudio(r:any){assert.equal(r.id,identity.id);assert.equal(r.revision,revision);assert.equal(r.totalFrames,50000);return silent?null:{sampleRate:48000,channels:2,totalFrames:r.totalFrames};},
   async readAudio(r:any){assert.equal(r.id,identity.id);assert.equal(r.revision,revision);reads++;const frameCount=Math.min(48000,50000-r.startFrame);return {sampleRate:48000,channels:2,startFrame:r.startFrame,frameCount,samples:new Float32Array(frameCount*2).fill(.25)};},
   async frame(r:any){assert.equal(r.id,identity.id);assert.equal(r.revision,revision);assert.equal(r.index,frames++);return {...r,width:2,height:2,timestampUs:Math.round(r.index*1e6/24),pixels:new Uint8Array(16)};},
   close(){closes++;}
  };
 },
 sinkOptions:{selectEncoder:async()=>({binary:process.execPath}),spawnProcess:(binary:string,args:string[])=>spawn(binary,['-e',"const fs=require('node:fs');let n=0;if(process.argv[3]!=='silent'){const pcm=fs.readFileSync(process.argv[3]);if(pcm.length!==400000||pcm.readFloatLE(0)!==.25||pcm.readFloatLE(399996)!==.25)process.exit(3);}process.stdin.on('data',b=>n+=b.length);process.stdin.on('end',()=>{if(n!==400)process.exit(2);fs.writeFileSync(process.argv[1],Buffer.from(process.argv[2],'base64'));});",args.at(-1)!,bytes.toString('base64'),silent?'silent':args[args.lastIndexOf('-i')+1]],{stdio:['pipe','ignore','pipe']})},...overrides};
 const c=createGuardedDelivery(options);
 return {c,authority,owner,revision,request,destination,bytes,counts:()=>({closes,frames,reads})};
}
test('guarded delivery composes silent and stereo MP4 MOV with validated publication',()=>sandbox(async(f:any)=>{
 for(const format of ['mp4','mov'])for(const silent of [true,false]){
  const {c,authority,owner,revision,request,destination,bytes,counts}=setup(f,format,silent);
  try{
   const result=await c.run();assert.equal(result.published,true);assert.equal(result.format,format);assert.equal(result.cleanupPending,false);
   assert.equal(result.sha256,createHash('sha256').update(bytes).digest('hex'));assert.deepEqual(await fs.readFile(destination),bytes);
   assert.equal(authority.activeCount(),1);assert.throws(()=>authority.begin(owner,revision,request),/active/);
   await c.dispose();assert.equal(authority.activeCount(),0);assert.equal(c.stats().released,true);
   assert.deepEqual(counts(),{closes:1,frames:25,reads:silent?0:2});assert.deepEqual(await fs.readdir(f.temp),[]);
  }finally{await c.dispose();}
  await fs.unlink(destination);
 }
}));
test('guarded delivery preserves existing destination and releases authority after disposal',()=>sandbox(async(f:any)=>{
 const {c,authority,destination}=setup(f);await fs.writeFile(destination,'sentinel');
 try{await assert.rejects(c.run(),{code:'EEXIST'});assert.equal(authority.activeCount(),1);assert.equal(await fs.readFile(destination,'utf8'),'sentinel');}
 finally{await c.dispose();}
 assert.equal(authority.activeCount(),0);assert.deepEqual(await fs.readdir(f.temp),[]);
}));
test('guarded delivery retains authority on setup failure until explicit disposal',()=>sandbox(async(f:any)=>{
 const {c,authority}=setup(f,'mp4',true,{createRenderer(){throw Error('renderer setup failed');}});
 try{await assert.rejects(c.run(),/renderer setup failed/);assert.equal(authority.activeCount(),1);}
 finally{await c.dispose();}
 assert.equal(authority.activeCount(),0);assert.deepEqual(await fs.readdir(f.temp),[]);
}));

test('guarded lifecycle cancels pending video and permits same-authority recovery',()=>sandbox(async(f:any)=>{
 let entered!:()=>void;const ready=new Promise<void>(r=>entered=r);
 let closed=0;
 const {c,authority,owner,revision,request,destination}=setup(f,'mp4',true,{createRenderer(){return {async beginAudio(){return null;},async readAudio(){throw Error('unexpected audio');},async frame(){entered();return new Promise(()=>{});},close(){closed++;}};}});
 try{
  const run=c.run(),rejected=assert.rejects(run,{name:'AbortError'});await ready;
  const cancel=c.cancel();assert.equal(c.dispose(),cancel);await rejected;await cancel;
  assert.equal(closed,1);assert.equal(authority.activeCount(),0);
  await assert.rejects(fs.stat(destination),{code:'ENOENT'});assert.deepEqual(await fs.readdir(f.temp),[]);
  const next=authority.begin(owner,revision,request);authority.settle(owner,next.id,{cleanupComplete:true});
 }finally{await c.dispose();}
}));
test('guarded lifecycle retains authority when renderer cleanup fails and retries',()=>sandbox(async(f:any)=>{
 let attempts=0;
 const {c,authority,owner,revision,request,destination}=setup(f,'mp4',true,{createRenderer(){return {async beginAudio(){return null;},async readAudio(){throw Error('unexpected audio');},async frame(){throw Error('renderer failed');},close(){if(++attempts===1)throw Error('renderer cleanup failed');}};}});
 try{
  await assert.rejects(c.run(),/renderer failed/);
  await assert.rejects(c.dispose(),/renderer cleanup failed/);
  assert.equal(authority.activeCount(),1);assert.throws(()=>authority.begin(owner,revision,request),/active/);
  await c.dispose();assert.equal(attempts,2);assert.equal(authority.activeCount(),0);
  await assert.rejects(fs.stat(destination),{code:'ENOENT'});assert.deepEqual(await fs.readdir(f.temp),[]);
 }finally{await c.dispose();}
}));
test('guarded lifecycle preserves publication after late cancellation',()=>sandbox(async(f:any)=>{
 const {c,authority,destination,bytes}=setup(f);
 const link=fs.link;let cancel:Promise<void>|undefined;
 fs.link=async(a,b)=>{await link(a,b);cancel=c.cancel();};
 try{
  const result=await c.run();assert.equal(result.published,true);assert.ok(cancel);await cancel;
  assert.equal(authority.activeCount(),0);assert.deepEqual(await fs.readFile(destination),bytes);assert.deepEqual(await fs.readdir(f.temp),[]);
 }finally{fs.link=link;await c.dispose();}
}));
test('guarded lifecycle retains authority on delivery cleanup failure after publication',()=>sandbox(async(f:any)=>{
 const {c,authority,owner,revision,request,destination,bytes}=setup(f);
 const rm=fs.rm;
 fs.rm=async(p,...args)=>{if(path.basename(String(p)).startsWith('.rfdr-delivery-'))throw Error('injected cleanup');return rm(p,...args);};
 try{
  const result=await c.run();assert.equal(result.published,true);assert.equal(result.cleanupPending,true);
  await assert.rejects(c.dispose(),AggregateError);assert.equal(authority.activeCount(),1);
  assert.throws(()=>authority.begin(owner,revision,request),/active/);
  assert.deepEqual(await fs.readFile(destination),bytes);
 }finally{fs.rm=rm;await c.dispose();}
 assert.equal(authority.activeCount(),0);assert.deepEqual(await fs.readdir(f.temp),[]);assert.deepEqual(await fs.readFile(destination),bytes);
}));
test('guarded lifecycle disposal before run releases authority without creating renderer',()=>sandbox(async(f:any)=>{
 const {c,authority}=setup(f,'mp4',true,{createRenderer(){throw Error('must not create renderer');}});
 await c.dispose();assert.equal(authority.activeCount(),0);assert.throws(()=>c.run(),/unavailable/);
}));
