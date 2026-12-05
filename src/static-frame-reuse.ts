/** D8-B1: pure eligibility contract; not connected to the export pipeline.
 * Caller must supply the exact playback painter pose and a stable, immutable
 * project snapshot identity. Never use approximate camera equality.
 */
export interface FrameReuseState {
  session: object;
  snapshot: object;
  index: number;
  sceneId: string;
  panelId: string;
  width: number;
  height: number;
  transitionActive: boolean;
  camera: {x:number;y:number;zoom:number;rotation:number};
}
function valid(f:FrameReuseState):boolean {
  return !!f.session && typeof f.session==='object' &&
    !!f.snapshot && typeof f.snapshot==='object' &&
    Number.isSafeInteger(f.index) && f.index>=0 &&
    !!f.sceneId && !!f.panelId &&
    Number.isSafeInteger(f.width) && f.width>0 &&
    Number.isSafeInteger(f.height) && f.height>0 &&
    f.transitionActive===false && !!f.camera &&
    [f.camera.x,f.camera.y,f.camera.zoom,f.camera.rotation].every(Number.isFinite) &&
    f.camera.zoom>0;
}
export function canReusePreviousFrame(previous:FrameReuseState|undefined,current:FrameReuseState):boolean {
  if(!previous || !valid(previous) || !valid(current))return false;
  return previous.session===current.session && previous.snapshot===current.snapshot &&
    current.index===previous.index+1 &&
    previous.sceneId===current.sceneId && previous.panelId===current.panelId &&
    previous.width===current.width && previous.height===current.height &&
    Object.is(previous.camera.x,current.camera.x) &&
    Object.is(previous.camera.y,current.camera.y) &&
    Object.is(previous.camera.zoom,current.camera.zoom) &&
    Object.is(previous.camera.rotation,current.camera.rotation);
}
