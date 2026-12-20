import { artworkMatrix, bounds, cloneArtwork, composeEraseMatrix, eligibleLayers, eraserApplies, eraserMatrix, isIdentityEraseMatrix, transformStroke, type Selected, type ToolOptions } from './artwork.ts';
import type { EraserMatrix, Layer, Panel, Stroke } from './model.ts';

type ClipboardMask = { stroke:Stroke; order:number; matrix:EraserMatrix };
type ClipboardStroke = Stroke & { clipboardMasks?:ClipboardMask[] };
// Session-only snapshots. Explicitly retain the masks affecting each copied
// object; no project metadata, layer state or independently selectable eraser.
export type ArtworkClipboard = ReadonlyArray<ClipboardStroke>;

export function copyArtwork(panel: Panel, selected: Selected[], active: string, scope: ToolOptions['selectionScope']): ArtworkClipboard {
  let order=0;
  return eligibleLayers(panel, active, scope).flatMap(layer => {
    const ids = new Set(selected.filter(item => item.layerId === layer.id).map(item => item.id));
    const copies:ClipboardStroke[]=[];
    for(const source of layer.strokes){
      if(source.tool!=='eraser'){
        if(ids.has(source.id))copies.push(structuredClone(source));
        continue;
      }
      const stroke=structuredClone(source);delete stroke.eraseTargets;delete stroke.eraseTransforms;
      const maskOrder=order++;
      for(const copy of copies)if(eraserApplies(source,copy.id)){
        (copy.clipboardMasks??=[]).push({stroke,order:maskOrder,matrix:structuredClone(eraserMatrix(source,copy.id))});
      }
    }
    return copies;
  });
}

/** Append in source order, replaying each mask once, scoped only to the copies.
 * The caller chooses the destination layer and offset. */
export function appendArtwork(layer:Layer,clipboard:ArtworkClipboard,dx=0,dy=0):Selected[]{
  const masks=new Map<number,Stroke>(),selected:Selected[]=[];
  const moved=artworkMatrix(0,0,1,1,dx,dy);
  for(const item of clipboard){
    const {clipboardMasks,...art}=item;
    const copy=cloneArtwork(art),stroke=dx||dy?transformStroke(copy,0,0,1,1,dx,dy):copy;
    layer.strokes.push(stroke);selected.push({layerId:layer.id,id:stroke.id});
    for(const mask of clipboardMasks??[]){
      let erase=masks.get(mask.order);
      if(!erase){erase=cloneArtwork(mask.stroke);erase.eraseTargets=[];erase.eraseTransforms=[];masks.set(mask.order,erase);}
      erase.eraseTargets!.push(stroke.id);
      const matrix=composeEraseMatrix(moved,mask.matrix);
      if(!isIdentityEraseMatrix(matrix))erase.eraseTransforms!.push({id:stroke.id,matrix});
    }
  }
  // Bitmap destinations are flattened in the same existing commit transaction.
  // The temporary scoped masks are consumed by paintLayer before validation.
  layer.strokes.push(...[...masks.entries()].sort(([a],[b])=>a-b).map(([,stroke])=>stroke));
  return selected;
}

export function pasteArtwork(panel: Panel, clipboard: ArtworkClipboard, destination: string, center?: {x:number;y:number}): {panel:Panel; selected:Selected[]} | null {
  const layer = panel.layers.find(l => l.id === destination);
  if (!layer || !layer.visible || layer.locked || !clipboard.length) return null;
  let dx = 0, dy = 0;
  if (center) {
    const boxes = clipboard.map(bounds);
    const left = Math.min(...boxes.map(b=>b.x)), top = Math.min(...boxes.map(b=>b.y));
    const right = Math.max(...boxes.map(b=>b.x+b.width)), bottom = Math.max(...boxes.map(b=>b.y+b.height));
    dx = center.x - (left+right)/2;
    dy = center.y - (top+bottom)/2;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  }
  const next = structuredClone(panel);
  const target = next.layers.find(l => l.id === destination)!;
  return {panel:next,selected:appendArtwork(target,clipboard,dx,dy)};
}
