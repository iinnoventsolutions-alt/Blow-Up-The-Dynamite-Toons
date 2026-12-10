// Structural fixtures only; sample payloads are not decodable media.
function words(...v){const b=Buffer.alloc(v.length*4);v.forEach((n,i)=>b.writeUInt32BE(n,i*4));return b;}
function box(type,...parts){const p=Buffer.concat(parts),h=Buffer.alloc(8);h.writeUInt32BE(p.length+8);h.write(type,4);return Buffer.concat([h,p]);}
function fixture(geometry,hasAudio){
 const {width,height,fps,frameCount}=geometry;
 const ticks=Math.round(frameCount/fps*48000),ms=Math.round(frameCount/fps*1000);
 const audioCount=Math.ceil((ticks+1024)/1024),audioTicks=ticks+1024;
 const ftyp=box('ftyp',Buffer.from('isom0000')),mdat=box('mdat',Buffer.alloc((frameCount+(hasAudio?audioCount:0))*4)),start=ftyp.length+8;
 function track(a){
  const entry=Buffer.alloc(a?28:78),h=Buffer.alloc(12);h.write(a?'soun':'vide',8);
  if(a){entry.writeUInt16BE(2,16);entry.writeUInt32BE(48000*65536,24);}else{entry.writeUInt16BE(width,24);entry.writeUInt16BE(height,26);}
  const count=a?audioCount:frameCount,delta=1000;
  const timing=a?words(0,2,count-1,1024,1,audioTicks-(count-1)*1024):words(0,1,count,delta);
  const edit=a?box('edts',box('elst',words(0,1,ms,1024,65536))):Buffer.alloc(0);
  return box('trak',edit,box('mdia',box('mdhd',words(0,0,0,a?48000:fps*1000,a?audioTicks:count*delta)),box('hdlr',h),box('minf',box('stbl',box('stsd',words(0,1),box(a?'mp4a':'avc1',entry)),box('stsz',words(0,4,count)),box('stts',timing),box('stsc',words(0,1,1,count,1)),box('stco',words(0,1,start+(a?frameCount*4:0)))))));
 }
 return Buffer.concat([ftyp,mdat,box('moov',box('mvhd',words(0,0,0,1000,ms)),track(false),...(hasAudio?[track(true)]:[]))]);
}
module.exports={fixture};
