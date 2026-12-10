import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {fixture:containerFixture}=require('./fixtures/extended-container-fixture.cjs');
const {createConnectedExtendedDelivery}=require('../desktop/connected-extended-delivery.cjs');
const geometry={width:2,height:2,fps:24,frameCount:25};
const space=async()=>({bavail:100000000000n,bsize:1n});
async function sandbox(work:any){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'connected-delivery-'));
 const temp=path.join(root,'temp'),dest=path.join(root,'dest');
 await fs.mkdir(temp);await fs.mkdir(dest);
 const old=process.env.TMPDIR;process.env.TMPDIR=temp;
 try{await work({temp,dest});}finally{if(old===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=old;await fs.rm(root,{recursive:true,force:true});}
}
function fixture(f:any,options:any={}){
 const format=options.format??'mp4',silent=options.silent??true;
 const bytes=containerFixture(geometry,!silent),destination=path.join(f.dest,'result.'+format);
 let closes=0,reads=0;
 const ipc={createSession(){return {async begin(totalFrames:number){return silent?null:{sampleRate:48000,channels:2,totalFrames};},async read(startFrame:number){reads++;const frameCount=Math.min(48000,50000-startFrame);return {sampleRate:48000,channels:2,startFrame,frameCount,samples:new Float32Array(frameCount*2).fill(.25)};},close(){closes++;}};}};
 const coordinator=createConnectedExtendedDelivery({ipc,geometry,format,destination,statfs:space,deliveryStatfs:space,renderFrame:async(index:number)=>({index,pixels:new Uint8Array(16)}),...options,sinkOptions:{selectEncoder:async()=>({binary:process.execPath}),spawnProcess:(binary:string,args:string[])=>spawn(binary,['-e',"const fs=require('node:fs');let n=0;if(process.argv[3]!=='silent'){const pcm=fs.readFileSync(process.argv[3]);if(pcm.length!==400000||pcm.readFloatLE(0)!==.25||pcm.readFloatLE(399996)!==.25)process.exit(3);}process.stdin.on('data',b=>n+=b.length);process.stdin.on('end',()=>{if(n!==400)process.exit(2);fs.writeFileSync(process.argv[1],Buffer.from(process.argv[2],'base64'));});",args.at(-1)!,bytes.toString('base64'),silent?'silent':args[args.lastIndexOf('-i')+1]],{stdio:['pipe','ignore','pipe']}),...options.sinkOptions}});
 return {coordinator,bytes,destination,counts:()=>({closes,reads})};
}
async function clean(f:any,c:any,published:string|false=false){
 assert.equal(c.stats().owned,0);assert.equal(c.stats().cleanupPending,false);
 assert.deepEqual(await fs.readdir(f.temp),[]);
 assert.deepEqual(await fs.readdir(f.dest),published?[path.basename(published)]:[]);
}
async function success(f:any,options:any={}){
 const {coordinator:c,bytes,destination,counts}=fixture(f,options);
 try{
  const run=c.run();assert.throws(()=>c.run(),/unavailable/);
  const result=await run;
  assert.equal(result.published,true);assert.equal(result.cleanupPending,false);
  assert.equal(result.destination,await fs.realpath(destination));assert.equal(result.format,options.format??'mp4');
  assert.equal(result.size,bytes.length);assert.equal(result.sha256,createHash('sha256').update(bytes).digest('hex'));
  assert.ok(Object.isFrozen(result));assert.deepEqual(await fs.readFile(destination),bytes);
  assert.deepEqual(counts(),{closes:1,reads:options.silent===false?2:0});
  assert.equal(c.stats().phase,'published');assert.throws(()=>c.run(),/unavailable/);
  await c.cancel();await c.dispose();await clean(f,c,destination);
  assert.deepEqual(await fs.readFile(destination),bytes);
 }finally{await c.dispose();}
 await fs.unlink(destination);
}
test('D5-C C01 C02 C03 C04 C12 silent and stereo MP4 MOV delivery',()=>sandbox(async(f:any)=>{
 for(const format of ['mp4','mov'])for(const silent of [true,false])await success(f,{format,silent});
 const {coordinator:c}=fixture(f);await c.dispose();assert.equal(c.stats().phase,'disposed');assert.throws(()=>c.run(),/unavailable/);await clean(f,c);
}));
test('D5-C C05 C04 C12 cancellation during nonresponsive encoding',()=>sandbox(async(f:any)=>{
 let entered!:()=>void;const ready=new Promise<void>(r=>entered=r);
 const {coordinator:c}=fixture(f,{renderFrame:()=>{entered();return new Promise(()=>{});}});
 const run=c.run();const rejected=assert.rejects(run,{name:'AbortError'});await ready;
 const cancel=c.cancel();assert.equal(c.dispose(),cancel);await assert.rejects(cancel,{name:'AbortError'});await rejected;
 assert.equal(c.stats().phase,'failed');await clean(f,c);await success(f);
}));
test('D5-C C06 C12 cancellation during artifact transfer inspection',()=>sandbox(async(f:any)=>{
 const {coordinator:c}=fixture(f);const original=fs.lstat;
 let entered!:()=>void,release!:()=>void;const ready=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r);
 let hit=false;
 fs.lstat=(async(...args:any[])=>{if(!hit&&c.stats().phase==='transferring'){hit=true;entered();await gate;}return (original as any)(...args);}) as typeof fs.lstat;
 try{
  const run=c.run();const rejected=assert.rejects(run,{name:'AbortError'});await ready;
  const cancel=c.cancel();release();await assert.rejects(cancel,{name:'AbortError'});await rejected;
 }finally{release();fs.lstat=original;await c.dispose();}
 await clean(f,c);await success(f);
}));
test('D5-C C07 C08 C12 cancellation during staging and pre-publication',()=>sandbox(async(f:any)=>{
 for(const phase of ['staging','publishing']){
  const controller=new AbortController();let c:any,hit=false,calls=0;
  const made=fixture(f,{signal:controller.signal,deliveryStatfs:async()=>{if(c.stats().phase===phase&&(phase==='publishing'||++calls===2)){hit=true;controller.abort();}return space();}});c=made.coordinator;
  try{await assert.rejects(c.run(),{name:'AbortError'});assert.equal(hit,true);await clean(f,c);}finally{await c.dispose();}
 }
 await success(f);
}));
test('D5-C C09 late cancellation after exclusive link preserves delivery',()=>sandbox(async(f:any)=>{
 const {coordinator:c,bytes,destination}=fixture(f);const link=fs.link;let cancel:any;
 fs.link=async(a,b)=>{await link(a,b);cancel=c.cancel();};
 try{
  const result=await c.run();assert.ok(cancel);await cancel;assert.equal(result.published,true);assert.equal(result.cleanupPending,false);
  assert.deepEqual(await fs.readFile(destination),bytes);await clean(f,c,destination);
 }finally{fs.link=link;await c.dispose();}
}));
test('D5-C C10 existing destination and insufficient capacity protection',()=>sandbox(async(f:any)=>{
 for(const mode of ['existing','space','race']){
  const {coordinator:c,destination}=fixture(f,{deliveryStatfs:mode==='space'?async()=>({bavail:0n,bsize:1n}):space});
  const link=fs.link;
  if(mode==='existing')await fs.writeFile(destination,'sentinel');
  if(mode==='race')fs.link=async(a,b)=>{await fs.writeFile(b,'sentinel',{flag:'wx'});await link(a,b);};
  try{await assert.rejects(c.run(),{code:mode==='space'?'ERR_EXPORT_DISK_SPACE':'EEXIST'});if(mode!=='space')assert.equal(await fs.readFile(destination,'utf8'),'sentinel');await clean(f,c,mode==='space'?false:destination);}
  finally{fs.link=link;await c.dispose();}
  if(mode!=='space')await fs.unlink(destination);
 }
 await success(f);
}));
test('D5-C C11 C12 failed staging cleanup retains resources until retry',()=>sandbox(async(f:any)=>{
 const controller=new AbortController();let calls=0;
 const {coordinator:c}=fixture(f,{signal:controller.signal,deliveryStatfs:async()=>{if(++calls===2)controller.abort();return space();}});
 const rm=fs.rm;
 fs.rm=async(p,...args)=>{if(path.basename(String(p)).startsWith('.rfdr-delivery-'))throw Error('injected cleanup');return rm(p,...args);};
 try{
  await assert.rejects(c.run(),AggregateError);assert.equal(c.stats().cleanupPending,true);assert.equal(c.stats().owned,3);
  await assert.rejects(c.dispose(),AggregateError);
 }finally{fs.rm=rm;await c.dispose();}
 await clean(f,c);await success(f);
}));
test('D5-C C11 C12 post-publication cleanup failure and retry preserves file',()=>sandbox(async(f:any)=>{
 const {coordinator:c,destination,bytes}=fixture(f);const rm=fs.rm;
 fs.rm=async(p,...args)=>{if(path.basename(String(p)).startsWith('.rfdr-delivery-'))throw Error('injected cleanup');return rm(p,...args);};
 try{
  const result=await c.run();assert.equal(result.published,true);assert.equal(result.cleanupPending,true);assert.equal(c.stats().cleanupPending,true);assert.equal(c.stats().owned,3);
  assert.deepEqual(await fs.readFile(destination),bytes);await assert.rejects(c.dispose(),AggregateError);
 }finally{fs.rm=rm;await c.dispose();}
 await clean(f,c,destination);assert.deepEqual(await fs.readFile(destination),bytes);
 await fs.unlink(destination);await success(f);
}));
