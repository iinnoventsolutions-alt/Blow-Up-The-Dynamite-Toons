import {
  duplicatePanel, editProject, findPanel, rebuildPanelCameras,
  uid, type Project, type Scene
} from './model.ts';
import { resolveCompatibleCamera } from './sequential-camera.ts';

/** Duplicate panel artwork, timing, metadata and camera semantics. Audio clips
 * remain on the absolute timeline; they are never duplicated automatically. */
export function duplicateStoryboardPanel(project:Project,panelId:string):{project:Project;panelId:string}{
 const found=findPanel(project,panelId);
 if(!found)throw new Error('Panel no longer exists.');
 const copy=duplicatePanel(found.panel);
 const next=editProject(project,draft=>{
  const target=draft.scenes.find(s=>s.id===found.scene.id)!;
  const sourceIndex=target.panels.findIndex(p=>p.id===panelId);
  target.panels.splice(sourceIndex+1,0,copy);
  if(target.sequentialCamera){
   const source=found.scene.sequentialCamera?.panels[panelId];
   if(source){
    // Preserve the original animated visual path. In a new location, default
    // sequential IN would otherwise inherit the source panel's final OUT.
    const state=structuredClone(source);
    target.sequentialCamera.panels[copy.id]=state.mode==='animated'
      ? {...state,inPose:structuredClone(resolveCompatibleCamera(project,found.scene.id,panelId,0).inPose)}
      : state;
   }
  }else{
   rebuildPanelCameras(project,draft,new Set([target.id]),new Map([[copy.id,panelId]]));
  }
  // Move a single preexisting outgoing transition to the new boundary.
  // Never clone an external boundary transition.
  for(const t of draft.transitions)if(t.fromId===panelId)t.fromId=copy.id;
 });
 return {project:next,panelId:copy.id};
}

/** Duplicate a scene with independent scene, panel, layer, stroke, camera-key
 * and internal-transition IDs, without copying audio or external transitions. */
export function duplicateStoryboardScene(project:Project,sceneId:string):{project:Project;sceneId:string;panelId:string|null}{
 const source=project.scenes.find(s=>s.id===sceneId);
 if(!source)throw new Error('Scene no longer exists.');
 const idMap=new Map(source.panels.map(p=>[p.id,uid()]));
 const copy:Scene=structuredClone(source);
 copy.id=uid();
 copy.name=source.name+' copy';
 copy.panels=source.panels.map(original=>{
  const duplicate=duplicatePanel(original);
  duplicate.id=idMap.get(original.id)!;
  return duplicate;
 });
 copy.camera=source.camera.map(k=>({...structuredClone(k),id:uid()}));
 if(source.sequentialCamera){
  const camera=structuredClone(source.sequentialCamera);
  camera.panels=Object.fromEntries(Object.entries(camera.panels)
   .filter(([id])=>idMap.has(id))
   .map(([id,state])=>[idMap.get(id)!,state]));
  copy.sequentialCamera=camera;
 }
 const internal=project.transitions.filter(t=>idMap.has(t.fromId)&&idMap.has(t.toId))
  .map(t=>({...structuredClone(t),id:uid(),fromId:idMap.get(t.fromId)!,toId:idMap.get(t.toId)!}));
 const last=source.panels.at(-1)?.id,lastCopy=copy.panels.at(-1)?.id;
 const next=editProject(project,draft=>{
  const index=draft.scenes.findIndex(s=>s.id===sceneId);
  draft.scenes.splice(index+1,0,copy);
  draft.transitions.push(...internal);
  // Preserve the original outgoing transition ID without duplicating it.
  if(last&&lastCopy)for(const t of draft.transitions)
   if(t.fromId===last&&!idMap.has(t.toId))t.fromId=lastCopy;
 });
 return {project:next,sceneId:copy.id,panelId:copy.panels[0]?.id??null};
}
