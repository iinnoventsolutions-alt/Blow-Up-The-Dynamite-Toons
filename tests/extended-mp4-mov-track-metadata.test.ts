import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {parseTrackMetadata}=createRequire(import.meta.url)('../desktop/extended-mp4-mov-track-metadata.cjs');
function box(type:string,...parts:Buffer[]){const payload=Buffer.concat(parts),h=Buffer.alloc(8);h.writeUInt32BE(payload.length+8);h.write(type,4);return Buffer.concat([h,payload]);}
function words(...values:number[]){const b=Buffer.alloc(values.length*4);values.forEach((v,i)=>b.writeUInt32BE(v,i*4));return b;}
function track(audio=false, count=24, delta=1000, codec=audio?'mp4a':'avc1',audioEntry?:Buffer){
 const entry=Buffer.alloc(audio?28:78),handler=Buffer.alloc(12);
 handler.write(audio?'soun':'vide',8);
 if(audio){entry.writeUInt16BE(2,16);entry.writeUInt32BE(48000*65536,24);}
 else{entry.writeUInt16BE(1920,24);entry.writeUInt16BE(1080,26);}
 return box('trak',box('mdia',box('mdhd',words(0,0,0,audio?48000:24000,count*delta)),box('hdlr',handler),box('minf',box('stbl',box('stsd',words(0,1),box(codec,audioEntry??entry)),box('stsz',words(0,100,count)),box('stts',words(0,1,count,delta))))));
}
function movie(...tracks:Buffer[]){return Buffer.concat([box('mvhd',words(0,0,0,1000,1000)),...tracks]);}
test('S2-B1.2 extracts video and audio decode timing metadata',()=>{
 const r=parseTrackMetadata(movie(track(),track(true,48,1000)));
 assert.deepEqual(r.tracks[0],{kind:'vide',codec:'avc1',width:1920,height:1080,timescale:24000,duration:24000,sampleCount:24,hasEditList:false});
 assert.equal(r.tracks[1].channels,2);assert.equal(r.tracks[1].sampleRate,48000);assert.equal(r.tracks[1].duration,48000);
});
test('S2-B1.2 rejects unsupported codecs and track counts',()=>{
 for(const b of [movie(track(false,24,1000,'vp09')),movie(track(),track()),movie(track(true)),movie(track(),track(true),track(true))])assert.throws(()=>parseTrackMetadata(b));
});
test('S2-B1.2 rejects malformed and inconsistent timing',()=>{
 const b=movie(track());const at=b.indexOf('stts');b.writeUInt32BE(23,at+12);assert.throws(()=>parseTrackMetadata(b));
 assert.throws(()=>parseTrackMetadata(movie(track()).subarray(0,-1)));
 assert.throws(()=>parseTrackMetadata(movie(track(false,24,0))));
});
test('S2-B1.2 rejects aborted metadata parsing',()=>{
 const c=new AbortController();c.abort();assert.throws(()=>parseTrackMetadata(movie(track()),{signal:c.signal}),{name:'AbortError'});
});

function quicktimeEntry(){
 const header=Buffer.from('0000000000000001000100000000000000020010fffe0000bb80000000000400000000000000000000000002','hex');
 return Buffer.concat([header,box('wave',box('frma',Buffer.from('mp4a')),box('esds',Buffer.alloc(58)),box('\0\0\0\0')),box('chan',Buffer.alloc(16))]);
}
test('S2-B1.5-R1 accepts observed QuickTime AAC v1 header and bounded extensions',()=>{
 const r=parseTrackMetadata(movie(track(),track(true,48,1024,'mp4a',quicktimeEntry())));
 assert.equal(r.tracks[1].channels,2);assert.equal(r.tracks[1].sampleRate,48000);
 assert.equal(r.tracks[1].codec,'mp4a');
});
test('S2-B1.5-R1 rejects unsupported or truncated QuickTime AAC entries',()=>{
 const variants=[quicktimeEntry().subarray(0,43),quicktimeEntry().subarray(0,-1),quicktimeEntry().subarray(0,44)];
 for(const [offset,value] of [[8,2],[16,1],[18,8],[20,0],[28,0],[32,1],[36,1],[40,0]]){
  const b=quicktimeEntry();b.writeUInt16BE(value,offset===28||offset===32||offset===36||offset===40?offset+2:offset);variants.push(b);
 }
 const malformed=quicktimeEntry();malformed.writeUInt32BE(0xffffffff,52);variants.push(malformed);
 for(const b of variants)assert.throws(()=>parseTrackMetadata(movie(track(),track(true,48,1024,'mp4a',b))));
});
