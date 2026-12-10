import {chromium} from 'playwright';
import {spawn,spawnSync} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import {makeProject,makePanel,uid} from '../../src/model.ts';
const dir='test-results/s1-c3-full';
await mkdir(dir,{recursive:true});
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4318','--strictPort'],{stdio:'inherit'});
let browser;
try{
 let ready=false;for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:4318')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}if(!ready)throw Error('Vite unavailable');
 // Use Vite's own transformed module, including its resolved import URLs.
 const response=await fetch('http://127.0.0.1:4318/src/animatic-export.ts');
 if(!response.ok)throw Error('Vite module transformation failed: '+response.status);
 const transformed=await response.text();
 // Instrument the transformed JavaScript using whitespace-tolerant exact anchors.
 function replaceOnce(input,pattern,replacement){
  const matches=[...input.matchAll(new RegExp(pattern.source,pattern.flags.includes('g')?pattern.flags:pattern.flags+'g'))];
  if(matches.length!==1)throw Error('Diagnostic anchor mismatch: '+pattern.source+' count='+matches.length);
  return input.replace(pattern,replacement);
 }
 let js=replaceOnce(transformed,/const\s+anchor\s*=\s*ctx\.currentTime\s*\+\s*0?\.02/,'const wallStart=performance.now(), anchor=ctx.currentTime+.02');
 js=replaceOnce(js,/paintPlayback\(canvas,\s*project,\s*frame,\s*width,\s*pictures\);\s*videoTrack\?\.requestFrame\?\.\(\);\s*last\s*=\s*frame;/,'const before=performance.now();paintPlayback(canvas,project,frame,width,pictures);const painted=performance.now();videoTrack?.requestFrame?.();window.__captureTrace.push({frame,elapsed,wall:painted-wallStart,paintMs:painted-before,requestMs:performance.now()-painted});last=frame;');
 js=replaceOnce(js,/onProgress\(Math\.min\(1,\s*elapsed\s*\/\s*duration\)\);/,'const progressStart=performance.now();if(!window.__suppressProgress)onProgress(Math.min(1,elapsed/duration));window.__progressTrace.push({elapsed,wall:progressStart-wallStart,ms:performance.now()-progressStart});');
 console.log('Diagnostic transformation preflight: PASS (three unique anchors)');

 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
 const p=makeProject('Full application diagnostic');p.width=1920;p.height=1080;p.fps=24;p.scenes[0].panels.push(makePanel('Panel 2'),makePanel('Panel 3'));p.scenes[0].panels.forEach((panel,i)=>{panel.duration=24;panel.layers[0].strokes=[{id:uid(),tool:'shape',shape:'rectangle',fill:['#ff0000','#0000ff','#00ff00'][i],color:'#000000',size:1,points:[[0,0,1],[1920,1080,1]]}];});p.transitions.push({id:uid(),fromId:p.scenes[0].panels[0].id,toId:p.scenes[0].panels[1].id,type:'dissolve',duration:6,direction:'right'});
 function wav(f){const n=32000,b=Buffer.alloc(44+n*2);b.write('RIFF');b.writeUInt32LE(36+n*2,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);for(let i=0;i<n;i++)b.writeInt16LE(Math.round(Math.sin(i/16000*2*Math.PI*f)*8000),44+i*2);return b;}
 for(const suppress of [false,true]){
  const name=suppress?'progress-suppressed':'progress-normal',page=await browser.newPage({viewport:{width:1500,height:1000},acceptDownloads:true});
  try{
   await page.addInitScript(s=>{window.__suppressProgress=s;window.__captureTrace=[];window.__progressTrace=[];window.__recorderEvents=[];const start=MediaRecorder.prototype.start;MediaRecorder.prototype.start=function(...args){const t=performance.now();this.addEventListener('dataavailable',e=>window.__recorderEvents.push({time:performance.now()-t,size:e.data.size}));return start.apply(this,args);};},suppress);
   let intercepted=0;await page.route(/\/src\/animatic-export\.ts(?:\?.*)?$/,route=>{intercepted++;return route.fulfill({contentType:'application/javascript',body:js});});
   await page.goto('http://127.0.0.1:4318');await page.locator('input[type=file]').first().setInputFiles({name:'diagnostic.issb',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(p))});await page.getByRole('button',{name:'Timeline',exact:true}).click();await page.locator('input[accept*=".wav"]').setInputFiles([{name:'Voice.wav',mimeType:'audio/wav',buffer:wav(440)},{name:'Music.wav',mimeType:'audio/wav',buffer:wav(660)}]);await page.waitForFunction(()=>document.querySelectorAll('.audio-clip').length===2);
   const pending=page.waitForEvent('download',{timeout:30000});await page.getByRole('button',{name:'Export animatic',exact:true}).click();await page.locator('dialog').filter({has:page.getByRole('heading',{name:'Export animatic',exact:true})}).getByRole('button',{name:'Export WebM',exact:true}).click();const file=dir+'/'+name+'.webm';await (await pending).saveAs(file);
   const trace=await page.evaluate(()=>({frames:window.__captureTrace,progress:window.__progressTrace,events:window.__recorderEvents}));if(!intercepted||!trace.frames.length)throw Error('Instrumentation not executed');
   const probe=spawnSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','packet=pts_time','-of','json',file],{encoding:'utf8'});const decode=spawnSync('ffmpeg',['-v','error','-i',file,'-map','0:v:0','-vf','scale=1:1','-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);const colors=[];for(let i=0;i+2<decode.stdout.length;i+=3)colors.push([...decode.stdout.subarray(i,i+3)]);
   const report={name,intercepted,...trace,packets:JSON.parse(probe.stdout||'{}').packets,probeStatus:probe.status,decodeStatus:decode.status,decodeErrors:decode.stderr.toString(),decoded:colors.length,colors,dissolve:colors.some(([r,g,b])=>r>40&&b>40),green:colors.some(([r,g,b])=>g>150&&r<40&&b<40)};await writeFile(dir+'/'+name+'.json',JSON.stringify(report,null,2));console.log('Full application isolation:',JSON.stringify(report));
  }finally{await page.close();}
 }
}finally{try{await browser?.close();}finally{server.kill();}}
