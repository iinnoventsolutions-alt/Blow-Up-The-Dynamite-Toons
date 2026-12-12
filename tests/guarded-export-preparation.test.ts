import test from 'node:test';
import assert from 'node:assert/strict';
import mod from '../desktop/guarded-export-preparation.cjs';
const {createGuardedPreparation}=mod;
const event={},request={projectId:'p',width:1920,height:1080,fps:24,outputName:'test.mp4',format:'mp4'};
function setup(result={canceled:false,filePath:'/tmp/test.mp4'}){
 const calls:unknown[][]=[];
 const runtime={publish(_event:unknown,text:string){calls.push(['publish',text]);return 'revision';},begin(_event:unknown,revision:string,input:unknown,destination:string){calls.push(['begin',revision,input,destination]);return {id:'session',run(){throw Error('Must not run');}};},async cancel(_event:unknown,id:string){calls.push(['cancel',id]);}};
 const preparation=createGuardedPreparation({runtime,window:{},authenticate(e:unknown){if(e!==event)throw Error('Unauthorized');},dialog:{async showSaveDialog(){calls.push(['dialog']);return result;}}});
 return {preparation,calls};
}
test('guarded preparation retains current snapshot and trusted destination without starting encoding',async()=>{
 const {preparation,calls}=setup();
 assert.deepEqual(await preparation.prepare(event,'unsaved edits',request),{id:'session'});
 assert.deepEqual(calls,[['publish','unsaved edits'],['dialog'],['begin','revision',request,'/tmp/test.mp4']]);
 await assert.rejects(preparation.prepare(event,'other',request),/unavailable/);
 assert.throws(()=>preparation.take({},'session'),/Unauthorized/);
 assert.equal(preparation.take(event,'session').id,'session');
 assert.throws(()=>preparation.take(event,'session'),/Unknown/);
});
test('guarded preparation rejects untrusted inputs and cancels save dialog without reservation',async()=>{
 const {preparation,calls}=setup({canceled:true,filePath:''});
 await assert.rejects(preparation.prepare({},'text',request),/Unauthorized/);
 await assert.rejects(preparation.prepare(event,'text',{...request,destination:'/tmp/evil.mp4'}),/fields/);
 assert.deepEqual(calls,[]);
 assert.equal(await preparation.prepare(event,'text',request),null);
 assert.deepEqual(calls,[['publish','text'],['dialog']]);
});
test('guarded preparation rejects mismatched destination and releases cancelled reservation',async()=>{
 const bad=setup({canceled:false,filePath:'/tmp/test.mov'});
 await assert.rejects(bad.preparation.prepare(event,'text',request),/destination/);
 assert.equal(bad.calls.length,2);
 const good=setup();
 await good.preparation.prepare(event,'text',request);
 await good.preparation.cancel(event,'session');
 assert.deepEqual(good.calls.at(-1),['cancel','session']);
 assert.throws(()=>good.preparation.take(event,'session'),/Unknown/);
});
