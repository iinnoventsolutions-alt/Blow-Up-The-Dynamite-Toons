import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
const mode=process.argv[2];
assert.ok(['pressure','60','120'].includes(mode),'Usage: node tests/isolated-browser-stereo-capacity.mjs pressure|60|120');
const server=await createServer({server:{host:'127.0.0.1',port:0},appType:'custom',plugins:[{name:'capacity-acceptance-page',configureServer(s){s.middlewares.use('/capacity-acceptance',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Isolated capacity acceptance</title>');});}}]});
let browser;
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
 const page=await browser.newPage();
 await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/capacity-acceptance');
 const result=await page.evaluate(async mode=>{
  const {createIsolatedBrowserStereoSource}=await import('/src/isolated-browser-stereo-decoder.ts');
  const {makeProject}=await import('/src/model.ts');
  const budget=512*1024**2;
  const ctx=new OfflineAudioContext(2,48000,48000);
  const check=(ok,message)=>{if(!ok)throw Error(message);};
  const duration=mode==='pressure'?1200:2;
  const timeline=mode==='pressure'?4:Number(mode)*60;
  const rate=mode==='pressure'?8000:48000;
  const channels=mode==='pressure'?1:2;
  function wav(value){
   const n=rate*duration,bytes=n*channels*2,b=new Uint8Array(44+bytes),v=new DataView(b.buffer);
   const tag=(offset,s)=>{for(let i=0;i<s.length;i++)b[offset+i]=s.charCodeAt(i);};
   tag(0,'RIFF');v.setUint32(4,36+bytes,true);tag(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,channels,true);v.setUint32(24,rate,true);v.setUint32(28,rate*channels*2,true);v.setUint16(32,channels*2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,bytes,true);
   for(let i=0;i<n;i++)for(let c=0;c<channels;c++)v.setInt16(44+(i*channels+c)*2,c?-value:value,true);
   const parts=[];for(let i=0;i<b.length;i+=24576)parts.push(btoa(String.fromCharCode(...b.subarray(i,i+24576))));
   return 'data:audio/wav;base64,'+parts.join('');
  }
  const p=makeProject('Capacity acceptance',1920,1080,24);
  p.scenes[0].panels[0].duration=timeline*24;
  const values=mode==='pressure'?[4096,8192,12288]:[8192];
  p.audioAssets=values.map((value,i)=>({id:'a'+i,name:'fixture'+i+'.wav',source:wav(value),duration,sampleRate:rate,channels,peaks:[]}));
  const starts=mode==='pressure'?[0,1,2,3]:[0,timeline-1];
  const ids=mode==='pressure'?[0,1,2,0]:[0,0];
  p.audioTracks=[{id:'t',name:'Audio',gain:1,mute:false,solo:false,clips:starts.map((start,i)=>({id:'c'+i,assetId:'a'+ids[i],name:'clip',start:start*24,offset:24,duration:24,gain:1}))}];
  let calls=0;const decoded=[];
  const decoder={sampleRate:48000,async decodeAudioData(bytes){calls++;const b=await ctx.decodeAudioData(bytes);decoded.push({frames:b.length,channels:b.numberOfChannels,bytes:b.length*b.numberOfChannels*4});return b;}};
  const s=createIsolatedBrowserStereoSource(p,decoder);
  const observations=[];
  try{
   check(calls===0,'Unexpected eager decoding');
   check(s.totalFrames===timeline*48000,'Timeline frame mismatch');
   const offsets=mode==='pressure'?starts:[0,Math.floor(timeline/2),timeline-1];
   for(const second of offsets){
    const c=await s.readChunk(second*48000);
    const stats=s.stats();
    const expected=mode==='pressure'?values[ids[second]]/32768:second===Math.floor(timeline/2)?0:0.25;
    const left=c.samples[24000],right=c.samples[24001];
    check(c.frameCount===48000&&c.samples.length===96000,'Chunk shape mismatch');
    check(Math.abs(left-expected)<0.001&&Math.abs(right-(channels===2?-expected:expected))<0.001,'PCM mismatch at '+second);
    check(stats.peakAccountedBytes<=budget&&stats.reservedBytes===0,'Budget mismatch');
    observations.push({second,left,right,calls,...stats});
   }
   check(calls===(mode==='pressure'?4:1),'Unexpected native decode count');
   if(mode==='pressure')check(decoded.every(d=>d.bytes===230400000)&&observations[2].entries===2,'Pressure fixture did not exercise expected eviction');
  }finally{s.dispose();}
  const disposed=s.stats();
  check(disposed.closed&&disposed.retainedBytes===0&&disposed.reservedBytes===0,'Disposal incomplete');
  return {mode,timeline,totalFrames:s.totalFrames,decoded,observations,disposed};
 },mode);
 console.log('C2 native capacity '+mode+' PASS '+JSON.stringify(result));
}finally{try{await browser?.close();}finally{await server.close();}}
