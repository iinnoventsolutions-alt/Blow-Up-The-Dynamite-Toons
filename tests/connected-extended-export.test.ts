import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {fixture:containerFixture}=require('./fixtures/extended-container-fixture.cjs');
const {createConnectedExtendedExport}=require('../desktop/connected-extended-export.cjs');
const geometry={width:2,height:2,fps:24,frameCount:25};
async function sandboxTest(work:any){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'connected-c3-'));const old=process.env.TMPDIR;process.env.TMPDIR=dir;
 try{await work(dir);}finally{if(old===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=old;await fs.rm(dir,{recursive:true,force:true});}
}
function fixture(options:any={}){
 let closes=0,reads=0;
 const ipc={createSession(){return {async begin(totalFrames:number){return options.silent?null:{sampleRate:48000,channels:2,totalFrames};},async read(startFrame:number){reads++;options.onRead?.();const frameCount=Math.min(48000,50000-startFrame);return {sampleRate:48000,channels:2,startFrame,frameCount,samples:new Float32Array(frameCount*2).fill(.25)};},close(){closes++;}};}};
 const session=createConnectedExtendedExport({ipc,geometry,format:'mp4',statfs:async()=>({bavail:100000000000n,bsize:1n}),renderFrame:async(index:number)=>({index,pixels:new Uint8Array(16)}),...options,sinkOptions:{selectEncoder:async()=>({binary:process.execPath}),spawnProcess:(binary:string,args:string[])=>spawn(binary,['-e',"let n=0;process.stdin.on('data',b=>n+=b.length);process.stdin.on('end',()=>{if(n!==400)process.exit(2);require('node:fs').writeFileSync(process.argv[1],Buffer.from(process.argv[process.argv.length-1],'base64'));});",args.at(-1)!,containerFixture(geometry,!options.silent).toString('base64')],{stdio:['pipe','ignore','pipe']}),...options.sinkOptions}});
 return {session,counts:()=>({closes,reads})};
}
test('D3-C3 silent connected export retains output until disposal',()=>sandboxTest(async(dir:string)=>{
 const {session,counts}=fixture({silent:true});try{const result=await session.run();assert.equal(result.bytes,containerFixture(geometry,false).length);assert.equal((await fs.stat(result.output)).size,result.bytes);assert.equal(session.stats().owned,1);assert.deepEqual(counts(),{closes:1,reads:0});}finally{await session.dispose();}assert.deepEqual(await fs.readdir(dir),[]);
}));
test('D3-C3 encoder acquisition failure and fresh recovery',()=>sandboxTest(async(dir:string)=>{
 const {session}=fixture({silent:true,sinkOptions:{selectEncoder:async()=>{throw Error('encoder unavailable');}}});
 await assert.rejects(session.run(),/encoder unavailable/);assert.equal(session.stats().owned,0);assert.deepEqual(await fs.readdir(dir),[]);
 const fresh=fixture({silent:true}).session;try{await fresh.run();}finally{await fresh.dispose();}assert.deepEqual(await fs.readdir(dir),[]);
}));
test('D3-C3 cancellation releases session despite nonresponsive frame provider',()=>sandboxTest(async(dir:string)=>{
 let entered!:()=>void;const ready=new Promise<void>(r=>entered=r);
 const {session}=fixture({silent:true,renderFrame:()=>{entered();return new Promise(()=>{});}});
 const run=session.run();const rejected=assert.rejects(run,{name:'AbortError'});await ready;
 await assert.rejects(session.cancel(),{name:'AbortError'});await rejected;assert.equal(session.stats().owned,0);assert.deepEqual(await fs.readdir(dir),[]);
}));
test('D3-C3 frame failure after encoder launch cleans workspace',()=>sandboxTest(async(dir:string)=>{
 const {session}=fixture({silent:true,renderFrame:async(index:number)=>{if(index===1)throw Error('frame failure');return {index,pixels:new Uint8Array(16)};}});
 await assert.rejects(session.run(),/frame failure/);assert.equal(session.stats().owned,0);assert.deepEqual(await fs.readdir(dir),[]);
}));

test('D3-C3 connected stereo MP4 and MOV physical staging',()=>sandboxTest(async(dir:string)=>{
 for(const format of ['mp4','mov']){
  let pcm='';
  const {session,counts}=fixture({format,sinkOptions:{spawnProcess:(binary:string,args:string[])=>{
   pcm=args[args.lastIndexOf('-i')+1];
   assert.ok(args.includes('aac'));assert.equal(args.at(-1)?.endsWith('.'+format),true);
   return spawn(binary,['-e',"const fs=require('node:fs');const pcm=fs.readFileSync(process.argv[1]);if(pcm.length!==400000||pcm.readFloatLE(0)!==.25||pcm.readFloatLE(399996)!==.25)process.exit(3);let n=0;process.stdin.on('data',b=>n+=b.length);process.stdin.on('end',()=>{if(n!==400)process.exit(2);fs.writeFileSync(process.argv[2],Buffer.from(process.argv[process.argv.length-1],'base64'));});",pcm,args.at(-1)!,containerFixture(geometry,true).toString('base64')],{stdio:['pipe','ignore','pipe']});
  }}});
  try{const result=await session.run();assert.equal(result.format,format);assert.equal(result.bytes,containerFixture(geometry,true).length);assert.deepEqual(counts(),{closes:1,reads:2});await assert.rejects(fs.stat(pcm),{code:'ENOENT'});assert.equal(session.stats().owned,1);}finally{await session.dispose();}
  assert.deepEqual(await fs.readdir(dir),[]);
 }
}));
test('D3-C3 cancellation during second stereo chunk removes partial staging',()=>sandboxTest(async(dir:string)=>{
 const controller=new AbortController();let reads=0,launches=0;
 const {session,counts}=fixture({signal:controller.signal,onRead:()=>{if(++reads===2)controller.abort();},sinkOptions:{spawnProcess:()=>{launches++;throw Error('unexpected encoder');}}});
 await assert.rejects(session.run(),{name:'AbortError'});assert.deepEqual(counts(),{closes:1,reads:2});assert.equal(launches,0);assert.equal(session.stats().owned,0);assert.deepEqual(await fs.readdir(dir),[]);
}));
test('D3-C3 unconfirmed encoder closure retains stereo and workspace until retry',()=>sandboxTest(async(dir:string)=>{
 const child:any=new EventEmitter();child.stdin=new EventEmitter();child.stderr=new EventEmitter();child.exitCode=null;child.signalCode=null;child.stdin.write=(_b:any,cb:any)=>cb();child.stdin.end=()=>{};child.kill=()=>true;
 let pcm='',output='';
 const {session}=fixture({renderFrame:async(index:number)=>{if(index===1)throw Error('frame failure');return {index,pixels:new Uint8Array(16)};},sinkOptions:{terminationMs:30,spawnProcess:(_b:string,args:string[])=>{pcm=args[args.lastIndexOf('-i')+1];output=args.at(-1)!;return child;}}});
 try{
  await assert.rejects(session.run(),(e:any)=>e instanceof AggregateError&&e.cause?.message==='frame failure');
  assert.equal(session.stats().owned,1);assert.equal((await fs.stat(pcm)).size,400000);assert.ok((await fs.stat(path.dirname(output))).isDirectory());
  child.emit('close',null);await session.dispose();assert.equal(session.stats().owned,0);assert.deepEqual(await fs.readdir(dir),[]);
 }finally{child.emit('close',null);await session.dispose();}
 const fresh=fixture({silent:true}).session;try{await fresh.run();}finally{await fresh.dispose();}assert.deepEqual(await fs.readdir(dir),[]);
}));

const {createExtendedArtifact,inspectExtendedArtifact,disposeExtendedArtifact}=require('../desktop/extended-export-artifact.cjs');
const {exportCapacity}=require('../desktop/extended-export-capacity.cjs');
test('D3-D3 A01 A02 A03 A06 validated transfer survives session disposal',()=>sandboxTest(async(dir:string)=>{
 for(const format of ['mp4','mov']){
  const {session}=fixture({format,silent:format==='mp4'});
  let artifact:any;
  try{
   await assert.rejects(session.transferArtifact(),/unavailable/);
   const result=await session.run();
   const pending=session.transferArtifact();
   await assert.rejects(session.transferArtifact(),/unavailable/);
   artifact=await pending;
   assert.deepEqual(artifact,{format,size:result.bytes});
   assert.ok(Object.isFrozen(artifact));
   await assert.rejects(session.transferArtifact(),/unavailable/);
   await session.dispose();
   assert.equal(session.stats().owned,0);
   assert.equal(await inspectExtendedArtifact(artifact,format),result.output);
   assert.equal((await fs.stat(result.output)).size,result.bytes);
   await assert.rejects(inspectExtendedArtifact(artifact,format==='mp4'?'mov':'mp4'));
   await assert.rejects(inspectExtendedArtifact({...artifact},format));
   const cleanup=disposeExtendedArtifact(artifact);
   assert.equal(disposeExtendedArtifact(artifact),cleanup);
   await cleanup;await disposeExtendedArtifact(artifact);
   await assert.rejects(inspectExtendedArtifact(artifact,format));
  }finally{await session.dispose();if(artifact)await disposeExtendedArtifact(artifact);}
  assert.deepEqual(await fs.readdir(dir),[]);
 }
}));
test('D3-D3 A04 changed output rejected before and after transfer',()=>sandboxTest(async(dir:string)=>{
 for(const after of [false,true]){
  const {session}=fixture({silent:true});let artifact:any;
  try{
   const result=await session.run();
   if(after)artifact=await session.transferArtifact();
   await fs.appendFile(result.output,Buffer.from([0]));
   if(after)await assert.rejects(inspectExtendedArtifact(artifact,'mp4'),/changed/);
   else await assert.rejects(session.transferArtifact(),/changed/);
  }finally{await session.dispose();if(artifact)await disposeExtendedArtifact(artifact);}
  assert.deepEqual(await fs.readdir(dir),[]);
 }
}));
test('D3-D3 A05 empty oversized and substituted artifact rejected',()=>sandboxTest(async(dir:string)=>{
 const directory=await fs.mkdtemp(path.join(dir,'artifact-'));const file=path.join(directory,'export.mp4');
 await fs.writeFile(file,Buffer.alloc(0));
 await assert.rejects(createExtendedArtifact({directory,format:'mp4',validatedStat:await fs.lstat(file)}));
 await fs.truncate(file,exportCapacity.MAX_ENCODED_BYTES+1);
 await assert.rejects(createExtendedArtifact({directory,format:'mp4',validatedStat:await fs.lstat(file)}));
 await fs.truncate(file,16);const validatedStat=await fs.lstat(file);
 await fs.rename(file,file+'.old');await fs.writeFile(file,Buffer.alloc(16));
 await assert.rejects(createExtendedArtifact({directory,format:'mp4',validatedStat}),/changed/);
 await fs.unlink(file);await fs.symlink(file+'.old',file);
 await assert.rejects(createExtendedArtifact({directory,format:'mp4',validatedStat}));
}));
test('D3-D3 A07 replaced workspace refuses cleanup and permits retry',()=>sandboxTest(async(dir:string)=>{
 const {session}=fixture({silent:true});const result=await session.run();const artifact=await session.transferArtifact();await session.dispose();
 const directory=path.dirname(result.output),saved=directory+'.saved';
 await fs.rename(directory,saved);await fs.mkdir(directory);
 try{
  await assert.rejects(disposeExtendedArtifact(artifact),/workspace replaced/);
  assert.ok((await fs.stat(directory)).isDirectory());
  await assert.rejects(inspectExtendedArtifact(artifact,'mp4'));
 }finally{await fs.rmdir(directory);await fs.rename(saved,directory);await disposeExtendedArtifact(artifact);}
 assert.deepEqual(await fs.readdir(dir),[]);
}));
test('D3-D3 A08 cancellation at acquisition boundary and fresh recovery',()=>sandboxTest(async(dir:string)=>{
 const {session}=fixture({silent:true});await session.run();
 const pending=session.transferArtifact();const rejected=assert.rejects(pending);
 await session.cancel();await rejected;
 assert.equal(session.stats().owned,0);assert.deepEqual(await fs.readdir(dir),[]);
 const fresh=fixture({silent:true}).session;let artifact:any;
 try{await fresh.run();artifact=await fresh.transferArtifact();await fresh.cancel();assert.ok(await inspectExtendedArtifact(artifact,'mp4'));}
 finally{await fresh.dispose();if(artifact)await disposeExtendedArtifact(artifact);}
 assert.deepEqual(await fs.readdir(dir),[]);
}));
test('D3-D3 A08 cancellation while artifact filesystem inspection is pending',()=>sandboxTest(async(dir:string)=>{
 const {session}=fixture({silent:true});const result=await session.run();
 const original=fs.lstat;let entered!:()=>void,release!:()=>void;
 const ready=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r);
 fs.lstat=(async(...args:any[])=>{if(args[0]===path.dirname(result.output)){entered();await gate;}return (original as any)(...args);}) as typeof fs.lstat;
 try{
  const pending=session.transferArtifact();const rejected=assert.rejects(pending);
  await ready;const cancellation=session.cancel();release();await rejected;await cancellation;
 }finally{release();fs.lstat=original;await session.dispose();}
 assert.equal(session.stats().owned,0);assert.deepEqual(await fs.readdir(dir),[]);
}));

test('D5-B1.5 A01 active cancellation and cleanup failure retain ownership for retry',()=>sandboxTest(async(dir:string)=>{
 const child:any=new EventEmitter();child.stdin=new EventEmitter();child.stderr=new EventEmitter();child.exitCode=null;child.signalCode=null;child.stdin.write=(_b:any,cb:any)=>cb();child.stdin.end=()=>{};child.kill=()=>true;
 let entered!:()=>void;const ready=new Promise<void>(r=>entered=r);
 const {session}=fixture({silent:true,renderFrame:async(index:number)=>{if(index===1){entered();return new Promise(()=>{});}return {index,pixels:new Uint8Array(16)};},sinkOptions:{terminationMs:30,spawnProcess:()=>child}});
 try{
  const run=session.run();const rejected=assert.rejects(run,(e:any)=>e instanceof AggregateError&&e.cause?.name==='AbortError');
  await ready;
  await assert.rejects(session.cancel(),(e:any)=>e instanceof AggregateError&&e.message==='Extended export disposal failed'&&e.errors.length===2&&e.cause?.cause?.name==='AbortError');
  await rejected;assert.equal(session.stats().owned,1);
 }finally{child.emit('close',null);await session.dispose();}
 assert.equal(session.stats().owned,0);assert.deepEqual(await fs.readdir(dir),[]);
}));
