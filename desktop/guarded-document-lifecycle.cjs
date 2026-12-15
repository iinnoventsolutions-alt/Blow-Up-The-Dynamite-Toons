/** Guarded export ownership follows committed main-frame documents, not just windows. */
function createGuardedDocumentLifecycle({window,recovery,createRuntime,createPreparation,onBinding,onError=()=>{}}){
 let current=null,closed=false;
 function retire(){
  const entry=current;
  if(!entry)return;
  current=null;
  onBinding(null);
  void entry.preparation.then(p=>p?.close()).catch(()=>{});
  void recovery.retire(entry.runtime).catch(onError);
 }
 function loaded(){
  if(closed||current)return;
  const entry={};
  current=entry;
  const live=()=>!closed&&current===entry;
  entry.runtime=recovery.recover().then(()=>live()?createRuntime(live):{enabled:false,dispose:async()=>{}});
  entry.preparation=entry.runtime.then(runtime=>live()&&runtime.enabled?createPreparation(runtime,live):null);
  void entry.preparation.catch(onError);
  onBinding(entry.preparation);
 }
 function navigation(_event,details,inPlace,isMainFrame){
  // Support Electron's details object and the positional event signature.
  const main=typeof details==='object'&&details!==null?details.isMainFrame:isMainFrame;
  const same=typeof details==='object'&&details!==null?details.isSameDocument??details.isInPlace:inPlace;
  if(main===true&&same!==true)retire();
 }
 window.webContents.on('did-start-navigation',navigation);
 window.webContents.on('render-process-gone',retire);
 window.webContents.on('did-finish-load',loaded);
 window.on('closed',()=>{closed=true;retire();});
 return Object.freeze({binding:()=>current?.preparation??null});
}
module.exports={createGuardedDocumentLifecycle};
