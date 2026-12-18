import type {Project} from './model.ts';
import {serializeProject} from './project-format.js';
import {exportFilename,suggestedExportStem} from './export-workflow.ts';
import {extendedExportProfile} from './export-capabilities.ts';
export function guardedProjectPreparation(project:Project,format:'mp4'|'mov',stem=suggestedExportStem(project.title)){
 const snapshot=structuredClone(project);
 const profile=extendedExportProfile(snapshot,true);
 if(!profile.eligible)throw Error(profile.reason??'Project ineligible');
 const name=exportFilename(stem,format);
 return Object.freeze({text:serializeProject(snapshot),request:Object.freeze({projectId:snapshot.id,width:profile.outputWidth,height:profile.outputHeight,fps:snapshot.fps,outputName:name,format})});
}
