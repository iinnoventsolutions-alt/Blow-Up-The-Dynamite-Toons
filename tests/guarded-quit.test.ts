import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import quit from '../desktop/guarded-quit.cjs';
import recovery from '../desktop/guarded-window-recovery.cjs';
function fixture(enabled=true){
 const q=recovery.createGuardedWindowRecovery(),app=new EventEmitter();let window=true,closes=0,exits=0;const errors:unknown[]=[];
 function request(){let prevented=false;app.emit('before-quit',{preventDefault(){prevented=true;}});if(!prevented)exits++;return prevented;}
 Object.assign(app,{quit:request});
 const c=quit.createGuardedQuit({app,recovery:q,enabled:()=>enabled,hasWindow:()=>window,requestClose(){closes++;},onFailure(e:unknown){errors.push(e);}});
 return {q,c,request,errors,close(){window=false;},stats:()=>({closes,exits}),flush:()=>new Promise<void>(r=>setImmediate(r))};
}
test('guarded quit preserves inactive route behavior',()=>{
 const f=fixture(false);assert.equal(f.request(),false);assert.deepEqual(f.stats(),{closes:0,exits:1});
});
test('guarded quit delegates unsaved window confirmation without premature retirement',async()=>{
 const f=fixture();assert.equal(f.request(),true);await f.flush();assert.deepEqual(f.stats(),{closes:1,exits:0});assert.equal(f.c.pending(),false);
 // Cancel leaves the window open; a subsequent request can ask again.
 assert.equal(f.request(),true);assert.equal(f.stats().closes,2);
});
test('guarded quit waits for retired runtime and coalesces duplicate requests',async()=>{
 const f=fixture();let release:()=>void=()=>{};const gate=new Promise<void>(r=>{release=r;});let disposed=0;
 const retiring=f.q.retire(Promise.resolve({async dispose(){await gate;disposed++;}}));
 f.close();assert.equal(f.request(),true);assert.equal(f.request(),true);await f.flush();assert.equal(f.c.pending(),true);assert.equal(f.stats().exits,0);
 release();await retiring;await f.flush();assert.equal(disposed,1);assert.equal(f.stats().exits,1);assert.equal(f.q.stats().pending,0);
});
test('guarded quit cleanup failure blocks termination and permits retry',async()=>{
 const f=fixture();let attempts=0;
 await assert.rejects(f.q.retire(Promise.resolve({async dispose(){if(++attempts<3)throw Error('Cleanup failed');}})),/Cleanup failed/);
 f.close();f.request();await f.flush();assert.equal(f.stats().exits,0);assert.equal(f.errors.length,1);assert.equal(f.q.stats().pending,1);assert.equal(f.c.pending(),false);
 f.request();await f.flush();assert.equal(f.stats().exits,1);assert.equal(f.q.stats().pending,0);assert.equal(attempts,3);
});
test('guarded quit without retired ownership resumes orderly termination',async()=>{
 const f=fixture();f.close();assert.equal(f.request(),true);await f.flush();assert.equal(f.stats().exits,1);assert.equal(f.errors.length,0);
});
