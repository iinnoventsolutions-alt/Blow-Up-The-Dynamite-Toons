import {chromium} from 'playwright';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
const dir='test-results/s1-c3-capture';
await mkdir(dir,{recursive:true});
const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
try {
 for(const audio of [false,true]) for(const explicit of [false,true]){
  const name=`${audio?'audio':'video'}-${explicit?'explicit':'automatic'}`;
  const page=await browser.newPage();
  try {
   const result=await page.evaluate(async({audio,explicit})=>{
    const fps=24,total=72,canvas=document.createElement('canvas');
    canvas.width=1920;canvas.height=1080;document.body.append(canvas);
    const ctx=canvas.getContext('2d'),trace=[],chunks=[],events=[];
    const paint=i=>{const t=Math.max(0,Math.min(1,(i-18)/5));ctx.fillStyle=i>=48?'#00ff00':i>=24?'#0000ff':`rgb(${Math.round(255*(1-t))},0,${Math.round(255*t)})`;ctx.fillRect(0,0,1920,1080);ctx.fillStyle='#ffffff';ctx.fillRect(i*20,0,10,10);};
    paint(0);
    const video=canvas.captureStream(explicit?0:fps),track=video.getVideoTracks()[0];
    let ac,osc,stream,recorder,raf;
    try {
     if(audio){ac=new AudioContext();await ac.resume();const dest=ac.createMediaStreamDestination();osc=ac.createOscillator();const gain=ac.createGain();gain.gain.value=.1;osc.connect(gain).connect(dest);osc.start();stream=new MediaStream([track,...dest.stream.getAudioTracks()]);}else stream=video;
     const mimeType=audio?'video/webm;codecs=vp8,opus':'video/webm;codecs=vp8';
     recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:5000000,...(audio?{audioBitsPerSecond:192000}:{})});
     const start=performance.now(),anchor=ac?.currentTime;
     await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('capture timeout')),15000);
      recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);events.push({time:performance.now()-start,size:e.data.size});};
      recorder.onerror=e=>{clearTimeout(timeout);reject(e.error);};
      recorder.onstop=()=>{clearTimeout(timeout);resolve();};
      recorder.start(1000);
      let last=-1,finish;
      const tick=()=>{try{const elapsed=audio?ac.currentTime-anchor:(performance.now()-start)/1000;const i=Math.min(total-1,Math.floor(elapsed*fps));if(i!==last){paint(i);if(explicit)track.requestFrame();trace.push({index:i,elapsed,wall:performance.now()-start});last=i;}if(elapsed>=3){finish??=performance.now()+50;if(performance.now()>=finish){recorder.stop();return;}}raf=requestAnimationFrame(tick);}catch(e){clearTimeout(timeout);reject(e);}};
      raf=requestAnimationFrame(tick);
     });
     return {trace,events,bytes:Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()))};
    }finally{cancelAnimationFrame(raf);if(recorder&&recorder.state!=='inactive')recorder.stop();stream?.getTracks().forEach(t=>t.stop());video.getTracks().forEach(t=>t.stop());if(ac)await ac.close();}
   },{audio,explicit});
   const file=`${dir}/${name}.webm`;await writeFile(file,Buffer.from(result.bytes));delete result.bytes;
   const probe=spawnSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','packet=pts_time','-of','json',file],{encoding:'utf8'});
   const decode=spawnSync('ffmpeg',['-v','error','-i',file,'-map','0:v:0','-vf','scale=1:1','-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
   const colors=[];for(let i=0;i+2<decode.stdout.length;i+=3)colors.push([...decode.stdout.subarray(i,i+3)]);
   const audioDecode=audio?spawnSync('ffmpeg',['-v','error','-i',file,'-map','0:a:0','-f','null','-'],{encoding:'utf8'}):null;
   const report={name,...result,probeStatus:probe.status,probeErrors:probe.stderr,packets:JSON.parse(probe.stdout||'{}').packets,decodeStatus:decode.status,decodeErrors:decode.stderr.toString(),decoded:colors.length,dissolve:colors.some(([r,g,b])=>r>40&&b>40),green:colors.some(([r,g,b])=>g>150&&r<40&&b<40),audioStatus:audioDecode?.status,audioErrors:audioDecode?.stderr};
   await writeFile(`${dir}/${name}.json`,JSON.stringify(report,null,2));console.log('Capture isolation:',JSON.stringify(report));
  }finally{await page.close();}
 }
}finally{await browser.close();}
