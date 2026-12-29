import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {spawn,execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {makeProject,makePanel,uid} from '../src/model.ts';
const server=spawn(process.execPath,['desktop/preview.cjs'],{stdio:'ignore'});for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:4317')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});const page=await browser.newPage({viewport:{width:1500,height:1000},acceptDownloads:true});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());const wait=()=>page.waitForTimeout(220);
await page.addInitScript(()=>{window.audioStarts=[];window.audioStops=0;const make=AudioContext.prototype.createBufferSource;AudioContext.prototype.createBufferSource=function(){const source=make.call(this),connect=source.connect.bind(source);let gain;source.connect=(node,...args)=>{gain=node.gain;return connect(node,...args);};const start=source.start.bind(source),stop=source.stop.bind(source);source.start=(...args)=>{window.audioStarts.push({args,anchor:this.currentTime,length:source.buffer?.length,get gain(){return gain?.value;}});return start(...args);};source.stop=(...args)=>{window.audioStops++;return stop(...args);};return source;};});
// Test-only observation of native recorder chunks and canvas capture requests.
await page.addInitScript(()=>{
 window.recordingDiagnostics=[];
 const start=MediaRecorder.prototype.start;
 MediaRecorder.prototype.start=function(...args){
  const entry={chunks:[],events:[],captures:[],started:performance.now()};
  window.recordingDiagnostics.push(entry);
  this.addEventListener('dataavailable',e=>{if(e.data.size)entry.chunks.push(e.data);entry.events.push({type:'data',time:performance.now()-entry.started,size:e.data.size});});
  this.addEventListener('stop',()=>entry.events.push({type:'stop',time:performance.now()-entry.started}));
  this.addEventListener('error',()=>entry.events.push({type:'error',time:performance.now()-entry.started}));
  for(const track of this.stream.getVideoTracks()){
   if(typeof track.requestFrame==='function'){
    const request=track.requestFrame.bind(track);
    track.requestFrame=function(...a){entry.captures.push(performance.now()-entry.started);return request(...a);};
   }
  }
  return start.apply(this,args);
 };
});
const load=async p=>{await page.locator('input[type=file]').first().setInputFiles({name:'audio.issb',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(p))});await wait();};
const save=async()=>{const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Save project',exact:true}).click();const value=JSON.parse(await readFile(await (await pending).path(),'utf8'));await page.getByRole('button',{name:'Save project',exact:true}).waitFor();return value;};
function wav(frequency,duration=2){const rate=16000,n=rate*duration,b=Buffer.alloc(44+n*2);b.write('RIFF');b.writeUInt32LE(36+n*2,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);for(let i=0;i<n;i++)b.writeInt16LE(Math.round(Math.sin(i/rate*2*Math.PI*frequency)*8000),44+i*2);return b;}
try{
 await mkdir('test-results',{recursive:true});await page.goto('http://127.0.0.1:4317');const p=makeProject('Audio animatic');p.scenes[0].panels.push(makePanel('Panel 2'),makePanel('Panel 3'));p.scenes[0].panels.forEach((panel,i)=>{panel.duration=24;panel.layers[0].strokes=[{id:uid(),tool:'shape',shape:'rectangle',fill:['#ff0000','#0000ff','#00ff00'][i],color:'#000000',size:1,points:[[0,0,1],[1920,1080,1]]}];});p.transitions.push({id:uid(),fromId:p.scenes[0].panels[0].id,toId:p.scenes[0].panels[1].id,type:'dissolve',duration:6,direction:'right'});await load(p);await page.getByRole('button',{name:'Timeline',exact:true}).click();await page.locator('input[accept*=".wav"]').setInputFiles([{name:'Voice.wav',mimeType:'audio/wav',buffer:wav(440)},{name:'Music.wav',mimeType:'audio/wav',buffer:wav(660)}]);await page.waitForFunction(()=>document.querySelectorAll('.audio-clip').length===2);let saved=await save();assert.equal(saved.schemaVersion,4);assert.equal(saved.audioTracks.length,2);assert(saved.audioAssets.every(a=>a.source.startsWith('data:audio/wav;base64,')&&a.peaks.some(v=>v>.1)));assert.equal(await page.locator('.audio-clip svg').count(),2);
 const rows=await page.locator('.audio-track-lane').all(),labels=await page.locator('.audio-track-label').all();for(let i=0;i<2;i++){const r=await rows[i].boundingBox(),l=await labels[i].boundingBox();assert(Math.abs(r.y-l.y)<1);assert.equal(l.height,72);}
 await page.getByRole('button',{name:'Mute Voice',exact:true}).click();assert.equal((await save()).audioTracks[0].mute,true);await page.getByRole('button',{name:'Mute Voice',exact:true}).click();await page.getByRole('button',{name:'Solo Music',exact:true}).click();await page.getByLabel('Timeline playback controls',{exact:true}).getByRole('button',{name:'Play',exact:true}).click();await page.waitForTimeout(250);assert.equal(await page.evaluate(()=>window.audioStarts.filter(s=>s.gain>.05).length),1,'Solo makes one source audible');await page.getByLabel('Timeline playback controls',{exact:true}).getByRole('button',{name:'Pause',exact:true}).click();const stops=await page.evaluate(()=>window.audioStops);assert(stops>=1);await page.getByRole('button',{name:'Solo Music',exact:true}).click();const volume=page.getByLabel('Volume Music',{exact:true});await volume.focus();await volume.press('Home');assert.equal((await save()).audioTracks[1].gain,0);await volume.evaluate(n=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,'100');n.dispatchEvent(new Event('input',{bubbles:true}));});
 await page.locator('.audio-clip').first().click();const start=page.getByLabel('Audio start',{exact:true});await start.fill('.5');await start.press('Enter');assert.equal((await save()).audioTracks[0].clips[0].start,12);await page.getByLabel('Duration in seconds',{exact:true}).fill('1');await page.getByLabel('Duration in seconds',{exact:true}).press('Enter');await page.getByLabel('Source in',{exact:true}).fill('.25');await page.getByLabel('Source in',{exact:true}).press('Enter');saved=await save();assert.equal(saved.audioTracks[0].clips[0].duration,24);assert.equal(saved.audioTracks[0].clips[0].offset,6);
 const clip=page.locator('.audio-clip').first(),r=await clip.boundingBox();await page.mouse.move(r.x+r.width/2,r.y+20);await page.mouse.down();await page.mouse.move(r.x+r.width/2+24,r.y+20,{steps:10});await page.mouse.up();await wait();assert.equal((await save()).audioTracks[0].clips[0].start,24,'Clip drag snaps to frame time');await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();assert.equal((await save()).audioTracks[0].clips[0].start,12);
 const edge=page.locator('.audio-clip').first().locator('[data-edge=right]'),e=await edge.boundingBox();await page.mouse.move(e.x+e.width/2,e.y+e.height/2);await page.mouse.down();await page.mouse.move(e.x+e.width/2-12,e.y+e.height/2,{steps:6});await page.mouse.up();await wait();assert.equal((await save()).audioTracks[0].clips[0].duration,18,'Right edge trims');await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();
 const left=page.locator('.audio-clip').first().locator('[data-edge=left]'),lb=await left.boundingBox();await page.mouse.move(lb.x+lb.width/2,lb.y+25);await page.mouse.down();await page.mouse.move(lb.x+lb.width/2+12,lb.y+25,{steps:8});await page.mouse.up();await wait();assert.equal((await save()).audioTracks[0].clips[0].offset,12);await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();
 await page.locator('.audio-clip').first().click();await page.getByRole('button',{name:'Duplicate clip',exact:true}).click();assert.equal((await save()).audioTracks[0].clips.length,2);await page.getByRole('button',{name:'Delete clip',exact:true}).click();assert.equal((await save()).audioTracks[0].clips.length,1);await page.getByRole('button',{name:'+ Audio track',exact:true}).click();await page.getByLabel('Audio track name',{exact:true}).fill('Effects');const cross=await page.locator('.audio-clip').first().boundingBox(),targetRow=await page.locator('.audio-track-lane').nth(2).boundingBox();await page.mouse.move(cross.x+cross.width/2,cross.y+20);await page.mouse.down();await page.mouse.move(cross.x+cross.width/2,targetRow.y+30,{steps:10});await page.mouse.up();await wait();assert.equal((await save()).audioTracks[2].clips.length,1,'Pointer drag moves between tracks');await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();await page.locator('.audio-clip').first().click();saved=await save();await page.getByLabel('Audio clip track',{exact:true}).selectOption(saved.audioTracks[2].id);saved=await save();assert.equal(saved.audioTracks[0].clips.length,0);assert.equal(saved.audioTracks[2].clips.length,1);
 // Playback seek schedules from the correct trimmed source position, across views.
 await page.getByRole('button',{name:'Go to clip start',exact:true}).click();await page.evaluate(()=>window.audioStarts=[]);await page.getByLabel('Timeline playback controls',{exact:true}).getByRole('button',{name:'Play',exact:true}).click();await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.audioStarts.length),2);const calls=await page.evaluate(()=>window.audioStarts);assert(calls.some(c=>Math.abs(c.args[1]-.25)<.001));await page.getByRole('button',{name:'Mute Music',exact:true}).click();await page.waitForTimeout(100);assert(await page.getByLabel('Timeline playback controls',{exact:true}).getByRole('button',{name:'Pause',exact:true}).isVisible(),'Mix controls keep playback running');assert.equal(await page.evaluate(()=>window.audioStarts.length),2,'Mixer updates do not restart sources');assert.equal(await page.evaluate(()=>window.audioStarts.filter(s=>s.gain>.05).length),1);await page.getByRole('button',{name:'Mute Music',exact:true}).click();await page.getByLabel('Timeline playback controls',{exact:true}).getByTitle('Stop playback',{exact:true}).click();assert.equal(await page.getByRole('slider',{name:'Timeline playhead',exact:true}).getAttribute('aria-valuenow'),'0');await page.screenshot({path:'test-results/audio-timeline.png'});
 saved=await save();await load(saved);assert.deepEqual((await save()).audioAssets,saved.audioAssets);await page.evaluate(()=>window.audioStarts=[]);await page.getByLabel('Drawing playback controls',{exact:true}).getByRole('button',{name:'Play',exact:true}).click();await page.waitForTimeout(200);assert.equal(await page.evaluate(()=>window.audioStarts.length),2);await page.getByLabel('Drawing playback controls',{exact:true}).getByTitle('Stop playback',{exact:true}).click();await page.getByRole('button',{name:'Pitch',exact:true}).click();await page.evaluate(()=>window.audioStarts=[]);await page.locator('.pitch-controls').getByRole('button',{name:'Play',exact:true}).click();await page.waitForTimeout(250);assert.equal(await page.evaluate(()=>window.audioStarts.length),2);await page.locator('.pitch-controls').getByRole('button',{name:'Pause',exact:true}).click();
 await page.getByRole('button',{name:'Timeline',exact:true}).click();const download=page.waitForEvent('download',{timeout:30000});await page.getByRole('button',{name:'Export animatic',exact:true}).click();await page.locator('dialog').filter({has:page.getByRole('heading',{name:'Export animatic',exact:true})}).getByRole('button',{name:'Export WebM',exact:true}).click();const video=await download.catch(async error=>{console.error('P4-B audio export diagnostic:',JSON.stringify(await page.evaluate(()=>({toast:document.querySelector('.toast')?.textContent||'',dialogs:[...document.querySelectorAll('dialog')].map(d=>({open:d.open,text:d.textContent?.slice(0,350)})),progress:[...document.querySelectorAll('progress')].map(p=>({value:p.value,max:p.max}))}))));throw error;});await video.saveAs('test-results/audio-animatic.webm');
 const rawRecording=await page.evaluate(async()=>{
  const entry=window.recordingDiagnostics.at(-1);
  if(!entry||!entry.chunks.length)throw new Error('Missing raw recorder diagnostic');
  const blob=new Blob(entry.chunks,{type:'video/webm'});
  return {bytes:Array.from(new Uint8Array(await blob.arrayBuffer())),events:entry.events,captures:entry.captures};
 });
 await writeFile('test-results/audio-animatic-unpatched.webm',Buffer.from(rawRecording.bytes));
 console.log('Native recorder diagnostic: '+JSON.stringify({bytes:rawRecording.bytes.length,events:rawRecording.events,captures:rawRecording.captures}));
 for(const file of ['test-results/audio-animatic-unpatched.webm','test-results/audio-animatic.webm']){
  try{
   const frames=execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','frame=best_effort_timestamp_time,pict_type','-of','csv=p=0',file],{encoding:'utf8'});
   const rgb=execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:v:0','-vf','scale=1:1','-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
   const samples=[];for(let i=0;i+2<rgb.length;i+=3)samples.push({r:rgb[i],g:rgb[i+1],b:rgb[i+2]});
   console.log('Recording integrity comparison: '+JSON.stringify({file,frames:frames.trim().split(/\r?\n/).filter(Boolean),decoded:samples.length,dissolve:samples.some(({r,b})=>r>40&&b>40),green:samples.some(({r,g,b})=>g>150&&r<40&&b<40)}));
  }catch(error){console.error('Recording integrity diagnostic failed: '+file+' '+error.message);}
 }
 const probe=JSON.parse(execFileSync('ffprobe',['-v','quiet','-show_streams','-show_format','-of','json','test-results/audio-animatic.webm'],{encoding:'utf8'}));assert(probe.streams.some(s=>s.codec_type==='video'&&s.width===1920&&s.height===1080));assert(probe.streams.some(s=>s.codec_type==='audio'));assert(Math.abs(Number(probe.format.duration)-3)<.05,'WebM includes finite storyboard duration');const dissolveSamples=[];
  // Decode every recorded frame without synthesizing or dropping frames.
  const colors=execFileSync('ffmpeg',['-v','error','-i','test-results/audio-animatic.webm','-map','0:v:0','-vf','scale=1:1','-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
  assert(colors.length>0&&colors.length%3===0,'Decoded video contains complete RGB samples');
  for(let i=0;i<colors.length;i+=3){
   dissolveSamples.push({frame:i/3,r:colors[i],g:colors[i+1],b:colors[i+2]});
  }
  const frameMetadata=execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','frame=best_effort_timestamp_time,pict_type','-of','csv=p=0','test-results/audio-animatic.webm'],{encoding:'utf8'});
  console.log('Animatic frame count diagnostic: '+JSON.stringify({expected:72,decoded:dissolveSamples.length,probed:frameMetadata.trim().split(/\r?\n/).filter(Boolean).length}));
  console.log('Animatic encoded frame timestamps/types: '+frameMetadata.slice(0,10000));
  // Container duration can be patched independently of actual recorded video coverage.
  const timestamps=frameMetadata.trim().split(/\r?\n/).filter(Boolean).map(line=>Number(line.split(',')[0]));
  assert(timestamps.length>0&&timestamps.every(Number.isFinite),'Video frame timestamps are finite');
  const lastVideoTimestamp=Math.max(...timestamps);
  console.log('Animatic timeline coverage: '+JSON.stringify({expectedSeconds:3,lastVideoTimestamp,toleranceSeconds:.125}));
  assert(lastVideoTimestamp>=3-.125,'Recorded video reaches the final three project-frame intervals: '+lastVideoTimestamp);

  console.log('Animatic dissolve diagnostic samples: '+JSON.stringify(dissolveSamples));
  if(!dissolveSamples.some(({r,b})=>r>40&&b>40)){
   const frames=execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','frame=best_effort_timestamp_time,pict_type','-of','csv=p=0','test-results/audio-animatic.webm'],{encoding:'utf8'});
   console.error('Animatic export missing dissolve frame; encoded video frame timestamps/types: '+frames.slice(0,10000));
   console.error('Animatic export video stream metadata: '+JSON.stringify(probe.streams.filter(s=>s.codec_type==='video')));
  }
  assert(dissolveSamples.some(({r,b})=>r>40&&b>40),'Export renders the panel dissolve: '+JSON.stringify(dissolveSamples));
  assert(dissolveSamples.some(({r,g,b})=>g>150&&r<40&&b<40),'Export preserves the final green panel');execFileSync('ffmpeg',['-y','-v','error','-i','test-results/audio-animatic.webm','-vn','-ac','1','-ar','16000','-f','f32le','test-results/audio-export.raw']);const raw=await readFile('test-results/audio-export.raw');let sum=0;for(let i=0;i<raw.length;i+=4)sum+=raw.readFloatLE(i)**2;assert(Math.sqrt(sum/(raw.length/4))>.08,'Export contains audible mix');const amplitude=(frequency,a,b)=>{let re=0,im=0,n=0;for(let i=Math.floor(a*16000);i<Math.floor(b*16000);i++){const x=raw.readFloatLE(i*4);re+=x*Math.cos(2*Math.PI*frequency*n/16000);im+=x*Math.sin(2*Math.PI*frequency*n/16000);n++;}return 2*Math.hypot(re,im)/n;};assert(amplitude(440,.7,.9)>.1&&amplitude(660,.7,.9)>.1,'Both tracks appear in exported mix');assert(amplitude(440,1.7,1.9)<.03&&amplitude(660,1.7,1.9)>.1,'Trimmed voice ends while music continues');
 await page.getByRole('button',{name:'Export animatic',exact:true}).click();await page.locator('dialog').filter({has:page.getByRole('heading',{name:'Export animatic',exact:true})}).getByRole('button',{name:'Export WebM',exact:true}).click();await page.getByRole('button',{name:'Cancel export',exact:true}).click();await wait();assert.equal(await page.getByRole('dialog',{name:'Exporting animatic'}).count(),0);await page.setViewportSize({width:1100,height:740});await wait();await page.screenshot({path:'test-results/audio-compact.png'});await page.getByRole('button',{name:'New-track imports',exact:true}).click();execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','sine=frequency=330:duration=1','-c:a','libmp3lame','test-results/audio-import.mp3']);await page.locator('input[accept*=".wav"]').setInputFiles('test-results/audio-import.mp3');await page.waitForFunction(()=>document.querySelectorAll('.audio-track-lane').length===4);assert((await save()).audioAssets.some(a=>a.source.startsWith('data:audio/mpeg;base64,')));await page.getByRole('button',{name:'Delete track',exact:true}).click();await page.getByRole('button',{name:'Discard / Delete',exact:true}).click();assert.equal((await save()).audioTracks.length,3);const beforeBadImport=await save();
 // Observe the real native decoder rejection without replacing its behavior.
 await page.evaluate(()=>{
  window.badAudioDecode=null;
  const proto=BaseAudioContext.prototype;
  const decode=proto.decodeAudioData;
  proto.decodeAudioData=function(bytes,...args){
   const malformed=bytes.byteLength===9&&
    new TextDecoder().decode(bytes)==='not audio';
   const result=decode.call(this,bytes,...args);
   if(malformed)result.then(
    ()=>{window.badAudioDecode={rejected:false};},
    error=>{window.badAudioDecode={rejected:true,name:error.name,message:error.message};}
   );
   return result;
  };
 });
 const priorToast=page.locator('.toast[role="status"]');
 if(await priorToast.isVisible()){
  await priorToast.getByTitle('Dismiss message').click();
 }
 await page.locator('input[accept*=".wav"]').setInputFiles({name:'bad.wav',mimeType:'audio/wav',buffer:Buffer.from('not audio')});
 await page.waitForFunction(()=>window.badAudioDecode!==null);
 const rejection=await page.evaluate(()=>window.badAudioDecode);
 assert.equal(rejection.rejected,true,'Malformed WAV must be rejected by the native decoder');
 assert.equal(typeof rejection.message,'string');
 assert(rejection.message.trim().length>0,'Decoder supplies an error message');
 await page.locator('.toast[role="status"]').filter({hasText:rejection.message}).waitFor({state:'visible'});
 console.log('PASS malformed WAV rejection: '+JSON.stringify(rejection));
 const afterBadImport=await save();
 assert.deepEqual(afterBadImport.audioAssets,beforeBadImport.audioAssets,'Failed import preserves audio assets');
 assert.deepEqual(afterBadImport.audioTracks,beforeBadImport.audioTracks,'Failed import preserves tracks and clips');
 console.log('PASS failed audio import preserves project audio state');
 await page.getByRole('button',{name:'New-track imports',exact:true}).click();await page.locator('input[accept*=".wav"]').setInputFiles({name:'Long.wav',mimeType:'audio/wav',buffer:wav(220,180)});await page.waitForFunction(()=>document.querySelectorAll('.audio-track-lane').length===4);const large=await save();assert(large.audioAssets.at(-1).source.length>5*1024*1024);await page.getByRole('button',{name:'Panel properties',exact:true}).click();await page.getByLabel('Scene name',{exact:true}).fill('Recovered audio');await page.getByTitle('Preferences',{exact:true}).click();await page.getByLabel('Recovery snapshot delay · seconds after editing stops',{exact:true}).fill('5');await page.getByLabel('Recovery snapshot delay · seconds after editing stops',{exact:true}).press('Enter');await page.getByRole('button',{name:'Done',exact:true}).click();await page.waitForTimeout(5300);await page.reload();await page.getByRole('button',{name:'Restore recovery',exact:true}).click();await wait();const recovered=await save();assert.equal(recovered.scenes[0].name,'Recovered audio');assert(recovered.audioAssets.at(-1).source.length>5*1024*1024,'Large audio recovery bypasses localStorage quota');await page.getByRole('button',{name:'Timeline',exact:true}).click();await page.getByRole('button',{name:'New-track imports',exact:true}).click();await page.locator('input[accept*=".wav"]').setInputFiles({name:'Click.wav',mimeType:'audio/wav',buffer:wav(880,.05)});await page.waitForFunction(()=>document.querySelectorAll('.audio-track-lane').length===5);assert.equal((await save()).audioTracks.at(-1).clips[0].duration,1,'Short effects are accepted at the project frame rate');assert.deepEqual(errors,[]);console.log('PASS audio: import/waveforms, embedded round trip, mute/solo scheduling, properties, drag/trim, duplicate/delete, cross-track move, seek offsets, three-workspace sound, WebM video/audio and cancellation.');
}catch(e){console.error(errors);await page.screenshot({path:'test-results/audio-failure.png'});throw e;}finally{await browser.close();server.kill();}
