import test from 'node:test';
import assert from 'node:assert/strict';
import {createWebmImageWindow,WEBM_IMAGE_WINDOW_PANELS} from '../src/webm-image-window.ts';
import {makeProject,makePanel,makeScene,uid,allPanels,type Panel,type Project} from '../src/model.ts';

function projectOf(count:number,duration=4){
 const p=makeProject();p.scenes[0].panels=Array.from({length:count},(_,i)=>{const panel=makePanel('Panel '+i);panel.duration=duration;return panel;});
 return p;
}
function provider(blocked=new Set<string>()){
 const acquired:string[]=[],released:string[]=[],active=new Set<string>();
 const events=new Map<string,{complete:()=>void;fail:(error:Error)=>void}>();
 let peak=0;
 return {
  acquired,released,active,events,peak:()=>peak,
  acquire(panel:Panel){
   assert(!active.has(panel.id),'do not reacquire owned panels');
   acquired.push(panel.id);active.add(panel.id);peak=Math.max(peak,active.size);
   let ready=!blocked.has(panel.id),releasedOnce=false;
   let complete!:()=>void,fail!:(error:Error)=>void;
   const promise=ready?Promise.resolve():new Promise<void>((resolve,reject)=>{complete=()=>{ready=true;resolve();};fail=reject;});
   events.set(panel.id,{complete:complete??(()=>{}),fail:fail??(()=>{})});
   return {ready:promise,isReady:()=>ready&&!releasedOnce,release(){assert(!releasedOnce);releasedOnce=true;released.push(panel.id);active.delete(panel.id);}};
  }
 };
}
const ids=(p:Project)=>allPanels(p).map(e=>e.panel.id);
test('WIM01: long project never owns more than three panels; release before acquisition; final cleanup',async()=>{
 const project=projectOf(2000,1),source=provider(),ordered=ids(project),window=createWebmImageWindow(project,source,new AbortController().signal);
 await window.prepare();
 assert.deepEqual(source.acquired,ordered.slice(0,3));
 for(let frame=0;frame<ordered.length;frame++){
  window.beforePaint(frame);
  assert.deepEqual([...source.active],ordered.slice(frame,frame+3));
 }
 assert.equal(source.peak(),WEBM_IMAGE_WINDOW_PANELS);
 assert.deepEqual(source.acquired,ordered);
 window.dispose();window.dispose();
 assert.deepEqual(source.released,ordered);assert.equal(source.active.size,0);
});
test('WIM02: every transition type holds both endpoints, including across a scene boundary',async()=>{
 for(const type of ['dissolve','edge-wipe','clock-wipe','slide'] as const){
  const project=projectOf(5),ordered=ids(project),scene=makeScene('Second');
  scene.panels=project.scenes[0].panels.splice(2);project.scenes.push(scene);
  project.transitions=[{id:uid(),fromId:ordered[1],toId:ordered[2],type,direction:'left',duration:2}];
  const source=provider(),window=createWebmImageWindow(project,source,new AbortController().signal);
  await window.prepare();window.beforePaint(6);window.beforePaint(7);
  assert(source.active.has(ordered[1]));assert(source.active.has(ordered[2]));
  window.beforePaint(8);assert(!source.active.has(ordered[1]));assert(source.active.has(ordered[2]));
  window.dispose();assert.equal(source.active.size,0);
 }
});
test('WIM03: lookahead can decode during earlier panels and is ready upon arrival',async()=>{
 const project=projectOf(5),ordered=ids(project),source=provider(new Set([ordered[3]])),window=createWebmImageWindow(project,source,new AbortController().signal);
 await window.prepare();
 window.beforePaint(4);assert(source.active.has(ordered[3]));
 window.beforePaint(8);window.beforePaint(9);
 source.events.get(ordered[3])!.complete();
 window.beforePaint(12);window.beforePaint(12);window.beforePaint(19);
 window.dispose();assert.equal(source.active.size,0);
});
test('WIM04: transition start fails closed before painting if incoming image is not ready',async()=>{
 const project=projectOf(5),ordered=ids(project);
 project.transitions=[{id:uid(),fromId:ordered[2],toId:ordered[3],type:'dissolve',direction:'right',duration:2}];
 const source=provider(new Set([ordered[3]])),window=createWebmImageWindow(project,source,new AbortController().signal);
 await window.prepare();window.beforePaint(4);window.beforePaint(8);window.beforePaint(9);
 assert.throws(()=>window.beforePaint(10),/No incomplete video was saved/);assert.equal(source.active.size,0);
 source.events.get(ordered[3])!.complete();await Promise.resolve();
 assert.throws(()=>window.beforePaint(11),/disposed/);
});
test('WIM05: current-panel readiness is required even without a transition',async()=>{
 const project=projectOf(5),ordered=ids(project),source=provider(new Set([ordered[3]])),window=createWebmImageWindow(project,source,new AbortController().signal);
 await window.prepare();window.beforePaint(4);window.beforePaint(8);
 assert.throws(()=>window.beforePaint(12),/could not keep up/);assert.equal(source.active.size,0);
 source.events.get(ordered[3])!.complete();
});
test('WIM06: cancelling initial preparation promptly releases all leases even with unsettled native work',async()=>{
 const project=projectOf(8),ordered=ids(project),source=provider(new Set(ordered)),controller=new AbortController(),window=createWebmImageWindow(project,source,controller.signal);
 const pending=window.prepare();assert.equal(source.active.size,3);
 controller.abort();await assert.rejects(pending,{name:'AbortError'});assert.equal(source.active.size,0);
 for(const event of source.events.values())event.complete();
 window.dispose();assert.equal(source.released.length,3);
});
test('WIM07: initial decode rejection does not wait for other pending lookahead decodes',async()=>{
 const project=projectOf(8),ordered=ids(project),source=provider(new Set(ordered)),window=createWebmImageWindow(project,source,new AbortController().signal);
 const pending=window.prepare();source.events.get(ordered[1])!.fail(new Error('Corrupt image'));
 await assert.rejects(pending,/Corrupt image/);assert.equal(source.active.size,0);
 source.events.get(ordered[0])!.complete();source.events.get(ordered[2])!.complete();
});
test('WIM08: failed lookahead aborts future paint and cancellation releases recording window',async()=>{
 const project=projectOf(5),ordered=ids(project),source=provider(new Set([ordered[3]])),controller=new AbortController(),window=createWebmImageWindow(project,source,controller.signal);
 await window.prepare();window.beforePaint(4);source.events.get(ordered[3])!.fail(new Error('Decode timed out'));await Promise.resolve();
 assert.throws(()=>window.beforePaint(5),/Decode timed out/);assert.equal(source.active.size,0);
 const retry=provider(),second=createWebmImageWindow(project,retry,controller.signal);
 await second.prepare();second.beforePaint(4);controller.abort();assert.equal(retry.active.size,0);
 assert.throws(()=>second.beforePaint(5),{name:'AbortError'});
});
test('WIM09: clock skips forward without allocating intervening windows or adding frame timing',async()=>{
 const project=projectOf(15,1),ordered=ids(project),source=provider(),window=createWebmImageWindow(project,source,new AbortController().signal);
 await window.prepare();window.beforePaint(0);window.beforePaint(10);
 assert.deepEqual(source.acquired,[...ordered.slice(0,3),...ordered.slice(10,13)]);
 assert.deepEqual([...source.active],ordered.slice(10,13));assert.equal(source.peak(),3);
 window.beforePaint(14);assert.deepEqual([...source.active],[ordered[14]]);window.dispose();
});
test('WIM10: invalid frame or malformed transition fails before painting; partial provider failure cleans up',async()=>{
 const project=projectOf(5),ordered=ids(project),source=provider();
 project.transitions=[{id:uid(),fromId:ordered[0],toId:ordered[2],type:'dissolve',direction:'left',duration:2}];
 assert.throws(()=>createWebmImageWindow(project,source,new AbortController().signal),/Invalid transition/);assert.equal(source.acquired.length,0);
 project.transitions=[];
 const partial=createWebmImageWindow(project,{acquire(panel){if(panel.id===ordered[1])throw new Error('Provider failed');return source.acquire(panel);}},new AbortController().signal);
 await assert.rejects(partial.prepare(),/Provider failed/);assert.equal(source.active.size,0);
 const next=provider(),window=createWebmImageWindow(project,next,new AbortController().signal);
 await window.prepare();window.beforePaint(3);assert.throws(()=>window.beforePaint(2),/Invalid WebM/);assert.equal(next.active.size,0);
});
