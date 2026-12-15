import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {makeProject} from '../src/model.ts';
import mod from '../desktop/guarded-window-export.cjs';
const {createGuardedWindowExport}=mod;
async function setup(overrides={}){
 const ipcMain=new EventEmitter(),pageURL='file:///app/index.html',mainFrame={url:pageURL};
 const window={webContents:{mainFrame,send(){throw Error('Unexpected renderer request');}}};
 const event={sender:window.webContents,senderFrame:mainFrame};
 const runtime=await createGuardedWindowExport({ipcMain,window,pageURL,windowIsUsable:()=>true,isPackaged:false,platform:'darwin',developmentOptIn:true,capabilities:{mp4:true,mov:true},resourcesPath:'/unused',...overrides});
 return {runtime,event,ipcMain};
}
test('guarded window registration fails closed without explicit development authorization',async()=>{
 for(const options of [{isPackaged:true},{platform:'win32'},{developmentOptIn:false}]){
  const {runtime,ipcMain}=await setup(options);assert.equal(runtime.enabled,false);assert.equal(ipcMain.eventNames().length,0);await runtime.dispose();
 }
});
test('guarded window validates fresh snapshots and authenticates owner before reservation',async()=>{
 const {runtime,event,ipcMain}=await setup();
 const p=makeProject('Unsaved snapshot',1920,1080,24);
 const request={projectId:p.id,width:1920,height:1080,fps:24,outputName:'test.mp4',format:'mp4'};
 assert.throws(()=>runtime.publish({...event,sender:{}},JSON.stringify(p)),/Unauthorized/);
 assert.throws(()=>runtime.publish(event,'invalid'));
 const old=runtime.publish(event,JSON.stringify(p));p.title='Unsaved edit';const revision=runtime.publish(event,JSON.stringify(p));
 assert.throws(()=>runtime.begin(event,old,request,'/tmp/test.mp4'),/Stale/);
 assert.throws(()=>runtime.begin(event,revision,{...request,width:1280},'/tmp/test.mp4'),/eligibility/);
 const session=runtime.begin(event,revision,request,'/tmp/test.mp4');
 assert.equal(runtime.stats().authority,1);
 assert.throws(()=>runtime.publish(event,JSON.stringify(p)),/active/);
 await assert.rejects(runtime.cancel(event,'wrong'),/Unknown/);
 await runtime.cancel(event,session.id);assert.equal(runtime.stats().authority,0);
 await runtime.dispose();assert.equal(ipcMain.eventNames().length,0);
 assert.throws(()=>runtime.publish(event,JSON.stringify(p)),/closing/);
});
test('guarded window disposal releases unstarted reservation and removes listener',async()=>{
 const {runtime,event,ipcMain}=await setup();
 const p=makeProject('Close',1920,1080,24),revision=runtime.publish(event,JSON.stringify(p));
 runtime.begin(event,revision,{projectId:p.id,width:1920,height:1080,fps:24,outputName:'test.mov',format:'mov'},'/tmp/test.mov');
 await runtime.dispose();await runtime.dispose();
 assert.equal(runtime.stats().active,false);assert.equal(runtime.stats().authority,0);assert.equal(ipcMain.eventNames().length,0);
});
