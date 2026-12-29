import test from 'node:test';
import assert from 'node:assert/strict';
import {
 makeProject,makePanel,makeScene,movePanels,
 newHistory,commit,undo,redo,allPanels,projectFrames
} from '../src/model.ts';
import {
 movePanelByStep,moveSceneByStep,resolvePanelNavigation
} from '../src/structural-navigation.ts';
import {addTransition} from '../src/transitions.ts';
import {serializeProject,parseProject} from '../src/project-format.js';

function fixture(){
 const p=makeProject('Structural ordering');
 const scene=p.scenes[0];
 scene.panels.push(makePanel('B'),makePanel('C'));
 p.scenes.push(makeScene('Following'),makeScene('Final'));
 return p;
}
const ids=(p:ReturnType<typeof fixture>)=>p.scenes.flatMap(s=>s.panels.map(panel=>panel.id));

test('A.2 panel earlier/later are adjacent and undoable without altering content',()=>{
 const p=fixture(),original=serializeProject(p),s=p.scenes[0],before=s.panels.map(x=>x.id);
 const moved=movePanelByStep(p,before[1],'earlier');
 assert.deepEqual(moved.scenes[0].panels.map(x=>x.id),[before[1],before[0],before[2]]);
 assert.equal(serializeProject(p),original);
 assert.deepEqual(undo(commit(newHistory(p),moved)).present,p);
 assert.deepEqual(redo(commit(newHistory(p),moved)).present,moved);
 const restored=movePanelByStep(moved,before[1],'later');
 assert.deepEqual(restored.scenes[0].panels.map(x=>x.id),before);
 assert.deepEqual(parseProject(serializeProject(restored)),restored);
});

test('A.2 edge moves are no-ops; invalid targets reject without document edits',()=>{
 const p=fixture(),s=p.scenes[0],original=serializeProject(p);
 assert.strictEqual(movePanelByStep(p,s.panels[0].id,'earlier'),p);
 assert.strictEqual(movePanelByStep(p,s.panels.at(-1)!.id,'later'),p);
 assert.strictEqual(moveSceneByStep(p,p.scenes[0].id,'earlier'),p);
 assert.strictEqual(moveSceneByStep(p,p.scenes.at(-1)!.id,'later'),p);
 assert.throws(()=>movePanelByStep(p,'invalid','later'),/no longer exists/);
 assert.throws(()=>moveSceneByStep(p,'invalid','earlier'),/no longer exists/);
 assert.equal(serializeProject(p),original);
});

test('A.2 scene arrows move one scene and retain scene-local camera and content',()=>{
 const p=fixture(),source=p.scenes[1],snapshot=serializeProject(p),order=p.scenes.map(s=>s.id);
 const earlier=moveSceneByStep(p,source.id,'earlier');
 assert.deepEqual(earlier.scenes.map(s=>s.id),[order[1],order[0],order[2]]);
 const later=moveSceneByStep(earlier,source.id,'later');
 assert.deepEqual(later.scenes.map(s=>s.id),order);
 assert.deepEqual(earlier.scenes[0].panels,source.panels);
 assert.equal(serializeProject(p),snapshot);
 assert.deepEqual(parseProject(serializeProject(later)),later);
});

test('A.2 moving panels maintains stable group order and preserves absolute audio',()=>{
 const p=fixture(),s=p.scenes[0],target=p.scenes[1],before=ids(p);
 p.audioTracks.push({id:'track',name:'Soundtrack',gain:1,mute:false,solo:false,clips:[]});
 const audio=structuredClone(p.audioTracks),total=projectFrames(p);
 const result=movePanels(p,s.panels.slice(0,2).map(q=>({panelId:q.id,sceneId:target.id,beforePanelId:target.panels[0].id})));
 assert.deepEqual(result.scenes[1].panels.slice(0,2).map(q=>q.id),before.slice(0,2));
 assert.deepEqual(result.audioTracks,audio);
 assert.equal(projectFrames(result),total);
 assert.deepEqual(undo(commit(newHistory(p),result)).present,p);
});

test('A.2 broken transition boundaries are removed without duplicating unaffected ones',()=>{
 const p=fixture(),s=p.scenes[0],a=addTransition(p,s.panels[0].id),b=addTransition(p,s.panels[1].id);
 const changed=movePanelByStep(p,s.panels[1].id,'later');
 assert.equal(changed.transitions.some(t=>t.id===a.id),false);
 assert.equal(changed.transitions.some(t=>t.id===b.id),false);
 assert.equal(p.transitions.length,2);
});

test('A.3 navigation crosses scene boundaries at exact panel starts',()=>{
 const p=fixture(),panels=allPanels(p),first=panels[0].panel.id,last=panels.at(-1)!.panel.id;
 const second=panels[1].panel.id,third=panels[2].panel.id,following=panels[3].panel.id;
 assert.deepEqual(resolvePanelNavigation(p,second,'first'),{panelId:first,frame:0});
 assert.deepEqual(resolvePanelNavigation(p,second,'previous'),{panelId:first,frame:0});
 assert.deepEqual(resolvePanelNavigation(p,second,'next'),{panelId:third,frame:panels[0].panel.duration+panels[1].panel.duration});
 assert.deepEqual(resolvePanelNavigation(p,third,'next'),{panelId:following,frame:panels[0].panel.duration+panels[1].panel.duration+panels[2].panel.duration});
 assert.equal(resolvePanelNavigation(p,first,'previous').panelId,first);
 assert.equal(resolvePanelNavigation(p,last,'next').panelId,last);
 assert.equal(resolvePanelNavigation(p,first,'last').panelId,last);
});

test('A.3 selection-only navigation cannot modify project or audio',()=>{
 const p=fixture(),text=serializeProject(p),count=projectFrames(p);
 for(const panel of allPanels(p))for(const destination of ['first','previous','next','last'] as const){
  const result=resolvePanelNavigation(p,panel.panel.id,destination);
  assert(ids(p).includes(result.panelId));
  assert(result.frame>=0&&result.frame<count);
 }
 assert.equal(serializeProject(p),text);
});
