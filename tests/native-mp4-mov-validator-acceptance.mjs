import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {buildEncodingArgs}=require('../desktop/isolated-export-encoding-profile.cjs');
const {validateExtendedContainer}=require('../desktop/extended-mp4-mov-combined-validator.cjs');
const encoder=process.argv[2];
if(process.platform!=='darwin'||process.arch!=='arm64'||!encoder||!path.isAbsolute(encoder))throw Error('Native ARM64 and absolute restricted FFmpeg path required');
const version=spawnSync(encoder,['-version'],{encoding:'utf8',timeout:10000});
assert.equal(version.status,0);assert.match(version.stdout,/ffmpeg version (?:n)?7\.1\.5\b/);
assert.match(version.stdout,/--disable-everything/);
const geometry={width:320,height:180,fps:24,frameCount:25};
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'native-validator-'));
let failures=0;
async function check(id,fn){try{await fn();console.log(id+' PASS');}catch(e){failures++;console.error(id+' FAIL: '+e.stack);}}
try{
 const audioFile=path.join(dir,'audio.f32'),pcm=Buffer.alloc(50000*8);
 for(let i=0;i<50000;i++){pcm.writeFloatLE(.15*Math.sin(i*2*Math.PI*440/48000),i*8);pcm.writeFloatLE(.15*Math.sin(i*2*Math.PI*660/48000),i*8+4);}
 await fs.writeFile(audioFile,pcm);
 const raw=Buffer.alloc(geometry.width*geometry.height*4*geometry.frameCount);
 for(let i=0;i<raw.length;i+=4){raw[i]=(Math.floor(i/(geometry.width*geometry.height*4))*9)%256;raw[i+1]=90;raw[i+2]=140;raw[i+3]=255;}
 const files=new Map();
 for(const [id,format,hasAudio] of [['NV01','mp4',false],['NV02','mp4',true],['NV03','mov',false],['NV04','mov',true]]){
  await check(id,async()=>{
   const output=path.join(dir,id+'.'+format);
   const args=buildEncodingArgs({...geometry,format,hasAudio,audioFile,audioChannels:2,output});
   const r=spawnSync(encoder,args,{input:raw,encoding:'utf8',timeout:120000,maxBuffer:1024*1024});
   assert.equal(r.status,0,r.stderr||String(r.error));
   files.set(id,{output,hasAudio});
   const metadata=await validateExtendedContainer(output,{geometry,hasAudio});
   console.log(JSON.stringify({id,format,...metadata}));
  });
 }
 await check('NV05',async()=>{const f=files.get('NV01');assert.ok(f);await assert.rejects(validateExtendedContainer(f.output,{geometry:{...geometry,frameCount:24},hasAudio:false}),/Unexpected/);});
 await check('NV06',async()=>{const f=files.get('NV01');assert.ok(f);const output=path.join(dir,'truncated.mp4');await fs.copyFile(f.output,output);const s=await fs.stat(output);await fs.truncate(output,s.size-1);await assert.rejects(validateExtendedContainer(output,{geometry,hasAudio:false}),/box|Truncated/i);});
 await check('NV07',async()=>{for(const id of ['NV02','NV04']){const f=files.get(id);assert.ok(f);const r=await validateExtendedContainer(f.output,{geometry,hasAudio:true});const a=r.tracks.find(t=>t.kind==='soun');assert.ok(a.hasEditList);assert.equal(a.channels,2);assert.equal(a.sampleRate,48000);}});
 await check('NV08',async()=>{const f=files.get('NV01');assert.ok(f);const c=new AbortController();c.abort();await assert.rejects(validateExtendedContainer(f.output,{geometry,hasAudio:false,signal:c.signal}),{name:'AbortError'});await validateExtendedContainer(f.output,{geometry,hasAudio:false});});
}finally{await fs.rm(dir,{recursive:true,force:true});}
console.log('Native validator acceptance: '+(8-failures)+'/8');
if(failures)process.exitCode=1;
