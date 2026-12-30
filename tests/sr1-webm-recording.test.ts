import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {makeProject,makePanel,uid,type Project,type Panel} from '../src/model.ts';

// Isolated integration: exercise the actual WebM orchestration and image
// window, substituting codecs, clocks, canvas paint and image/audio providers.
// No Electron, browser, real media decoder, or build is started by this suite.
const exporterURL=new URL('../src/animatic-export.ts',import.meta.url).href;
type MockPorts={retainImages:(panels:Panel[],priority:string)=>unknown;paintPlayback:(...args:unknown[])=>void;audioBuffers:()=>Promise<unknown>;scheduleAudio:(...args:unknown[])=>()=>void};
const key='__sr1WebmRecordingTest';
const mockSources:Record<string,string>={
 './render':'export const retainImages=(...args)=>globalThis.__sr1WebmRecordingTest.retainImages(...args);',
 './playback-render':'export const paintPlayback=(...args)=>globalThis.__sr1WebmRecordingTest.paintPlayback(...args);',
 './audio-engine':'export const audioBuffers=(...args)=>globalThis.__sr1WebmRecordingTest.audioBuffers(...args);export const scheduleAudio=(...args)=>globalThis.__sr1WebmRecordingTest.scheduleAudio(...args);'
};
const hook=registerHooks({resolve(specifier,context,nextResolve){
 if(context.parentURL===exporterURL){
  if(Object.hasOwn(mockSources,specifier))return {url:'data:text/javascript,'+encodeURIComponent(mockSources[specifier]),shortCircuit:true};
  if(['./webm-duration','./model','./webm-image-window'].includes(specifier))return nextResolve(new URL(specifier+'.ts',exporterURL).href,context);
 }
 return nextResolve(specifier,context);
}});
const {exportAnimatic}=await import('../src/animatic-export.ts');
hook.deregister();

function fixture(){
 const p=makeProject();p.fps=24;p.scenes[0].panels=Array.from({length:5},(_,i)=>{const panel=makePanel('Panel '+i);panel.duration=2;return panel;});
 return p;
}
function harness(t:TestContext,project:Project,blocked=new Set<string>()){
 let clock=0,count=0,started=0,stopped=0,audioStops=0,audioReleases=0,closed=0,anchor=-1,peak=0;
 const callbacks=new Map<number,FrameRequestCallback>(),painted:number[]=[],phases:string[]=[],progress:number[]=[],active=new Set<string>();
 const pending=new Map<string,()=>void>(),saved=new Map<string,PropertyDescriptor|undefined>();
 const videoTrack={stops:0,requests:0,stop(){this.stops++;},requestFrame(){this.requests++;}};
 const audioTrack={stops:0,stop(){this.stops++;}};
 class Stream{
  tracks:object[];
  constructor(tracks:object[]){this.tracks=tracks;}
  getTracks(){return this.tracks;}
  getVideoTracks(){return this.tracks.filter(track=>track===videoTrack);}
  getAudioTracks(){return this.tracks.filter(track=>track===audioTrack);}
 }
 let instance:Recorder|undefined;
 class Recorder{
  static isTypeSupported(){return true;}
  state='inactive';
  ondataavailable:((event:{data:Blob})=>void)|null=null;
  onstop:(()=>void)|null=null;
  onerror:(()=>void)|null=null;
  constructor(){instance=this;}
  start(){this.state='recording';started++;}
  stop(){
   assert.equal(this.state,'recording');
   this.state='inactive';stopped++;
   queueMicrotask(()=>{this.ondataavailable?.({data:new Blob([new Uint8Array([1,2,3])])});this.onstop?.();});
  }
 }
 class Context{
  get currentTime(){return clock;}
  async resume(){}
  createMediaStreamDestination(){return {stream:new Stream([audioTrack])};}
  createConstantSource(){return {offset:{value:0},connect(){},start(){}};}
  async close(){closed++;}
 }
 const document=Object.assign(new EventTarget(),{hidden:false,createElement:(tag:string)=>{assert.equal(tag,'canvas');return {captureStream:(fps:number)=>{assert.equal(fps,project.fps);return new Stream([videoTrack]);}};}});
 const ports:MockPorts={
  retainImages(panels,priority){
   assert.equal(priority,'export');assert.equal(panels.length,1);
   const id=panels[0].id;assert(!active.has(id));active.add(id);peak=Math.max(peak,active.size);
   let ready=!blocked.has(id),released=false;
   const promise=ready?Promise.resolve():new Promise<void>(resolve=>pending.set(id,()=>{ready=true;resolve();}));
   return {ready:promise,isReady:()=>ready&&!released,release(){assert(!released);released=true;active.delete(id);}};
  },
  paintPlayback(_canvas,_project,frame){assert.equal(_project,project);painted.push(Number(frame));},
  async audioBuffers(){return Object.assign(new Map(),{release(){audioReleases++;}});},
  scheduleAudio(_project,_ctx,_output,frame,at){assert.equal(frame,0);anchor=Number(at);return ()=>{audioStops++;};}
 };
 function set(name:string,value:unknown){saved.set(name,Object.getOwnPropertyDescriptor(globalThis,name));Object.defineProperty(globalThis,name,{value,writable:true,configurable:true});}
 set(key,ports);set('AudioContext',Context);set('MediaStream',Stream);set('MediaRecorder',Recorder);set('document',document);
 set('performance',{now:()=>clock*1000});set('requestAnimationFrame',(callback:FrameRequestCallback)=>{callbacks.set(++count,callback);return count;});set('cancelAnimationFrame',(id:number)=>callbacks.delete(id));
 t.after(()=>{for(const [name,descriptor] of saved){if(descriptor)Object.defineProperty(globalThis,name,descriptor);else Reflect.deleteProperty(globalThis,name);}});
 const controller=new AbortController();
 function start(){return exportAnimatic(project,controller.signal,value=>progress.push(value),phase=>phases.push(phase));}
 async function untilRecording(){
  for(let i=0;i<10&&!callbacks.size;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(started,1);assert.equal(callbacks.size,1);
 }
 function tick(seconds:number){
  clock=seconds;const current=[...callbacks.values()];callbacks.clear();
  for(const callback of current)callback(clock*1000);
 }
 function checkCleanup(expectAudio=true){
  assert.equal(active.size,0);assert.equal(callbacks.size,0);assert.equal(closed,1);
  assert.equal(audioReleases,expectAudio?1:0);assert.equal(audioStops,expectAudio?1:0);
  assert.equal(videoTrack.stops,expectAudio?1:0);assert.equal(audioTrack.stops,expectAudio?1:0);
 }
 return {start,untilRecording,tick,checkCleanup,controller,painted,phases,progress,active,pending,document,videoTrack,peak:()=>peak,anchor:()=>anchor,started:()=>started,stopped:()=>stopped,recorder:()=>instance};
}
test('WIM11: recording preserves anchor, frame index, progress and finalization; discards departing leases',async t=>{
 const project=fixture(),h=harness(t,project);const result=h.start();await h.untilRecording();
 assert.equal(h.anchor(),.02);
 for(let frame=0;frame<10;frame++)h.tick(.02+frame/24+.000001);
 h.tick(.02+10/24+.000001);assert.deepEqual(h.phases,['recording','finalizing']);assert.equal(h.stopped(),0);
 h.tick(.02+10/24+.051);
 const blob=await result;assert.equal(blob.size,3);assert.equal(blob.type,'video/webm');
 assert.deepEqual(h.painted,[0,0,1,2,3,4,5,6,7,8,9]);assert.equal(h.progress.at(-1),1);assert.equal(h.peak(),3);
 assert.equal(h.stopped(),1);h.checkCleanup();
});
test('WIM12: missed transition decode rejects recording without painting the incomplete frame or returning partial data',async t=>{
 const project=fixture(),panels=project.scenes[0].panels;
 project.transitions=[{id:uid(),fromId:panels[2].id,toId:panels[3].id,type:'dissolve',direction:'right',duration:2}];
 const h=harness(t,project,new Set([panels[3].id]));const result=h.start(),rejected=assert.rejects(result,/No incomplete video was saved/);await h.untilRecording();
 for(let frame=0;frame<=4;frame++)h.tick(.02+frame/24+.000001);
 await rejected;assert.deepEqual(h.painted,[0,0,1,2,3]);assert.equal(h.stopped(),1);assert.deepEqual(h.phases,['recording']);h.checkCleanup();
 h.pending.get(panels[3].id)!();
});
test('WIM13: initial cancellation returns before native image completion; no recording or audio preparation',async t=>{
 const project=fixture(),h=harness(t,project,new Set([project.scenes[0].panels[0].id]));
 const result=h.start(),rejected=assert.rejects(result,{name:'AbortError'});h.controller.abort();await rejected;
 assert.equal(h.started(),0);assert.equal(h.stopped(),0);assert.deepEqual(h.painted,[]);h.checkCleanup(false);
 for(const complete of h.pending.values())complete();
});
test('WIM14: recording cancellation releases media, image and audio ownership and rejects partial chunks',async t=>{
 const project=fixture(),h=harness(t,project);const result=h.start(),rejected=assert.rejects(result,/cancelled/);await h.untilRecording();
 h.tick(.02);h.controller.abort();await rejected;assert.equal(h.stopped(),1);h.checkCleanup();
});
test('WIM15: unexpected recorder stop cannot produce a successful partial file',async t=>{
 const project=fixture(),h=harness(t,project);const result=h.start(),rejected=assert.rejects(result,/No complete video/);await h.untilRecording();
 h.tick(.02);h.recorder()!.stop();await rejected;h.checkCleanup();
});
test('WIM16: background visibility interruption fails closed and releases ownership',async t=>{
 const project=fixture(),h=harness(t,project);const result=h.start(),rejected=assert.rejects(result,/became hidden/);await h.untilRecording();
 h.document.hidden=true;h.document.dispatchEvent(new Event('visibilitychange'));await rejected;h.checkCleanup();
});
test('WIM20: finalization cancellation cannot return a completed-looking partial artifact',async t=>{
 const project=fixture(),h=harness(t,project);const result=h.start(),rejected=assert.rejects(result,/cancelled/);await h.untilRecording();
 for(let frame=0;frame<10;frame++)h.tick(.02+frame/24+.000001);
 h.tick(.02+10/24+.000001);assert.deepEqual(h.phases,['recording','finalizing']);assert.equal(h.stopped(),0);
 h.controller.abort();await rejected;assert.equal(h.stopped(),1);h.checkCleanup();
});
