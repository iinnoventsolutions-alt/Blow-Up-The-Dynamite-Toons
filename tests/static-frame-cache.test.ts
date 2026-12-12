import test from 'node:test';
import assert from 'node:assert/strict';
import {createStaticFrameCache} from '../src/static-frame-cache.ts';
import type {FrameReuseState} from '../src/static-frame-reuse.ts';
const base:FrameReuseState={session:{},snapshot:{},index:0,sceneId:'s',panelId:'p',width:2,height:2,transitionActive:false,camera:{x:0,y:0,zoom:1,rotation:0}};
const frame=(index:number)=>({index,timestampUs:index*100,width:2,height:2,pixels:new Uint8ClampedArray(16).fill(42)});
test('D8-B2.2 reuse preserves timing and isolates returned pixel buffers',async()=>{
 const c=createStaticFrameCache();let calls=0;
 const a=await c.render(base,0,async()=>{calls++;return frame(0)});a.pixels.fill(0);
 const b=await c.render({...base,index:1},100,async()=>{calls++;return frame(1)});
 assert.equal(b.index,1);assert.equal(b.timestampUs,100);assert.equal(b.pixels[0],42);b.pixels.fill(1);
 const d=await c.render({...base,index:2},200,async()=>{calls++;return frame(2)});
 assert.equal(d.pixels[0],42);assert.equal(calls,1);
});
test('D8-B2.2 camera, transition and snapshot changes render fresh pixels',async()=>{
 const c=createStaticFrameCache();let calls=0;
 const states=[base,{...base,index:1,camera:{...base.camera,x:1}},{...base,index:2,transitionActive:true},{...base,index:3},{...base,index:4,snapshot:{}}];
 for(const s of states)await c.render(s,s.index*100,async()=>{calls++;return frame(s.index)});
 assert.equal(calls,5);
});
test('D8-B2.2 clear and cancellation invalidate cached pixels',async()=>{
 const c=createStaticFrameCache();let calls=0;
 await c.render(base,0,async()=>frame(0));c.clear();
 await c.render({...base,index:1},100,async()=>{calls++;return frame(1)});
 const abort=new AbortController();abort.abort();
 await assert.rejects(c.render({...base,index:2},200,async()=>frame(2),abort.signal),{name:'AbortError'});
 await c.render({...base,index:2},200,async()=>{calls++;return frame(2)});
 assert.equal(calls,2);
});
test('D8-B2.2 clearing pending render prevents stale cache publication',async()=>{
 const c=createStaticFrameCache();
 const pending=c.render(base,0,async()=>{c.clear();return frame(0)});
 await assert.rejects(pending,/cache cleared/);
 let calls=0;await c.render({...base,index:1},100,async()=>{calls++;return frame(1)});
 assert.equal(calls,1);
});
test('D8-B2.2 invalid render geometry fails closed',async()=>{
 const c=createStaticFrameCache();
 await assert.rejects(c.render(base,0,async()=>({...frame(0),pixels:new Uint8ClampedArray(1)})),/Invalid cached frame/);
});
