import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {fixture:containerFixture}=require('./fixtures/extended-container-fixture.cjs');
const {createExtendedFfmpegSink}=require('../desktop/extended-ffmpeg-sink.cjs');
const {planExtendedExport}=require('../desktop/extended-export-capacity.cjs');
const geometry={width:2,height:2,fps:24,frameCount:2};
test('D3-C1 streamed MP4/MOV sink with staged stereo and silent output',async()=>{
 for(const format of ['mp4','mov'])for(const hasAudio of [true,false]){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'d3-c1-'));
  const plan=planExtendedExport({...geometry,hasAudio});
  const audioFile=path.join(dir,'audio.f32');
  if(hasAudio)await fs.writeFile(audioFile,Buffer.alloc(plan.rawAudioBytes));
  let disposed=false;
  const audio={plan,staged:hasAudio?{audioFile,sampleRate:48000,channels:2,totalFrames:plan.audioFrames}:null,async dispose(){disposed=true;await fs.rm(dir,{recursive:true,force:true});}};
  let sink:any,output:string|undefined;
  try{
   sink=await createExtendedFfmpegSink({geometry,format,audio,selectEncoder:async()=>({binary:process.execPath}),spawnProcess:(binary:string,args:string[])=>{
    assert.equal(args[args.lastIndexOf('-f')+1],format);assert.equal(args[args.indexOf('-fs')+1],String(12*1024**3));assert.ok(args.includes('h264_videotoolbox'));
    assert.equal(args.includes('aac'),hasAudio);
    if(hasAudio){assert.ok(args.includes(audioFile));assert.equal(args[args.indexOf('-ac')+1],'2');}
    output=args.at(-1);
    return spawn(binary,['-e','const fs=require("node:fs");let n=0;process.stdin.on("data",b=>n+=b.length);process.stdin.on("end",()=>{if(n!==32)process.exit(2);fs.writeFileSync(process.argv[1],Buffer.from(process.argv[2],"base64"));});',output!,containerFixture(geometry,hasAudio).toString('base64')],{stdio:['pipe','ignore','pipe']});
   }});
   await assert.rejects(sink.finish(),/Incomplete/);
   await assert.rejects(sink.writeFrame({index:1,pixels:new Uint8Array(16)}),/Invalid/);
   await sink.writeFrame({index:0,pixels:new Uint8Array(16)});
   await sink.writeFrame({index:1,pixels:new Uint8Array(16)});
   const result=await sink.finish();
   assert.equal(result.bytes,containerFixture(geometry,hasAudio).length);assert.equal(result.output,output);assert.equal(result.format,format);
   assert.equal(disposed,true);assert.equal(sink.stats().processClosed,true);
   assert.equal((await fs.stat(result.output)).size,result.bytes);
  }finally{await sink?.dispose();await audio.dispose();}
  assert.ok(output);await assert.rejects(fs.stat(output!),{code:'ENOENT'});
 }
});
test('D3-C1 rejects WebM and mismatched capacity before spawn',async()=>{
 const audio={plan:planExtendedExport({...geometry,hasAudio:false}),staged:null,async dispose(){}};
 await assert.rejects(createExtendedFfmpegSink({geometry,format:'webm',audio}),/MP4\/MOV only/);
 await assert.rejects(createExtendedFfmpegSink({geometry:{...geometry,frameCount:3},format:'mp4',audio}),/Invalid staged audio plan/);
});

test('guarded operational ceiling rejects oversized or truncated output before artifact transfer',async()=>{
 for(const mode of ['valid','oversized','truncated']){
  const fixture=containerFixture(geometry,false);
  const maxEncodedBytes=mode==='oversized'?fixture.length-1:fixture.length;
  const audio={plan:planExtendedExport({...geometry,hasAudio:false}),staged:null,async dispose(){}};
  let output:string|undefined;
  const sink=await createExtendedFfmpegSink({geometry,format:'mp4',audio,maxEncodedBytes,selectEncoder:async()=>({binary:process.execPath}),spawnProcess:(binary:string,args:string[])=>{
   assert.equal(args[args.indexOf('-fs')+1],String(maxEncodedBytes));
   output=args.at(-1);
   const data=mode==='truncated'?fixture.subarray(0,fixture.length-1):fixture;
   return spawn(binary,['-e','const fs=require("node:fs");process.stdin.resume();process.stdin.on("end",()=>fs.writeFileSync(process.argv[1],Buffer.from(process.argv[2],"base64")));',output!,data.toString('base64')],{stdio:['pipe','ignore','pipe']});
  }});
  try{
   await sink.writeFrame({index:0,pixels:new Uint8Array(16)});
   await sink.writeFrame({index:1,pixels:new Uint8Array(16)});
   if(mode==='valid')assert.equal((await sink.finish()).bytes,maxEncodedBytes);
   else{
    await assert.rejects(sink.finish());
    await assert.rejects(sink.transferArtifact(),/unavailable/);
   }
  }finally{await sink.dispose();}
  assert.ok(output);await assert.rejects(fs.stat(output!),{code:'ENOENT'});
 }
});
test('encoded ceiling rejects invalid overrides before encoder selection',async()=>{
 const audio={plan:planExtendedExport({...geometry,hasAudio:false}),staged:null,async dispose(){}};
 for(const maxEncodedBytes of [0,-1,1.5,12*1024**3+1,Infinity]){
  await assert.rejects(createExtendedFfmpegSink({geometry,format:'mp4',audio,maxEncodedBytes,selectEncoder:async()=>{assert.fail('Must not select encoder');}}),/Invalid encoded output ceiling/);
 }
});
