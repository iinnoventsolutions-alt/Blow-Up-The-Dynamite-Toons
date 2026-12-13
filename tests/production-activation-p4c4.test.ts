import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import policy from '../desktop/guarded-route-policy.cjs';
import authorityModule from '../desktop/guarded-extended-integration.cjs';
import ipcModule from '../desktop/guarded-renderer-ipc.cjs';
import windowModule from '../desktop/guarded-window-export.cjs';
import formatPolicyModule from '../desktop/isolated-export-format-policy.cjs';
import {unifiedExportRoute} from '../src/unified-export-route.ts';
import {makeProject} from '../src/model.ts';

const {guardedRouteRequested,guardedExecutionAllowed,guardedRouteCapabilities}=policy;
const {createGuardedIntegration}=authorityModule;
const {createGuardedRendererIpc}=ipcModule;
const {createGuardedWindowExport}=windowModule;
const {createExportFormatPolicy}=formatPolicyModule;
const capabilities={webm:true,mp4:true,mov:true};
const project=()=>makeProject('Production routing',1920,1080,24);
const dev={isPackaged:false,platform:'darwin',testExportOptIn:true,env:{V1124_ENABLE_MP4_MOV:'1',V1124_ENABLE_GUARDED_EXPORT:'1'}};

test('P4-C4-B packaged macOS selects guarded route without development flags',()=>{
 const options={isPackaged:true,platform:'darwin',testExportOptIn:false,env:{}};
 assert.equal(guardedRouteRequested(options),true);
 assert.equal(guardedExecutionAllowed({...options,developmentOptIn:false,productionAuthorized:true}),true);
 assert.equal(guardedExecutionAllowed({...options,developmentOptIn:true,productionAuthorized:false}),false);
 assert.equal(guardedRouteRequested({...options,platform:'win32'}),false);
 assert.equal(guardedRouteRequested(dev),true);
 assert.equal(guardedRouteRequested({...dev,testExportOptIn:false}),false);
 for(const format of ['mp4','mov'] as const){
  assert.equal(unifiedExportRoute(format,guardedRouteCapabilities({requested:true,ready:true,exportOptIn:true,capabilities}),project(),true,true),'guarded');
  assert.equal(unifiedExportRoute(format,guardedRouteCapabilities({requested:true,ready:false,exportOptIn:true,capabilities}),project(),true,false),null);
  assert.equal(unifiedExportRoute(format,guardedRouteCapabilities({requested:true,ready:true,exportOptIn:false,capabilities}),project(),true,true),null);
 }
 assert.equal(unifiedExportRoute('webm',guardedRouteCapabilities({requested:true,ready:false,exportOptIn:false,capabilities}),project(),true,false),'webm');
});

test('P4-C4-B runtime capability probe enables only validated paired codecs and muxers',async()=>{
 const success=await createExportFormatPolicy({resourcesPath:'/unused',enableMp4Mov:true,probe:async()=>({version:'7.1.5',formats:['mp4','mov']})});
 assert.deepEqual(success.capabilities,capabilities);
 for(const result of [null,{version:'7.1.5',formats:['mp4']},{version:'9.0.2',formats:['mp4','mov']}]) {
  const unavailable=await createExportFormatPolicy({resourcesPath:'/unused',enableMp4Mov:true,probe:async()=>result});
  assert.deepEqual(unavailable.capabilities,{webm:true,mp4:false,mov:false});
 }
 const missing=await createExportFormatPolicy({resourcesPath:'/unused',enableMp4Mov:true,probe:async()=>{throw Error('Runtime missing')}});
 assert.deepEqual(missing.capabilities,{webm:true,mp4:false,mov:false});
 const legacy=await createExportFormatPolicy({resourcesPath:'/unused',enableMp4Mov:false,probe:async()=>assert.fail('unexpected probe')});
 assert.deepEqual(legacy.capabilities,{webm:true,mp4:false,mov:false});
});

test('P4-C4-B packaged session preserves trusted snapshot and existing operational limits',()=>{
 const opts={isPackaged:true,platform:'darwin',developmentOptIn:false,productionAuthorized:true,capabilities,parseProject:JSON.parse,
  inspectProject:(p:any)=>p};
 const runtime=createGuardedIntegration(opts),owner={};
 const source={id:'p',width:1920,height:1080,fps:24,frameCount:24};
 const request={projectId:'p',width:1920,height:1080,fps:24,outputName:'test.mp4',format:'mp4'};
 const revision=runtime.publish(owner,JSON.stringify(source));
 const session=runtime.begin(owner,revision,request);
 assert.equal(session.frameCount,24);
 runtime.cancel(owner,session.id);
 assert.equal(session.signal.aborted,true);
 assert.equal(runtime.settle(owner,session.id,{cleanupComplete:false}),false);
 assert.equal(runtime.settle(owner,session.id,{cleanupComplete:true}),true);
 for(const [fps,frames] of [[24,86400],[60,216000]]){
  const newer=runtime.publish(owner,JSON.stringify({...source,fps,frameCount:frames}));
  const accepted=runtime.begin(owner,newer,{...request,fps});
  assert.equal(accepted.frameCount,frames);
  runtime.cancel(owner,accepted.id);
  assert.equal(runtime.settle(owner,accepted.id,{cleanupComplete:true}),true);
 }
 for(const frames of [86401,216001]){
  const newer=runtime.publish(owner,JSON.stringify({...source,frameCount:frames}));
  assert.throws(()=>runtime.begin(owner,newer,request),/eligibility/);
 }
 const disabled=createGuardedIntegration({...opts,productionAuthorized:false});
 const denied=disabled.publish(owner,JSON.stringify(source));
 assert.throws(()=>disabled.begin(owner,denied,request),/disabled/);
});

test('P4-C4-B packaged window and renderer IPC fail closed without trusted production authorization',async()=>{
 const ipcMain=new EventEmitter(),pageURL='file:///app/index.html';
 const mainFrame={url:pageURL},window={webContents:{mainFrame,send(){throw Error('Unexpected renderer request')}}};
 const base={ipcMain,window,pageURL,windowIsUsable:()=>true,isPackaged:true,platform:'darwin',
  developmentOptIn:false,capabilities,resourcesPath:'/unused'};
 const denied=await createGuardedWindowExport({...base,productionAuthorized:false});
 assert.equal(denied.enabled,false);
 const blocked=createGuardedRendererIpc({...base,productionAuthorized:false});
 assert.equal(blocked.enabled,false);
 assert.equal(ipcMain.eventNames().length,0);
 const enabled=await createGuardedWindowExport({...base,productionAuthorized:true});
 assert.equal(enabled.enabled,true);
 const event={sender:window.webContents,senderFrame:mainFrame};
 const p=project(),rev=enabled.publish(event,JSON.stringify(p));
 const request={projectId:p.id,width:1920,height:1080,fps:24,outputName:'test.mov',format:'mov'};
 assert.throws(()=>enabled.publish({...event,sender:{}},JSON.stringify(p)),/Unauthorized/);
 const session=enabled.begin(event,rev,request,'/tmp/test.mov');
 await enabled.cancel(event,session.id);
 assert.equal(enabled.stats().authority,0);
 await enabled.dispose();
 assert.equal(ipcMain.eventNames().length,0);
});
