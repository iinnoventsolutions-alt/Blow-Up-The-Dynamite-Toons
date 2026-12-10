import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createEncodedArtifact}=require('../desktop/isolated-encoded-artifact.cjs');
const {createIsolatedExportRuntime}=require('../desktop/isolated-export-runtime.cjs');
const {createIsolatedExportOutput}=require('../desktop/isolated-export-output.cjs');
for(const scenario of ['saved','dialog-cancel','delivery-failure','encoding-abort','window-close']){
 test('runtime artifact lifecycle: '+scenario,{timeout:10000},async()=>{
  const root=await fs.mkdtemp(join(tmpdir(),'artifact-runtime-'));
  const directory=join(root,'encoded'),destination=join(root,'saved.webm');
  const handlers=new Map<string,Function>();
  const pageURL='file:///trusted/index.html';
  let usable=true;
  let notify!: (value:any)=>void;
  const completed=new Promise<any>(resolve=>{notify=resolve});
  let entered!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve});
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve});
  const webContents={mainFrame:{url:pageURL},send:(channel:string,value:any)=>{assert.equal(channel,'isolated-export:complete');notify(value)}};
  const window={webContents};
  const event={sender:webContents,senderFrame:webContents.mainFrame};
  const output=createIsolatedExportOutput({window,sessions:{closeOwner:async()=>{}},dialog:{showSaveDialog:async()=>{
   if(scenario==='delivery-failure')throw Error('private diagnostic');
   if(scenario==='dialog-cancel')return {canceled:true};
   if(scenario==='window-close'){entered();await gate;}
   return {filePath:destination};
  }}});
  const runtime=createIsolatedExportRuntime({enabled:true,window,pageURL,windowIsUsable:()=>usable,
   ipcMain:{handle:(name:string,fn:Function)=>handlers.set(name,fn),removeHandler:(name:string)=>handlers.delete(name)},
   startExport:async()=>{
    await fs.mkdir(directory);
    await fs.writeFile(join(directory,'export.webm'),'encoded video');
    const artifact=await createEncodedArtifact({directory,format:'webm'});
    if(scenario==='encoding-abort'){entered();await gate;}
    return artifact;
   },
   saveOutput:output.save
  });
  try{
   const {id}=handlers.get('isolated-export:start')!(event,{projectId:'fixture',width:2,height:2,fps:24,outputName:'saved.webm'});
   if(scenario==='encoding-abort'){
    await started;
    handlers.get('isolated-export:cancel')!(event,id);
    release();
   }
   if(scenario==='window-close'){
    await started;
    usable=false;
    const closing=runtime.dispose();
    await output.closeWindow(webContents);
    release();
    await closing;
   }else{
    const result=await completed;
    assert.equal(result.id,id);
    assert.equal(result.status,scenario==='saved'?'saved':scenario==='delivery-failure'?'failed':'cancelled');
    assert.ok(!JSON.stringify(result).includes(root));
    assert.ok(!JSON.stringify(result).includes('private diagnostic'));
    await runtime.dispose();
   }
   await assert.rejects(fs.stat(directory),{code:'ENOENT'});
   if(scenario==='saved')assert.equal(await fs.readFile(destination,'utf8'),'encoded video');
   else await assert.rejects(fs.stat(destination),{code:'ENOENT'});
   assert.equal(handlers.size,0);
  }finally{release();await runtime.dispose();await fs.rm(root,{recursive:true,force:true})}
 });
}
