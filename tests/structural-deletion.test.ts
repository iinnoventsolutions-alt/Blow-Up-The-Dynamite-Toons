import test from 'node:test';
import assert from 'node:assert/strict';
import {makeProject,makeScene,makePanel,removeStoryboardScene,newHistory,commit,undo,redo} from '../src/model.ts';
import {addTransition} from '../src/transitions.ts';
import {enableSequentialCameraStorage,enableSequentialPanelAnimation,setSequentialCameraOut} from '../src/sequential-camera.ts';
import {serializeProject,parseProject} from '../src/project-format.js';
function fixture(){
 let p=makeProject();
 p.scenes.push(makeScene('Middle'),makeScene('Last'));
 for(const s of p.scenes)s.panels.push(makePanel('Second'));
 p.scenes[1].panels[0].notes='Delete me';
 p.scenes[1].panels[0].layers[0].strokes=[{id:'art',tool:'pencil',color:'#000000',size:2,points:[[1,1,1],[2,2,1]]}];
 p.audioTracks.push({id:'guide',name:'Guide',gain:1,mute:false,solo:false,clips:[]});
 for(const s of p.scenes){addTransition(p,s.panels[0].id);}
 addTransition(p,p.scenes[0].panels[1].id);
 addTransition(p,p.scenes[1].panels[1].id);
 return p;
}
for(const index of [0,1,2])test('A.4 delete scene '+index+' preserves surviving content and transitions',()=>{
 const p=fixture(),before=serializeProject(p),target=p.scenes[index],ids=new Set(target.panels.map(x=>x.id));
 const {project:next,panelId}=removeStoryboardScene(p,target.id);
 assert.deepEqual(next.scenes,p.scenes.filter(s=>s.id!==target.id));
 assert.deepEqual(next.transitions,p.transitions.filter(t=>!ids.has(t.fromId)&&!ids.has(t.toId)));
 assert.deepEqual(next.audioTracks,p.audioTracks);
 assert.deepEqual(next.audioAssets,p.audioAssets);
 assert.equal(panelId,p.scenes[index===2?1:index+1].panels[0].id);
 assert.equal(serializeProject(p),before);
 assert.deepEqual(parseProject(serializeProject(next)),next);
 const h=commit(newHistory(p),next),u=undo(h);
 assert.deepEqual(u.present,p);
 assert.deepEqual(redo(u).present,next);
});
test('A.4 missing and sole scene deletion reject without mutation',()=>{
 const p=makeProject(),before=serializeProject(p);
 assert.throws(()=>removeStoryboardScene(p,'missing'),/no longer exists/);
 assert.throws(()=>removeStoryboardScene(p,p.scenes[0].id),/at least one scene/);
 assert.equal(serializeProject(p),before);
});
test('A.4 surviving legacy and sequential camera ownership remains unchanged',()=>{
 let p=fixture(),first=p.scenes[0],last=p.scenes[2];
 first.camera=[{id:'legacy',frame:0,x:960,y:540,zoom:1.2,rotation:5,interpolation:'linear'}];
 p=enableSequentialCameraStorage(p,last.id);
 p=enableSequentialPanelAnimation(p,last.id,last.panels[0].id);
 p=setSequentialCameraOut(p,last.id,last.panels[0].id,{x:1000,y:600,zoom:1.5,rotation:10});
 const next=removeStoryboardScene(p,p.scenes[1].id).project;
 assert.deepEqual(next.scenes,[p.scenes[0],p.scenes[2]]);
 assert.equal(next.schemaVersion,p.schemaVersion);
});
