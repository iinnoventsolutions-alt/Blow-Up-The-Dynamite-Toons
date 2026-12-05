import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createExtendedFfmpegSink}=require('../desktop/extended-ffmpeg-sink.cjs');
const {planExtendedExport}=require('../desktop/extended-export-capacity.cjs');
const geometry={width:2,height:2,fps:24,frameCount:2};
async function fixture(options:any={}){
 const child:any=new EventEmitter();child.stdin=new EventEmitter();child.stderr=new EventEmitter();
 child.exitCode=null;child.signalCode=null;let kills=0,releases=0,output='',confirm=true,failCleanup=false;
 let entered!:()=>void;const writing=new Promise<void>(r=>entered=r);
 child.stdin.write=(_b:any,cb:any)=>{entered();if(options.writeCompletes)cb();};
 child.stdin.end=()=>{};
 child.kill=()=>{kills++;if(confirm){child.signalCode='SIGKILL';queueMicrotask(()=>child.emit('close',null));}return true;};
 const audio={plan:planExtendedExport({...geometry,hasAudio:false}),staged:null,async dispose(){releases++;if(failCleanup){failCleanup=false;throw Error('cleanup failure');}}};
 const sink=await createExtendedFfmpegSink({geometry,format:'mp4',audio,selectEncoder:async()=>({binary:'fixture'}),spawnProcess:(_b:any,args:any)=>{output=args.at(-1);return child;},idleMs:1000,elapsedMs:2000,terminationMs:30,...options});
 return {sink,child,writing,frame:(index=0)=>({index,pixels:new Uint8Array(16)}),counts:()=>({kills,releases}),retain:()=>{confirm=false;},confirm:()=>{child.emit('close',null);},failCleanup:()=>{failCleanup=true;},directory:()=>path.dirname(output)};
}
test('D3-C2 abort interrupts pending write and confirms closure before cleanup',async()=>{
 const controller=new AbortController();const f=await fixture({signal:controller.signal});
 const write=f.sink.writeFrame(f.frame());await f.writing;controller.abort();
 await assert.rejects(write,{name:'AbortError'});
 const a=f.sink.dispose(),b=f.sink.dispose();assert.equal(a,b);await a;
 assert.deepEqual(f.counts(),{kills:1,releases:1});assert.equal(f.sink.stats().processClosed,true);
});
test('D3-C2 inactivity interrupts stalled write',async()=>{
 const f=await fixture({idleMs:15,elapsedMs:1000});
 try{await assert.rejects(f.sink.writeFrame(f.frame()),/inactivity timeout/);}finally{await f.sink.dispose();}
 assert.deepEqual(f.counts(),{kills:1,releases:1});
});
test('D3-C2 elapsed deadline interrupts finish despite progress',async()=>{
 const f=await fixture({idleMs:40,elapsedMs:40,writeCompletes:true});
 try{await f.sink.writeFrame(f.frame());await new Promise(r=>setTimeout(r,10));await f.sink.writeFrame(f.frame(1));await assert.rejects(f.sink.finish(),/elapsed timeout/);}finally{await f.sink.dispose();}
});
test('D3-C2 unconfirmed termination retains resources and retries',async()=>{
 const f=await fixture();f.retain();const write=f.sink.writeFrame(f.frame());const rejection=assert.rejects(write,/disposed/);await f.writing;
 await assert.rejects(f.sink.dispose(),{code:'ERR_EXPORT_PROCESS_CLOSE_TIMEOUT'});await rejection;
 assert.equal(f.counts().releases,0);assert.ok((await fs.stat(f.directory())).isDirectory());
 f.confirm();await f.sink.dispose();assert.equal(f.counts().releases,1);await assert.rejects(fs.stat(f.directory()),{code:'ENOENT'});
});
test('D3-C2 cleanup failure retains workspace and allows retry',async()=>{
 const f=await fixture({writeCompletes:true});await f.sink.writeFrame(f.frame());f.failCleanup();
 await assert.rejects(f.sink.dispose(),/cleanup failure/);assert.ok((await fs.stat(f.directory())).isDirectory());
 await f.sink.dispose();assert.equal(f.counts().releases,2);await assert.rejects(fs.stat(f.directory()),{code:'ENOENT'});
});

test('D3-D2 pre-launch cancellation does not spawn encoder',async()=>{
 const controller=new AbortController();let entered!:()=>void,release!:()=>void,launches=0;
 const ready=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r);
 const f=await fixture({signal:controller.signal,statfs:async()=>{entered();await gate;return {bavail:100000000000n,bsize:1n};},spawnProcess:()=>{launches++;throw Error('unexpected spawn');}});
 const write=f.sink.writeFrame(f.frame());const rejected=assert.rejects(write,{name:'AbortError'});
 try{await ready;controller.abort();await rejected;assert.equal(launches,0);}finally{release();await f.sink.dispose();}
 assert.deepEqual(f.counts(),{kills:0,releases:1});
});
test('D3-D2 insufficient pre-launch disk reserve rejects without spawn',async()=>{
 const f=await fixture({statfs:async()=>({bavail:1073741823n,bsize:1n})});
 try{await assert.rejects(f.sink.writeFrame(f.frame()),/disk reserve exhausted/);}finally{await f.sink.dispose();}
 assert.deepEqual(f.counts(),{kills:0,releases:1});
});
test('D3-D2 active monitoring interrupts stalled write on disk reserve loss',async()=>{
 let checks=0;
 const f=await fixture({monitorMs:5,statfs:async()=>({bavail:++checks===1?100000000000n:1073741823n,bsize:1n})});
 try{await assert.rejects(f.sink.writeFrame(f.frame()),/disk reserve exhausted/);}finally{await f.sink.dispose();}
 assert.deepEqual(f.counts(),{kills:1,releases:1});
});
test('D3-D2 active monitoring rejects oversized encoded output',async()=>{
 let checks=0;
 const f=await fixture({monitorMs:5,statOutput:async()=>({isFile:()=>true,size:++checks===1?0:12*1024**3+1}),statfs:async()=>({bavail:100000000000n,bsize:1n})});
 try{await assert.rejects(f.sink.writeFrame(f.frame()),/output ceiling exceeded/);}finally{await f.sink.dispose();}
 assert.deepEqual(f.counts(),{kills:1,releases:1});
});
