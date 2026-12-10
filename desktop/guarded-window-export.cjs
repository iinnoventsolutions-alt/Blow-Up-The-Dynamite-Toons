/** C4-B2: trusted window-scoped composition; no application entry-point registration. */
const {assertTrustedSender}=require('./ipc-security.cjs');
const {createGuardedIntegration}=require('./guarded-extended-integration.cjs');
const {createGuardedRendererIpc}=require('./guarded-renderer-ipc.cjs');
const {createGuardedDelivery}=require('./guarded-delivery.cjs');
const {guardedExecutionAllowed}=require('./guarded-route-policy.cjs');
async function createGuardedWindowExport({ipcMain,window,pageURL,windowIsUsable,isPackaged,platform,developmentOptIn,productionAuthorized,capabilities,resourcesPath}={}){
 if(!guardedExecutionAllowed({isPackaged,platform,developmentOptIn,productionAuthorized}))return Object.freeze({enabled:false,dispose:async()=>{}});
 const {parseProject}=await import('../src/project-format.js');
 const authority=createGuardedIntegration({isPackaged,platform,developmentOptIn,productionAuthorized,capabilities:{...capabilities},parseProject,inspectProject(project){
  return {id:project.id,width:project.width,height:project.height,fps:project.fps,frameCount:project.scenes.reduce((n,s)=>n+s.panels.reduce((a,p)=>a+p.duration,0),0)};
 }});
 const ipc=createGuardedRendererIpc({ipcMain,window,pageURL,windowIsUsable,isPackaged,platform,developmentOptIn,productionAuthorized});
 const owner=window.webContents;
 let active=null,closing=false,disposed=false,cleanup=null;
 function trusted(event){assertTrustedSender(event,window,pageURL,windowIsUsable);if(closing||disposed)throw Error('Guarded window closing');}
 function publish(event,text){trusted(event);if(active)throw Error('Export or cleanup active');return authority.publish(owner,text);}
 function begin(event,revision,request,destination){
  trusted(event);if(active)throw Error('Export or cleanup active');
  // Destination must be supplied by trusted main code, never directly by renderer IPC.
  let lastFrameNotice=-Infinity;
  const delivery=createGuardedDelivery({authority,owner,revision,request,destination,resourcesPath,sinkOptions:{maxEncodedBytes:512*1024*1024},createRenderer:ipc.createRenderer,onProgress:update=>{if(closing||active?.id!==update.id||!windowIsUsable(window))return;
   if(update.phase==='frames'&&update.fraction>0&&update.fraction<1){const now=performance.now();if(now-lastFrameNotice<100)return;lastFrameNotice=now;}
   owner.send('guarded-export:progress',update);}});
  active=delivery;
  return Object.freeze({id:delivery.id,run:delivery.run});
 }
 async function release(){
  if(!active)return;
  const delivery=active;
  await delivery.dispose();
  if(active===delivery)active=null;
 }
 async function cancel(event,id){trusted(event);if(!active||active.id!==id)throw Error('Unknown guarded session');await release();}
 function disconnect(){closing=true;authority.closeOwner(owner);ipc.disconnect();}
 function dispose(){
  if(disposed)return Promise.resolve();
  if(cleanup)return cleanup;
  closing=true;authority.closeOwner(owner);
  cleanup=Promise.resolve().then(async()=>{await release();await ipc.dispose();disposed=true;}).finally(()=>{cleanup=null;});
  return cleanup;
 }
 return Object.freeze({enabled:true,publish,begin,cancel,disconnect,dispose,stats:()=>Object.freeze({active:!!active,closing,disposed,authority:authority.activeCount()})});
}
module.exports={createGuardedWindowExport};
