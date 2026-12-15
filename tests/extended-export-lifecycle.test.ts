import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {EventEmitter,once} from 'node:events';
import {spawn} from 'node:child_process';
const require=createRequire(import.meta.url);
const {createExtendedExportProcessLifecycle}=require('../desktop/extended-export-process-lifecycle.cjs');
const {createExtendedExportCleanupCoordinator}=require('../desktop/extended-export-cleanup-coordinator.cjs');
const {createExtendedExportCancellationSession}=require('../desktop/extended-export-cancellation-session.cjs');
function deferred(){let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r});return {promise,resolve}}
class Child extends EventEmitter{
 exitCode:number|null=null;signalCode:string|null=null;kills=0;
 kill(signal:string){assert.equal(signal,'SIGKILL');this.kills++;return true}
}
test('B2.4-01 real child termination waits for close',async()=>{
 const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
 const lifecycle=createExtendedExportProcessLifecycle(child);
 try{await once(child,'spawn');await lifecycle.terminate();assert.equal(lifecycle.stats().closed,true);await lifecycle.terminate()}
 finally{if(!lifecycle.stats().closed)child.kill('SIGKILL')}
});
test('B2.4-02 cleanup waits for close, not exit, and runs in reverse order',async()=>{
 const events:string[]=[];const child=new Child();
 const c=createExtendedExportCleanupCoordinator({removeWorkspace:()=>{events.push('workspace')}});
 c.registerStagedAudio(()=>{events.push('audio')});c.registerTransport(()=>{events.push('transport')});c.registerEncoder(child);
 const p=c.dispose();assert.equal(c.dispose(),p);
 await new Promise(r=>setImmediate(r));assert.equal(child.kills,1);
 child.exitCode=0;child.emit('exit',0,null);assert.deepEqual(events,[]);
 child.emit('close',0,null);await p;
 assert.deepEqual(events,['transport','audio','workspace']);assert.equal(c.stats().owned,0);
});
test('B2.4-03 transfer requires close and preserves workspace',async()=>{
 const child=new Child();let removed=0,closed=0;
 const c=createExtendedExportCleanupCoordinator({removeWorkspace:()=>{removed++}});
 c.registerTransport(()=>{closed++});c.registerEncoder(child);
 assert.throws(()=>c.transferWorkspace(),/closure required/);
 child.emit('close',0,null);c.transferWorkspace();await c.dispose();
 assert.equal(removed,0);assert.equal(closed,1);assert.equal(c.stats().owned,0);
});
test('B2.4-04 cancellation before execution prevents work',async()=>{
 let removed=0;const s=createExtendedExportCancellationSession({removeWorkspace:()=>{removed++}});
 const reason=new Error('cancel before start');
 await assert.rejects(s.cancel(reason),e=>e===reason);
 assert.throws(()=>s.run(()=>assert.fail('unexpected work')),/unavailable/);
 assert.equal(removed,1);assert.equal(s.stats().owned,0);
});
test('B2.4-05 active cancellation waits for work settlement',async()=>{
 const entered=deferred(),release=deferred();const events:string[]=[];
 const s=createExtendedExportCancellationSession({removeWorkspace:()=>{events.push('cleanup')}});
 const reason=new Error('cancel active');
 const p=s.run(async({signal}: {signal:AbortSignal})=>{entered.resolve();await release.promise;events.push('settled work');signal.throwIfAborted()});
 const rejected=assert.rejects(p,e=>e===reason);await entered.promise;
 const cancelled=assert.rejects(s.cancel(reason),e=>e===reason);
 assert.equal(s.signal.aborted,true);assert.deepEqual(events,[]);
 release.resolve();await Promise.all([rejected,cancelled]);assert.deepEqual(events,['settled work','cleanup']);
});
test('B2.4-06 external signal propagates and prevents execution',async()=>{
 const external=new AbortController();const reason=new Error('external');external.abort(reason);let removed=0;
 const s=createExtendedExportCancellationSession({signal:external.signal,removeWorkspace:()=>{removed++}});
 await assert.rejects(s.run(()=>assert.fail('unexpected work')),e=>e===reason);
 assert.equal(removed,1);assert.equal(s.stats().aborted,true);
});
test('B2.4-07 original failure identity preserved',async()=>{
 let removed=0;const reason=new Error('work failure');
 const s=createExtendedExportCancellationSession({removeWorkspace:()=>{removed++}});
 await assert.rejects(s.run(()=>{throw reason}),e=>e===reason);
 assert.equal(removed,1);assert.equal(s.stats().settled,true);
});
test('B2.4-08 concurrent cancellation shares active failure and blocks premature disposal',async()=>{
 const entered=deferred(),release=deferred();let removed=0;
 const s=createExtendedExportCancellationSession({removeWorkspace:()=>{removed++}});
 const reason=new Error('first cancel');
 const p=s.run(async({signal}: {signal:AbortSignal})=>{entered.resolve();await release.promise;signal.throwIfAborted()});
 const rejected=assert.rejects(p,e=>e===reason);await entered.promise;
 const a=assert.rejects(s.cancel(reason),e=>e===reason);
 const b=assert.rejects(s.cancel(new Error('second cancel')),e=>e===reason);
 await assert.rejects(s.dispose(),/still active/);release.resolve();
 await Promise.all([a,b,rejected]);await Promise.all([s.dispose(),s.dispose()]);assert.equal(removed,1);
});
test('B2.4-09 fresh session recovery and explicit success disposal',async()=>{
 let removed=0;const first=createExtendedExportCancellationSession({removeWorkspace:()=>{removed++}});
 await assert.rejects(first.cancel(),{name:'AbortError'});
 const second=createExtendedExportCancellationSession({removeWorkspace:()=>{removed++}});
 assert.equal(await second.run(()=>42),42);assert.throws(()=>second.run(()=>0),/unavailable/);
 await second.dispose();assert.equal(removed,2);assert.equal(second.stats().owned,0);
});
