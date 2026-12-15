import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
const {inspectContainerLayout}=createRequire(import.meta.url)('../desktop/extended-mp4-mov-validator.cjs');
function box(type:string,payload=Buffer.alloc(8)){
 const b=Buffer.alloc(8);b.writeUInt32BE(payload.length+8);b.write(type,4,'latin1');return Buffer.concat([b,payload]);
}
async function fixture(t:any){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rfdr-layout-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 return path.join(dir,'fixture.mp4');
}
test('S2-B1 layout accepts bounded top-level boxes without claiming media completeness',async t=>{
 const file=await fixture(t);const data=Buffer.concat([box('ftyp'),box('moov'),box('mdat')]);
 await fs.writeFile(file,data);const r=await inspectContainerLayout(file);
 assert.equal(r.bytes,data.length);assert.deepEqual(r.boxes.map((b:any)=>b.type),['ftyp','moov','mdat']);
 assert.ok(Object.isFrozen(r.boxes));
});
test('S2-B1 layout rejects truncated duplicate and fragmented boxes',async t=>{
 const file=await fixture(t);const valid=Buffer.concat([box('ftyp'),box('moov'),box('mdat')]);
 for(const data of [valid.subarray(0,-1),Buffer.concat([valid,box('moov')]),Buffer.concat([valid,box('moof')]),box('ftyp')]){
  await fs.writeFile(file,data);await assert.rejects(inspectContainerLayout(file));
 }
});
test('S2-B1 layout handles 64-bit media box without reading its payload',async t=>{
 const file=await fixture(t);const prefix=Buffer.concat([box('ftyp'),box('moov')]);
 const h=Buffer.alloc(16);h.writeUInt32BE(1);h.write('mdat',4);h.writeBigUInt64BE(2n**32n+32n,8);
 await fs.writeFile(file,Buffer.concat([prefix,h]));await fs.truncate(file,prefix.length+2**32+32);
 const r=await inspectContainerLayout(file);assert.equal(r.boxes[2].size,2**32+32);
});
test('S2-B1 layout rejects cancellation and symlink input',async t=>{
 const file=await fixture(t);await fs.writeFile(file,Buffer.concat([box('ftyp'),box('moov'),box('mdat')]));
 const c=new AbortController();c.abort();await assert.rejects(inspectContainerLayout(file,{signal:c.signal}),{name:'AbortError'});
 await fs.symlink(file,file+'.link');await assert.rejects(inspectContainerLayout(file+'.link'));
});
