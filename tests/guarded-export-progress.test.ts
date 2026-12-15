import test from 'node:test';
import assert from 'node:assert/strict';
import {createGuardedProgress} from '../src/guarded-export-progress.ts';
import {guardedDialogExport} from '../src/guarded-dialog-export.ts';
import {makeProject} from '../src/model.ts';
test('guarded progress accepts ordered phases and actual frame fractions',()=>{
 const seen:unknown[]=[];const update=createGuardedProgress('s',p=>seen.push(p));
 for(const [phase,fraction] of [['audio',0],['frames',0],['frames',0.5],['frames',1],['finalizing',1],['transferring',1],['staging',1],['publishing',1],['cleanup',1]])update({id:'s',phase,fraction});
 assert.equal(seen.length,9);
 assert.deepEqual(seen[2],{phase:'frames',fraction:0.5});
});
test('guarded progress rejects stale sessions malformed values and backwards updates',()=>{
 const seen:unknown[]=[];const update=createGuardedProgress('s',p=>seen.push(p));
 update({id:'s',phase:'frames',fraction:0.5});
 for(const raw of [null,{id:'other',phase:'frames',fraction:1},{id:'s',phase:'audio',fraction:0},{id:'s',phase:'frames',fraction:0.2},{id:'s',phase:'frames',fraction:0.5},{id:'s',phase:'frames',fraction:NaN},{id:'s',phase:'frames',fraction:2},{id:'s',phase:'unknown',fraction:1}])update(raw);
 assert.equal(seen.length,1);
});
test('guarded dialog subscribes before start and removes progress listener on success',async()=>{
 let listener:((raw:unknown)=>void)|undefined;let removed=false;const seen:unknown[]=[];
 const saved=await guardedDialogExport(makeProject('Test',1920,1080,24),'mp4',{
 async prepare(){return {id:'s'};},
 onProgress(fn){listener=fn;return ()=>{removed=true;};},
 async start(){assert.ok(listener);listener({id:'s',phase:'frames',fraction:0.5});},
 async cancelPreparation(){assert.fail('Unexpected cancellation');}
 },new AbortController().signal,p=>seen.push(p));
 assert.equal(saved,true);assert.equal(removed,true);assert.equal(seen.length,1);
});
test('guarded dialog suppresses progress after cancellation and removes listener on failure',async()=>{
 const abort=new AbortController();let listener:((raw:unknown)=>void)|undefined;let removed=false,cancelled=false;const seen:unknown[]=[];
 await assert.rejects(guardedDialogExport(makeProject('Test',1920,1080,24),'mov',{
 async prepare(){return {id:'s'};},
 onProgress(fn){listener=fn;return ()=>{removed=true;};},
 async start(){abort.abort();listener?.({id:'s',phase:'frames',fraction:1});throw Error('Cancelled');},
 async cancelPreparation(){cancelled=true;}
 },abort.signal,p=>seen.push(p)),/Cancelled/);
 assert.equal(removed,true);assert.equal(cancelled,true);assert.equal(seen.length,0);
});
