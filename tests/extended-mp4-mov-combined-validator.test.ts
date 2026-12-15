import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
const {validateExtendedContainer}=createRequire(import.meta.url)('../desktop/extended-mp4-mov-combined-validator.cjs');
const geometry={width:1920,height:1080,fps:24,frameCount:24};
function words(...v:number[]){const b=Buffer.alloc(v.length*4);v.forEach((n,i)=>b.writeUInt32BE(n,i*4));return b;}
function box(type:string,...parts:Buffer[]){const p=Buffer.concat(parts),h=Buffer.alloc(8);h.writeUInt32BE(p.length+8);h.write(type,4);return Buffer.concat([h,p]);}
function fixture({audio=false,overlap=false,priming=1024,videoCount=24,editDuration=1000,channels=2,width=1920}={}){
 const ftyp=box('ftyp',Buffer.from('isom0000')),mdat=box('mdat',Buffer.alloc(1024)),start=ftyp.length+8;
 function track(a:boolean){
  const entry=Buffer.alloc(a?28:78),h=Buffer.alloc(12);h.write(a?'soun':'vide',8);
  if(a){entry.writeUInt16BE(channels,16);entry.writeUInt32BE(48000*65536,24);}else{entry.writeUInt16BE(width,24);entry.writeUInt16BE(1080,26);}
  const count=a?48:videoCount,delta=a?1024:1000;
  const edit=a?box('edts',box('elst',words(0,1,editDuration,priming,65536))):Buffer.alloc(0);
  return box('trak',edit,box('mdia',box('mdhd',words(0,0,0,a?48000:24000,count*delta)),box('hdlr',h),box('minf',box('stbl',box('stsd',words(0,1),box(a?'mp4a':'avc1',entry)),box('stsz',words(0,4,count)),box('stts',words(0,1,count,delta)),box('stsc',words(0,1,1,count,1)),box('stco',words(0,1,start+(a&&!overlap?128:0)))))));
 }
 return Buffer.concat([ftyp,mdat,box('moov',box('mvhd',words(0,0,0,1000,1000)),track(false),...(audio?[track(true)]:[]))]);
}
async function run(t:any,bytes:Buffer,hasAudio=false,options={}){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'combined-validator-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'fixture.mp4');await fs.writeFile(file,bytes);return validateExtendedContainer(file,{geometry,hasAudio,...options});
}
test('S2-B1.4 accepts silent and stereo structural fixtures',async t=>{
 assert.equal((await run(t,fixture())).tracks.length,1);
 assert.equal((await run(t,fixture({audio:true}),true)).tracks.length,2);
});
test('S2-B1.4 rejects incorrect expected video and audio properties',async t=>{
 await assert.rejects(run(t,fixture({videoCount:23})));
 await assert.rejects(run(t,fixture({width:1280})));
 await assert.rejects(run(t,fixture(),true));
 await assert.rejects(run(t,fixture({audio:true})));
 await assert.rejects(run(t,fixture({audio:true,channels:1}),true));
});
test('S2-B1.4 rejects invalid presentation edits and cross-track overlap',async t=>{
 await assert.rejects(run(t,fixture({audio:true,editDuration:900}),true));
 await assert.rejects(run(t,fixture({audio:true,priming:3000}),true));
 await assert.rejects(run(t,fixture({audio:true,overlap:true}),true),/Cross-track/);
});
test('S2-B1.4 rejects truncated container and cancellation',async t=>{
 await assert.rejects(run(t,fixture().subarray(0,-1)));
 const c=new AbortController();c.abort();await assert.rejects(run(t,fixture(),false,{signal:c.signal}),{name:'AbortError'});
});
