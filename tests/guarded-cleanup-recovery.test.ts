import test from 'node:test';
import assert from 'node:assert/strict';
import mod from '../desktop/guarded-export-preparation.cjs';
import {guardedDialogExport,PublishedCleanupPending,ExportCleanupPending} from '../src/guarded-dialog-export.ts';
import {makeProject} from '../src/model.ts';
const event={},request={projectId:'p',width:1920,height:1080,fps:24,outputName:'test.mp4',format:'mp4'};
function fixture(failRun=false){
 let runs=0,releases=0,serial=0,blocked=true;
 const p=mod.createGuardedPreparation({authenticate(e:unknown){assert.equal(e,event);},window:{},dialog:{async showSaveDialog(){return {canceled:false,filePath:'/tmp/test.mp4'};}},runtime:{publish(){return 'revision';},begin(){return {id:'s'+(++serial),async run(){runs++;if(failRun)throw Error('Encoding failed');return {published:true,cleanupPending:true};}};},async cancel(){releases++;if(blocked)throw Error('Cleanup failed');}}});
 return {p,unblock(){blocked=false;},stats:()=>({runs,releases})};
}
test('published outcome survives cleanup failure and blocks duplicate start and preparation',async()=>{
 const f=fixture();await f.p.prepare(event,'snapshot',request);
 assert.deepEqual(await f.p.start(event,'s1'),{published:true,cleanupPending:true});
 await assert.rejects(f.p.start(event,'s1'),/Unknown/);
 await assert.rejects(f.p.prepare(event,'snapshot',request),/unavailable/);
 assert.equal(f.stats().runs,1);
 f.unblock();await f.p.cancel(event,'s1');
 await f.p.prepare(event,'snapshot',request);
 assert.deepEqual(await f.p.start(event,'s2'),{published:true,cleanupPending:false});
 assert.equal(f.stats().runs,2);
});
test('failed encoding retains reservation until cleanup retry succeeds',async()=>{
 const f=fixture(true);await f.p.prepare(event,'snapshot',request);
 await assert.rejects(f.p.start(event,'s1'),/cleanup incomplete/);
 await assert.rejects(f.p.start(event,'s1'),/Unknown/);
 await assert.rejects(f.p.prepare(event,'snapshot',request),/unavailable/);
 f.unblock();await f.p.cancel(event,'s1');
 assert.deepEqual(await f.p.prepare(event,'snapshot',request),{id:'s2'});
});
test('late cancellation is idempotent without affecting replacement reservation',async()=>{
 const f=fixture();f.unblock();await f.p.prepare(event,'snapshot',request);await f.p.start(event,'s1');
 await f.p.cancel(event,'s1');await f.p.prepare(event,'snapshot',request);
 await f.p.cancel(event,'s1');
 assert.deepEqual(await f.p.start(event,'s2'),{published:true,cleanupPending:false});
});
test('late cancellation rejection cannot override successful publication',async()=>{
 const abort=new AbortController();
 assert.equal(await guardedDialogExport(makeProject('Test',1920,1080,24),'mp4',{
 async prepare(){return {id:'s'};},async start(){abort.abort();return {published:true,cleanupPending:false};},async cancelPreparation(){throw Error('Already released');}
 },abort.signal),true);
});
test('published cleanup failure retries release without rerunning encoding',async()=>{
 let starts=0,retries=0;
 await assert.rejects(guardedDialogExport(makeProject('Test',1920,1080,24),'mp4',{
 async prepare(){return {id:'s'};},async start(){starts++;return {published:true,cleanupPending:true};},async cancelPreparation(){retries++;throw Error('Cleanup failed');}
 },new AbortController().signal),PublishedCleanupPending);
 assert.equal(starts,1);assert.equal(retries,1);
});
test('failed export retains recovery identity if cleanup retry fails',async()=>{
 await assert.rejects(guardedDialogExport(makeProject('Test',1920,1080,24),'mov',{
 async prepare(){return {id:'s'};},async start(){throw Error('Encoding failed');},async cancelPreparation(){throw Error('Cleanup failed');}
 },new AbortController().signal),e=>e instanceof ExportCleanupPending&&e.sessionId==='s');
});
