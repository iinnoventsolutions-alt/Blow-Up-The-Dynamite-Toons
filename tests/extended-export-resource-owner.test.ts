import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createExtendedExportResourceOwner:createOwner}=require('../desktop/extended-export-resource-owner.cjs');

test('B1-T01 registration and validation',async()=>{
 const owner=createOwner();
 for(const label of ['', '  ', null])assert.throws(()=>owner.register(label,()=>{}),TypeError);
 assert.throws(()=>owner.register('file',null),TypeError);
 const a=owner.register('file',()=>{}),b=owner.register('file',()=>{});
 assert.notEqual(a,b);assert.ok(Object.isFrozen(a));
 assert.deepEqual(owner.stats(),{sealed:false,pending:false,owned:2});
 await owner.dispose();assert.equal(owner.stats().owned,0);
});
test('B1-T02 reverse order cleanup',async()=>{
 const owner=createOwner(),order:string[]=[];
 for(const label of ['directory','file','process'])owner.register(label,async()=>{order.push(label)});
 await owner.dispose();assert.deepEqual(order,['process','file','directory']);
});
test('B1-T03 ownership transfer',async()=>{
 const owner=createOwner(),receiver=createOwner();let calls=0;
 const cleanup=()=>{calls++};
 const token=owner.register('artifact',cleanup);
 assert.throws(()=>owner.transfer({}),TypeError);
 receiver.register('artifact',cleanup);owner.transfer(token);
 assert.throws(()=>owner.transfer(token),TypeError);
 await owner.dispose();assert.equal(calls,0);
 await receiver.dispose();assert.equal(calls,1);
});
test('B1-T04 repeated disposal safety',async()=>{
 const owner=createOwner();let calls=0;
 owner.register('file',()=>{calls++});
 await owner.dispose();await owner.dispose();
 assert.equal(calls,1);assert.deepEqual(owner.stats(),{sealed:true,pending:false,owned:0});
});
test('B1-T05 concurrent disposal protection',async()=>{
 const owner=createOwner();let calls=0,release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve});
 owner.register('process',async()=>{calls++;await gate});
 const first=owner.dispose(),second=owner.dispose();
 assert.equal(first,second);
 await Promise.resolve();
 assert.equal(calls,1);assert.deepEqual(owner.stats(),{sealed:true,pending:true,owned:1});
 release();await Promise.all([first,second]);
 assert.equal(calls,1);assert.equal(owner.stats().owned,0);
});
test('B1-T06 failed cleanup retains ownership',async()=>{
 const owner=createOwner(),failure=new Error('close failed');
 owner.register('file',()=>{throw failure});
 await assert.rejects(owner.dispose(),(error:unknown)=>{
  assert.ok(error instanceof AggregateError);
  assert.equal(error.errors.length,1);assert.equal(error.errors[0].cause,failure);
  assert.match(error.errors[0].message,/file/);return true;
 });
 assert.deepEqual(owner.stats(),{sealed:true,pending:false,owned:1});
});
test('B1-T07 retry skips successful cleanup',async()=>{
 const owner=createOwner();let attempts=0,completed=0;
 owner.register('file',()=>{if(++attempts===1)throw new Error('busy')});
 owner.register('process',()=>{completed++});
 await assert.rejects(owner.dispose(),AggregateError);
 assert.equal(owner.stats().owned,1);
 await owner.dispose();await owner.dispose();
 assert.equal(attempts,2);assert.equal(completed,1);assert.equal(owner.stats().owned,0);
});
test('B1-T08 dependency protection after failure',async()=>{
 const owner=createOwner(),order:string[]=[];let attempts=0;
 owner.register('directory',()=>{order.push('directory')});
 owner.register('process',()=>{order.push('process');if(++attempts===1)throw new Error('still running')});
 await assert.rejects(owner.dispose(),AggregateError);
 assert.deepEqual(order,['process']);assert.equal(owner.stats().owned,2);
 await owner.dispose();assert.deepEqual(order,['process','process','directory']);
});
test('B1-T09 original failure preservation',async()=>{
 const original=new Error('export failed'),cleanup=new Error('cleanup failed');
 const a=createOwner();a.register('file',()=>{});
 await assert.rejects(a.fail(original),(error:unknown)=>error===original);
 assert.equal(a.stats().owned,0);
 const b=createOwner();let attempts=0;
 b.register('file',()=>{if(++attempts===1)throw cleanup});
 await assert.rejects(b.fail(original),(error:unknown)=>{
  assert.ok(error instanceof AggregateError);assert.equal(error.cause,original);
  assert.equal(error.errors.length,2);assert.equal(error.errors[0],original);
  assert.equal(error.errors[1].cause,cleanup);return true;
 });
 assert.equal(b.stats().owned,1);await b.dispose();assert.equal(b.stats().owned,0);
});
test('B1-T10 sealing rejects registration and transfer',async()=>{
 const owner=createOwner();const token=owner.register('file',()=>{});
 const pending=owner.dispose();
 assert.throws(()=>owner.register('late',()=>{}),/sealed/);
 assert.throws(()=>owner.transfer(token),/sealed/);
 await pending;
 assert.throws(()=>owner.register('late',()=>{}),/sealed/);
 assert.throws(()=>owner.transfer(token),/sealed/);
 assert.equal(owner.stats().owned,0);
});
