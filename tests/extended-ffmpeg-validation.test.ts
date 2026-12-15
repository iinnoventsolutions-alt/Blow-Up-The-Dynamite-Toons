import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createExtendedFfmpegSink}=require('../desktop/extended-ffmpeg-sink.cjs');
const {planExtendedExport,exportCapacity}=require('../desktop/extended-export-capacity.cjs');
const {buildEncodingArgs}=require('../desktop/isolated-export-encoding-profile.cjs');
const {fixture}=require('./fixtures/extended-container-fixture.cjs');
const geometry={width:2,height:2,fps:24,frameCount:25};
const cap=exportCapacity.MAX_ENCODED_BYTES;
const space=()=>({bavail:100000000000n,bsize:1n});
async function setup(t:any,options:any={}){
 let output='',args:string[]=[],releases=0;
 const child:any=new EventEmitter();child.stdin=new EventEmitter();child.stderr=new EventEmitter();child.exitCode=null;child.signalCode=null;
 child.stdin.write=(_b:any,cb:any)=>cb();
 const close=()=>{child.exitCode=0;child.emit('close',0);};
 child.stdin.end=()=>{void (async()=>{try{await fs.writeFile(output,options.bytes??fixture(geometry,false));await options.prepare?.(output);close();}catch(e){child.emit('error',e);close();}})();};
 child.kill=()=>{child.signalCode='SIGKILL';queueMicrotask(()=>child.emit('close',null));return true;};
 const audio={plan:planExtendedExport({...geometry,hasAudio:false}),staged:null,async dispose(){releases++;}};
 const sink=await createExtendedFfmpegSink({geometry,format:'mp4',audio,selectEncoder:async()=>({binary:'fixture'}),spawnProcess:(_b:string,a:string[])=>{args=a;output=a.at(-1)!;return child;},statfs:async()=>space(),...options.sinkOptions});
 t.after(()=>sink.dispose());
 for(let index=0;index<geometry.frameCount;index++)await sink.writeFrame({index,pixels:new Uint8Array(16)});
 return {sink,child,output,args,releases:()=>releases};
}
test('S2-B2.3 A01/A02 extended-only cap and valid structural output',async t=>{
 const f=await setup(t);assert.equal(f.args.filter(a=>a==='-fs').length,1);assert.equal(f.args.at(-2),String(cap));
 for(const format of ['mp4','mov','webm'])assert.equal(buildEncodingArgs({...geometry,format,hasAudio:false,output:path.join(path.dirname(f.output),'legacy.'+format)}).includes('-fs'),false);
 const result=await f.sink.finish();assert.equal(result.bytes,fixture(geometry,false).length);assert.equal(f.releases(),1);assert.equal(f.sink.stats().finished,true);
});
test('S2-B2.3 A03/A06 rejects zero-exit incomplete and truncated output; cleanup and recovery',async t=>{
 for(const bytes of [fixture({...geometry,frameCount:24},false),fixture(geometry,false).subarray(0,-1)]){
  const f=await setup(t,{bytes});await assert.rejects(f.sink.finish());assert.equal(f.child.exitCode,0);assert.equal(f.sink.stats().finished,false);await f.sink.dispose();assert.equal(f.releases(),1);await assert.rejects(fs.stat(path.dirname(f.output)),{code:'ENOENT'});
 }
 const fresh=await setup(t);await fresh.sink.finish();
});
test('S2-B2.3 A04 rejects final oversized output even if monitor snapshot is stale',async t=>{
 // Sparse file: logical size only, no multi-GiB payload allocation.
 const f=await setup(t,{prepare:(file:string)=>fs.truncate(file,cap+1),sinkOptions:{statOutput:async()=>({isFile:()=>true,size:1})}});
 await assert.rejects(f.sink.finish(),/ceiling|limit|size|bytes|capacity/i);assert.equal(f.sink.stats().finished,false);await f.sink.dispose();await assert.rejects(fs.stat(f.output),{code:'ENOENT'});
});
test('S2-B2.3 A05 cancellation during final acceptance preflight',async t=>{
 const controller=new AbortController();let calls=0,entered!:()=>void,release!:()=>void;
 const ready=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r);
 const f=await setup(t,{sinkOptions:{signal:controller.signal,statfs:async()=>{if(++calls===2){entered();await gate;}return space();}}});
 const result=f.sink.finish();const rejected=assert.rejects(result,{name:'AbortError'});
 try{await ready;controller.abort();}finally{release();}
 await rejected;assert.equal(f.sink.stats().finished,false);await f.sink.dispose();assert.equal(f.releases(),1);
});
test('S2-B2.3 A07 in-flight monitor failure survives successful encoder closure',async t=>{
 let calls=0,entered!:()=>void,release!:()=>void;
 const ready=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r);
 const f=await setup(t,{sinkOptions:{monitorMs:5,statfs:async()=>{if(++calls===2){entered();await gate;return {bavail:0n,bsize:1n};}return space();}}});
 try{await ready;const closed=new Promise<void>(r=>f.child.once('close',()=>r()));const result=f.sink.finish();const rejected=assert.rejects(result,/disk reserve exhausted/);await closed;release();await rejected;assert.equal(f.sink.stats().finished,false);}finally{release();}
 await f.sink.dispose();assert.equal(f.releases(),1);
});
