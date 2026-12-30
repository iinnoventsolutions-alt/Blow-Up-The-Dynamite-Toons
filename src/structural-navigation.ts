import {
 allPanels, findPanel, movePanels, moveScene, panelStart,
 type Project
} from './model.ts';

export type ReorderDirection='earlier'|'later';
export type PanelNavigation='first'|'previous'|'next'|'last';

/** One adjacent panel step inside its current scene. Existing cross-scene
 * drag/drop remains handled by movePanels; it retains its camera protections. */
export function movePanelByStep(project:Project,panelId:string,direction:ReorderDirection):Project{
 const found=findPanel(project,panelId);
 if(!found)throw new Error('Panel no longer exists.');
 const panels=found.scene.panels,index=panels.findIndex(p=>p.id===panelId);
 const neighbor=index+(direction==='earlier'?-1:1);
 if(neighbor<0||neighbor>=panels.length)return project;
 const before=direction==='earlier'?panels[neighbor].id:panels[neighbor+1]?.id??null;
 return movePanels(project,[{panelId,sceneId:found.scene.id,beforePanelId:before}]);
}

/** One adjacent scene step. Does not alter audio timeline positions. */
export function moveSceneByStep(project:Project,sceneId:string,direction:ReorderDirection):Project{
 const index=project.scenes.findIndex(s=>s.id===sceneId);
 if(index<0)throw new Error('Scene no longer exists.');
 const neighbor=index+(direction==='earlier'?-1:1);
 if(neighbor<0||neighbor>=project.scenes.length)return project;
 const before=direction==='earlier'?project.scenes[neighbor].id:project.scenes[neighbor+1]?.id??null;
 return moveScene(project,sceneId,before);
}

/** Resolve stable panel navigation across scenes and workspaces.
 * Navigation is not a project edit and never changes the document/history. */
export function resolvePanelNavigation(
 project:Project,currentPanelId:string,destination:PanelNavigation
):{panelId:string;frame:number}{
 const panels=allPanels(project);
 if(!panels.length)throw new Error('Project has no panels to navigate.');
 const index=Math.max(0,panels.findIndex(e=>e.panel.id===currentPanelId));
 const target=destination==='first'?0:destination==='last'?panels.length-1:
   destination==='previous'?Math.max(0,index-1):Math.min(panels.length-1,index+1);
 const panelId=panels[target].panel.id;
 return {panelId,frame:panelStart(project,panelId)};
}
