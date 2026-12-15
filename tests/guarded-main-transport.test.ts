import test from 'node:test';
import assert from 'node:assert/strict';
import authority from '../desktop/guarded-extended-integration.cjs';
import transport from '../desktop/guarded-main-transport.cjs';
const {createGuardedIntegration}=authority,{createGuardedMainTransport}=transport;
function setup(overrides={},options={}){
 const project={id:'p',width:320,height:180,fps:24,frameCount:24};
 const c=createGuardedIntegration({isPackaged:false,platform:'darwin',developmentOptIn:true,capabilities:{mp4:true},parseProject:JSON.parse,inspectProject:p=>p});
 const owner={},revision=c.publish(owner,JSON.stringify(project));
 const s=c.begin(owner,revision,{projectId:'p',width:320,height:180,fps:24,outputName:'test.mp4',format:'mp4'});
 let closes=0;
 const renderer={
  async beginAudio(r){assert.equal(r.id,s.id);assert.equal(r.revision,revision);return null;},
  async readAudio(){throw Error('Unexpected audio');},
  async frame(r){return {...r,width:320,height:180,timestampUs:Math.round(r.index*1e6/24),pixels:new Uint8Array(320*180*4)};},
  close(){closes++;},...overrides
 };
 const t=createGuardedMainTransport(s,renderer,options);
 return {c,owner,s,t,closes:()=>closes};
}
test('guarded main transport binds identity and stages silent audio before frames',async()=>{
 const {t,closes}=setup();
 await assert.rejects(t.renderFrame(0),/sequence/);
 const a=t.ipc.createSession();assert.equal(await a.begin(48000),null);a.close();
 assert.equal((await t.renderFrame(0)).pixels.length,320*180*4);
 await assert.rejects(t.renderFrame(0),/sequence/);
 assert.throws(()=>t.ipc.createSession(),/unavailable/);
 await t.close();await t.close();assert.equal(closes(),1);
});
test('guarded main transport validates stereo chunks before frame delivery',async()=>{
 const {t}=setup({async beginAudio(){return {sampleRate:48000,channels:2,totalFrames:48000};},async readAudio(r){return {sampleRate:48000,channels:2,startFrame:r.startFrame,frameCount:48000,samples:new Float32Array(96000).fill(.25)};}});
 const a=t.ipc.createSession();await a.begin(48000);
 assert.equal((await a.read(0)).samples[0],.25);a.close();
 assert.equal((await t.renderFrame(0)).index,0);await t.close();
});
test('guarded main transport rejects malformed frame identity',async()=>{
 const {t}=setup({async frame(r){return {...r,revision:'stale'};}});
 const a=t.ipc.createSession();await a.begin(48000);a.close();
 await assert.rejects(t.renderFrame(0),/Invalid guarded frame reply/);
 assert.equal(t.stats().aborted,true);await t.close();
});
test('guarded main transport rejects timeout and authority cancellation',async()=>{
 for(const cancel of [false,true]){
  const {t,c,owner,s}=setup({async beginAudio(){return new Promise(()=>{});}},{timeoutMs:20});
  const pending=t.ipc.createSession().begin(48000);
  if(cancel)c.cancel(owner,s.id);
  await assert.rejects(pending,cancel?{name:'AbortError'}:/timeout/);
  assert.equal(t.stats().aborted,true);await t.close();
  assert.equal(c.activeCount(),1);c.settle(owner,s.id,{cleanupComplete:true});
 }
});
