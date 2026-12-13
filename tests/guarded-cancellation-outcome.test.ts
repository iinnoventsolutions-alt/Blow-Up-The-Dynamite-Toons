import test from 'node:test';
import assert from 'node:assert/strict';
import mod from '../desktop/guarded-export-preparation.cjs';
import {guardedDialogExport,ExportCleanupPending} from '../src/guarded-dialog-export.ts';
import {makeProject} from '../src/model.ts';
const event={},request={projectId:'p',width:1920,height:1080,fps:24,outputName:'test.mp4',format:'mp4'};
function fixture(){
 let finish:(value:unknown)=>void=()=>{},fail:(error:unknown)=>void=()=>{},blocked=false,serial=0;
 const p=mod.createGuardedPreparation({authenticate(){},window:{},dialog:{async showSaveDialog(){return {canceled:false,filePath:'/tmp/test.mp4'};}},runtime:{publish(){return 'r';},begin(){return {id:'s'+(++serial),run(){return new Promise((resolve,reject)=>{finish=resolve;fail=reject;});}};},async cancel(){if(blocked)throw Error('Cleanup failed');}}});
 return {p,finish:(v:unknown)=>finish(v),fail:(e:unknown)=>fail(e),block:(v:boolean)=>{blocked=v;}};
}
const abortError=()=>new DOMException('Aborted','AbortError');
test('intentional abort returns cancelled only after release and permits repeat',async()=>{
 const f=fixture();await f.p.prepare(event,'snapshot',request);
 const run=f.p.start(event,'s1');const cancel=f.p.cancel(event,'s1');f.fail(abortError());
 assert.deepEqual(await run,{cancelled:true});await cancel;
 await f.p.prepare(event,'snapshot',request);const next=f.p.start(event,'s2');f.finish({published:true});assert.deepEqual(await next,{published:true,cleanupPending:false});
});
test('unexpected abort without explicit cancellation remains failure',async()=>{
 const f=fixture();await f.p.prepare(event,'snapshot',request);const run=f.p.start(event,'s1');f.fail(abortError());await assert.rejects(run,{name:'AbortError'});
});
test('intentional cancellation with failed cleanup retains reservation',async()=>{
 const f=fixture();f.block(true);await f.p.prepare(event,'snapshot',request);const run=f.p.start(event,'s1');const cancel=f.p.cancel(event,'s1');f.fail(abortError());
 await Promise.all([assert.rejects(run,/cleanup incomplete/),assert.rejects(cancel,/Cleanup failed/)]);
 await assert.rejects(f.p.prepare(event,'snapshot',request),/unavailable/);f.block(false);await f.p.cancel(event,'s1');assert.deepEqual(await f.p.prepare(event,'snapshot',request),{id:'s2'});
});
test('genuine encoding failure survives explicit cancellation',async()=>{
 const f=fixture();await f.p.prepare(event,'snapshot',request);const run=f.p.start(event,'s1');const cancel=f.p.cancel(event,'s1');f.fail(Error('Encoding failed'));await assert.rejects(run,/Encoding failed/);await cancel;
});
test('late cancellation preserves published outcome',async()=>{
 const f=fixture();await f.p.prepare(event,'snapshot',request);const run=f.p.start(event,'s1');const cancel=f.p.cancel(event,'s1');f.finish({published:true});assert.deepEqual(await run,{published:true,cleanupPending:false});await cancel;
});
test('renderer cancellation before start returns false after cleanup',async()=>{
 const abort=new AbortController();let releases=0;
 assert.equal(await guardedDialogExport(makeProject('Test',1920,1080,24),'mp4',{async prepare(){abort.abort();return {id:'s'};},async start(){throw Error('Must not start');},async cancelPreparation(){releases++;}},abort.signal),false);assert.equal(releases,1);
});
test('renderer pre-start cancellation cleanup failure retains recovery identity',async()=>{
 const abort=new AbortController();
 await assert.rejects(guardedDialogExport(makeProject('Test',1920,1080,24),'mp4',{async prepare(){abort.abort();return {id:'s'};},async start(){throw Error('Must not start');},async cancelPreparation(){throw Error('Cleanup failed');}},abort.signal),ExportCleanupPending);
});
