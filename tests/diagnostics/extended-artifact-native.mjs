import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createConnectedExtendedExport}=require('../../desktop/connected-extended-export.cjs');
const {inspectExtendedArtifact,disposeExtendedArtifact}=require('../../desktop/extended-export-artifact.cjs');
const binary=process.argv[2];
assert.equal(process.platform,'darwin');assert.equal(process.arch,'arm64');
assert.ok(binary&&path.isAbsolute(binary));
assert.equal(execFileSync('lipo',['-archs',binary],{encoding:'utf8'}).trim(),'arm64');
assert.match(execFileSync(binary,['-version'],{encoding:'utf8'}),/^ffmpeg version 7\.1\.5\b/);
const geometry={width:320,height:180,fps:24,frameCount:25};
const root=await fs.mkdtemp(path.join(os.tmpdir(),'native-artifact-'));
const old=process.env.TMPDIR;process.env.TMPDIR=root;
function session(format,stereo,signal){
 return createConnectedExtendedExport({format,geometry,signal,
  ipc:{createSession(){return {async begin(totalFrames){return stereo?{sampleRate:48000,channels:2,totalFrames}:null;},async read(startFrame){const frameCount=Math.min(48000,50000-startFrame);const samples=new Float32Array(frameCount*2);for(let i=0;i<frameCount;i++){samples[2*i]=.2*Math.sin(2*Math.PI*440*(startFrame+i)/48000);samples[2*i+1]=.2*Math.sin(2*Math.PI*660*(startFrame+i)/48000);}return {sampleRate:48000,channels:2,startFrame,frameCount,samples};},close(){}};}},
  renderFrame:async index=>{const pixels=new Uint8Array(320*180*4);for(let i=0;i<pixels.length;i+=4){pixels[i]=(index*9)%256;pixels[i+1]=(i/4)%256;pixels[i+3]=255;}return {index,pixels};},
  sinkOptions:{selectEncoder:async()=>({binary})}
 });
}
async function run(format,stereo,id){
 const s=session(format,stereo);let artifact;
 try{
  const result=await s.run();artifact=await s.transferArtifact();
  assert.deepEqual(artifact,{format,size:result.bytes});await assert.rejects(s.transferArtifact());
  await s.dispose();assert.equal(s.stats().owned,0);
  const file=await inspectExtendedArtifact(artifact,format);assert.equal(file,result.output);assert.equal((await fs.stat(file)).size,result.bytes);
  console.log(id+' PASS '+format+' '+(stereo?'stereo':'silent')+' bytes='+result.bytes);
  await fs.appendFile(file,Buffer.from([0]));await assert.rejects(inspectExtendedArtifact(artifact,format),/changed/);
 }finally{await s.dispose();if(artifact)await disposeExtendedArtifact(artifact);}
 assert.deepEqual(await fs.readdir(root),[]);
}
try{
 await run('mp4',false,'N01');await run('mp4',true,'N02');await run('mov',false,'N03');await run('mov',true,'N04');
 console.log('N05 PASS retained after session disposal in all four cases');
 console.log('N06 PASS changed file rejected and workspace removed in all four cases');
 const s=session('mp4',true);try{
  await s.run();const pending=s.transferArtifact();const rejected=assert.rejects(pending);await s.cancel();await rejected;
 }finally{await s.dispose();}
 assert.deepEqual(await fs.readdir(root),[]);
 await run('mp4',true,'N07 recovery');console.log('N07 PASS cancellation and recovery');
 console.log('D8-D3-D3-D native acceptance: 7/7 PASS');
}finally{if(old===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=old;await fs.rm(root,{recursive:true,force:true});}
