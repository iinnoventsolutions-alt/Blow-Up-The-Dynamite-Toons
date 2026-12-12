import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createConnectedExtendedExport}=require('../../desktop/connected-extended-export.cjs');
const {inspectExtendedArtifact,disposeExtendedArtifact}=require('../../desktop/extended-export-artifact.cjs');
const {stageExtendedDelivery,publishStagedDelivery,disposeStagedDelivery}=require('../../desktop/extended-export-delivery.cjs');
const binary=process.argv[2];
const output=process.argv[3];
assert.ok(output&&path.isAbsolute(output));
await fs.mkdir(output,{recursive:true});
const destinationRoot=await fs.mkdtemp(path.join(output,'D4-D-'));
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
async function digest(file){return createHash('sha256').update(await fs.readFile(file)).digest('hex');}
async function run(format,id){
 const s=session(format,true);let artifact,staged;
 const destination=path.join(destinationRoot,'delivery.'+format);
 try{
  await s.run();artifact=await s.transferArtifact();await s.dispose();
  const source=await inspectExtendedArtifact(artifact,format);
  const hash=await digest(source);
  // An existing file must never be replaced.
  await fs.writeFile(destination,'sentinel',{flag:'wx'});
  await assert.rejects(stageExtendedDelivery({artifact,format,destination}),{code:'EEXIST'});
  assert.equal(await fs.readFile(destination,'utf8'),'sentinel');await fs.unlink(destination);
  const controller=new AbortController();
  let calls=0;
  await assert.rejects(stageExtendedDelivery({artifact,format,destination,signal:controller.signal},async (...args)=>{
   const result=await fs.statfs(...args);if(++calls===2)controller.abort();return result;
  }),{name:'AbortError'});
  assert.equal(await digest(await inspectExtendedArtifact(artifact,format)),hash);
  assert.deepEqual((await fs.readdir(destinationRoot)).filter(n=>n.startsWith('.rfdr-delivery-')),[]);
  staged=await stageExtendedDelivery({artifact,format,destination});
  assert.equal(staged.sha256,hash);
  const result=await publishStagedDelivery(staged);
  assert.equal(result.published,true);assert.equal(result.cleanupPending,false);
  assert.equal(await digest(destination),hash);
  assert.equal((await fs.stat(destination)).size,artifact.size);
  console.log(id+' PASS '+format+' bytes='+artifact.size+' sha256='+hash);
 }finally{if(staged)await disposeStagedDelivery(staged);await s.dispose();if(artifact)await disposeExtendedArtifact(artifact);}
 assert.deepEqual(await fs.readdir(root),[]);
 assert.deepEqual((await fs.readdir(destinationRoot)).filter(n=>n.startsWith('.rfdr-delivery-')),[]);
}
try{
 await run('mp4','N01');await run('mov','N02');
 console.log('N03 PASS SHA-256 and size parity');
 console.log('N04 PASS existing destination protection');
 console.log('N05 PASS staging cancellation and source recovery');
 console.log('N06 PASS source and delivery workspace cleanup');
 console.log('N07 MANUAL playback required for both files');
 console.log('OUTPUT='+destinationRoot);
 console.log('D8-D3-D4-D automated native checks: 6/6 PASS');
}finally{if(old===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=old;await fs.rm(root,{recursive:true,force:true});}
