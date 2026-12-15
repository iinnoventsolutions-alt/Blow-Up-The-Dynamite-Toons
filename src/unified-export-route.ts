import {exportFormatStatus,type ExportFormat,type ExportCapabilities} from './export-capabilities.ts';
import type {Project} from './model.ts';
export function unifiedExportRoute(format:ExportFormat,capabilities:ExportCapabilities,project:Project,guardedRequested:boolean,guardedBridge:boolean){
 if(!exportFormatStatus(format,capabilities,project,guardedRequested).available)return null;
 if(format==='webm')return 'webm';
 if(guardedRequested)return guardedBridge?'guarded':null;
 return 'legacy';
}
