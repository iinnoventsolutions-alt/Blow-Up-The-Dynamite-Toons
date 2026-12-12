import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createGuardedRendererDispatcher} from '../src/guarded-renderer-dispatcher.ts';
function fixture(){
 const identity={id:randomUUID(),revision:randomUUID()},replies:any[]=[];
 let closed=0,finish:((value:unknown)=>void)|undefined;
 const d=createGuardedRendererDispatcher(((project:any)=>({beginAudio:async()=>null,readAudio:async()=>({samples:new Float32Array(2)}),frame:async()=>new Promise(r=>{finish=r}),close(){closed++;finish?.(null);},stats(){return {project};}})) as any,m=>replies.push(m));
 const request=(kind:string,data?:unknown,patch={})=>({token:randomUUID(),...identity,kind,data,...patch});
 return {d,replies,request,closed:()=>closed};
}
test('guarded dispatcher validates envelopes and isolates session identity',async()=>{
 const {d,replies,request,closed}=fixture();
 await d.handle(request('open',{}, {token:'invalid'}));assert.equal(replies.length,0);
 await d.handle(request('open',{}));assert.equal(replies.at(-1).ok,true);
 await d.handle(request('open',{}));assert.equal(replies.at(-1).ok,false);
 await d.handle(request('close',null,{revision:randomUUID()}));assert.equal(replies.at(-1).ok,false);assert.equal(closed(),0);
 await d.handle(request('beginAudio',{totalFrames:48000}));assert.equal(replies.at(-1).ok,true);
 await d.handle(request('readAudio',{startFrame:-1}));assert.equal(replies.at(-1).ok,false);
 await d.handle(request('readAudio',{startFrame:0}));assert.ok(replies.at(-1).data.samples instanceof Float32Array);
 await d.handle(request('close'));assert.equal(closed(),1);assert.equal(d.stats().active,false);
 await d.handle(request('close'));assert.equal(replies.at(-1).ok,true);await d.dispose();
});
test('guarded dispatcher cancels pending frame before acknowledging close',async()=>{
 const {d,replies,request,closed}=fixture();
 await d.handle(request('open',{}));
 const frame=request('frame',{index:0}),pending=d.handle(frame);await Promise.resolve();
 await d.handle(request('frame',{index:1}));assert.equal(replies.at(-1).ok,false);
 const close=request('close');await d.handle(close);await pending;
 assert.equal(replies.some(r=>r.token===frame.token&&r.ok),false);
 assert.equal(replies.at(-1).token,close.token);assert.equal(replies.at(-1).ok,true);
 assert.equal(closed(),1);assert.equal(d.stats().active,false);
 await d.handle(request('open',{}));assert.equal(d.stats().active,true);await d.dispose();assert.equal(closed(),2);
});
test('guarded dispatcher retains session when cleanup throws and permits retry',async()=>{
 let attempts=0;const replies:any[]=[];
 const d=createGuardedRendererDispatcher((()=>({close(){if(++attempts===1)throw Error('cleanup');}})) as any,m=>replies.push(m));
 const identity={id:randomUUID(),revision:randomUUID()};
 const send=(kind:string,data?:unknown)=>d.handle({...identity,token:randomUUID(),kind,data});
 await send('open',{});await send('close');assert.equal(replies.at(-1).ok,false);assert.equal(d.stats().active,true);
 await send('close');assert.equal(replies.at(-1).ok,true);assert.equal(d.stats().active,false);await d.dispose();
});
