// Standalone macOS diagnostic; not a production memory limit or CI gate.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {createServer} from 'vite';
assert.equal(process.platform,'darwin');
assert.equal(process.arch,'arm64');
const samples=[];
let phase='startup', timer, browser, server, samplingError;
const root=process.pid;
function sample(){
 const rows=execFileSync('/bin/ps',['-axo','pid=,ppid=,rss='],{encoding:'utf8'}).trim().split('\n').map(l=>l.trim().split(/\s+/).map(Number));
 const ids=new Set([root]);
 let changed=true;
 while(changed){changed=false;for(const [pid,ppid] of rows)if(ids.has(ppid)&&!ids.has(pid)){ids.add(pid);changed=true;}}
 const children=rows.filter(([pid])=>pid!==root&&ids.has(pid));
 samples.push({phase,ms:Date.now(),rootKiB:rows.find(r=>r[0]===root)?.[2]??0,descendantKiB:children.reduce((n,r)=>n+r[2],0),pids:children.map(r=>r[0])});
}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function mark(name){phase=name;sample();await wait(250);sample();}
try{
 server=await createServer({server:{host:'127.0.0.1',port:0},appType:'custom',plugins:[{name:'memory-diagnostic',configureServer(s){s.middlewares.use('/memory-diagnostic',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Memory diagnostic</title>');});}}]});
 await server.listen();
 await mark('before-browser');
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
 const page=await browser.newPage();
 await page.exposeFunction('memoryPhase',mark);
 await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/memory-diagnostic');
 await mark('browser-baseline');
 timer=setInterval(()=>{try{sample();}catch(e){samplingError=e;}},100);
 const result=await page.evaluate(async()=>{
  const {createIsolatedBrowserStereoSource}=await import('/src/isolated-browser-stereo-decoder.ts');
  const {makeProject}=await import('/src/model.ts');
  const budget=512*1024**2;
  const ctx=new OfflineAudioContext(2,48000,48000);
  const check=(ok,message)=>{if(!ok)throw Error(message);};
  const duration=1200;
  const timeline=4;
  const rate=8000;
  const channels=1;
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
  const values=[4096,8192,12288];
  p.audioAssets=values.map((value,i)=>({id:'a'+i,name:'fixture'+i+'.wav',source:wav(value),duration,sampleRate:rate,channels,peaks:[]}));
  const starts=[0,1,2,3];
  const ids=[0,1,2,0];
  p.audioTracks=[{id:'t',name:'Audio',gain:1,mute:false,solo:false,clips:starts.map((start,i)=>({id:'c'+i,assetId:'a'+ids[i],name:'clip',start:start*24,offset:24,duration:24,gain:1}))}];

  await window.memoryPhase('fixtures-ready');
  const results=[];
  for(let round=0;round<4;round++){
   const cancel=round===2;
   const controller=new AbortController();
   let calls=0;
   const decoder={sampleRate:48000,async decodeAudioData(bytes){
    calls++;
    await window.memoryPhase('round-'+round+'-decode-'+calls);
    const b=await ctx.decodeAudioData(bytes);
    if(cancel&&calls===2)controller.abort();
    check(b.length===57600000&&b.numberOfChannels===1,'Native decode shape');
    return b;
   }};
   const s=createIsolatedBrowserStereoSource(p,decoder,{signal:controller.signal});
   let aborted=false;
   try{
    check(calls===0,'Eager decode');
    for(let i=0;i<4;i++){
     const c=await s.readChunk(i*48000);
     const expected=values[ids[i]]/32768;
     check(Math.abs(c.samples[24000]-expected)<0.001&&Math.abs(c.samples[24001]-expected)<0.001,'PCM mismatch');
     check(s.stats().peakAccountedBytes<=budget,'Budget exceeded');
     await window.memoryPhase('round-'+round+'-chunk-'+i);
    }
   }catch(e){if(!cancel||e.name!=='AbortError')throw e;aborted=true;}
   finally{s.dispose();}
   const stats=s.stats();
   check(stats.closed&&stats.retainedBytes===0&&stats.reservedBytes===0,'Disposal accounting');
   check(cancel?aborted&&calls===2:!aborted&&calls===4,'Unexpected lifecycle');
   results.push({round,cancel,aborted,calls,stats});
   await window.memoryPhase('round-'+round+'-disposed');
  }
  return results;
 });
 console.log('C2.3 lifecycle PASS '+JSON.stringify(result));
 await mark('before-browser-close');
 await browser.close();browser=undefined;
 await mark('browser-closed');
 await wait(1000);
 await mark('browser-closed-settled');
 if(samplingError)throw samplingError;
 const summary={};
 for(const s of samples){const v=summary[s.phase]??={count:0,peakDescendantKiB:0,lastDescendantKiB:0,peakRootKiB:0,lastPids:[]};v.count++;v.peakDescendantKiB=Math.max(v.peakDescendantKiB,s.descendantKiB);v.lastDescendantKiB=s.descendantKiB;v.peakRootKiB=Math.max(v.peakRootKiB,s.rootKiB);v.lastPids=s.pids;}
 console.log('C2.3 memory observations '+JSON.stringify(summary));
 console.log('C2.3 sampling PASS (summed RSS, includes non-browser descendants and shared pages; sampled peaks are lower bounds)');
}finally{clearInterval(timer);try{await browser?.close();}finally{await server?.close();}}
