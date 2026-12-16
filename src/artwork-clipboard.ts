import { bounds, cloneArtwork, eligibleLayers, transformStroke, type Selected, type ToolOptions } from './artwork.ts';
import type { Panel, Stroke } from './model.ts';

// Session-only snapshot. No project metadata or layer state is retained.
export type ArtworkClipboard = ReadonlyArray<Stroke>;

export function copyArtwork(panel: Panel, selected: Selected[], active: string, scope: ToolOptions['selectionScope']): ArtworkClipboard {
  return eligibleLayers(panel, active, scope).flatMap(layer => {
    const ids = new Set(selected.filter(item => item.layerId === layer.id).map(item => item.id));
    return layer.strokes.filter(stroke => ids.has(stroke.id) && stroke.tool !== 'eraser').map(stroke => structuredClone(stroke));
  });
}

export function pasteArtwork(panel: Panel, clipboard: ArtworkClipboard, destination: string, center?: {x:number;y:number}): {panel:Panel; selected:Selected[]} | null {
  const layer = panel.layers.find(l => l.id === destination);
  if (!layer || !layer.visible || layer.locked || !clipboard.length) return null;
  let dx = 0, dy = 0;
  if (center) {
    const boxes = clipboard.map(bounds);
    const left = Math.min(...boxes.map(b => b.x)), top = Math.min(...boxes.map(b => b.y));
    const right = Math.max(...boxes.map(b => b.x+b.width)), bottom = Math.max(...boxes.map(b => b.y+b.height));
    dx = center.x - (left+right)/2;
    dy = center.y - (top+bottom)/2;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  }
  const next = structuredClone(panel);
  const target = next.layers.find(l => l.id === destination)!;
  const strokes = clipboard.map(s => {
    const copy = cloneArtwork(s);
    return center ? transformStroke(copy,0,0,1,1,dx,dy) : copy;
  });
  target.strokes.push(...strokes);
  return {panel:next,selected:strokes.map(s => ({layerId:destination,id:s.id}))};
}
