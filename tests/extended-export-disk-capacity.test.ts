import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {DEFAULT_RESERVE_BYTES,planExtendedExportDisk,preflightExtendedExportDisk}=require('../desktop/extended-export-disk-capacity.cjs');
const GiB=1024**3;
const options={directory:tmpdir(),totalFrames:3600*48000,encodedBytes:2*GiB};
const required=1382400000+3*GiB;
const stats=(available:number)=>async()=>({bavail:BigInt(available),bsize:1n});
test('B1-T01 exact legacy, primary and stretch storage plans',()=>{
 for(const [seconds,raw] of [[600,230400000],[3600,1382400000],[7200,2764800000]]){
  assert.deepEqual(planExtendedExportDisk({totalFrames:seconds*48000,encodedBytes:2*GiB}),{rawAudioBytes:raw,encodedBytes:2*GiB,reserveBytes:GiB,requiredBytes:raw+3*GiB});
 }
});
test('B1-T02 default and increased reserve',()=>{
 assert.equal(DEFAULT_RESERVE_BYTES,GiB);
 assert.equal(planExtendedExportDisk({...options,reserveBytes:2*GiB}).requiredBytes,required+GiB);
 assert.throws(()=>planExtendedExportDisk({...options,reserveBytes:GiB-1}),RangeError);
});
test('B1-T03 invalid inputs and overflow',()=>{
 for(const totalFrames of [0,-1,1.5,NaN,Infinity,7200*48000+1])assert.throws(()=>planExtendedExportDisk({...options,totalFrames}),RangeError);
 for(const encodedBytes of [0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER])assert.throws(()=>planExtendedExportDisk({...options,encodedBytes}),RangeError);
 for(const reserveBytes of [NaN,Infinity,Number.MAX_SAFE_INTEGER])assert.throws(()=>planExtendedExportDisk({...options,reserveBytes}),RangeError);
});
test('B1-T04 sufficient space and filesystem block calculation',async()=>{
 const result=await preflightExtendedExportDisk(options,async(directory:string,flags:unknown)=>{
  assert.equal(directory,options.directory);assert.deepEqual(flags,{bigint:true});
  return {bavail:BigInt(required),bsize:2n};
 });
 assert.equal(result.availableBytes,BigInt(required)*2n);
 assert.equal(result.requiredBytes,required);
});
test('B1-T05 exact boundary accepted',async()=>{
 assert.equal((await preflightExtendedExportDisk(options,stats(required))).availableBytes,BigInt(required));
});
test('B1-T06 one byte short rejected',async()=>{
 await assert.rejects(preflightExtendedExportDisk(options,stats(required-1)),{code:'ERR_EXPORT_DISK_SPACE'});
});
test('B1-T07 filesystem failure and invalid statistics fail closed',async()=>{
 const failure=new Error('filesystem unavailable');
 await assert.rejects(preflightExtendedExportDisk(options,async()=>{throw failure}),error=>error===failure);
 for(const invalid of [{bavail:-1n,bsize:1n},{bavail:1n,bsize:0n},{bavail:1,bsize:1}])await assert.rejects(preflightExtendedExportDisk(options,async()=>invalid),/Invalid filesystem capacity/);
 await assert.rejects(preflightExtendedExportDisk({...options,directory:'relative'},stats(required)),TypeError);
});
test('B1-T08 cancellation before and during inspection',async()=>{
 const before=new AbortController();before.abort();
 await assert.rejects(preflightExtendedExportDisk({...options,signal:before.signal},async()=>{assert.fail('inspection must not run')}),{name:'AbortError'});
 const during=new AbortController();
 await assert.rejects(preflightExtendedExportDisk({...options,signal:during.signal},async()=>{during.abort();return {bavail:BigInt(required),bsize:1n}}),{name:'AbortError'});
});
test('B1-T09 native filesystem inspection without large writes',async()=>{
 const result=await preflightExtendedExportDisk({directory:tmpdir(),totalFrames:1,encodedBytes:1}).catch((error:unknown)=>{
  // A genuinely low-space runner must reject rather than fail the test.
  assert.equal((error as NodeJS.ErrnoException).code,'ERR_EXPORT_DISK_SPACE');
  return null;
 });
 if(result){assert.equal(result.requiredBytes,GiB+9);assert.ok(result.availableBytes>=BigInt(result.requiredBytes));}
});
