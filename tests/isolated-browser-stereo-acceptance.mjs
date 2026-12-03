import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const require=createRequire(import.meta.url);
const {createExtendedStereoChunkTransport}=require('../desktop/isolated-stereo-chunk-transport.cjs');
const {stageExtendedStereoAudio}=require('../desktop/isolated-stereo-audio-staging.cjs');
function wav(channels,seconds=1){
 const rate=48000,n=rate*seconds,bytes=n*channels*2,b=Buffer.alloc(44+bytes);
 b.write('RIFF');b.writeUInt32LE(36+bytes,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(channels,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*channels*2,28);b.writeUInt16LE(channels*2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(bytes,40);
 for(let i=0;i<n;i++)for(let c=0;c<channels;c++)b.writeInt16LE(c?-8192:8192,44+(i*channels+c)*2);
 return 'data:audio/wav;base64,'+b.toString('base64');
}
const server=await createServer({server:{host:'127.0.0.1',port:0},appType:'custom',plugins:[{name:'isolated-acceptance-page',configureServer(s){s.middlewares.use('/isolated-acceptance',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Isolated audio acceptance</title>');});}}]});
let browser;
try{
 await server.listen();
 const address=server.httpServer.address();
 assert.ok(address&&typeof address==='object');
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
 const page=await browser.newPage();
 await page.goto('http://127.0.0.1:'+address.port+'/isolated-acceptance');
 const result=await page.evaluate(async ({mono,stereo})=>{
  const {createIsolatedBrowserStereoSource}=await import('/src/isolated-browser-stereo-decoder.ts');
  const {makeProject}=await import('/src/model.ts');
  const ctx=new OfflineAudioContext(2,48000,48000);
  let decodes=0;
  const decoder={sampleRate:ctx.sampleRate,decodeAudioData(bytes){decodes++;return ctx.decodeAudioData(bytes);}};
  const p=makeProject('Isolated acceptance',1920,1080,24);
  p.scenes[0].panels[0].duration=72;
  p.audioAssets=[{id:'a',name:'mono.wav',source:mono,duration:1,sampleRate:48000,channels:1,peaks:[]},{id:'b',name:'stereo.wav',source:stereo,duration:1,sampleRate:48000,channels:2,peaks:[]}];
  p.audioTracks=[{id:'t',name:'Audio',gain:1,mute:false,solo:false,clips:['a','b','a'].map((assetId,i)=>({id:'c'+i,assetId,name:assetId,start:i*24,offset:0,duration:24,gain:1}))}];
  const source=createIsolatedBrowserStereoSource(p,decoder,{budget:384008});
  const before=decodes;
  const samples=[];
  for(const offset of [0,48000,96000]){
   const chunk=await source.readChunk(offset);
   samples.push([chunk.samples[200],chunk.samples[201]]);
  }
  const stats=source.stats();
  source.dispose();
  const disposed=source.stats();
  const controller=new AbortController();
  const cancelled=createIsolatedBrowserStereoSource(p,{sampleRate:48000,async decodeAudioData(bytes){const b=await ctx.decodeAudioData(bytes);controller.abort();return b;}},{signal:controller.signal});
  let abortName;
  try{await cancelled.readChunk(0);}catch(e){abortName=e.name;}
  const cancelledStats=cancelled.stats();
  const fresh=createIsolatedBrowserStereoSource(p,decoder,{budget:384008});
  const recovered=await fresh.readChunk(0);
  fresh.dispose();
  window.acceptanceSource=createIsolatedBrowserStereoSource(p,decoder,{budget:384008});
  return {before,decodes,samples,stats,disposed,abortName,cancelledStats,recovered:Array.from(recovered.samples.slice(200,202))};
 },{mono:wav(1),stereo:wav(2)});
 assert.equal(result.before,0);
 assert.equal(result.decodes,4);
 // A signed 16-bit WAV uses 32767 as the positive normalization divisor.
 // Require PCM16-level precision without weakening channel or sign checks.
 const positive=8192/32767,negative=-8192/32768;
 const expected=[[positive,positive],[positive,negative],[positive,positive]];
 for(let i=0;i<expected.length;i++)for(let channel=0;channel<2;channel++)
  assert.ok(Math.abs(result.samples[i][channel]-expected[i][channel])<1e-6,
   'Decoded PCM differs at chunk '+i+', channel '+channel+': '+result.samples[i][channel]);
 assert.ok(result.stats.peakAccountedBytes<=384008);
 assert.equal(result.disposed.retainedBytes,0);
 assert.equal(result.abortName,'AbortError');
 assert.equal(result.cancelledStats.retainedBytes,0);
 assert.equal(result.cancelledStats.reservedBytes,0);
 for(const sample of result.recovered)assert.ok(Math.abs(sample-8192/32767)<1e-6,
  'Recovered PCM differs from WAV fixture');
 console.log('C1-B01 native mono/stereo, eviction, cancellation and recovery PASS',JSON.stringify(result));
 const inner=createExtendedStereoChunkTransport(async(kind,data)=>page.evaluate(async({kind,data})=>{
  const s=window.acceptanceSource;
  if(kind==='stereo-begin')return {sampleRate:48000,channels:2,totalFrames:s.totalFrames};
  const c=await s.readChunk(data.startFrame);
  return {...c,samples:Array.from(c.samples)};
 },{kind,data}).then(c=>kind==='stereo-begin'?c:{...c,samples:Float32Array.from(c.samples)}));
 const artifact=await stageExtendedStereoAudio({transport:inner,totalFrames:144000});
 try{
  const bytes=await readFile(artifact.audioFile);
  assert.equal(bytes.length,1152000);
  for(const [frame,right] of [[100,8192/32767],[48100,-8192/32768],[96100,8192/32767]]){
   assert.ok(Math.abs(bytes.readFloatLE(frame*8)-8192/32767)<1e-6,'Staged left PCM mismatch at '+frame);
   assert.ok(Math.abs(bytes.readFloatLE(frame*8+4)-right)<1e-6,'Staged right PCM mismatch at '+frame);
  }
 }finally{await artifact.dispose();}
 await page.evaluate(()=>window.acceptanceSource.dispose());
 console.log('C1-B02 native browser to disk staging PASS');
}finally{try{await browser?.close();}finally{await server.close();}}
