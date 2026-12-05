import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createConnectedExtendedExport}=require('../desktop/connected-extended-export.cjs');
const geometry={width:2,height:2,fps:24,frameCount:25};
async function sandboxTest(work:any){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'connected-c3-'));const old=process.env.TMPDIR;process.env.TMPDIR=dir;
 try{await work(dir);}finally{if(old===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=old;await fs.rm(dir,{recursive:true,force:true});}
}
function fixture(options:any={}){
 let closes=0,reads=0;
 const ipc={createSession(){return {async begin(totalFrames:number){return options.silent?null:{sampleRate:48000,channels:2,totalFrames};},async read(startFrame:number){reads++;options.onRead?.();const frameCount=Math.min(48000,50000-startFrame);return {startFrame,frameCount,samples:new Float32Array(frameCount*2).fill(.25)};},close(){closes++;}};}};
 const session=createConnectedExtendedExport({ipc,geometry,format:'mp4',statfs:async()=>({bavail:100000000000n,bsize:1n}),renderFrame:async(index:number)=>({index,pixels:new Uint8Array(16)}),...options,sinkOptions:{selectEncoder:async()=>({binary:process.execPath}),spawnProcess:(binary:string,args:string[])=>spawn(binary,['-e',"let n=0;process.stdin.on('data',b=>n+=b.length);process.stdin.on('end',()=>{if(n!==400)process.exit(2);require('node:fs').writeFileSync(process.argv[1],Buffer.alloc(64));});",args.at(-1)!],{stdio:['pipe','ignore','pipe']}),...options.sinkOptions}});
 return {session,counts:()=>({closes,reads})};
}
test('D3-C3 silent connected export retains output until disposal',()=>sandboxTest(async(dir:string)=>{
 const {session,counts}=fixture({silent:true});try{const result=await session.run();assert.equal(result.bytes,64);assert.equal((await fs.stat(result.output)).size,64);assert.equal(session.stats().owned,1);assert.deepEqual(counts(),{closes:1,reads:0});}finally{await session.dispose();}assert.deepEqual(await fs.readdir(dir),[]);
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
