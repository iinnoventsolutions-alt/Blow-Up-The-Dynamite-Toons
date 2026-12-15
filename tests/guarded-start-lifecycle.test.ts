import test from 'node:test';
import assert from 'node:assert/strict';
import mod from '../desktop/guarded-export-preparation.cjs';
const {createGuardedPreparation}=mod;
const event={},request={projectId:'p',width:1920,height:1080,fps:24,outputName:'test.mp4',format:'mp4'};
function setup(run:()=>Promise<unknown>,cancel:()=>Promise<void>){
 return createGuardedPreparation({runtime:{publish(){return 'revision';},begin(){return {id:'session',run};},cancel},window:{},authenticate(e:unknown){if(e!==event)throw Error('Unauthorized');},dialog:{async showSaveDialog(){return {canceled:false,filePath:'/tmp/test.mp4'};}}});
}
test('guarded start authenticates and settles successful delivery before reuse',async()=>{
 let releases=0;
 const p=setup(async()=>({saved:true}),async()=>{releases++;});
 await p.prepare(event,'text',request);
 await assert.rejects(p.start({},'session'),/Unauthorized/);
 await assert.rejects(p.start(event,'wrong'),/Unknown/);
 assert.deepEqual(await p.start(event,'session'),{saved:true});
 assert.equal(releases,1);
 await p.prepare(event,'next',request);
});
test('guarded start rejects overlap and shares active cancellation release',async()=>{
 let reject!:(error:Error)=>void,releases=0;
 const p=setup(()=>new Promise((_resolve,r)=>{reject=r;}),async()=>{releases++;reject(Error('Cancelled'));});
 await p.prepare(event,'text',request);
 const started=p.start(event,'session');
 const rejected=assert.rejects(started,/Cancelled/);
 await assert.rejects(p.start(event,'session'),/Unknown/);
 await assert.rejects(p.prepare(event,'next',request),/unavailable/);
 await Promise.all([p.cancel(event,'session'),p.cancel(event,'session'),rejected]);
 assert.equal(releases,1);
 await p.prepare(event,'next',request);
});
test('guarded start retains reservation after cleanup failure for explicit retry',async()=>{
 let releases=0;
 const p=setup(async()=>({saved:true}),async()=>{if(++releases===1)throw Error('Cleanup failed');});
 await p.prepare(event,'text',request);
 await assert.rejects(p.start(event,'session'),/Cleanup failed/);
 await assert.rejects(p.prepare(event,'next',request),/unavailable/);
 await p.cancel(event,'session');
 assert.equal(releases,2);
 await p.prepare(event,'next',request);
});
