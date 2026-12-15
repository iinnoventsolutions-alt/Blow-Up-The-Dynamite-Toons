const {inspectContainerLayout}=require('./extended-mp4-mov-validator.cjs');
const {parseTrackMetadata,MAX_METADATA}=require('./extended-mp4-mov-track-metadata.cjs');
const {validateSampleMap}=require('./extended-mp4-mov-sample-map.cjs');
const {planExtendedExport}=require('./extended-export-capacity.cjs');
async function validateExtendedContainer(file,{geometry,hasAudio,signal}){
 const plan=planExtendedExport({...geometry,hasAudio});
 const expected=geometry.frameCount/geometry.fps;
 const result=await inspectContainerLayout(file,{signal,inspectMetadata:async({boxes,read})=>{
  const moov=boxes.find(b=>b.type==='moov'),mdat=boxes.find(b=>b.type==='mdat');
  if(moov.size-moov.header>MAX_METADATA)throw Error('Metadata exceeds budget');
  const data=await read(moov.payloadOffset,moov.size-moov.header);
  const metadata=parseTrackMetadata(data,{signal});
  function children(b){const a=[];for(let i=0;i<b.length;){signal?.throwIfAborted();if(b.length-i<8||a.length>=4096)throw Error('Invalid nested box');const n=b.readUInt32BE(i);if(n<8||n>b.length-i)throw Error('Invalid nested size');a.push({type:b.toString('latin1',i+4,i+8),data:b.subarray(i+8,i+n)});i+=n;}return a;}
  function get(a,type,optional=false){const m=a.filter(x=>x.type===type);if(optional&&!m.length)return undefined;if(m.length!==1)throw Error('Missing or duplicate '+type);return m[0].data;}
  const tracks=children(data).filter(x=>x.type==='trak');
  if(metadata.tracks.length!==(hasAudio?2:1))throw Error('Unexpected audio presence');
  const ranges=[];
  const movie=metadata.movie;
  function near(actual,target,tolerance){if(!Number.isFinite(actual)||Math.abs(actual-target)>tolerance)throw Error('Unexpected presentation duration');}
  near(movie.duration/movie.timescale,expected,1/movie.timescale+1/48000);
  for(let i=0;i<tracks.length;i++){
   const t=metadata.tracks[i],tr=children(tracks[i].data),md=children(get(tr,'mdia')),table=children(get(children(get(md,'minf')),'stbl'));
   const offsets=get(table,'stco',true),wide=get(table,'co64',true);
   const chunks=(offsets??wide);if(!chunks||chunks.length<8)throw Error('Missing chunk offsets');
   const count=chunks.readUInt32BE(4);if(count>1000000)throw Error('Too many chunks');
   const range=new Float64Array(count*2);let k=0;
   validateSampleMap({stsz:get(table,'stsz'),stsc:get(table,'stsc'),stco:offsets,co64:wide,mediaStart:mdat.payloadOffset,mediaEnd:mdat.offset+mdat.size,signal,onChunk:(a,b)=>{range[k++]=a;range[k++]=b;}});
   ranges.push(range);
   const audio=t.kind==='soun';
   if(audio){if(!hasAudio||t.channels!==2||t.sampleRate!==48000)throw Error('Unexpected audio properties');}
   else if(t.width!==geometry.width||t.height!==geometry.height||t.sampleCount!==geometry.frameCount)throw Error('Unexpected video properties');
   const target=audio?plan.audioFrames/48000:expected;
   const edts=get(tr,'edts',true);
   let presented=t.duration/t.timescale;
   if(edts){
    const e=get(children(edts),'elst');
    if(e.length<8||e[0]>1||e.readUIntBE(1,3)!==0||e.readUInt32BE(4)!==1||e.length!==(e[0]?28:20))throw Error('Unsupported edit list');
    const v=e[0],duration=v?e.readBigUInt64BE(8):BigInt(e.readUInt32BE(8)),start=v?e.readBigInt64BE(16):BigInt(e.readInt32BE(12));
    if(e.readUInt32BE(v?24:16)!==65536||start<0n||start>BigInt(t.duration)||duration>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Invalid edit');
    presented=Number(duration)/movie.timescale;
    if(Number(start)/t.timescale+presented>t.duration/t.timescale+1/movie.timescale)throw Error('Edit exceeds media duration');
    if(audio&&(Number(start)/t.timescale>2048/48000||t.duration/t.timescale-Number(start)/t.timescale-presented>2048/48000+1/movie.timescale))throw Error('Excess audio priming or padding');
   }
   near(presented,target,1/movie.timescale+1/t.timescale);
   if(!audio)near(t.duration/t.timescale,target,1/t.timescale+1/movie.timescale);
  }
  if(ranges.length===2){const [a,b]=ranges;let i=0,j=0;while(i<a.length&&j<b.length){signal?.throwIfAborted();if(a[i+1]<=b[j])i+=2;else if(b[j+1]<=a[i])j+=2;else throw Error('Cross-track chunk overlap');}}
  return metadata;
 }});
 return Object.freeze({bytes:result.bytes,...result.metadata});
}
module.exports={validateExtendedContainer};
