import type { ExportFormat } from './export-capabilities.ts';
export type ExportExtension = ExportFormat | 'pdf' | 'png';
export const VIDEO_PREFERENCE_KEY = 'iinnovent.export.preferred-format';
export function preferredVideoFormat(storage: Pick<Storage,'getItem'>): ExportFormat {
  try {
    const value=storage.getItem(VIDEO_PREFERENCE_KEY);
    return value==='mp4'||value==='mov'||value==='webm'?value:'webm';
  } catch { return 'webm'; }
}
export function savePreferredVideoFormat(storage: Pick<Storage,'setItem'>, format:ExportFormat) {
  if(!['mp4','mov','webm'].includes(format)) throw Error('Unsupported video format.');
  storage.setItem(VIDEO_PREFERENCE_KEY,format);
}
// Use the existing strict native video basename contract for all editable suggestions.
export function suggestedExportStem(title:string) {
  return title.replace(/[^a-zA-Z0-9 _.-]/g,'').replace(/^[^a-zA-Z0-9]+/,'')
    .replace(/\.{2,}/g,'.').replace(/\.(webm|mp4|mov|pdf|png)$/i,'').slice(0,90).replace(/[. ]+$/,'').replace(/(\.(webm|mp4|mov|pdf|png))+$/i,'').replace(/[. ]+$/,'') || 'Storyboard';
}
export function exportFilename(stem:string, extension:ExportExtension) {
  if(!['webm','mp4','mov','pdf','png'].includes(extension)) throw Error('Unsupported export extension.');
  if(stem.length<1||stem.length>90||! /^[a-zA-Z0-9][a-zA-Z0-9 _.-]*$/.test(stem)
      ||stem.includes('..')||/[. ]$/.test(stem))
    throw Error('Use 1–90 letters, numbers, spaces, hyphens, underscores or single dots. Start with a letter or number; do not include a path or trailing dot/space.');
  // The suffix is controlled by the selected export route, not the input.
  if(/\.(webm|mp4|mov|pdf|png)$/i.test(stem))throw Error('Enter the filename without its export extension.');
  return stem+'.'+extension;
}
export function exportFilenameError(stem:string, extension:ExportExtension) {
  try {exportFilename(stem,extension);return '';}catch(e){return (e as Error).message;}
}
export function videoProgressLabel(phase:'audio'|'frames'|'finalizing'|'transferring'|'staging'|'publishing'|'cleanup',fraction:number){
  const labels={audio:'Preparing audio…',frames:'Submitting video frames…',finalizing:'Finalizing encoded video…',transferring:'Validating artifact transfer…',staging:'Staging destination…',publishing:'Publishing video…',cleanup:'Video published — cleaning up…'};
  return phase==='frames'?labels.frames+' '+Math.round(fraction*100)+'%':labels[phase];
}
