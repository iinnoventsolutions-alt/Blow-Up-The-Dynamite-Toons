import { contourFromPoints, eraserApplies, eraserMatrix, identityEraseMatrix, textFont } from './artwork';
import { panelImagesReady as imagesReady } from './image-readiness';
import { cameraAt } from './model';
import { cameraCorners, localPanelStart, type CameraPose } from './camera';
import type { EraserMatrix, Layer, Panel, Project, Stroke, Scene } from './model';
const images = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<void>>();
const scratchCanvases = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
/** True only when every embedded image used by this panel has decoded. */
export function panelImagesReady(panel: Panel): boolean {
  return imagesReady(panel, images);
}
export async function preloadImages(panel: Panel): Promise<void> {
  await Promise.all(panel.layers.flatMap(l=>[l.image,...l.strokes.filter(s=>s.tool==='image').map(s=>s.source)]).filter((source):source is string=>!!source&&!images.has(source)).map(source => {
    if (!pending.has(source)) pending.set(source, new Promise<void>((resolve, reject) => {
      const image = new Image();
      image.onload = () => { images.set(source, image); pending.delete(source); resolve(); };
      image.onerror = () => { pending.delete(source); reject(new Error('An embedded image could not be decoded.')); };
      image.src = source;
    }));
    return pending.get(source)!;
  }));
}
const textureTiles=new Map<string,HTMLCanvasElement>();
function texturePaint(ctx:CanvasRenderingContext2D,stroke:Stroke):CanvasPattern|string {if(!stroke.texture||stroke.texture==='solid')return stroke.color;const key=`${stroke.color}:${stroke.texture}`;let tile=textureTiles.get(key);if(!tile){tile=document.createElement('canvas');tile.width=tile.height=32;const t=tile.getContext('2d')!;const rgb=[1,3,5].map(i=>parseInt(stroke.color.slice(i,i+2),16));const pixels=t.createImageData(32,32);let seed=1789;for(let i=0;i<1024;i++){seed=(seed*1664525+1013904223)>>>0;pixels.data.set([...rgb,stroke.texture==='chalk'?(seed%5?220:30):60+seed%196],i*4);}t.putImageData(pixels,0,0);textureTiles.set(key,tile);}const pattern=ctx.createPattern(tile,'repeat');pattern?.setTransform(new DOMMatrix().scale(Math.max(.1,stroke.size/32)));return pattern||stroke.color;}
export function paintStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
 ctx.save();ctx.globalAlpha=stroke.opacity??1;ctx.globalCompositeOperation=stroke.tool==='eraser'?'destination-out':'source-over';ctx.strokeStyle=ctx.fillStyle=texturePaint(ctx,stroke);ctx.lineCap=stroke.cap||'round';ctx.lineJoin=stroke.join||'round';
 const path=(points:Stroke['points'],close=true)=>{points.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1]));if(close)ctx.closePath();};
 if(stroke.tool==='text'){const [a,b]=stroke.points;ctx.translate(a[0],a[1]);ctx.rotate((stroke.rotation||0)*Math.PI/180);ctx.scale(stroke.textScaleX||1,1);ctx.fontKerning=stroke.autoKern===false?'none':'auto';ctx.font=textFont(stroke);ctx.textBaseline='top';ctx.textAlign=stroke.align||'left';const width=Math.abs(b[0]-a[0])/(stroke.textScaleX||1);const anchor=stroke.align==='center'?width/2:stroke.align==='right'?width:0;let row=0;for(const line of (stroke.text||'').split('\n')){if(!stroke.tracking)ctx.fillText(line,anchor+(row===0?(stroke.indent||0):0),row*(stroke.fontSize||48)*(stroke.lineSpacing||1.2));else{const chars=[...line],total=chars.reduce((n,c)=>n+ctx.measureText(c).width,0)+(chars.length-1)*(stroke.tracking||0);let x=anchor+(row===0?(stroke.indent||0):0)-(stroke.align==='center'?total/2:stroke.align==='right'?total:0);ctx.textAlign='left';for(const c of chars){ctx.fillText(c,x,row*(stroke.fontSize||48)*(stroke.lineSpacing||1.2));x+=ctx.measureText(c).width+(stroke.tracking||0);}}row++;}}
 else if(stroke.tool==='image'){const im=images.get(stroke.source!);if(im){const [a,b]=stroke.points;ctx.translate(a[0],a[1]);ctx.rotate((stroke.rotation||0)*Math.PI/180);ctx.drawImage(im,0,0,b[0]-a[0],b[1]-a[1]);}}
 else if(stroke.contours||stroke.tool==='brush'||stroke.tool==='fill') {ctx.beginPath();for(const contour of stroke.contours||[contourFromPoints(stroke.points,stroke.size)])path(contour);ctx.fill(stroke.tool==='fill'?'evenodd':'nonzero');}
 else if(stroke.tool==='shape'){ctx.beginPath();const [a,b]=stroke.points;if(stroke.outline)path(stroke.outline);else if(stroke.shape==='ellipse')ctx.ellipse((a[0]+b[0])/2,(a[1]+b[1])/2,Math.abs(b[0]-a[0])/2,Math.abs(b[1]-a[1])/2,0,0,Math.PI*2);else if(stroke.shape==='line')path(stroke.points,false);else ctx.rect(Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.abs(b[0]-a[0]),Math.abs(b[1]-a[1]));if(stroke.fill){ctx.fillStyle=stroke.fill;ctx.fill();}ctx.lineWidth=stroke.size;ctx.stroke();}
 else {const points=stroke.points,start=stroke.capStart||stroke.cap||'round',end=stroke.capEnd||stroke.cap||'round';if(points.length>1&&points.every(p=>p[2]===points[0][2])){ctx.lineCap='butt';ctx.lineWidth=stroke.size*points[0][2];ctx.beginPath();path(points,false);ctx.stroke();for(const [p,q,cap] of [[points[0],points[1],start],[points.at(-1)!,points.at(-2)!,end]] as const){const r=stroke.size*p[2]/2,a=Math.atan2(p[1]-q[1],p[0]-q[0]);ctx.save();ctx.translate(p[0],p[1]);ctx.rotate(a);ctx.beginPath();if(cap==='round'){ctx.arc(0,0,r,-Math.PI/2,Math.PI/2);ctx.closePath();ctx.fill();}else if(cap==='square')ctx.fillRect(0,-r,r,r*2);ctx.restore();}}else{ctx.beginPath();path(contourFromPoints(points,stroke.size,start,end));ctx.fill();}}

 ctx.restore();
}
function paintLayerImage(ctx:CanvasRenderingContext2D,layer:Layer,project:Project){
 if(layer.image&&images.has(layer.image)){const im=images.get(layer.image)!,scale=Math.min(project.width/im.width,project.height/im.height);ctx.drawImage(im,(project.width-im.width*scale)/2,(project.height-im.height*scale)/2,im.width*scale,im.height*scale);}
}
function paintErase(ctx:CanvasRenderingContext2D,stroke:Stroke,matrix:EraserMatrix){
 ctx.save();ctx.transform(...matrix);paintStroke(ctx,stroke);ctx.restore();
}
type MaskRef={stroke:Stroke;matrix:EraserMatrix;key:string};
type ScopedPaint={kind:'open';mask:MaskRef;own:boolean}|{kind:'close'}|{kind:'art';stroke?:Stroke};
type PaintGroup={mask?:MaskRef;hasPaint:boolean;own:boolean};
type PaintItem={stroke?:Stroke;masks?:MaskRef[];count:number};

/** Preserve chronological compositing: consecutive artwork with a common
 * outer erasure is composited together BEFORE that cut is applied. Merely
 * applying the same translucent eraser to each stroke independently changes
 * the overlap's alpha. A transformed owner splits its run; unrelated art
 * retains the original coordinates and ordering. */
function scopedPaintPlan(layer:Layer){
 const global:{index:number;mask:MaskRef}[]=[],special=new Map<string,{index:number;mask:MaskRef}[]>();
 const add=(id:string,index:number,stroke:Stroke,matrix:EraserMatrix)=>{
  const entry={index,mask:{stroke,matrix,key:stroke.id+':'+matrix.join(',')}};
  const list=special.get(id);if(list)list.push(entry);else special.set(id,[entry]);
 };
 // Default chains share one immutable reverse-chronological list. Only
 // explicitly scoped or transformed objects need a separate merged chain.
 for(let index=layer.strokes.length-1;index>=0;index--){
  const stroke=layer.strokes[index];if(stroke.tool!=='eraser')continue;
  const transformed=new Map((stroke.eraseTransforms??[]).map(t=>[t.id,t.matrix]));
  if(stroke.eraseTargets){
   for(const id of stroke.eraseTargets)add(id,index,stroke,transformed.get(id)??identityEraseMatrix());
  }else{
   const matrix=identityEraseMatrix();global.push({index,mask:{stroke,matrix,key:stroke.id+':'+matrix.join(',')}});
   for(const [id,matrix] of transformed)add(id,index,stroke,matrix);
  }
 }
 let globalCount=global.length,previousDefault=false;
 const plan:ScopedPaint[]=[],items:PaintItem[]=[],groups:PaintGroup[]=[{hasPaint:false,own:false}];
 const opened=new Map<string,MaskRef>(),split=new Map<string,MaskRef>();
 let owned=0,maxOwned=0;
 function close(){
  const group=groups.pop()!;if(group.own)owned--;
  groups.at(-1)!.hasPaint=true;plan.push({kind:'close'});
 }
 function art(index:number,stroke?:Stroke){
  while(globalCount&&global[globalCount-1].index<=index)globalCount--;
  const own=stroke?special.get(stroke.id):undefined;
  let masks:MaskRef[]|undefined;
  if(own){
   masks=[];let g=0,o=0;
   while(g<globalCount||o<own.length){
    const shared=global[g],specific=own[o];
    if(specific&&(g>=globalCount||specific.index>=shared.index)){
     masks.push(specific.mask);o++;
     if(g<globalCount&&specific.index===shared.index)g++;
    }else{masks.push(shared.mask);g++;}
   }
  }
  const count=masks?.length??globalCount;
  const maskAt=(i:number)=>masks?masks[i]:global[i].mask;
  let shared=0;
  if(!own&&previousDefault)shared=Math.min(count,groups.length-1);
  else while(shared<count&&shared+1<groups.length&&groups[shared+1].mask?.key===maskAt(shared).key)shared++;
  while(groups.length>shared+1)close();
  for(let i=shared;i<count;i++){
   const mask=maskAt(i),isolated=groups.at(-1)!.hasPaint;
   groups.push({mask,own:isolated,hasPaint:false});plan.push({kind:'open',mask,own:isolated});
   if(opened.has(mask.key))split.set(mask.key,mask);else opened.set(mask.key,mask);
   if(isolated)maxOwned=Math.max(maxOwned,++owned);
  }
  previousDefault=!own;
  plan.push({kind:'art',stroke});items.push({stroke,masks,count});groups.at(-1)!.hasPaint=true;
 }
 if(layer.image)art(-1);
 layer.strokes.forEach((stroke,index)=>{if(stroke.tool!=='eraser')art(index,stroke);});
 while(groups.length>1)close();
 return {plan,maxOwned,items,global:global.map(entry=>entry.mask),split:[...split.values()],maskCount:opened.size};
}
function compositeCanvas(ctx:CanvasRenderingContext2D,canvas:HTMLCanvasElement,x=0,y=0){
 ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';ctx.drawImage(canvas,x,y);ctx.restore();
}
/** A bounded set of reusable group surfaces; tiles are used only for unusually
 * deep groups to avoid allocating a full viewport per nested mask. Every tile
 * retains the identical project-to-device transform and mask order. */
function paintScopedLayer(ctx:CanvasRenderingContext2D,layer:Layer,project:Project){
 const layout=scopedPaintPlan(layer),{plan,maxOwned}=layout,w=ctx.canvas.width,h=ctx.canvas.height,base=ctx.getTransform();
 const budget=16777216;
 const tiled=maxOwned*w*h>budget;
 const side=tiled?Math.max(1,Math.floor(Math.sqrt(budget/(maxOwned+1)))):Math.max(w,h);
 const free:HTMLCanvasElement[]=[];
 function surface(width:number,height:number,x:number,y:number){
  const c=free.pop()??document.createElement('canvas');
  if(c.width!==width||c.height!==height){c.width=width;c.height=height;}
  const t=c.getContext('2d')!;t.setTransform(1,0,0,1,0,0);t.clearRect(0,0,width,height);
  t.setTransform(base.a,base.b,base.c,base.d,base.e-x,base.f-y);return t;
 }
 for(let y=0;y<h;y+=side)for(let x=0;x<w;x+=side){
  const width=Math.min(side,w-x),height=Math.min(side,h-y);
  const root=tiled?surface(width,height,x,y):ctx;
  const stack:{ctx:CanvasRenderingContext2D;mask?:MaskRef;own:boolean}[]=[{ctx:root,own:false}];
  for(const op of plan){
   const current=stack.at(-1)!;
   if(op.kind==='art'){if(op.stroke)paintStroke(current.ctx,op.stroke);else paintLayerImage(current.ctx,layer,project);}
   else if(op.kind==='open')stack.push({ctx:op.own?surface(width,height,x,y):current.ctx,mask:op.mask,own:op.own});
   else {
    const group=stack.pop()!;paintErase(group.ctx,group.mask!.stroke,group.mask!.matrix);
    if(group.own){compositeCanvas(stack.at(-1)!.ctx,group.ctx.canvas);free.push(group.ctx.canvas);}
   }
  }
  if(tiled){compositeCanvas(ctx,root.canvas,x,y);free.push(root.canvas);}
 }
 if(layout.split.length)repairTransparentGaps(ctx,layer,project,layout);
}
/** A moved object can split a shared translucent cut into two ordered runs.
 * When that intermediate object contributes no pixel, the original shared cut
 * must still apply once to the remaining overlapping art. The usual Canvas
 * painter stays the fast path; repair only partial-alpha pixels of split masks,
 * using bounded tiles and the original order of nontransparent contributions. */
function repairTransparentGaps(ctx:CanvasRenderingContext2D,layer:Layer,project:Project,
 layout:ReturnType<typeof scopedPaintPlan>){
 const {items,global,split,maskCount}=layout,base=ctx.getTransform(),w=ctx.canvas.width,h=ctx.canvas.height;
 // Keep cached per-tile RGBA and mask samples within a bounded working set.
 const side=Math.max(1,Math.min(64,Math.floor(Math.sqrt(4194304/Math.max(1,4*items.length+maskCount)))));
 const canvas=document.createElement('canvas'),t=canvas.getContext('2d',{willReadFrequently:true})!;
 const shared=new Set(split.map(mask=>mask.key));
 const extent=split.map(mask=>{
  const [a,b,c,d,e,f]=mask.matrix,pad=mask.stroke.size*5;
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(const path of mask.stroke.contours??[mask.stroke.points])for(const point of path){
   for(const dx of [-pad,pad])for(const dy of [-pad,pad]){
    const x=point[0]+dx,y=point[1]+dy,px=a*x+c*y+e,py=b*x+d*y+f;
    const u=base.a*px+base.c*py+base.e,v=base.b*px+base.d*py+base.f;
    x0=Math.min(x0,u);y0=Math.min(y0,v);x1=Math.max(x1,u);y1=Math.max(y1,v);
   }
  }
  return {x0:x0-2,y0:y0-2,x1:x1+2,y1:y1+2,mask};
 });
 const touches=(r:typeof extent[number],x:number,y:number,tw:number,th:number)=>r.x0<x+tw&&r.x1>x&&r.y0<y+th&&r.y1>y;
 for(let y=0;y<h;y+=side)for(let x=0;x<w;x+=side){
  const tw=Math.min(side,w-x),th=Math.min(side,h-y),relevant=extent.filter(r=>touches(r,x,y,tw,th));
  if(!relevant.length)continue;
  if(canvas.width!==tw||canvas.height!==th){canvas.width=tw;canvas.height=th;}
  const position=()=>t.setTransform(base.a,base.b,base.c,base.d,base.e-x,base.f-y);
  const reset=()=>{t.setTransform(1,0,0,1,0,0);t.clearRect(0,0,tw,th);};
  const masks=new Map<string,Uint8Array>();
  const maskPixels=(mask:MaskRef)=>{
   const cached=masks.get(mask.key);if(cached)return cached;
   reset();t.fillStyle='#ffffff';t.fillRect(0,0,tw,th);position();paintErase(t,mask.stroke,mask.matrix);
   const rgba=t.getImageData(0,0,tw,th).data,alpha=new Uint8Array(tw*th);
   for(let i=0;i<alpha.length;i++)alpha[i]=rgba[i*4+3];masks.set(mask.key,alpha);return alpha;
  };
  const candidates=new Uint8Array(tw*th);
  for(const {mask} of relevant){const values=maskPixels(mask);for(let i=0;i<values.length;i++)if(values[i]>0&&values[i]<255)candidates[i]=1;}
  if(!candidates.some(Boolean))continue;
  const samples=items.map(item=>{
   reset();position();if(item.stroke)paintStroke(t,item.stroke);else paintLayerImage(t,layer,project);
   return t.getImageData(0,0,tw,th).data;
  });
  const output=ctx.getImageData(x,y,tw,th);let changed=false;
  type Pixel={mask?:MaskRef;rgba:[number,number,number,number]};
  function over(dst:Pixel['rgba'],src:Pixel['rgba']){
   const left=1-src[3];for(let k=0;k<4;k++)dst[k]=src[k]+dst[k]*left;
  }
  for(let i=0;i<candidates.length;i++){
   if(!candidates[i])continue;
   const stack:Pixel[]=[{rgba:[0,0,0,0]}];let previous=-1,repair=false;
   const close=()=>{const frame=stack.pop()!,cut=maskPixels(frame.mask!)[i]/255;
    for(let k=0;k<4;k++)frame.rgba[k]*=cut;over(stack.at(-1)!.rgba,frame.rgba);
   };
   for(let j=0;j<items.length;j++){
    const rgba=samples[j],alpha=rgba[4*i+3]/255;if(!alpha)continue;
    const item=items[j],chain=item.masks??global;let same=0;
    while(same<item.count&&same+1<stack.length&&stack[same+1].mask?.key===chain[same].key){
     if(previous>=0&&j>previous+1&&shared.has(chain[same].key))repair=true;
     same++;
    }
    while(stack.length>same+1)close();
    for(let k=same;k<item.count;k++)stack.push({mask:chain[k],rgba:[0,0,0,0]});
    over(stack.at(-1)!.rgba,[rgba[4*i]/255*alpha,rgba[4*i+1]/255*alpha,rgba[4*i+2]/255*alpha,alpha]);
    previous=j;
   }
   if(!repair)continue;
   while(stack.length>1)close();
   const [r,g,b,a]=stack[0].rgba;
   output.data.set(a?[Math.round(r/a*255),Math.round(g/a*255),Math.round(b/a*255),Math.round(a*255)]:[0,0,0,0],4*i);
   changed=true;
  }
  if(changed)ctx.putImageData(output,x,y);
 }
}

export function paintLayer(ctx:CanvasRenderingContext2D,layer:Layer,project:Project,live?:Stroke){
 if(layer.strokes.some(s=>s.tool==='eraser'&&(s.eraseTargets!==undefined||!!s.eraseTransforms?.length)))paintScopedLayer(ctx,layer,project);
 else {
  // Historical files (and new erasures without differing transforms) use
  // the exact accepted painter, preserving old opacity and texture results.
  paintLayerImage(ctx,layer,project);for(const s of layer.strokes)paintStroke(ctx,s);
 }
 if(live)paintStroke(ctx,live);
}

/** Keep ordinary geometric hit tests, but do not select a fully erased point.
 * The actual canvas mask is sampled, preserving pressure, caps and texture. */
let hitMaskCanvas:HTMLCanvasElement|undefined;
export function erasedAt(layer:Layer,stroke:Stroke,x:number,y:number):boolean{
 const index=layer.strokes.indexOf(stroke);
 if(index<0)return false;
 const masks=layer.strokes.slice(index+1).filter(s=>eraserApplies(s,stroke.id));
 if(!masks.length)return false;
 hitMaskCanvas??=document.createElement('canvas');hitMaskCanvas.width=hitMaskCanvas.height=1;
 const t=hitMaskCanvas.getContext('2d',{willReadFrequently:true})!;
 t.fillStyle='#ffffff';t.fillRect(0,0,1,1);t.translate(.5-x,.5-y);
 for(const mask of masks)paintErase(t,mask,eraserMatrix(mask,stroke.id));
 return t.getImageData(0,0,1,1).data[3]===0;
}
export function layerCanvas(layer:Layer,project:Project,width=project.width){const canvas=document.createElement('canvas');canvas.width=width;canvas.height=Math.max(1,Math.round(width*project.height/project.width));const ctx=canvas.getContext('2d')!;ctx.scale(width/project.width,canvas.height/project.height);paintLayer(ctx,layer,project);return canvas;}
export async function flattenLayer(layer:Layer,project:Project):Promise<Layer>{await preloadImages({layers:[layer]} as Panel);if(project.width*project.height>16777216)throw new Error('Bitmap editing supports up to 16 megapixels. Use a smaller project or a Vector layer.');const canvas=layerCanvas(layer,project);return {...layer,kind:'bitmap',image:canvas.toDataURL('image/png'),strokes:[]};}
export function drawPanel(canvas: HTMLCanvasElement, panel: Panel, project: Project, options: { width?: number; transparent?: boolean; camera?: CameraPose; overlay?: Scene; live?: { layerId: string; stroke: Stroke }; drawingMargin?: number } = {}) {
  const margin = options.drawingMargin || 0;
  const width = options.width || Math.min(Math.round(project.width * (1 + 2 * margin)), 2400), height = Math.max(1, Math.round(width * project.height / project.width));
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const ctx = canvas.getContext('2d')!; ctx.clearRect(0, 0, width, height);
  if (!options.transparent) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, height); }
  ctx.save();
  if (options.camera) { const c = options.camera; ctx.translate(width/2,height/2); ctx.rotate(-c.rotation*Math.PI/180); ctx.scale(c.zoom,c.zoom); ctx.translate(-c.x*width/project.width,-c.y*height/project.height); }
  let scratch = scratchCanvases.get(canvas);
  if (!scratch) { scratch = document.createElement('canvas'); scratchCanvases.set(canvas, scratch); }
  // C2.4: A camera can reveal artwork beyond the original project rectangle.
  // Render each isolated layer across the camera's source-space viewport before
  // applying the camera transform; otherwise the scratch canvas clips that art.
  const sourceScaleX=width/(project.width*(1+2*margin));
  const sourceScaleY=height/(project.height*(1+2*margin));
  const corners=options.camera?cameraCorners(options.camera,project):null;
  const sourceMinX=corners?Math.floor(Math.min(0,...corners.map(p=>p[0]))):0;
  const sourceMinY=corners?Math.floor(Math.min(0,...corners.map(p=>p[1]))):0;
  const sourceMaxX=corners?Math.ceil(Math.max(project.width,...corners.map(p=>p[0]))):project.width;
  const sourceMaxY=corners?Math.ceil(Math.max(project.height,...corners.map(p=>p[1]))):project.height;
  const scratchWidth=corners?Math.max(1,Math.ceil((sourceMaxX-sourceMinX)*sourceScaleX)):width;
  const scratchHeight=corners?Math.max(1,Math.ceil((sourceMaxY-sourceMinY)*sourceScaleY)):height;
  if (scratch.width !== scratchWidth || scratch.height !== scratchHeight) { scratch.width = scratchWidth; scratch.height = scratchHeight; }
  const layerCtx = scratch.getContext('2d')!;
  for (const layer of panel.layers) {
    if (!layer.visible) continue;
    layerCtx.setTransform(1, 0, 0, 1, 0, 0); layerCtx.clearRect(0, 0, scratchWidth, scratchHeight);
    layerCtx.scale(sourceScaleX,sourceScaleY);
    if(corners)layerCtx.translate(-sourceMinX,-sourceMinY);
    else if(margin)layerCtx.translate(project.width*margin,project.height*margin);
    paintLayer(layerCtx,layer,project,options.live?.layerId===layer.id?options.live.stroke:undefined);
    ctx.globalAlpha = layer.opacity;
    if(corners)ctx.drawImage(scratch,sourceMinX*sourceScaleX,sourceMinY*sourceScaleY);
    else ctx.drawImage(scratch,0,0);
  }
  ctx.globalAlpha = 1; ctx.restore();
  if (options.overlay && options.overlay.camera.length) {
    const start=localPanelStart(options.overlay,panel), a=cameraCorners(cameraAt(options.overlay,start,project),project), b=cameraCorners(cameraAt(options.overlay,start+panel.duration-1,project),project);
    ctx.save(); ctx.scale(width/project.width,height/project.height); ctx.lineWidth=project.width/450;
    ctx.strokeStyle='#8c90db'; a.forEach(([x,y],i)=>{ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(...b[i]);ctx.stroke();const angle=Math.atan2(b[i][1]-y,b[i][0]-x),size=project.width/90;ctx.beginPath();ctx.moveTo(...b[i]);ctx.lineTo(b[i][0]-size*Math.cos(angle-.5),b[i][1]-size*Math.sin(angle-.5));ctx.moveTo(...b[i]);ctx.lineTo(b[i][0]-size*Math.cos(angle+.5),b[i][1]-size*Math.sin(angle+.5));ctx.stroke();});
    [a,b].forEach((points,i)=>{ctx.strokeStyle=ctx.fillStyle=i?'#ef4d50':'#32c85b';ctx.beginPath();points.forEach(([x,y],n)=>n?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.closePath();ctx.stroke();const size=project.width/100;points.forEach(([x,y])=>ctx.fillRect(x-size/2,y-size/2,size,size));ctx.font=`${project.width/60}px sans-serif`;ctx.fillText(i?'OUT':'IN',points[0][0]+size,points[0][1]+size*2);});ctx.restore();
  }
}
export const canDraw = (layer?: Layer) => !!layer && layer.visible && !layer.locked;
