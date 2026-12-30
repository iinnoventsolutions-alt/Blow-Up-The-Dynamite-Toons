import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {selectProjectSaveDestination}=require('../desktop/project-save-destination.cjs');
function dialog(...results:object[]){
 const calls:object[]=[];
 return {calls,async showSaveDialog(_win:unknown,options:object){calls.push(options);assert.ok(results.length);return results.shift();}};
}
test('FS02: valid returned destination needs only one dialog',async()=>{
 const d=dialog({canceled:false,filePath:'/tmp/Storyboard.ISSB'});
 assert.equal(await selectProjectSaveDestination(d,null,{}),'/tmp/Storyboard.ISSB');
 assert.equal(d.calls.length,1);
});
test('FS03/04: changed suffix is only a suggestion, never implicit write authority',async()=>{
 const d=dialog({canceled:false,filePath:'/tmp/Storyboard'},{canceled:false,filePath:'/tmp/Another.issb'});
 assert.equal(await selectProjectSaveDestination(d,null,{}),'/tmp/Another.issb');
 assert.equal((d.calls[1] as {defaultPath:string}).defaultPath,'/tmp/Storyboard.issb');
});
test('FS05: cancel or invalid final path cannot return a destination',async()=>{
 assert.equal(await selectProjectSaveDestination(dialog({canceled:true}),null,{}),null);
 assert.equal(await selectProjectSaveDestination(dialog({canceled:false,filePath:'/tmp/Storyboard'},{canceled:true}),null,{}),null);
 for(const response of [{canceled:false,filePath:'relative.issb'},{canceled:false,filePath:'/tmp/../bad.issb'}])
  await assert.rejects(selectProjectSaveDestination(dialog(response),null,{}),/Invalid project destination/);
 await assert.rejects(selectProjectSaveDestination(dialog({canceled:false,filePath:'/tmp/Storyboard'},{canceled:false,filePath:'/tmp/Another'}),null,{}),/Choose a destination/);
});
