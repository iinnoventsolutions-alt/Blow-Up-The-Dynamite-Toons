const {guardedRouteRequested}=require('./guarded-route-policy.cjs');
const {windowIsUsable}=require('./window-lifecycle.cjs');

// Main-process diagnostic only; no renderer IPC or navigation target.
function createGuardedReloadMenu({app,platform,env,getWindow,canReload,pageURL}){
 const enabled=()=>app.isPackaged===false && guardedRouteRequested({isPackaged:app.isPackaged,platform,testExportOptIn:env.RFDR_ENABLE_PRODUCTION_EXPORT==='1',env});
 if(!enabled())return [];
 return [{label:'Reload Renderer (Development Only)',accelerator:'Cmd+Shift+R',click(){
  if(!enabled()||!canReload())return;
  const window=getWindow();
  if(!windowIsUsable(window)||window.webContents.getURL()!==pageURL)return;
  window.webContents.reload();
 }}];
}
module.exports={createGuardedReloadMenu};
