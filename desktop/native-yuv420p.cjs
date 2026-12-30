/** SR.1-G6-C-R4: deterministic, limited-range BT.601 planar input for the Intel native sink. */
const {setImmediate:yieldTurn}=require('node:timers/promises');
const {exportCapacity}=require('./extended-export-capacity.cjs');

// Coefficients from the authenticated R3 planar reference, represented in millionths.
// Canvas supplies straight RGBA. Preserve its existing artwork/alpha handling: use RGB
// exactly as supplied (the existing FFmpeg RGB-to-YUV path discards alpha).
function luma(r,g,b){
 return Math.min(235,Math.max(16,Math.round(16+(256788*r+504129*g+97906*b)/1000000)));
}
async function rgbaToYuv420p(pixels,width,height,ensure){
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<2||height<2||width%2||height%2||
    Math.max(width,height)>exportCapacity.MAX_EDGE||width*height*4>exportCapacity.MAX_FRAME_BYTES)
  throw new RangeError('Invalid planar frame dimensions');
 const n=width*height;
 if(!(pixels instanceof Uint8Array)||pixels.byteLength!==n*4||typeof ensure!=='function')throw new TypeError('Invalid planar RGBA input');
 ensure();
 // One independent output buffer: all Y, then U, then V. Never reuse it while a pipe
 // callback is pending, including on cancellation. No intermediate frame-sized arrays.
 const output=Buffer.alloc(n+n/2);
 let u=n,v=n+n/4;
 for(let y=0;y<height;y+=2){
  if(y&&y%32===0){await yieldTurn();ensure();}
  const row=y*width;
  for(let x=0;x<width;x+=2){
   const a=row+x,b=a+width,pa=a*4,pb=b*4;
   const r0=pixels[pa],g0=pixels[pa+1],b0=pixels[pa+2];
   const r1=pixels[pa+4],g1=pixels[pa+5],b1=pixels[pa+6];
   const r2=pixels[pb],g2=pixels[pb+1],b2=pixels[pb+2];
   const r3=pixels[pb+4],g3=pixels[pb+5],b3=pixels[pb+6];
   output[a]=luma(r0,g0,b0);output[a+1]=luma(r1,g1,b1);
   output[b]=luma(r2,g2,b2);output[b+1]=luma(r3,g3,b3);
   // One chroma sample per 2x2 block. Average before rounding, not four rounded samples.
   const r=r0+r1+r2+r3,g=g0+g1+g2+g3,blue=b0+b1+b2+b3;
   output[u++]=Math.min(240,Math.max(16,Math.round(128+(-148223*r-290993*g+439216*blue)/4000000)));
   output[v++]=Math.min(240,Math.max(16,Math.round(128+(439216*r-367788*g-71427*blue)/4000000)));
  }
 }
 ensure();
 return output;
}
module.exports={rgbaToYuv420p};
