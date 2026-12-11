// D8-D3-D6-C1: isolated integration contract; no IPC or production registration.
const {randomUUID}=require('node:crypto');
const {validateExportRequest}=require('./isolated-export-ipc-contract.cjs');
const {guardedExecutionAllowed}=require('./guarded-route-policy.cjs');
function createGuardedIntegration({isPackaged,platform,developmentOptIn,productionAuthorized,capabilities,parseProject,inspectProject}={}){
 if(typeof parseProject!=='function'||typeof inspectProject!=='function')throw new TypeError('Trusted project authority required');
 const enabled=guardedExecutionAllowed({isPackaged,platform,developmentOptIn,productionAuthorized});
 let active=null;
 const snapshots=new WeakMap();
 function publish(owner,text){
  if(!owner||typeof owner!=='object'||typeof text!=='string')throw new TypeError('Invalid snapshot input');
  const project=parseProject(text),meta=inspectProject(project);
  const revision=randomUUID();
  snapshots.set(owner,{revision,project:structuredClone(project),meta:structuredClone(meta)});
  return revision;
 }
 function begin(owner,revision,request){
  if(active)throw Error('Export or cleanup already active');
  if(!enabled)throw Error('Extended route disabled');
  const input=validateExportRequest(request,{allowMp4Mov:true});
  if(!['mp4','mov'].includes(input.format)||capabilities?.[input.format]!==true)throw Error('Extended format unavailable');
  const entry=snapshots.get(owner);
  if(!entry||entry.revision!==revision)throw Error('Stale or unauthorized snapshot');
  const m=entry.meta;
  if(!Number.isSafeInteger(m.width)||!Number.isSafeInteger(m.height)||m.width<2||m.height<2||!Number.isFinite(m.fps)||m.fps<=0)throw Error('Invalid project geometry');
  const scale=Math.min(1,1920/Math.max(m.width,m.height));
  const width=Math.floor(m.width*scale/2)*2,height=Math.floor(m.height*scale/2)*2;
  if(input.projectId!==m.id||input.width!==width||input.height!==height||input.fps!==m.fps||width<2||height<2||!Number.isSafeInteger(m.frameCount)||m.frameCount<1||m.frameCount>216000||m.frameCount/m.fps>3600)throw Error('Project eligibility mismatch');
  const id=randomUUID(),controller=new AbortController();
  active={id,owner,controller};
  return Object.freeze({id,revision,input,frameCount:m.frameCount,snapshot:structuredClone(entry.project),signal:controller.signal});
 }
 function owned(owner,id){if(!active||active.owner!==owner||active.id!==id)throw Error('Unknown or unauthorized session');return active}
 function cancel(owner,id){owned(owner,id).controller.abort()}
 // Trusted main-process caller must await resource disposal and explicitly attest completion.
 function settle(owner,id,{cleanupComplete}={}){owned(owner,id);if(cleanupComplete!==true)return false;active=null;return true}
 function closeOwner(owner){snapshots.delete(owner);if(active?.owner===owner)active.controller.abort()}
 return Object.freeze({publish,begin,cancel,settle,closeOwner,activeCount:()=>active?1:0});
}
module.exports={createGuardedIntegration};
