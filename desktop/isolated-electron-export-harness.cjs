/** N3.17-N opt-in integration composition for trusted test harnesses only.
 * No production main/preload registration. Browser data is never project authority.
 */
const {createIsolatedBrowserIpc}=require('./isolated-browser-ipc.cjs');
const {createTrustedExportBackend}=require('./isolated-export-backend.cjs');
const {createIsolatedExportRuntime}=require('./isolated-export-runtime.cjs');
const {createIsolatedExportOutput}=require('./isolated-export-output.cjs');
function createIsolatedElectronExportHarness({ipcMain,window,pageURL,windowIsUsable,registry,resourcesPath,sinkFactory,dialog,exportDestinations,formatPolicy,enabled=false}={}){
 if(!enabled)return Object.freeze({enabled:false,dispose:async()=>{}});
 if(!registry||typeof registry.resolveProject!=='function')throw new TypeError('Trusted project registry required');
 const extended=formatPolicy?.capabilities?.mp4===true&&formatPolicy?.capabilities?.mov===true;
 if(extended&&!dialog)throw new TypeError('Extended export requires trusted save dialog');
 const browser=createIsolatedBrowserIpc({ipcMain,window,pageURL,windowIsUsable,enabled:true,enableStereo:extended});
 const owner=window.webContents;
 let runtime,output;
 try{
  const startExport=async(request,context)=>{
   const frameSession=browser.createFrameSession();
   try{
   const backend=createTrustedExportBackend({
   resourcesPath,formatPolicy,diskBacked:!!dialog,...(extended?{createStereoTransport:()=>browser.createStereoSession()}:{}),resolveProject:(id,signal)=>registry.resolveProject(id,signal),
   renderFrame:(project,index,signal,geometry)=>frameSession.frame(index,geometry?.width??project.width,geometry?.height??project.height,project.fps,signal,geometry),
   renderAudio:(_project,signal)=>browser.transport.audio(signal),
   ...(sinkFactory?{sinkFactory}:{})
  });
   return await backend(request,context);
   }finally{frameSession.close()}
  };
  runtime=createIsolatedExportRuntime({ipcMain,window,pageURL,windowIsUsable,enabled:true,startExport,formatPolicy,
   ...(dialog?{saveOutput:async(owner,name,bytes,signal,format)=>{
    if(!output)output=createIsolatedExportOutput({
     dialog,window,formatPolicy,exportDestinations,sessions:{closeOwner:async()=>{}}
    });
    return output.save(owner,name,bytes,signal,format);
   }}:{})
  });
 }catch(error){browser.close();throw error}
 let disposal;
 return Object.freeze({enabled:true,dispose(){
  if(disposal)return disposal;
  // Unregister global handlers synchronously before any asynchronous cleanup.
  const runtimeCleanup=runtime.dispose();
  let browserCleanup;
  try{browser.close();browserCleanup=Promise.resolve()}catch(error){browserCleanup=Promise.reject(error)}
  const outputCleanup=Promise.resolve().then(()=>output?.closeWindow(owner));
  disposal=Promise.allSettled([runtimeCleanup,browserCleanup,outputCleanup]).then(results=>{
   const failed=results.find(result=>result.status==='rejected');
   if(failed)throw failed.reason;
  });
  return disposal;
 }});
}
module.exports={createIsolatedElectronExportHarness};
