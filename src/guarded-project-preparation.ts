import type {Project} from './model.ts';
import {serializeProject} from './project-format.js';
import {extendedExportProfile} from './export-capabilities.ts';
export function guardedProjectPreparation(project:Project,format:'mp4'|'mov'){
 const snapshot=structuredClone(project);
 const profile=extendedExportProfile(snapshot,true);
 if(!profile.eligible)throw Error(profile.reason??'Project ineligible');
 const name=snapshot.title.replace(/[^a-zA-Z0-9 _-]/g,'').trim().replace(/^[^a-zA-Z0-9]+/,'').slice(0,90)||'Storyboard';
 return Object.freeze({text:serializeProject(snapshot),request:Object.freeze({projectId:snapshot.id,width:profile.outputWidth,height:profile.outputHeight,fps:snapshot.fps,outputName:name+'.'+format,format})});
}
