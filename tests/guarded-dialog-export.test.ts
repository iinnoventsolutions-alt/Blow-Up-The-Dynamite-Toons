import test from 'node:test';
import assert from 'node:assert/strict';
import {makeProject} from '../src/model.ts';
import {parseProject} from '../src/project-format.js';
import {guardedDialogExport} from '../src/guarded-dialog-export.ts';
test('guarded dialog submits current unsaved snapshot and starts selected format',async()=>{
 const project=makeProject('Original',1920,1080,24);project.title='Unsaved';
 const calls:string[]=[];
 const result=await guardedDialogExport(project,'mov',{
  async prepare(text,request){assert.equal(parseProject(text).title,'Unsaved');assert.equal(request.format,'mov');calls.push('prepare');return {id:'session'};},
  async start(id){assert.equal(id,'session');calls.push('start');},
  async cancelPreparation(){assert.fail('Unexpected cancellation');}
 },new AbortController().signal);
 assert.equal(result,true);assert.deepEqual(calls,['prepare','start']);
});
test('guarded dialog dismissal does not start encoding',async()=>{
 assert.equal(await guardedDialogExport(makeProject('Test',1920,1080,24),'mp4',{
  async prepare(){return null;},async start(){assert.fail('Unexpected start');},async cancelPreparation(){assert.fail('Unexpected cancellation');}
 },new AbortController().signal),false);
});
test('guarded dialog cancellation during preparation releases reservation before start',async()=>{
 const abort=new AbortController();let released=false;
 await assert.rejects(guardedDialogExport(makeProject('Test',1920,1080,24),'mp4',{
  async prepare(){abort.abort();return {id:'session'};},async start(){assert.fail('Unexpected start');},async cancelPreparation(id){assert.equal(id,'session');released=true;}
 },abort.signal),{name:'AbortError'});
 assert.equal(released,true);
});
test('guarded dialog active cancellation reaches trusted session',async()=>{
 const abort=new AbortController();let released=false;
 await assert.rejects(guardedDialogExport(makeProject('Test',1920,1080,24),'mov',{
  async prepare(){return {id:'session'};},async start(){abort.abort();throw Error('Cancelled');},async cancelPreparation(id){assert.equal(id,'session');released=true;}
 },abort.signal),/Cancelled/);
 assert.equal(released,true);
});
