import test,{type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {retainImageSources,decodedImages,resetImageCache} from '../src/image-cache.ts';
function source(value:number){
 const u32=(n:number)=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
 const chunk=(type:string,data:Buffer)=>{const body=Buffer.concat([Buffer.from(type),data]);let crc=0xffffffff;for(const byte of body){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return Buffer.concat([u32(data.length),body,u32((crc^0xffffffff)>>>0)]);};
 const header=Buffer.from([0,0,0,1,0,0,0,1,8,2,0,0,0]);
 return 'data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.from([0,value,0,0]))),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}
function mock(t:TestContext,side=1){
 const original=globalThis.Image,started:string[]=[],pending=new Map<string,()=>void>();
 class ImageMock{src='';naturalWidth=side;naturalHeight=side;decode(){started.push(this.src);return new Promise<void>(resolve=>pending.set(this.src,resolve));}}
 globalThis.Image=ImageMock as unknown as typeof Image;
 t.after(()=>{resetImageCache();globalThis.Image=original;});
 return {started,pending,async complete(s:string){const resolve=pending.get(s);assert.ok(resolve,'image decode started');pending.delete(s);resolve();await new Promise(resolve=>setImmediate(resolve));}};
}
test('WIM17: demanded WebM image promotes an existing queued thumbnail without duplicate decode',async t=>{
 const m=mock(t),[a,b,c,d]=[1,2,3,4].map(source);
 const first=retainImageSources([a,b]),normal=retainImageSources([c]),shared=retainImageSources([d]),urgent=retainImageSources([d],'export');
 try{
  assert.deepEqual(m.started,[a,b]);assert(!urgent.isReady());
  await m.complete(a);assert.deepEqual(m.started,[a,b,d]);
  await m.complete(d);await urgent.ready;await shared.ready;
  assert(urgent.isReady()&&shared.isReady());
  urgent.release();assert(!urgent.isReady()&&shared.isReady());
  assert.deepEqual(m.started,[a,b,d,c]);
  await m.complete(b);await m.complete(c);await Promise.all([first.ready,normal.ready]);
  assert.equal(m.started.filter(x=>x===d).length,1);
 }finally{first.release();normal.release();shared.release();urgent.release();}
});
test('WIM18: abandoned queued export work is removed; retained normal owner is demoted rather than cancelled',async t=>{
 const m=mock(t),[a,b,c,d,e]=[5,6,7,8,9].map(source);
 const first=retainImageSources([a,b]),normal=retainImageSources([c]),shared=retainImageSources([d]),urgent=retainImageSources([d,e],'export');
 const rejected=assert.rejects(urgent.ready,/cancelled/);
 try{
  urgent.release();await rejected;
  await m.complete(a);assert.deepEqual(m.started,[a,b,c]);
  await m.complete(c);assert.deepEqual(m.started,[a,b,c,d]);
  await m.complete(d);await m.complete(b);await Promise.all([first.ready,normal.ready,shared.ready]);
  assert(shared.isReady());assert(!m.started.includes(e));assert(!decodedImages.has(e));
 }finally{first.release();normal.release();shared.release();urgent.release();}
});
test('WIM19: export departure preserves shared active images and evicts excess idle decoded images',async t=>{
 // A simulated 4096×4096 decoded buffer accounts as 64 MiB; no real pixel
 // allocation is made. The actual cache bookkeeping and ownership are used.
 const m=mock(t,4096),[a,b,c]=[10,11,12].map(source);
 const first=retainImageSources([a,b],'export'),shared=retainImageSources([b,c],'export');
 try{
  await m.complete(a);await m.complete(b);await m.complete(c);await Promise.all([first.ready,shared.ready]);
  assert(first.isReady()&&shared.isReady());
  first.release();assert(shared.isReady());assert(decodedImages.has(b)&&decodedImages.has(c));
  shared.release();assert.equal([a,b,c].filter(s=>decodedImages.has(s)).length,1);
  resetImageCache();assert(![a,b,c].some(s=>decodedImages.has(s)));
 }finally{first.release();shared.release();}
});
