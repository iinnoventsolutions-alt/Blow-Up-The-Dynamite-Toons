import {chromium} from 'playwright';
import {spawn,spawnSync} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
const dir='test-results/s1-c3-render';
await mkdir(dir,{recursive:true});
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4318','--strictPort'],{stdio:'inherit'});
let browser;
try {
 let ready=false;
 for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:4318')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
 if(!ready)throw new Error('Vite diagnostic server unavailable');
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
 for(const explicit of [false,true]){
  const name=explicit?'explicit-only':'current-hybrid';
  const page=await browser.newPage({viewport:{width:1500,height:1000}});
  try{
   await page.goto('http://127.0.0.1:4318');
   const result=await page.evaluate(async explicit=>{
    const {makeProject,makePanel,uid}=await import('/src/model.ts');
    const {paintPlayback}=await import('/src/playback-render.ts');
    const p=makeProject('Capture renderer diagnostic');p.width=1920;p.height=1080;p.fps=24;
    p.scenes[0].panels.push(makePanel('Panel 2'),makePanel('Panel 3'));
    p.scenes[0].panels.forEach((panel,i)=>{panel.duration=24;panel.layers[0].strokes=[{id:uid(),tool:'shape',shape:'rectangle',fill:['#ff0000','#0000ff','#00ff00'][i],color:'#000000',size:1,points:[[0,0,1],[1920,1080,1]]}];});
    p.transitions.push({id:uid(),fromId:p.scenes[0].panels[0].id,toId:p.scenes[0].panels[1].id,type:'dissolve',duration:6,direction:'right'});
    const canvas=document.createElement('canvas'),pictures=[],trace=[],events=[],chunks=[];
    paintPlayback(canvas,p,0,1920,pictures);
    const ac=new AudioContext();let stream,recorder,raf,video;
    try{
     await ac.resume();
     video=canvas.captureStream(explicit?0:24);const track=video.getVideoTracks()[0],dest=ac.createMediaStreamDestination();
     const silent=ac.createConstantSource();silent.offset.value=0;silent.connect(dest);silent.start();
     const osc=ac.createOscillator(),gain=ac.createGain();gain.gain.value=.1;osc.connect(gain).connect(dest);
     stream=new MediaStream([track,...dest.stream.getAudioTracks()]);
     recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8,opus',videoBitsPerSecond:5000000,audioBitsPerSecond:192000});
     const start=performance.now();
     await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('recording timeout')),15000);
      recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);events.push({time:performance.now()-start,size:e.data.size});};
      recorder.onerror=e=>{clearTimeout(timeout);reject(e.error);};recorder.onstop=()=>{clearTimeout(timeout);resolve();};
      recorder.start(1000);track.requestFrame();const anchor=ac.currentTime+.02;osc.start(anchor);osc.stop(anchor+3);
      let last=-1,finish;
      const tick=()=>{try{const elapsed=Math.max(0,ac.currentTime-anchor),index=Math.min(71,Math.floor(elapsed*24));if(index!==last){const before=performance.now();paintPlayback(canvas,p,index,1920,pictures);const after=performance.now();track.requestFrame();trace.push({index,elapsed,wall:after-start,paintMs:after-before});last=index;}if(elapsed>=3){if(finish===undefined){track.requestFrame();finish=performance.now()+50;}else if(performance.now()>=finish){recorder.stop();return;}}raf=requestAnimationFrame(tick);}catch(e){clearTimeout(timeout);reject(e);}};
      raf=requestAnimationFrame(tick);
     });
     return {trace,events,bytes:Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()))};
    }finally{cancelAnimationFrame(raf);if(recorder&&recorder.state!=='inactive')recorder.stop();stream?.getTracks().forEach(t=>t.stop());video?.getTracks().forEach(t=>t.stop());await ac.close();}
   },explicit);
   const file=dir+'/'+name+'.webm';await writeFile(file,Buffer.from(result.bytes));delete result.bytes;
   const probe=spawnSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','packet=pts_time','-of','json',file],{encoding:'utf8'});
   const decode=spawnSync('ffmpeg',['-v','error','-i',file,'-map','0:v:0','-vf','scale=1:1','-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
   const colors=[];for(let i=0;i+2<decode.stdout.length;i+=3)colors.push([...decode.stdout.subarray(i,i+3)]);
   const report={name,...result,probeStatus:probe.status,probeErrors:probe.stderr,packets:JSON.parse(probe.stdout||'{}').packets,decodeStatus:decode.status,decodeErrors:decode.stderr.toString(),decoded:colors.length,colors,dissolve:colors.some(([r,g,b])=>r>40&&b>40),green:colors.some(([r,g,b])=>g>150&&r<40&&b<40)};
   await writeFile(dir+'/'+name+'.json',JSON.stringify(report,null,2));console.log('Renderer isolation:',JSON.stringify(report));
  }finally{await page.close();}
 }
}finally{try{await browser?.close();}finally{server.kill();}}
