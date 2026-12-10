import {allPanels,findPanel,panelAtFrame,type Project} from './model.ts';
import {transitionAt} from './transitions.ts';

/** Resolve only the requested frame using the same lookup as paintPlayback.
 * Preserve scheduler input validation without materializing the timeline.
 */
export function resolveArtworkFrame(project:Project,index:number,signal?:AbortSignal){
  signal?.throwIfAborted();
  if(!Number.isSafeInteger(project.fps)||project.fps<=0)throw new RangeError('Invalid fps');
  const ids=new Set<string>();
  let total=0;
  for(const {panel} of allPanels(project)){
    signal?.throwIfAborted();
    if(!panel.id||ids.has(panel.id)||!Number.isSafeInteger(panel.duration)||panel.duration<=0)throw new RangeError('Invalid panel');
    ids.add(panel.id);total+=panel.duration;
    if(!Number.isSafeInteger(total)||total>1_000_000)throw new RangeError('Invalid frame count');
  }
  if(!Number.isSafeInteger(index)||index<0||index>=total)throw new RangeError('Frame outside project timeline.');
  const from=panelAtFrame(project,index).panel;
  const mix=transitionAt(project,index);
  const to=mix?findPanel(project,mix.transition.toId)?.panel:undefined;
  signal?.throwIfAborted();
  return {from,to,timestampUs:Math.round(index*1e6/project.fps)};
}
