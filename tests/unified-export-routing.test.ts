import test from 'node:test';
import assert from 'node:assert/strict';
import policy from '../desktop/guarded-route-policy.cjs';
import preparationModule from '../desktop/guarded-export-preparation.cjs';
import ipcModule from '../desktop/guarded-preparation-ipc.cjs';
import {makeProject} from '../src/model.ts';
import {unifiedExportRoute} from '../src/unified-export-route.ts';
import {guardedDialogExport} from '../src/guarded-dialog-export.ts';
const {guardedRouteRequested,guardedRouteCapabilities}=policy;
const config={isPackaged:false,platform:'darwin',testExportOptIn:true,env:{V1124_ENABLE_MP4_MOV:'1',V1124_ENABLE_GUARDED_EXPORT:'1'}};
const capabilities={webm:true,mp4:true,mov:true};
const project=()=>makeProject('Routing',1920,1080,24);
test('guarded routing requires all development authorization conditions',()=>{
 assert.equal(guardedRouteRequested(config),true);
 for(const override of [{platform:'win32'},{testExportOptIn:false},{env:{V1124_ENABLE_MP4_MOV:'1'}},{env:{V1124_ENABLE_GUARDED_EXPORT:'1'}}])assert.equal(guardedRouteRequested({...config,...override}),false);
 assert.equal(guardedRouteRequested({...config,isPackaged:true,testExportOptIn:false,env:{}}),true);
 assert.equal(guardedRouteRequested({...config,isPackaged:true,platform:'win32',env:{}}),false);
});
test('unified WebM route remains independent of guarded readiness',()=>{
 for(const requested of [true,false])for(const ready of [true,false]){
  const caps=guardedRouteCapabilities({requested,ready,exportOptIn:true,capabilities});
  assert.equal(unifiedExportRoute('webm',caps,project(),requested,ready),'webm');
 }
});
test('unified MP4 and MOV select guarded or legacy only as authorized',()=>{
 for(const format of ['mp4','mov'] as const){
  assert.equal(unifiedExportRoute(format,capabilities,project(),true,true),'guarded');
  assert.equal(unifiedExportRoute(format,capabilities,project(),false,true),'legacy');
  assert.equal(unifiedExportRoute(format,capabilities,project(),true,false),null);
 }
});
test('guarded initialization failure disables extended formats without fallback',()=>{
 const caps=guardedRouteCapabilities({requested:true,ready:false,exportOptIn:true,capabilities});
 assert.deepEqual(caps,{webm:true,mp4:false,mov:false});
 for(const format of ['mp4','mov'] as const)assert.equal(unifiedExportRoute(format,caps,project(),true,true),null);
});
test('unavailable runtime and route-specific project eligibility prevent extended routing',()=>{
 const caps=guardedRouteCapabilities({requested:true,ready:true,exportOptIn:false,capabilities});
 assert.deepEqual(caps,{webm:true,mp4:false,mov:false});
 const p=project();p.scenes[0].panels[0].duration=601*p.fps;
 for(const format of ['mp4','mov'] as const){
  assert.equal(unifiedExportRoute(format,caps,p,true,true),null);
  assert.equal(unifiedExportRoute(format,capabilities,p,false,true),null);
  assert.equal(unifiedExportRoute(format,capabilities,p,true,true),'guarded');
  p.scenes[0].panels[0].duration=3600*p.fps;
  assert.equal(unifiedExportRoute(format,capabilities,p,true,true),'guarded');
  p.scenes[0].panels[0].duration=3600*p.fps+1;
  assert.equal(unifiedExportRoute(format,capabilities,p,true,true),null);
  p.scenes[0].panels[0].duration=601*p.fps;
 }
});
test('guarded dialog traverses registered IPC preparation start cancellation and repeat export',async()=>{
 const event={},handlers=new Map<string,Function>();let runs=0,releases=0,abort:AbortController|undefined;
 const authenticate=(e:unknown)=>{if(e!==event)throw Error('Unauthorized');};
 const p=preparationModule.createGuardedPreparation({authenticate,window:{},dialog:{async showSaveDialog(_window:unknown,options:{defaultPath:string}){return {canceled:false,filePath:'/tmp/'+options.defaultPath};}},runtime:{publish(){return 'revision';},begin(){return {id:'session-'+(runs+1),async run(){runs++;if(abort){abort.abort();throw new DOMException('Cancelled','AbortError');}return {saved:true};}};},async cancel(){releases++;}}});
 ipcModule.registerGuardedPreparationIpc({ipcMain:{handle(name:string,fn:Function){handlers.set(name,fn);}},authenticate,getBinding:()=>PromiseBinding});
 const PromiseBinding=Promise.resolve(p);
 const invoke=(name:string,...args:unknown[])=>handlers.get('guarded-export:'+name)!(event,...args);
 const channel={prepare:(text:string,request:unknown)=>invoke('prepare',text,request),start:(id:string)=>invoke('start',id),cancelPreparation:(id:string)=>invoke('cancel-preparation',id)};
 abort=new AbortController();
 assert.equal(await guardedDialogExport(project(),'mp4',channel,abort.signal),false);
 abort=undefined;
 assert.equal(await guardedDialogExport(project(),'mov',channel,new AbortController().signal),true);
 assert.equal(runs,2);assert.equal(releases,2);
});
