import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {validateSampleMap}=createRequire(import.meta.url)('../desktop/extended-mp4-mov-sample-map.cjs');
function words(...v:number[]){const b=Buffer.alloc(v.length*4);v.forEach((n,i)=>b.writeUInt32BE(n,i*4));return b;}
function fixture(){return {stsz:words(0,0,3,10,20,30),stsc:words(0,2,1,2,1,2,1,1),stco:words(0,2,100,150),mediaStart:100,mediaEnd:180};}
test('S2-B1.3 validates variable and fixed sample sizes',()=>{
 assert.deepEqual(validateSampleMap(fixture()),{sampleCount:3,chunkCount:2,lastEnd:180});
 assert.equal(validateSampleMap({...fixture(),stsz:words(0,10,3)}).lastEnd,160);
});
test('S2-B1.3 validates 64-bit chunk offsets beyond 4 GiB',()=>{
 const base=2**32+100,co64=Buffer.alloc(24);co64.writeUInt32BE(2,4);co64.writeBigUInt64BE(BigInt(base),8);co64.writeBigUInt64BE(BigInt(base+50),16);
 assert.equal(validateSampleMap({...fixture(),stco:undefined,co64,mediaStart:base,mediaEnd:base+80}).lastEnd,base+80);
});
test('S2-B1.3 rejects out of bounds overlapping and truncated chunks',()=>{
 for(const change of [{stco:words(0,2,99,150)},{stco:words(0,2,100,129)},{mediaEnd:179},{stco:words(0,2,150,100)},{stco:words(0,2,100,180)}])assert.throws(()=>validateSampleMap({...fixture(),...change}));
});
test('S2-B1.3 rejects malformed mapping and inconsistent sample counts',()=>{
 for(const change of [{stsc:words(0,1,2,1,1)},{stsc:words(0,1,1,1,1)},{stsc:words(0,1,1,2,1)},{stsc:words(0,1,1,1,2)},{stsz:words(0,0,3,10,0,30)},{stsz:words(0,0,3,10,20)},{stco:words(0,2,100)},{co64:Buffer.alloc(24)},{stco:undefined}])assert.throws(()=>validateSampleMap({...fixture(),...change}));
});
test('S2-B1.3 rejects cancellation and oversized table counts',()=>{
 const c=new AbortController();c.abort();assert.throws(()=>validateSampleMap({...fixture(),signal:c.signal}),{name:'AbortError'});
 assert.throws(()=>validateSampleMap({...fixture(),stsz:words(0,1,1000001)}));
});
