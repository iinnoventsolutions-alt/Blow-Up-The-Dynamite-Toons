import type { Project } from './model.ts';
import { resolveCompatibleCamera, defaultCamera, type CameraPose } from './sequential-camera.ts';

export type PdfPanelCameraMotion = {
  frames: number[];
  poses: CameraPose[];
  moving: boolean;
};

// The PDF, playback and PNG export all resolve sequential IN/OUT through the
// same compatibility evaluator. Frames below are panel-local, not scene-local.
export function pdfPanelStartPose(project: Project, sceneId: string, panelId: string): CameraPose {
  return resolveCompatibleCamera(project, sceneId, panelId, 0).pose;
}

export function pdfPanelCameraMotion(project: Project, sceneId: string, panelId: string): PdfPanelCameraMotion {
  const scene=project.scenes.find(s=>s.id===sceneId);
  const panelIndex=scene?.panels.findIndex(p=>p.id===panelId)??-1;
  if(!scene||panelIndex<0)throw new Error('PDF camera panel not found.');
  const panel=scene.panels[panelIndex];
  const start=scene.panels.slice(0,panelIndex).reduce((n,p)=>n+p.duration,0);
  const last=panel.duration-1;
  const explicit=scene.sequentialCamera
    ? (scene.sequentialCamera.panels[panelId]?.mode==='animated'
      ? scene.sequentialCamera.panels[panelId].keys.map(k=>k.frame)
      : [])
    : scene.camera.filter(k=>k.frame>=start&&k.frame<=start+last).map(k=>k.frame-start);
  const frames=[...new Set([
    0,last,...explicit,
    ...Array.from({length:17},(_,i)=>Math.round(last*i/16))
  ].filter(f=>Number.isInteger(f)&&f>=0&&f<=last))].sort((a,b)=>a-b);
  const poses=frames.map(f=>resolveCompatibleCamera(project,sceneId,panelId,f).pose);
  const first=poses[0];
  // An animated path may return to its IN pose, so compare every sampled frame,
  // not only endpoints. All four camera transform dimensions are significant.
  const moving=poses.some(p=>Math.abs(p.x-first.x)>1e-7
    ||Math.abs(p.y-first.y)>1e-7
    ||Math.abs(p.zoom-first.zoom)>1e-7
    ||Math.abs(p.rotation-first.rotation)>1e-7);
  return {frames,poses,moving};
}

export function pdfCameraPresentation(project:Project,motion:PdfPanelCameraMotion):'default'|'static'|'animated' {
 if(motion.moving)return 'animated';
 const p=motion.poses[0],d=defaultCamera(project);
 return Math.abs(p.x-d.x)>1e-7||Math.abs(p.y-d.y)>1e-7||Math.abs(p.zoom-d.zoom)>1e-7||Math.abs(p.rotation-d.rotation)>1e-7?'static':'default';
}
