/** Validate restricted nonfragmented sample tables; payload decoding is out of scope. */
const MAX_ENTRIES=1000000;
function validateSampleMap({stsz,stsc,stco,co64,mediaStart,mediaEnd,signal,onChunk}){
 signal?.throwIfAborted();
 if(!Number.isSafeInteger(mediaStart)||!Number.isSafeInteger(mediaEnd)||mediaStart<0||mediaEnd<=mediaStart||mediaEnd>12*1024**3)throw Error('Invalid media boundaries');
 function header(b,min){if(!Buffer.isBuffer(b)||b.length<min||b.readUInt32BE(0)!==0)throw Error('Invalid sample table');}
 function count(b,at){const n=b.readUInt32BE(at);if(!n||n>MAX_ENTRIES)throw Error('Invalid table count');return n;}
 header(stsz,12);const fixed=stsz.readUInt32BE(4),samples=count(stsz,8);
 if(stsz.length!==12+(fixed?0:4*samples))throw Error('Invalid sample size table length');
 header(stsc,8);const runs=count(stsc,4);
 if(stsc.length!==8+12*runs)throw Error('Invalid chunk mapping length');
 if((stco==null)===(co64==null))throw Error('Expected exactly one offset table');
 const offsets=stco??co64,stride=stco==null?8:4;
 header(offsets,8);const chunks=count(offsets,4);
 if(offsets.length!==8+stride*chunks||runs>chunks)throw Error('Invalid offset table length');
 let previous=0;
 for(let i=0;i<runs;i++){
  if(i%1024===0)signal?.throwIfAborted();
  const at=8+i*12,first=stsc.readUInt32BE(at),n=stsc.readUInt32BE(at+4),desc=stsc.readUInt32BE(at+8);
  if((i===0&&first!==1)||first<=previous||first>chunks||!n||n>samples||desc!==1)throw Error('Invalid chunk mapping run');
  previous=first;
 }
 let sample=0,run=0,lastEnd=mediaStart;
 for(let i=0;i<chunks;i++){
  if(i%1024===0)signal?.throwIfAborted();
  if(run+1<runs&&stsc.readUInt32BE(8+(run+1)*12)===i+1)run++;
  const n=stsc.readUInt32BE(12+run*12);
  if(n>samples-sample)throw Error('Too many mapped samples');
  const at=8+i*stride;
  const raw=stride===8?offsets.readBigUInt64BE(at):BigInt(offsets.readUInt32BE(at));
  if(raw<BigInt(mediaStart)||raw>=BigInt(mediaEnd))throw Error('Chunk offset outside media');
  const start=Number(raw);let bytes=0;
  if(fixed){bytes=fixed*n;sample+=n;}
  else for(let j=0;j<n;j++){
   if(sample%1024===0)signal?.throwIfAborted();
   const size=stsz.readUInt32BE(12+4*sample++);if(!size)throw Error('Empty sample');bytes+=size;
  }
  if(!Number.isSafeInteger(bytes)||bytes>mediaEnd-start||start<lastEnd)throw Error('Overlapping or truncated media chunk');
  lastEnd=start+bytes;
  onChunk?.(start,lastEnd);
 }
 if(sample!==samples)throw Error('Unmapped samples');
 signal?.throwIfAborted();
 return Object.freeze({sampleCount:samples,chunkCount:chunks,lastEnd});
}
module.exports={validateSampleMap};
