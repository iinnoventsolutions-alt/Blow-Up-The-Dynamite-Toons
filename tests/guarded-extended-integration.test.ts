import {test} from 'node:test';
import assert from 'node:assert/strict';
import integration from '../desktop/guarded-extended-integration.cjs';
const {createGuardedIntegration}=integration;
const project={id:'p',width:1920,height:1080,fps:24,frameCount:24};
const request={projectId:'p',width:1920,height:1080,fps:24,outputName:'test.mp4',format:'mp4'};
const setup=(overrides={})=>createGuardedIntegration({isPackaged:false,platform:'darwin',developmentOptIn:true,capabilities:{mp4:true,mov:true},parseProject:JSON.parse,inspectProject:p=>p,...overrides});
test('guarded route fails closed for packaged, non-Mac and absent opt-in',()=>{
 for(const opts of [{isPackaged:true},{platform:'win32'},{developmentOptIn:false},{isPackaged:undefined}]){
  const c=setup(opts),owner={},rev=c.publish(owner,JSON.stringify(project));
  assert.throws(()=>c.begin(owner,rev,request),/disabled/);
 }
});
test('snapshot revision and owner are bound; snapshot copies are isolated',()=>{
 const c=setup(),owner={},other={},old=c.publish(owner,JSON.stringify(project));
 const rev=c.publish(owner,JSON.stringify({...project,frameCount:48}));
 assert.throws(()=>c.begin(owner,old,request),/snapshot/);
 assert.throws(()=>c.begin(other,rev,request),/snapshot/);
 const s=c.begin(owner,rev,request);assert.equal(s.frameCount,48);
 s.snapshot.frameCount=99;c.settle(owner,s.id,{cleanupComplete:true});
 assert.equal(c.begin(owner,rev,request).snapshot.frameCount,48);
});
test('expanded guarded eligibility and format restrictions',()=>{
 for(const format of ['mp4','mov'])for(const [fps,frameCount] of [[24,86400],[60,216000]]){
  const c=setup(),owner={},rev=c.publish(owner,JSON.stringify({...project,fps,frameCount}));
  const session=c.begin(owner,rev,{...request,fps,format,outputName:'test.'+format});
  assert.equal(session.frameCount,frameCount);
  assert.equal(c.settle(owner,session.id,{cleanupComplete:true}),true);
 }
 for(const p of [{...project,frameCount:86401},{...project,frameCount:216001},{...project,frameCount:0}]){
  const c=setup(),owner={},rev=c.publish(owner,JSON.stringify(p));
  assert.throws(()=>c.begin(owner,rev,request),/eligibility/);
 }
 const c=setup({capabilities:{mp4:false,mov:true}}),owner={},rev=c.publish(owner,JSON.stringify(project));
 assert.throws(()=>c.begin(owner,rev,request),/unavailable/);
 assert.throws(()=>c.begin(owner,rev,{...request,format:'webm',outputName:'test.webm'}),/unavailable/);
 const s=c.begin(owner,rev,{...request,format:'mov',outputName:'test.mov'});assert.equal(s.input.format,'mov');
});
test('single active owner retained until cleanup is confirmed',()=>{
 const c=setup(),owner={},other={},rev=c.publish(owner,JSON.stringify(project)),s=c.begin(owner,rev,request);
 assert.throws(()=>c.cancel(other,s.id),/unauthorized/);
 assert.throws(()=>c.settle(other,s.id,{cleanupComplete:true}),/unauthorized/);
 c.cancel(owner,s.id);assert.equal(s.signal.aborted,true);
 assert.equal(c.settle(owner,s.id,{cleanupComplete:false}),false);
 assert.throws(()=>c.begin(owner,rev,request),/active/);
 c.closeOwner(owner);assert.equal(c.activeCount(),1);
 assert.equal(c.settle(owner,s.id,{cleanupComplete:true}),true);
 assert.equal(c.activeCount(),0);assert.throws(()=>c.begin(owner,rev,request),/snapshot/);
});
test('rejects mismatched metadata and enforces scaled even dimensions',()=>{
 const c=setup(),owner={},rev=c.publish(owner,JSON.stringify({...project,width:3841,height:2161}));
 assert.throws(()=>c.begin(owner,rev,{...request,width:1918}),/eligibility/);
 const s=c.begin(owner,rev,request);assert.equal(s.input.width,1920);
});
