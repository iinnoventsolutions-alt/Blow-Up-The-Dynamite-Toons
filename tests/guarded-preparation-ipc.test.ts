import test from 'node:test';
import assert from 'node:assert/strict';
import ipcModule from '../desktop/guarded-preparation-ipc.cjs';
import prepModule from '../desktop/guarded-export-preparation.cjs';
const {registerGuardedPreparationIpc}=ipcModule;
const {createGuardedPreparation}=prepModule;
const request={projectId:'p',width:1920,height:1080,fps:24,outputName:'test.mp4',format:'mp4'};
function fixture(){
 const event={},handlers=new Map<string,(...args:any[])=>Promise<any>>();
 let binding:Promise<any>|null=null;
 registerGuardedPreparationIpc({ipcMain:{handle(name:string,fn:any){assert.ok(!handlers.has(name));handlers.set(name,fn);}},authenticate(e:unknown){if(e!==event)throw Error('Unauthorized');},getBinding:()=>binding});
 return {event,bind:(value:Promise<any>|null)=>{binding=value;},prepare:(e:unknown)=>handlers.get('guarded-export:prepare')!(e,'snapshot',request),cancel:(e:unknown)=>handlers.get('guarded-export:cancel-preparation')!(e,'id')};
}
test('guarded application IPC rejects disabled and unauthorized requests',async()=>{
 const f=fixture();
 await assert.rejects(f.prepare(f.event),/unavailable/);
 await assert.rejects(f.cancel(f.event),/unavailable/);
 f.bind(Promise.resolve(null));
 await assert.rejects(f.prepare(f.event),/unavailable/);
 await assert.rejects(f.prepare({}),/Unauthorized/);
 await assert.rejects(f.cancel({}),/Unauthorized/);
});
test('guarded application IPC rejects replaced asynchronous window binding',async()=>{
 const f=fixture();let resolve!:(value:any)=>void;
 f.bind(new Promise(r=>{resolve=r;}));
 const pending=f.prepare(f.event);
 f.bind(Promise.resolve(null));
 resolve({prepare(){assert.fail('Stale binding called');}});
 await assert.rejects(pending,/unavailable/);
});
test('guarded preparation rejects overlap and closure during destination selection',async()=>{
 let resolve!:(value:any)=>void;
 const event={};
 const preparation=createGuardedPreparation({runtime:{publish(){return 'revision';},begin(){assert.fail('Closed preparation reserved');}},dialog:{showSaveDialog(){return new Promise(r=>{resolve=r;});}},window:{},authenticate(e:unknown){assert.equal(e,event);}});
 const pending=preparation.prepare(event,'snapshot',request);
 await assert.rejects(preparation.prepare(event,'other',request),/unavailable/);
 preparation.close();
 resolve({canceled:false,filePath:'/tmp/test.mp4'});
 await assert.rejects(pending,/closed/);
});
test('guarded application IPC forwards snapshot and cancellation only to current binding',async()=>{
 const f=fixture(),calls:unknown[][]=[];
 f.bind(Promise.resolve({prepare(...args:unknown[]){calls.push(args);return {id:'id'};},cancel(...args:unknown[]){calls.push(args);}}));
 assert.deepEqual(await f.prepare(f.event),{id:'id'});
 await f.cancel(f.event);
 assert.deepEqual(calls,[[f.event,'snapshot',request],[f.event,'id']]);
});
