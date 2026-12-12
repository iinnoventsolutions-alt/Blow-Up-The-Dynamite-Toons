import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
import {mkdtemp,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const require=createRequire(import.meta.url);
const {createExtendedExportProcessLifecycle}=require('../desktop/extended-export-process-lifecycle.cjs');
const {createExtendedExportCleanupCoordinator}=require('../desktop/extended-export-cleanup-coordinator.cjs');
const {createExtendedExportCancellationSession}=require('../desktop/extended-export-cancellation-session.cjs');
class Child extends EventEmitter{
 exitCode:number|null=null;signalCode:string|null=null;kills=0;failure:Error|null=null;
 kill(signal:string){assert.equal(signal,'SIGKILL');this.kills++;if(this.failure)throw this.failure;return false}
}
test('B3-01 termination timeout requires close despite error and exit',async()=>{
 const child=new Child();const lifecycle=createExtendedExportProcessLifecycle(child,{timeoutMs:25});
 const failure=new Error('child error');const p=lifecycle.terminate();
 child.emit('error',failure);child.exitCode=1;child.emit('exit',1,null);
 await assert.rejects(p,(e:any)=>e.code==='ERR_EXPORT_PROCESS_CLOSE_TIMEOUT'&&e.cause===failure);
 assert.equal(lifecycle.stats().closed,false);assert.equal(lifecycle.stats().pending,false);
 child.emit('close',1,null);await lifecycle.terminate();assert.equal(lifecycle.stats().closed,true);
});
test('B3-02 termination request failure is retryable',async()=>{
 const child=new Child();const lifecycle=createExtendedExportProcessLifecycle(child);
 const failure=new Error('kill failed');child.failure=failure;
 await assert.rejects(lifecycle.terminate(),e=>e===failure);
 child.failure=null;const p=lifecycle.terminate();await new Promise(r=>setImmediate(r));
 assert.equal(child.kills,2);child.emit('close',null,'SIGKILL');await p;
});
test('B3-03 unconfirmed closure retains all dependent resources',async()=>{
 const child=new Child();const events:string[]=[];
 const c=createExtendedExportCleanupCoordinator({removeWorkspace:()=>{events.push('workspace')}});
 c.registerStagedAudio(()=>{events.push('audio')});c.registerTransport(()=>{events.push('transport')});c.registerEncoder(child,{timeoutMs:25});
 await assert.rejects(c.dispose(),(e:any)=>e instanceof AggregateError&&e.errors[0].cause.code==='ERR_EXPORT_PROCESS_CLOSE_TIMEOUT');
 assert.equal(c.stats().owned,4);assert.deepEqual(events,[]);
 child.emit('close',null,'SIGKILL');await c.dispose();assert.deepEqual(events,['transport','audio','workspace']);assert.equal(c.stats().owned,0);
});
for(const target of ['transport','audio']){
 test('B3-'+(target==='transport'?'04':'05')+' '+target+' failure retains dependencies and permits retry',async()=>{
  const events:string[]=[];let fail=true;const child=new Child();
  const failure=new Error(target+' failure');
  const cleanup=(name:string)=>()=>{events.push(name);if(name===target&&fail)throw failure};
  const c=createExtendedExportCleanupCoordinator({removeWorkspace:cleanup('workspace')});
  c.registerStagedAudio(cleanup('audio'));c.registerTransport(cleanup('transport'));c.registerEncoder(child);child.emit('close',0,null);
  await assert.rejects(c.dispose(),(e:any)=>e instanceof AggregateError&&e.errors[0].cause===failure);
  assert.equal(c.stats().owned,target==='transport'?3:2);
  assert.deepEqual(events,target==='transport'?['transport']:['transport','audio']);
  fail=false;await c.dispose();
  assert.deepEqual(events,target==='transport'?['transport','transport','audio','workspace']:['transport','audio','audio','workspace']);
  assert.equal(c.stats().owned,0);
 });
}
test('B3-06 physical workspace survives injected removal failure then is removed',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'extended-cleanup-test-'));const file=join(dir,'owned.bin');
 try{
  await writeFile(file,'owned');let attempts=0;
  const failure=Object.assign(new Error('injected removal failure'),{code:'EACCES'});
  const c=createExtendedExportCleanupCoordinator({removeWorkspace:async()=>{if(++attempts===1)throw failure;await rm(dir,{recursive:true,force:true})}});
  await assert.rejects(c.dispose(),(e:any)=>e instanceof AggregateError&&e.errors[0].cause===failure);
  assert.equal(await readFile(file,'utf8'),'owned');assert.equal(c.stats().owned,1);
  await c.dispose();await assert.rejects(stat(dir),{code:'ENOENT'});assert.equal(c.stats().owned,0);
 }finally{await rm(dir,{recursive:true,force:true})}
});
test('B3-07 combined export and cleanup failure preserves both causes',async()=>{
 const original=new Error('export failed'),failure=new Error('cleanup failed');let fail=true;
 const s=createExtendedExportCancellationSession({removeWorkspace:()=>{if(fail)throw failure}});
 await assert.rejects(s.run(()=>{throw original}),(e:any)=>e instanceof AggregateError&&e.cause===original&&e.errors[0]===original&&e.errors[1].cause===failure);
 assert.equal(s.stats().owned,1);fail=false;await s.dispose();assert.equal(s.stats().owned,0);
});
test('B3-08 concurrent disposal retries do not duplicate successful cleanup',async()=>{
 let transport=0,audio=0,workspace=0;
 const c=createExtendedExportCleanupCoordinator({removeWorkspace:()=>{workspace++}});
 c.registerStagedAudio(()=>{if(++audio===1)throw new Error('retry audio')});c.registerTransport(()=>{transport++});
 await assert.rejects(c.dispose(),AggregateError);
 const p=c.dispose();assert.equal(c.dispose(),p);await p;await c.dispose();
 assert.deepEqual([transport,audio,workspace],[1,2,1]);
});
test('B3-09 cancellation cleanup failure and fresh session recovery',async()=>{
 const reason=new Error('cancel'),failure=new Error('remove');let fail=true;
 const first=createExtendedExportCancellationSession({removeWorkspace:()=>{if(fail)throw failure}});
 await assert.rejects(first.cancel(reason),(e:any)=>e instanceof AggregateError&&e.cause===reason&&e.errors[1].cause===failure);
 assert.equal(first.stats().owned,1);fail=false;await first.dispose();
 const second=createExtendedExportCancellationSession({removeWorkspace:()=>{}});
 assert.equal(await second.run(()=>42),42);await second.dispose();
 assert.equal(first.stats().owned,0);assert.equal(second.stats().owned,0);
});
