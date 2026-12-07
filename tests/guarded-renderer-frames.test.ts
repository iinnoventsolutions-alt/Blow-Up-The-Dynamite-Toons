import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Project} from '../src/model.ts';
import {createGuardedRendererFrames} from '../src/guarded-renderer-frames.ts';
const identity={id:'session',revision:'revision'};
const project=()=>({width:4,height:4,fps:24,scenes:[{panels:[{duration:2}]}]}) as unknown as Project;
const render=async(p:Project,index:number)=>({index,timestampUs:Math.round(index*1e6/p.fps),width:p.width,height:p.height,pixels:new Uint8ClampedArray(p.width*p.height*4)});
test('guarded renderer captures snapshot and emits sequential validated frames',async()=>{
 const p=project(),r=createGuardedRendererFrames(p,identity,{render});
 p.width=8;
 await assert.rejects(r.frame({...identity,index:1}),/sequence/);
 await assert.rejects(r.frame({...identity,revision:'stale',index:0}),/Stale/);
 const first=await r.frame({...identity,index:0});
 assert.equal(first.width,4);assert.equal(first.pixels.byteLength,64);
 assert.equal((await r.frame({...identity,index:1})).timestampUs,41667);
 await assert.rejects(r.frame({...identity,index:2}),/sequence/);
});
test('guarded renderer rejects concurrent requests and late cancelled frames',async()=>{
 let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve});
 const r=createGuardedRendererFrames(project(),identity,{render:async(p,i)=>{await gate;return render(p,i)}});
 const pending=r.frame({...identity,index:0});
 await assert.rejects(r.frame({...identity,index:0}),/sequence/);
 r.close();release();
 await assert.rejects(pending,{name:'AbortError'});
 assert.equal(r.stats().next,0);
});
test('guarded renderer fails closed on malformed frame',async()=>{
 const r=createGuardedRendererFrames(project(),identity,{render:async(p,i)=>({...await render(p,i),timestampUs:1})});
 await assert.rejects(r.frame({...identity,index:0}),/Invalid rendered frame/);
 assert.equal(r.stats().closed,true);
});
