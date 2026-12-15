'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const desktop = (name) => fs.readFileSync(path.join(__dirname, '..', 'desktop', name), 'utf8');

test('SA-2 preload exposes only fixed, named IPC channels', () => {
  const source = desktop('preload.cjs');
  const channels = [...source.matchAll(/ipcRenderer\.(?:invoke|send)\('([^']+)'/g)].map(match => match[1]);
  const expected = [
    'isolated-export:start', 'isolated-export:progress', 'isolated-export:cancel',
    'isolated-export:browser-reply',
    'guarded-export:renderer-reply', 'guarded-export:prepare', 'guarded-export:start', 'guarded-export:cancel-preparation',
    'export:pdf', 'project:save', 'project:open', 'project:recent', 'project:clear-recent',
    'project:open-recent', 'project:new', 'project:recovery',
    'project:recover', 'project:discard-recovery', 'project:snapshot',
    'project:dirty', 'project:close-after-save', 'project:cancel-close',
    'app:renderer-ready', 'app:menu-state', 'app:claim-startup-splash'
  ];
  assert.deepEqual([...channels].sort(), [...expected].sort());
  assert.equal(new Set(channels).size, channels.length);
  // Guarded inbound requests use one fixed subscription and matching removal.
  assert.match(source, /ipcRenderer\.on\('guarded-export:renderer-request', listener\)/);
  assert.match(source, /ipcRenderer\.removeListener\('guarded-export:renderer-request', listener\)/);
  assert.doesNotMatch(source, /ipcRenderer\.(?:invoke|send)\(\s*[a-zA-Z_$]/);
  assert.doesNotMatch(source, /exposeInMainWorld\([^,]+,\s*ipcRenderer/);
});

test('SA-2 all privileged main-process IPC handlers pass sender authorization', () => {
  const source = desktop('main.cjs');
  assert.match(source, /function handle\(channel, fn\).*trusted\(event\)/);
  const direct = [...source.matchAll(/ipcMain\.on\('([^']+)',\s*\(event[^)]*\)\s*=>\s*\{([^}]+)\}/g)];
  assert.equal(direct.length, 5);
  for (const [, channel, body] of direct) {
    assert.match(body, /trusted\(event\)/, channel);
  }
});

test('SA-2 PDF export rejects non-PDF and oversized input before save dialog', () => {
  const source = desktop('pdf-export.cjs');
  assert.match(source, /data instanceof ArrayBuffer/);
  assert.match(source, /128 \* 1024 \* 1024/);
  assert.match(source, /%PDF-/);
  assert.ok(source.indexOf("'%PDF-'") < source.indexOf('dialog.showSaveDialog'));
});

test('SA-2 project save and snapshot validate project format before writing', () => {
  const source = desktop('main.cjs');
  assert.match(source, /handle\('project:save',[\s\S]*?parseProject\(text\)/);
  assert.match(source, /handle\('project:snapshot',[^\n]*parseProject\(text\)/);
  const persistence = desktop('persistence.cjs');
  assert.match(persistence, /fs\.open\(temp, 'wx', 0o600\)/);
  assert.match(persistence, /parseProject\(text\)/);
});


test('V1124-P2 clear recent only updates the persisted index through trusted IPC', () => {
 const source=desktop('main.cjs');
 assert.match(source,/handle\('project:clear-recent',\s*\(\) => queued\(async \(\) => \{/);
 assert.match(source,/atomicWrite\(dataPath\('recent.json'\), '\[\]'\)/);
 assert.doesNotMatch(source,/handle\('project:clear-recent',[\s\S]*?fs\.rm\(dataPath\('recent.json'\)/);
});

const {validateExportRequest}=require('../desktop/isolated-export-ipc-contract.cjs');
const legacyExport={projectId:'test-project',width:640,height:360,fps:24,outputName:'test.webm'};
const formatRequest=format=>({...legacyExport,format,outputName:'test.'+format});
const trustedFormats={allowMp4Mov:true};

test('D3.1 legacy WebM preserves request shape and immutability',()=>{
 const result=validateExportRequest(legacyExport);
 assert.deepEqual(result,legacyExport);
 assert.ok(Object.isFrozen(result));
});
test('D3.1 explicit WebM remains accepted by default',()=>{
 assert.deepEqual(validateExportRequest(formatRequest('webm')),formatRequest('webm'));
});
test('D3.1 MP4 and MOV require trusted opt-in',()=>{
 for(const format of ['mp4','mov']){
  const request=formatRequest(format);
  assert.throws(()=>validateExportRequest(request),/unavailable/);
  assert.throws(()=>validateExportRequest(request,{allowMp4Mov:1}),/unavailable/);
  assert.throws(()=>validateExportRequest({...request,allowMp4Mov:true}),/Unexpected/);
  assert.deepEqual(validateExportRequest(request,trustedFormats),request);
 }
});
test('D3.1 rejects unsupported and malformed format selectors',()=>{
 for(const format of ['avi','MP4','',null,undefined,1,{},['mp4']])
  assert.throws(()=>validateExportRequest({...legacyExport,format},trustedFormats),/Invalid export format/);
});
test('D3.1 rejects mismatched extensions and unsafe filenames',()=>{
 for(const format of ['webm','mp4','mov']){
  for(const outputName of ['../test.'+format,'/tmp/test.'+format,'a/b.'+format,'a\\b.'+format,'a..b.'+format,'a.'+format+'.exe','a.'+format+'\n','a'.repeat(101)+'.'+format,...['webm','mp4','mov'].filter(f=>f!==format).map(f=>'test.'+f)])
   assert.throws(()=>validateExportRequest({...formatRequest(format),outputName},trustedFormats),/Invalid output name/);
 }
 assert.throws(()=>validateExportRequest({...legacyExport,outputName:'test.mp4'},trustedFormats),/Invalid output name/);
});
test('D3.1 preserves metadata boundaries and rejects unexpected fields',()=>{
 for(const patch of [{projectId:'../test'},{width:1},{height:4097},{width:2.5},{fps:0},{fps:121},{fps:NaN},{encoderPath:'/tmp/ffmpeg'},{args:[]},{outputPath:'/tmp/test.mp4'}])
  assert.throws(()=>validateExportRequest({...formatRequest('mp4'),...patch},trustedFormats));
 for(const key of Object.keys(legacyExport)){
  const request=formatRequest('mov');delete request[key];
  assert.throws(()=>validateExportRequest(request,trustedFormats),/Unexpected/);
 }
});

test('D7-A-R4 old harness releases handlers synchronously and cannot remove replacement handlers',async()=>{
 const {EventEmitter}=require('node:events');
 const {createIsolatedElectronExportHarness}=require('../desktop/isolated-electron-export-harness.cjs');
 const ipcMain=new EventEmitter(),handlers=new Map();
 ipcMain.handle=(name,fn)=>{assert.ok(!handlers.has(name),'duplicate handler');handlers.set(name,fn)};
 ipcMain.removeHandler=name=>handlers.delete(name);
 const pageURL='file:///trusted/index.html';
 const makeWindow=()=>({webContents:{send(){},mainFrame:{url:pageURL}}});
 const old=makeWindow(),next=makeWindow();
 const create=window=>createIsolatedElectronExportHarness({ipcMain,window,pageURL,windowIsUsable:w=>!!w.webContents,registry:{resolveProject:async()=>null},resourcesPath:'/tmp',enabled:true});
 const first=create(old);
 assert.equal(handlers.size,3);
 old.webContents=null;
 const cleanup=first.dispose();
 assert.equal(handlers.size,0);
 assert.equal(ipcMain.listenerCount('isolated-export:browser-reply'),0);
 const second=create(next);
 const replacement=handlers.get('isolated-export:start');
 await cleanup;
 await first.dispose();
 assert.equal(handlers.get('isolated-export:start'),replacement);
 assert.equal(ipcMain.listenerCount('isolated-export:browser-reply'),1);
 await second.dispose();
 assert.equal(handlers.size,0);
 assert.equal(ipcMain.listenerCount('isolated-export:browser-reply'),0);
});
test('D7-A-R4 trusted renderer readiness republishes capabilities',()=>{
 const source=desktop('main.cjs');
 assert.match(source,/ipcMain\.on\('app:renderer-ready', \(event\) => \{ trusted\(event\); publishExportCapabilities\(\)/);
 assert.match(source,/did-finish-load', publishExportCapabilities/);
});

function frameSessionFixture(){
 const {EventEmitter}=require('node:events');
 const {createIsolatedBrowserIpc,REPLY_CHANNEL}=require('../desktop/isolated-browser-ipc.cjs');
 const ipcMain=new EventEmitter(),requests=[],pageURL='file:///test.html';
 const webContents={mainFrame:{url:pageURL},send:(_,message)=>requests.push(message)};
 const broker=createIsolatedBrowserIpc({ipcMain,window:{webContents},pageURL,windowIsUsable:()=>true,enabled:true});
 const event={sender:webContents,senderFrame:webContents.mainFrame};
 const reply=(request,sessionId=request.sessionId,data={index:request.index,timestampUs:Math.round(request.index*1e6/24),pixels:new Uint8Array(16)})=>ipcMain.emit(REPLY_CHANNEL,event,{token:request.token,kind:'frame',sessionId,data});
 return {broker,requests,reply};
}
test('D8-B2.3-A frame sessions reject overlap and isolate reply identity',async()=>{
 const {broker,requests,reply}=frameSessionFixture();
 try{
  const first=broker.createFrameSession();
  assert.throws(()=>broker.createFrameSession(),/unavailable/);
  const pending=first.frame(0,2,2,24);
  await Promise.resolve();
  const request=requests.at(-1);assert.ok(request.sessionId);
  reply(request,'wrong-session');reply(request);
  assert.equal((await pending).pixels.length,16);
  first.close();
  const second=broker.createFrameSession();
  const next=second.frame(0,2,2,24);await Promise.resolve();
  const fresh=requests.at(-1);assert.notEqual(fresh.sessionId,request.sessionId);
  reply(fresh,request.sessionId);reply(fresh);
  assert.equal((await next).index,0);
  second.close();
 }finally{broker.close()}
});
test('D8-B2.3-A closing pending frame session allows recovery',async()=>{
 const {broker,requests,reply}=frameSessionFixture();
 try{
  const first=broker.createFrameSession(),pending=first.frame(0,2,2,24);
  await Promise.resolve();const stale=requests.at(-1);
  first.close();await assert.rejects(pending,/Frame session closed/);
  const second=broker.createFrameSession(),next=second.frame(0,2,2,24);
  await Promise.resolve();reply(stale);reply(requests.at(-1));
  assert.equal((await next).index,0);
  second.close();
 }finally{broker.close()}
});
test('D8-B2.3-A abort releases frame session for subsequent export',async()=>{
 const {broker,requests,reply}=frameSessionFixture();
 try{
  const first=broker.createFrameSession(),controller=new AbortController();
  const pending=first.frame(0,2,2,24,controller.signal);
  await Promise.resolve();controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
  const second=broker.createFrameSession(),next=second.frame(0,2,2,24);
  await Promise.resolve();reply(requests.at(-1));assert.equal((await next).index,0);
  second.close();
 }finally{broker.close()}
});

test('D8-B2.3-B reconstructs consecutive references with independent pixel buffers',async()=>{
 const {createIsolatedBrowserTransport}=require('../desktop/isolated-browser-transport.cjs');
 const t=createIsolatedBrowserTransport({allowReuse:true,requestAudio:async()=>null,requestFrame:async index=>index===0?{index,timestampUs:0,pixels:new Uint8Array(16).fill(42)}:{index,timestampUs:Math.round(index*1e6/24),width:2,height:2,reusePrevious:index-1}});
 try{
  const a=await t.frame(0,2,2,24);a.pixels.fill(0);
  const b=await t.frame(1,2,2,24);assert.equal(b.pixels[0],42);b.pixels.fill(1);
  const c=await t.frame(2,2,2,24);assert.equal(c.pixels[0],42);assert.equal(c.timestampUs,83333);
 }finally{t.close()}
});
test('D8-B2.3-B rejects unnegotiated, missing and malformed references',async()=>{
 const {createIsolatedBrowserTransport}=require('../desktop/isolated-browser-transport.cjs');
 const reference={index:1,timestampUs:41667,width:2,height:2,reusePrevious:0};
 for(const [allowReuse,seed,patch] of [[false,true,{}],[true,false,{}],[true,true,{width:3}],[true,true,{reusePrevious:-1}],[true,true,{timestampUs:0}],[true,true,{pixels:new Uint8Array(16)}]]){
  const t=createIsolatedBrowserTransport({allowReuse,requestAudio:async()=>null,requestFrame:async index=>index===0?{index,timestampUs:0,pixels:new Uint8Array(16)}:{...reference,...patch}});
  try{if(seed)await t.frame(0,2,2,24);await assert.rejects(t.frame(1,2,2,24),/Invalid browser frame reuse/)}finally{t.close()}
 }
});
test('D8-B2.3-B new session cannot reuse prior session pixels',async()=>{
 const {broker,requests,reply}=frameSessionFixture();
 try{
  const first=broker.createFrameSession(),pending=first.frame(0,2,2,24);
  await Promise.resolve();assert.equal(requests.at(-1).allowReuse,true);reply(requests.at(-1));await pending;first.close();
  const second=broker.createFrameSession(),next=second.frame(1,2,2,24);
  await Promise.resolve();
  const request=requests.at(-1);
  reply(request,request.sessionId,{index:1,timestampUs:41667,width:2,height:2,reusePrevious:0});
  await assert.rejects(next,/Invalid browser frame reuse/);second.close();
 }finally{broker.close()}
});

test('F1-HF1 splash eligibility is consumed once per application session', () => {
  const { createSplashSession } = require('../desktop/splash-session.cjs');
  const session = createSplashSession();

  assert.equal(session.claim(), true);
  assert.equal(session.claim(), false);
  assert.equal(session.claim(), false);
  assert.equal(Object.isFrozen(session), true);

  // A new application process receives fresh eligibility.
  const nextSession = createSplashSession();
  assert.equal(nextSession.claim(), true);
  assert.equal(nextSession.claim(), false);
});

test('F1-HF1 splash eligibility uses the existing trusted IPC boundary', () => {
  const source = desktop('main.cjs');
  assert.ok(source.includes('const splashSession = createSplashSession();'));
  assert.ok(source.includes("handle('app:claim-startup-splash', () => splashSession.claim());"));
  assert.match(source, /function handle\(channel, fn\).*trusted\(event\)/);

  const preload = desktop('preload.cjs');
  assert.ok(preload.includes("claimStartupSplash: () => ipcRenderer.invoke('app:claim-startup-splash')"));

  const windowCreation = source.indexOf('function createWindow()');
  assert.ok(windowCreation > 0);
  assert.ok(source.indexOf('const splashSession = createSplashSession();') < windowCreation);
});
