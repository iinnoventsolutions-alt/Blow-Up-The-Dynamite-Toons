/** Restricted nonfragmented FFmpeg metadata parser. Not a media completeness verdict. */
const MAX_METADATA=32*1024*1024;
function parseTrackMetadata(moov,{signal}={}){
 if(!Buffer.isBuffer(moov)||moov.length>MAX_METADATA)throw Error('Invalid metadata size');
 let budget=4096;
 function need(b,n){if(b.length<n)throw Error('Truncated metadata');}
 function children(b){
  const result=[];let pos=0;
  while(pos<b.length){
   signal?.throwIfAborted();
   if(--budget<0||b.length-pos<8)throw Error('Invalid metadata boundary');
   const size=b.readUInt32BE(pos),type=b.toString('latin1',pos+4,pos+8);
   if(size<8||size>b.length-pos)throw Error('Unsupported metadata box size');
   result.push({type,data:b.subarray(pos+8,pos+size)});pos+=size;
  }
  return result;
 }
 function one(list,type){const matches=list.filter(x=>x.type===type);if(matches.length!==1)throw Error('Missing or duplicate '+type);return matches[0].data;}
 function timing(b){
  need(b,20);const v=b[0];if(v!==0&&v!==1)throw Error('Unsupported timing version');
  need(b,v?32:20);const timescale=b.readUInt32BE(v?20:12),duration=v?b.readBigUInt64BE(24):BigInt(b.readUInt32BE(16));
  if(!timescale||!duration||duration>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Invalid timing');
  return {timescale,duration:Number(duration)};
 }
 const root=children(moov),movie=timing(one(root,'mvhd'));
 if(root.some(x=>x.type==='mvex'))throw Error('Fragmented metadata');
 const tracks=root.filter(x=>x.type==='trak').map(({data})=>{
  const tr=children(data),md=children(one(tr,'mdia')),h=one(md,'hdlr');need(h,12);
  const kind=h.toString('latin1',8,12);
  if(kind!=='vide'&&kind!=='soun')throw Error('Unexpected track');
  const media=timing(one(md,'mdhd')),table=children(one(children(one(md,'minf')),'stbl'));
  const desc=one(table,'stsd');need(desc,8);
  if(desc.readUInt32BE(0)!==0||desc.readUInt32BE(4)!==1)throw Error('Unsupported sample description');
  const entries=children(desc.subarray(8));if(entries.length!==1)throw Error('Invalid sample entry');
  const {type:codec,data:entry}=entries[0];
  let properties;
  if(kind==='vide'){
   need(entry,78);if(codec!=='avc1')throw Error('Unexpected video codec');
   properties={width:entry.readUInt16BE(24),height:entry.readUInt16BE(26)};
   if(!properties.width||!properties.height)throw Error('Invalid dimensions');
  }else{
   need(entry,28);const version=entry.readUInt16BE(8);
   if(codec!=='mp4a'||(version!==0&&version!==1))throw Error('Unsupported audio entry');
   // QuickTime AAC v1 layout observed in the restricted FFmpeg 7.1.5 MOV output.
   if(version===1){
    need(entry,44);
    if(entry.readUInt16BE(6)!==1||entry.readUInt16BE(16)!==2||entry.readUInt16BE(18)!==16||
       entry.readInt16BE(20)!==-2||entry.readUInt32BE(24)!==48000*65536||
       entry.readUInt32BE(28)!==1024||entry.readUInt32BE(32)!==0||
       entry.readUInt32BE(36)!==0||entry.readUInt32BE(40)!==2)throw Error('Unsupported QuickTime AAC fields');
    const extensions=children(entry.subarray(44));
    const wave=one(extensions,'wave'),chan=one(extensions,'chan');
    need(wave,8);need(chan,16);
    // Validate extension boundaries, not the AAC decoder configuration itself.
    children(wave);
   }
   properties={channels:entry.readUInt16BE(16),sampleRate:entry.readUInt32BE(24)/65536};
  }
  const sizes=one(table,'stsz');need(sizes,12);
  const count=sizes.readUInt32BE(8),fixed=sizes.readUInt32BE(4);
  if(sizes.readUInt32BE(0)!==0||!count||count>1000000||sizes.length!==12+(fixed?0:count*4))throw Error('Invalid sample sizes');
  const stts=one(table,'stts');need(stts,8);const runs=stts.readUInt32BE(4);
  if(stts.readUInt32BE(0)!==0||!runs||runs>1000000||stts.length!==8+runs*8)throw Error('Invalid sample timing');
  let samples=0n,ticks=0n;
  for(let i=0;i<runs;i++){
   if(i%1024===0)signal?.throwIfAborted();
   const n=stts.readUInt32BE(8+i*8),delta=stts.readUInt32BE(12+i*8);
   if(!n||!delta)throw Error('Invalid timing run');
   samples+=BigInt(n);ticks+=BigInt(n)*BigInt(delta);
  }
  if(samples!==BigInt(count)||ticks!==BigInt(media.duration))throw Error('Inconsistent sample timing');
  return Object.freeze({kind,codec,...properties,...media,sampleCount:count,hasEditList:tr.some(x=>x.type==='edts')});
 });
 if(tracks.filter(t=>t.kind==='vide').length!==1||tracks.filter(t=>t.kind==='soun').length>1)throw Error('Unexpected track count');
 return Object.freeze({movie:Object.freeze(movie),tracks:Object.freeze(tracks)});
}
module.exports={parseTrackMetadata,MAX_METADATA};
