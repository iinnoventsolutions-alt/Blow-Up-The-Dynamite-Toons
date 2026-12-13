import test from 'node:test';
import assert from 'node:assert/strict';
import type {Project} from '../src/model.ts';
import {resolveArtworkFrame} from '../src/deterministic-artwork-frame.ts';
const fixture=()=>({fps:30,scenes:[{id:'s1',panels:[{id:'a',duration:5},{id:'b',duration:3}]},{id:'s2',panels:[{id:'c',duration:4}]}],transitions:[{id:'t',fromId:'a',toId:'b',type:'dissolve',duration:2,direction:'right'}]} as unknown as Project);
test('D8-B2.1 direct lookup preserves panel boundaries, transition inputs and timestamps',()=>{
 const p=fixture();
 for(let i=0;i<12;i++){
  const f=resolveArtworkFrame(p,i);
  assert.equal(f.from.id,i<5?'a':i<8?'b':'c');
  assert.equal(f.to?.id,i===3||i===4?'b':undefined);
  assert.equal(f.timestampUs,Math.round(i*1e6/30));
 }
});
test('D8-B2.1 direct lookup supports long holds without full schedule',()=>{
 const p=fixture();p.scenes[0].panels[0].duration=108000;p.transitions=[];
 assert.equal(resolveArtworkFrame(p,107999).from.id,'a');
 assert.equal(resolveArtworkFrame(p,108000).from.id,'b');
});
test('D8-B2.1 invalid timeline and cancellation fail closed',()=>{
 const p=fixture();
 for(const i of [-1,12,1.5,NaN])assert.throws(()=>resolveArtworkFrame(p,i),RangeError);
 const c=new AbortController();c.abort();assert.throws(()=>resolveArtworkFrame(p,0,c.signal),{name:'AbortError'});
 p.scenes[0].panels[1].id='a';assert.throws(()=>resolveArtworkFrame(p,0),RangeError);
});
