import DrawingStage from './DrawingStage';
export { DrawingStage as DrawingCanvas };
export type { Tool } from './artwork';
import CameraOverlay from './CameraOverlay';
import { sceneStart } from './camera';
import { useEffect, useRef } from 'react';
import { cameraAt, findPanel, type Panel, type Project } from './model';
import { drawPanel, retainImages } from './render';
import { resolveCompatibleCamera } from './sequential-camera';
export function Thumbnail({ panel, project, frame, cameraView = false }: { panel: Panel; project: Project; frame?: number; cameraView?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null), scene = findPanel(project, panel.id)!.scene;
  const localFrame = Math.max(0, Math.min(scene.panels.reduce((n,p)=>n+p.duration,0)-1, (frame ?? 0) - sceneStart(project,scene)));
  useEffect(() => { let active = true; const lease=retainImages([panel]); lease.ready.then(() => { if (active && ref.current) drawPanel(ref.current, panel, project, { width: cameraView ? Math.min(project.width,1920) : 320, camera: cameraView ? scene.sequentialCamera ? resolveCompatibleCamera(project,scene.id,panel.id,Math.max(0,localFrame-scene.panels.slice(0,scene.panels.findIndex(p=>p.id===panel.id)).reduce((n,p)=>n+p.duration,0))).pose : cameraAt(scene,localFrame,project) : undefined }); }).catch(() => {}).finally(lease.release); return () => { active = false; lease.release(); }; }, [panel, project.width, project.height, scene.camera, scene.sequentialCamera, localFrame, cameraView]);
  return <div className={`thumbnail ${cameraView ? 'camera-preview' : ''}`}><canvas ref={ref} aria-label={`${panel.name} drawing preview`} />{!cameraView && scene.camera.length > 0 && !scene.sequentialCamera && <CameraOverlay scene={scene} panel={panel} project={project}/>}</div>;
}
