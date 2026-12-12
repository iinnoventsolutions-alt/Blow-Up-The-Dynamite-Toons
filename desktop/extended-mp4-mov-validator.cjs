/** S2-B1 foundation: bounded top-level ISO BMFF inspection, not a completeness verdict. */
const fs=require('node:fs/promises');
const {validateExtendedEncodedBytes}=require('./extended-export-capacity.cjs');
async function inspectContainerLayout(file,{signal,inspectMetadata}={}){
 signal?.throwIfAborted();
 const handle=await fs.open(file,require('node:fs').constants.O_RDONLY|require('node:fs').constants.O_NOFOLLOW|require('node:fs').constants.O_NONBLOCK);
 try{
  const stat=await handle.stat();
  if(!stat.isFile())throw Error('Invalid container file');
  validateExtendedEncodedBytes(stat.size);
  const boxes=[];let offset=0;
  async function read(position,length){
   signal?.throwIfAborted();
   const b=Buffer.alloc(length);
   const {bytesRead}=await handle.read(b,0,length,position);
   signal?.throwIfAborted();
   if(bytesRead!==length)throw Error('Truncated container header');
   return b;
  }
  while(offset<stat.size){
   if(boxes.length>=4096||stat.size-offset<8)throw Error('Invalid container box boundary');
   const h=await read(offset,8);
   const type=h.toString('latin1',4,8);let size=h.readUInt32BE(0),header=8;
   if(size===1){
    if(stat.size-offset<16)throw Error('Truncated extended header');
    const n=(await read(offset+8,8)).readBigUInt64BE();
    if(n>BigInt(stat.size-offset))throw Error('Invalid extended box size');
    size=Number(n);header=16;
   }
   if(size===0)throw Error('Unsupported open-ended box');
   if(size<header||size>stat.size-offset)throw Error('Invalid container box size');
   if(type==='moof'||type==='uuid')throw Error('Unsupported container layout');
   boxes.push(Object.freeze({type,offset,size,header,payloadOffset:offset+header}));
   offset+=size;
  }
  for(const type of ['ftyp','moov','mdat']){
   const found=boxes.filter(b=>b.type===type);
   if(found.length!==1||found[0].size<=found[0].header)throw Error('Missing or duplicate '+type);
  }
  if(boxes[0].type!=='ftyp')throw Error('Invalid initial box');
  const metadata=inspectMetadata?await inspectMetadata({boxes,read}):undefined;
  const after=await handle.stat();
  if(after.size!==stat.size||after.mtimeMs!==stat.mtimeMs||after.ctimeMs!==stat.ctimeMs)throw Error('Container changed during inspection');
  signal?.throwIfAborted();
  return Object.freeze({bytes:stat.size,boxes:Object.freeze(boxes),...(inspectMetadata?{metadata}:{})});
 }finally{await handle.close();}
}
module.exports={inspectContainerLayout};
