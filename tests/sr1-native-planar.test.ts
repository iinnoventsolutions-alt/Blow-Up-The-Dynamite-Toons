import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {setImmediate as nextTurn} from 'node:timers/promises';
const require=createRequire(import.meta.url);
const {rgbaToYuv420p}=require('../desktop/native-yuv420p.cjs');
const {nativeFrameInputForRuntime,selectExtendedExportEncoder}=require('../desktop/isolated-export-encoder-router.cjs');
const {buildEncodingArgs}=require('../desktop/isolated-export-encoding-profile.cjs');
const {createExtendedFfmpegSink}=require('../desktop/extended-ffmpeg-sink.cjs');
const {planExtendedExport}=require('../desktop/extended-export-capacity.cjs');
const {validateExportRequest}=require('../desktop/isolated-export-ipc-contract.cjs');
const {fixture:containerFixture}=require('./fixtures/extended-container-fixture.cjs');
const noop=()=>{};
const rgba=(w:number,h:number,colors:number[][])=>Buffer.from(Array.from({length:w*h},(_,i)=>colors[i%colors.length]).flat());
const pixel=(r:number,g:number,b:number,a=255)=>[r,g,b,a];

test('R4 R3 authenticated 96-frame RGBA and planar fixture hashes',async()=>{
 const colors=[[220,20,20],[20,220,20],[20,20,220],[230,210,20]];
 const expected=[[85,98,216],[134,70,54],[53,216,114],[183,42,150]];
 const n=320*180,inputHash=createHash('sha256'),outputHash=createHash('sha256');
 for(let c=0;c<colors.length;c++){
  const input=Buffer.alloc(n*4);for(let i=0;i<n;i++)input.set([...colors[c],255],i*4);
  const out=await rgbaToYuv420p(input,320,180,noop);
  assert.equal(out.length,n*1.5);
  for(const [begin,end,value] of [[0,n,expected[c][0]],[n,n+n/4,expected[c][1]],[n+n/4,out.length,expected[c][2]]])
   assert.ok(out.subarray(begin,end).every((v:number)=>v===value));
  for(let frame=0;frame<24;frame++){inputHash.update(input);outputHash.update(out);}
 }
 assert.equal(inputHash.digest('hex'),'c9d0fd2bb8b39eecf88a20dafce9e277f4274c8ffaf797ae938d87af155f91d8');
 assert.equal(outputHash.digest('hex'),'9f5a9e462bbef82c1d6c323bb9daa957a3db8204f4f845da4334a79fd19adce6');
});
test('R4 limited-range black/white, primaries and neutral chroma',async()=>{
 for(const [rgb,yuv] of [
  [pixel(0,0,0),[16,128,128]],[pixel(255,255,255),[235,128,128]],
  [pixel(255,0,0),[81,90,240]],[pixel(0,255,0),[145,54,34]],
  [pixel(0,0,255),[41,240,110]],[pixel(128,128,128),[126,128,128]]
 ]){
  const [y,u,v]=yuv;assert.deepEqual([...await rgbaToYuv420p(rgba(2,2,[rgb]),2,2,noop)],[y,y,y,y,u,v]);
 }
});
test('R4 spatial layout: luma row order and independent 2x2 chroma planes',async()=>{
 const red=pixel(255,0,0),blue=pixel(0,0,255),black=pixel(0,0,0),white=pixel(255,255,255);
 const mixed=Buffer.from([red,black,blue,white,black,red,white,blue].flat());
 assert.deepEqual([...await rgbaToYuv420p(mixed,4,2,noop)],[81,16,41,235,16,81,235,41,109,184,184,119]);
});
test('R4 varied colors independently calculated, including odd-valued chroma sums',async()=>{
 const w=30,h=34,input=Buffer.alloc(w*h*4);
 let rand=0x12345678;for(let i=0;i<input.length;i++){rand=(Math.imul(rand,1664525)+1013904223)>>>0;input[i]=rand>>>24;}
 const out=await rgbaToYuv420p(input,w,h,noop);
 const n=w*h,clamp=(v:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,Math.floor(v+.5)));
 const expected=Buffer.alloc(n*1.5);
 for(let i=0;i<n;i++)expected[i]=clamp(16+.256788*input[4*i]+.504129*input[4*i+1]+.097906*input[4*i+2],16,235);
 for(let y=0;y<h/2;y++)for(let x=0;x<w/2;x++){
  let u=0,v=0;
  for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
   const i=((y*2+dy)*w+2*x+dx)*4,[r,g,b]=input.subarray(i,i+3);
   u+=128-.148223*r-.290993*g+.439216*b;v+=128+.439216*r-.367788*g-.071427*b;
  }
  const i=y*w/2+x;expected[n+i]=clamp(u/4,16,240);expected[n+n/4+i]=clamp(v/4,16,240);
 }
 assert.deepEqual(out,expected);
});
test('R4 alpha is discarded, subarray offset honored, source immutable and output independent',async()=>{
 const a=rgba(2,2,[pixel(200,60,100,0),pixel(1,2,3,1),pixel(77,127,222,127),pixel(255,255,0)]);
 const parent=Buffer.concat([Buffer.alloc(9,231),a,Buffer.alloc(3,77)]),before=Buffer.from(parent);
 const b=Buffer.from(a);for(let i=3;i<b.length;i+=4)b[i]=255;
 const first=await rgbaToYuv420p(parent.subarray(9,25),2,2,noop);
 const second=await rgbaToYuv420p(b,2,2,noop);
 assert.deepEqual(first,second);assert.deepEqual(parent,before);
 second.fill(0);assert.notDeepEqual(first,second);assert.deepEqual(parent,before);
});
test('R4 malformed byte type, size, geometry and cancellation-before-allocation rejected',async()=>{
 for(const [w,h] of [[0,2],[1,2],[3,2],[2,3],[1922,2],[2,1922],[Infinity,2],[2.5,2]])await assert.rejects(rgbaToYuv420p(Buffer.alloc(16),w,h,noop),/dimensions/);
 for(const b of [new Uint8Array(15),new Uint8Array(17),new Uint16Array(8),new Uint8ClampedArray(16),null])await assert.rejects(rgbaToYuv420p(b,2,2,noop),/RGBA input/);
 const controller=new AbortController();controller.abort();
 await assert.rejects(rgbaToYuv420p(Buffer.alloc(16),2,2,()=>controller.signal.throwIfAborted()),{name:'AbortError'});
});
test('R4 bounded conversion yields to cancellation and supports fresh retry',async()=>{
 const w=320,h=180,source=Buffer.alloc(w*h*4,128),controller=new AbortController();
 let checked=0;
 const converting=rgbaToYuv420p(source,w,h,()=>{checked++;controller.signal.throwIfAborted();});
 controller.abort();await assert.rejects(converting,{name:'AbortError'});assert.equal(checked,2);
 const recovered=await rgbaToYuv420p(source,w,h,noop);assert.equal(recovered.length,w*h*1.5);
});
function macho(cpu:number,type=2,magic=0xfeedfacf){const h=Buffer.alloc(32);h.writeUInt32LE(magic,0);h.writeUInt32LE(cpu,4);h.writeUInt32LE(type,12);return h;}
test('R4 thin Mach-O architecture authentication, fail-closed mismatch and invalid headers',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'r4-arch-'));
 try{
  const binary=path.join(dir,'ffmpeg');
  for(const [arch,cpu,fmt] of [['x64',0x01000007,'yuv420p'],['arm64',0x0100000c,'rgba']] as const){
   await fs.writeFile(binary,macho(cpu));assert.equal(await nativeFrameInputForRuntime(binary,arch),fmt);
   await assert.rejects(nativeFrameInputForRuntime(binary,arch==='x64'?'arm64':'x64'),/architecture mismatch/);
  }
  for(const header of [Buffer.alloc(8),macho(7),macho(0x01000007,6),macho(0x01000007,2,0xcafebabe)]){
   await fs.writeFile(binary,header);await assert.rejects(nativeFrameInputForRuntime(binary,'x64'),/invalid executable/);
  }
  await assert.rejects(nativeFrameInputForRuntime(binary,'ia32'),/Unsupported/);
  const link=path.join(dir,'link');await fs.symlink(binary,link);await assert.rejects(nativeFrameInputForRuntime(link,'x64'));
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('R4 trusted extended router derives profile from actual process architecture, not options or IPC',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'r4-router-'));
 try{
  const binary=path.join(root,'ffmpeg-mp4-mov-runtime','bin','ffmpeg');await fs.mkdir(path.dirname(binary),{recursive:true});
  const cpu=process.arch==='x64'?0x01000007:0x0100000c;
  await fs.writeFile(binary,macho(cpu),{mode:0o755});
  const responses:Record<string,string>={'-version':'ffmpeg version 7.1.5','-encoders':' V..... h264_videotoolbox fixture\n A..... aac fixture','-muxers':' E mp4 fixture\n E mov fixture'};
  const options={platform:'darwin',release:'24.0.0',arch:process.arch==='x64'?'arm64':'x64',inputPixelFormat:'nv12',run:async(_file:string,args:string[])=>({stdout:responses[args.at(-1)!]})};
  for(const format of ['mp4','mov']){
   const result=await selectExtendedExportEncoder(root,format,options);assert.equal(result.inputPixelFormat,process.arch==='x64'?'yuv420p':'rgba');assert.equal(result.binary,await fs.realpath(binary));
  }
  await fs.writeFile(binary,macho(cpu===0x01000007?0x0100000c:0x01000007));
  await assert.rejects(selectExtendedExportEncoder(root,'mov',options),/architecture mismatch/);
  await assert.rejects(selectExtendedExportEncoder(root,'webm',options),/MP4\/MOV only/);
  const request={projectId:'p',width:320,height:180,fps:24,outputName:'p.mp4',format:'mp4'};
  for(const patch of [{arch:'x64'},{inputPixelFormat:'yuv420p'},{encoderOptions:{}}])
   assert.throws(()=>validateExportRequest({...request,...patch},{allowMp4Mov:true}),/Unexpected/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('R4 encoding args preserve existing native and WebM defaults; planar only native',()=>{
 for(const format of ['mp4','mov','webm']){
  const opts={format,width:320,height:180,fps:24,hasAudio:true,audioChannels:format==='webm'?1:2,audioFile:'/tmp/a.f32',output:'/tmp/a.'+format};
  const old=buildEncodingArgs(opts);assert.deepEqual(old,buildEncodingArgs({...opts,inputPixelFormat:'rgba'}));
  if(format==='webm'){assert.throws(()=>buildEncodingArgs({...opts,inputPixelFormat:'yuv420p'}),/pixel format/);continue;}
  const planar=[...buildEncodingArgs({...opts,inputPixelFormat:'yuv420p'})];
  assert.equal(planar[planar.indexOf('-pixel_format')+1],'yuv420p');
  const added=['-allow_sw','0','-require_sw','0','-colorspace','smpte170m','-color_range','tv'];
  const i=planar.indexOf('-allow_sw');assert.deepEqual(planar.splice(i,added.length),added);
  planar[planar.indexOf('-pixel_format')+1]='rgba';assert.deepEqual(planar,old);
  assert.throws(()=>buildEncodingArgs({...opts,inputPixelFormat:'nv12'}),/pixel format/);
 }
});
async function sinkFixture({format='mp4',width=2,height=2,signal,hasAudio=false,profile='yuv420p',hold=false,onSpawn=()=>{},resourcesPath,encoderOptions,useDefaultSelector=false}:any={}){
 const geometry={width,height,fps:24,frameCount:2};
 const plan=planExtendedExport({...geometry,hasAudio});
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'r4-audio-')),audioFile=path.join(dir,'a.f32');
 if(hasAudio)await fs.writeFile(audioFile,Buffer.alloc(plan.rawAudioBytes));
 let released=0,killed=0,args:string[]=[],output='',callback:any,entered:any;
 const written:Buffer[]=[];const inWrite=new Promise<void>(r=>entered=r);
 const child:any=new EventEmitter();child.stdin=new EventEmitter();child.stderr=new EventEmitter();child.exitCode=null;child.signalCode=null;
 child.stdin.write=(bytes:Buffer,cb:any)=>{written.push(bytes);callback=cb;entered();if(!hold)cb();};
 child.stdin.end=()=>{void fs.writeFile(output,containerFixture(geometry,hasAudio)).then(()=>{child.exitCode=0;child.emit('close',0);},e=>child.emit('error',e));};
 child.kill=()=>{killed++;child.signalCode='SIGKILL';queueMicrotask(()=>child.emit('close',null));return true;};
 const audio={plan,staged:hasAudio?{audioFile,sampleRate:48000,channels:2,totalFrames:plan.audioFrames}:null,async dispose(){released++;await fs.rm(dir,{recursive:true,force:true});}};
 const sink=await createExtendedFfmpegSink({geometry,format,audio,signal,resourcesPath,encoderOptions,...(useDefaultSelector?{}:{selectEncoder:async()=>({binary:'fixture',inputPixelFormat:profile})}),spawnProcess:(_b:string,a:string[])=>{args=[...a];output=args.at(-1)!;onSpawn();return child;},statfs:async()=>({bavail:100000000000n,bsize:1n})});
 return {sink,written,inWrite,complete:()=>callback?.(),args:()=>args,output:()=>output,counts:()=>({released,killed}),audioDir:dir};
}
test('R4 same guarded sink streams planar MP4/MOV, with and without stereo, preserves accepted validation',async()=>{
 for(const format of ['mp4','mov'])for(const hasAudio of [false,true]){
  const f=await sinkFixture({format,hasAudio});
  try{
   const pixels=rgba(2,2,[pixel(255,0,0)]);
   await f.sink.writeFrame({index:0,pixels});await f.sink.writeFrame({index:1,pixels});
   assert.equal(f.written.length,2);assert.deepEqual([...f.written[0]],[81,81,81,81,90,240]);assert.notEqual(f.written[0],f.written[1]);
   const a=f.args();assert.equal(a[a.indexOf('-pixel_format')+1],'yuv420p');
   assert.equal(a[a.indexOf('-c:v')+1],'h264_videotoolbox');assert.equal(a.includes('aac'),hasAudio);
   if(hasAudio){assert.equal(a[a.indexOf('-ac')+1],'2');assert.equal(a[a.indexOf('-b:a')+1],'320k');}
   const result=await f.sink.finish();assert.equal(result.format,format);assert.equal(f.sink.stats().count,2);
   assert.equal(f.counts().released,1);
  }finally{await f.sink.dispose();}
  await assert.rejects(fs.stat(f.output()),{code:'ENOENT'});
 }
});
test('R4 unchanged ARM64 RGBA sink and frame validation before any encoder spawn',async()=>{
 const f=await sinkFixture({profile:'rgba'});
 try{
  await assert.rejects(f.sink.writeFrame({index:1,pixels:new Uint8Array(16)}),/Invalid extended frame/);
  await assert.rejects(f.sink.writeFrame({index:0,pixels:new Uint8Array(6)}),/Invalid extended frame/);
  assert.equal(f.args().length,0);
  const pixels=rgba(2,2,[pixel(0,255,0)]);
  await f.sink.writeFrame({index:0,pixels});await f.sink.writeFrame({index:1,pixels});
  assert.deepEqual(f.written,[pixels,pixels]);assert.equal(f.args()[f.args().indexOf('-pixel_format')+1],'rgba');
  await f.sink.finish();
 }finally{await f.sink.dispose();}
});
test('R4 no second frame or finalization before backpressure settles; no buffer reuse',async()=>{
 const f=await sinkFixture({hold:true});
 try{
  const first=f.sink.writeFrame({index:0,pixels:rgba(2,2,[pixel(255,0,0)])});await f.inWrite;
  await assert.rejects(f.sink.writeFrame({index:0,pixels:rgba(2,2,[pixel(0,0,255)])}),/busy/);
  await assert.rejects(f.sink.finish(),/busy/);
  assert.equal(f.sink.stats().count,0);f.complete();await first;
  const retained=Buffer.from(f.written[0]);
  const second=f.sink.writeFrame({index:1,pixels:rgba(2,2,[pixel(0,0,255)])});
  await nextTurn();f.complete();await second;
  assert.deepEqual(f.written[0],retained);assert.notDeepEqual(f.written[1],retained);
  await f.sink.finish();
 }finally{await f.sink.dispose();}
});
test('R4 cancellation during conversion never reaches pipe; cleanup completes',async()=>{
 const controller=new AbortController(),f=await sinkFixture({width:320,height:180,signal:controller.signal,onSpawn:()=>setImmediate(()=>controller.abort())});
 try{
  await assert.rejects(f.sink.writeFrame({index:0,pixels:Buffer.alloc(320*180*4)}),{name:'AbortError'});
  assert.equal(f.written.length,0);assert.equal(f.sink.stats().count,0);
 }finally{await f.sink.dispose();}
 assert.deepEqual(f.counts(),{released:1,killed:1});assert.equal(f.sink.stats().processClosed,true);
 await assert.rejects(fs.stat(f.audioDir),{code:'ENOENT'});
 await assert.rejects(fs.stat(path.dirname(f.output())),{code:'ENOENT'});
});
test('R4 abort during planar pipe write preserves owned bytes and cleans up',async()=>{
 const controller=new AbortController(),f=await sinkFixture({signal:controller.signal,hold:true});
 try{
  const first=f.sink.writeFrame({index:0,pixels:rgba(2,2,[pixel(255,0,0)])});const rejection=assert.rejects(first,{name:'AbortError'});
  await f.inWrite;const before=Buffer.from(f.written[0]);controller.abort();await rejection;
  await f.sink.dispose();f.complete();assert.deepEqual(f.written[0],before);
 }finally{await f.sink.dispose();}
 assert.deepEqual(f.counts(),{released:1,killed:1});
});

test('R4 actual default extended selector controls sink framing, no architecture or format override',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'r4-default-'));
 let f:any;
 try{
  const binary=path.join(root,'ffmpeg-mp4-mov-runtime','bin','ffmpeg');await fs.mkdir(path.dirname(binary),{recursive:true});
  const intel=process.arch==='x64';
  await fs.writeFile(binary,macho(intel?0x01000007:0x0100000c),{mode:0o755});
  const responses:Record<string,string>={'-version':'ffmpeg version 7.1.5','-encoders':' V..... h264_videotoolbox fixture\n A..... aac fixture','-muxers':' E mp4 fixture\n E mov fixture'};
  f=await sinkFixture({useDefaultSelector:true,resourcesPath:root,encoderOptions:{platform:'darwin',release:'24.0.0',arch:intel?'arm64':'x64',inputPixelFormat:intel?'rgba':'yuv420p',run:async(_file:string,args:string[])=>({stdout:responses[args.at(-1)!]})}});
  const pixels=rgba(2,2,[pixel(255,0,0)]);
  await f.sink.writeFrame({index:0,pixels});await f.sink.writeFrame({index:1,pixels});
  assert.equal(f.args()[f.args().indexOf('-pixel_format')+1],intel?'yuv420p':'rgba');
  assert.deepEqual(f.written[0],intel?Buffer.from([81,81,81,81,90,240]):pixels);
  await f.sink.finish();
 }finally{await f?.sink.dispose();await fs.rm(root,{recursive:true,force:true});}
});
test('R4 disposal during conversion waits for active frame and leaves no workspace',async()=>{
 let disposal:Promise<void>|undefined;
 const f=await sinkFixture({width:320,height:180,onSpawn:()=>setImmediate(()=>{disposal=f.sink.dispose();})});
 try{
  await assert.rejects(f.sink.writeFrame({index:0,pixels:Buffer.alloc(320*180*4)}),/Sink disposed/);
  await disposal;
  assert.equal(f.written.length,0);assert.equal(f.sink.stats().count,0);
  assert.deepEqual(f.counts(),{released:1,killed:1});
  await assert.rejects(fs.stat(path.dirname(f.output())),{code:'ENOENT'});
 }finally{await f.sink.dispose();}
});
