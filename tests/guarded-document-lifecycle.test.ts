import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import lifecycle from '../desktop/guarded-document-lifecycle.cjs';
import recovery from '../desktop/guarded-window-recovery.cjs';
function fixture(){
 const window=Object.assign(new EventEmitter(),{webContents:new EventEmitter()});
 const q=recovery.createGuardedWindowRecovery(),events:string[]=[],errors:unknown[]=[],lives:Array<()=>boolean>=[];
 let gate:Promise<void>|undefined;
 const c=lifecycle.createGuardedDocumentLifecycle({window,recovery:q,
  createRuntime(live:()=>boolean){const id=lives.push(live);events.push('create'+id);return {enabled:true,disconnect(){events.push('disconnect'+id);},async dispose(){await gate;events.push('dispose'+id);}};},
  createPreparation(){return {close(){events.push('close');}};},
  onBinding(){},onError(e:unknown){errors.push(e);}
 });
 return {window,q,c,events,errors,lives,hold(p:Promise<void>){gate=p;},load(){window.webContents.emit('did-finish-load');},navigate(){window.webContents.emit('did-start-navigation',{}, {isMainFrame:true,isSameDocument:false});}};
}
test('guarded document replacement invalidates old ownership before cleanup and reactivation',async()=>{
 const f=fixture();f.load();await f.c.binding();let release:()=>void=()=>{};f.hold(new Promise<void>(r=>{release=r;}));
 f.navigate();assert.equal(f.c.binding(),null);assert.equal(f.lives[0](),false);
 f.load();const next=f.c.binding();await new Promise<void>(r=>setImmediate(r));assert.equal(f.lives.length,1);
 release();await next;assert.deepEqual(f.events,['create1','close','disconnect1','dispose1','create2']);assert.equal(f.lives[1](),true);assert.deepEqual(f.errors,[]);
});
test('guarded document ignores subframe and same-document navigation',async()=>{
 const f=fixture();f.load();const first=f.c.binding();await first;
 f.window.webContents.emit('did-start-navigation',{}, {isMainFrame:false,isSameDocument:false});
 f.window.webContents.emit('did-start-navigation',{}, {isMainFrame:true,isSameDocument:true});
 f.window.webContents.emit('did-start-navigation',{},'file:///app',true,true);
 f.load();assert.equal(f.c.binding(),first);assert.equal(f.lives[0](),true);
});
test('guarded document crash retires ownership and reload restores it',async()=>{
 const f=fixture();f.load();await f.c.binding();f.window.webContents.emit('render-process-gone');assert.equal(f.c.binding(),null);
 f.load();await f.c.binding();assert.equal(f.lives[0](),false);assert.equal(f.lives[1](),true);
});
test('guarded document close during initialization prevents replacement activation',async()=>{
 const f=fixture();f.load();const first=f.c.binding();f.window.emit('closed');assert.equal(await first,null);await f.q.recover();
 f.load();assert.equal(f.c.binding(),null);assert.equal(f.lives.length,0);assert.equal(f.q.stats().pending,0);
});
test('guarded document positional main-frame navigation retires once',async()=>{
 const f=fixture();f.load();await f.c.binding();f.window.webContents.emit('did-start-navigation',{},'file:///app',false,true);f.window.emit('closed');await f.q.recover();
 assert.deepEqual(f.events,['create1','close','disconnect1','dispose1']);assert.equal(f.c.binding(),null);
});
