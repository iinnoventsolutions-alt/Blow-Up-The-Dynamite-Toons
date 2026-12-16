import test from 'node:test';
import assert from 'node:assert/strict';
import {
 makeProject,makePanel,makeScene,cameraAt,newHistory,commit,undo,projectFrames
} from '../src/model.ts';
import {addTransition} from '../src/transitions.ts';
import {duplicateStoryboardPanel,duplicateStoryboardScene} from '../src/structural-duplication.ts';
import {
 enableSequentialCameraStorage,enableSequentialPanelAnimation,
 setSequentialCameraOut,setSequentialIntermediateKey,resolveCompatibleCamera
} from '../src/sequential-camera.ts';
import {serializeProject,parseProject} from '../src/project-format.js';

const moved={x:1450,y:650,zoom:1.75,rotation:17};
const decorated=()=>{
 const p=makeProject('Duplication');
 const first=p.scenes[0].panels[0];
 first.dialogue='Original dialogue';first.action='Original action';first.duration=120;
 first.layers[0].strokes=[{id:crypto.randomUUID(),tool:'shape',shape:'rectangle',color:'#335577',size:4,points:[[100,200,1],[300,400,1]]}];
 p.scenes[0].panels.push(makePanel('Second'));
 p.scenes.push(makeScene('Following'));
 return p;
};

test('A.1 panel duplication produces independent artwork and a single undo step',()=>{
 const p=decorated(),source=p.scenes[0].panels[0],snapshot=serializeProject(p);
 const result=duplicateStoryboardPanel(p,source.id),copy=result.project.scenes[0].panels[1];
 assert.equal(result.panelId,copy.id);
 assert.notEqual(copy.id,source.id);
 assert.equal(copy.name,source.name+' copy');
 assert.equal(copy.duration,source.duration);
 assert.equal(copy.dialogue,source.dialogue);
 assert.notEqual(copy.layers[0].id,source.layers[0].id);
 assert.notEqual(copy.layers[0].strokes[0].id,source.layers[0].strokes[0].id);
 assert.deepEqual(copy.layers[0].strokes[0].points,source.layers[0].strokes[0].points);
 copy.layers[0].strokes[0].points[0][0]=800;
 assert.equal(source.layers[0].strokes[0].points[0][0],100);
 assert.equal(serializeProject(p),snapshot);
 assert.deepEqual(undo(commit(newHistory(p),result.project)).present,p);
});

test('A.1 panel duplication keeps incoming and outgoing boundaries without creating transitions',()=>{
 const p=decorated(),s=p.scenes[0],middle=s.panels[1],third=makePanel('Third');
 s.panels.push(third);
 const incoming=addTransition(p,s.panels[0].id),outgoing=addTransition(p,middle.id);
 const {project:next,panelId}=duplicateStoryboardPanel(p,middle.id);
 assert.equal(next.transitions.length,2);
 assert.deepEqual(next.transitions.find(t=>t.id===incoming.id),incoming);
 const after=next.transitions.find(t=>t.id===outgoing.id)!;
 assert.equal(after.fromId,panelId);
 assert.equal(after.toId,third.id);
 assert.equal(next.transitions.filter(t=>t.fromId===middle.id).length,0);
 assert.deepEqual(parseProject(serializeProject(next)),next);
});

test('A.1 duplicated legacy panel retains its sampled camera transforms',()=>{
 const p=decorated(),s=p.scenes[0],first=s.panels[0];
 s.camera=[
  {id:'cam-in',frame:0,x:960,y:540,zoom:1,rotation:0,interpolation:'linear'},
  {id:'cam-mid',frame:45,...moved,interpolation:'ease'},
  {id:'cam-out',frame:first.duration-1,...moved,interpolation:'linear'}
 ];
 const result=duplicateStoryboardPanel(p,first.id);
 for(const f of [0,1,20,45,60,90,first.duration-1]){
  const copied=cameraAt(result.project.scenes[0],first.duration+f,result.project);
  const original=cameraAt(s,f,p);
  // Timeline frames and key IDs intentionally change on duplication.
  // Compare the observable camera pose rather than internal key identity.
  for(const field of ['x','y','zoom','rotation'] as const)
   assert.equal(copied[field],original[field],`Camera ${field} differs at local frame ${f}`);
 }
 const ids=result.project.scenes[0].camera.map(k=>k.id);
 assert.equal(new Set(ids).size,ids.length);
});

test('A.1 duplicated sequential animated panel retains original absolute camera path',()=>{
 let p=decorated();
 const sceneId=p.scenes[0].id,first=p.scenes[0].panels[0];
 p=enableSequentialCameraStorage(p,sceneId);
 p=enableSequentialPanelAnimation(p,sceneId,first.id);
 p=setSequentialIntermediateKey(p,sceneId,first.id,40,{...moved,x:1200});
 p=setSequentialCameraOut(p,sceneId,first.id,moved);
 const result=duplicateStoryboardPanel(p,first.id);
 for(const f of [0,1,20,40,60,90,first.duration-1])
  assert.deepEqual(resolveCompatibleCamera(result.project,sceneId,result.panelId,f).pose,resolveCompatibleCamera(p,sceneId,first.id,f).pose);
 assert.deepEqual(result.project.scenes[0].sequentialCamera!.panels[result.panelId].mode,'animated');
 assert.deepEqual(parseProject(serializeProject(result.project)),result.project);
});

test('A.1 scene duplicate copies internal transitions and camera keys but not external transitions or audio',()=>{
 let p=decorated(),s=p.scenes[0],first=s.panels[0],second=s.panels[1];
 p.audioTracks.push({id:'guide-track',name:'Guide',gain:1,mute:false,solo:false,clips:[]});
 const inside=addTransition(p,first.id);
 const outbound=addTransition(p,second.id);
 s.camera=[
  {id:'scene-in',frame:0,x:960,y:540,zoom:1,rotation:0,interpolation:'linear'},
  {id:'scene-out',frame:projectFrames({ ...p,scenes:[s] })-1,...moved,interpolation:'ease'}
 ];
 const sourceText=serializeProject(p);
 const result=duplicateStoryboardScene(p,s.id);
 const copy=result.project.scenes[1];
 assert.equal(result.sceneId,copy.id);
 assert.equal(result.panelId,copy.panels[0].id);
 assert.notEqual(copy.id,s.id);
 assert.equal(copy.panels.length,s.panels.length);
 assert.equal(copy.panels[0].dialogue,first.dialogue);
 assert.equal(copy.camera.length,s.camera.length);
 assert.equal(new Set([...s.camera,...copy.camera].map(k=>k.id)).size,s.camera.length+copy.camera.length);
 assert.equal(new Set([s.id,copy.id,...p.scenes.slice(1).map(x=>x.id)]).size,p.scenes.length+1);
 for(let i=0;i<copy.panels.length;i++){
  assert.notEqual(copy.panels[i].id,s.panels[i].id);
  assert.notEqual(copy.panels[i].layers[0].id,s.panels[i].layers[0].id);
 }
 assert.equal(result.project.transitions.length,3);
 assert.deepEqual(result.project.transitions.find(t=>t.id===inside.id),inside);
 const copyInside=result.project.transitions.find(t=>t.fromId===copy.panels[0].id);
 assert.equal(copyInside?.toId,copy.panels[1].id);
 assert.notEqual(copyInside?.id,inside.id);
 const shifted=result.project.transitions.find(t=>t.id===outbound.id)!;
 assert.equal(shifted.fromId,copy.panels.at(-1)!.id);
 assert.equal(shifted.toId,p.scenes[1].panels[0].id);
 assert.deepEqual(result.project.audioTracks,p.audioTracks);
 assert.deepEqual(result.project.audioAssets,p.audioAssets);
 assert.equal(serializeProject(p),sourceText);
 assert.deepEqual(parseProject(serializeProject(result.project)),result.project);
 assert.deepEqual(undo(commit(newHistory(p),result.project)).present,p);
});

test('A.1 duplicated sequential scene remaps owned camera state and preserves original poses',()=>{
 let p=decorated(),s=p.scenes[0],first=s.panels[0],second=s.panels[1];
 p=enableSequentialCameraStorage(p,s.id);
 p=enableSequentialPanelAnimation(p,s.id,first.id);
 p=setSequentialCameraOut(p,s.id,first.id,moved);
 const {project:next,sceneId}=duplicateStoryboardScene(p,s.id);
 const duplicate=next.scenes.find(x=>x.id===sceneId)!;
 assert(next.schemaVersion===5);
 assert.deepEqual(Object.keys(duplicate.sequentialCamera!.panels),[duplicate.panels[0].id]);
 for(const [i,old] of [first,second].entries()){
  const fresh=duplicate.panels[i];
  for(const f of [0,10,old.duration-1])
   assert.deepEqual(resolveCompatibleCamera(next,sceneId,fresh.id,f).pose,resolveCompatibleCamera(p,s.id,old.id,f).pose);
 }
 assert.deepEqual(parseProject(serializeProject(next)),next);
});

test('A.1 rejects missing duplication targets without modifying inputs',()=>{
 const p=decorated(),snapshot=serializeProject(p);
 assert.throws(()=>duplicateStoryboardPanel(p,'missing'),/no longer exists/);
 assert.throws(()=>duplicateStoryboardScene(p,'missing'),/no longer exists/);
 assert.equal(serializeProject(p),snapshot);
});
