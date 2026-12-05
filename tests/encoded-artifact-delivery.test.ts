import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createEncodedArtifact,disposeEncodedArtifact}=require('../desktop/isolated-encoded-artifact.cjs');
const {createIsolatedExportOutput}=require('../desktop/isolated-export-output.cjs');
async function fixture(run:(context:any)=>Promise<void>){
 const root=await fs.mkdtemp(join(tmpdir(),'delivery-test-'));
 try{
  const directory=await fs.mkdtemp(join(root,'source-'));
  const source=join(directory,'export.mp4'),destination=join(root,'saved.mp4');
  await fs.writeFile(source,'encoded video');
  const artifact=await createEncodedArtifact({directory,format:'mp4'});
  const controller=new AbortController();
  let copies=0;
  const output=(showSaveDialog:()=>Promise<any>)=>createIsolatedExportOutput({
   dialog:{showSaveDialog},sessions:{closeOwner:async()=>{}},formatPolicy:{capabilities:{mp4:true}},
   writeFs:{...fs,writeFile:async()=>{throw Error('Unexpected byte staging')},copyFile:async(...args:Parameters<typeof fs.copyFile>)=>{copies++;return fs.copyFile(...args)}}
  });
  const save=(delivery:any,value=artifact)=>delivery.save({},'saved.mp4',value,controller.signal,'mp4');
  await run({source,destination,artifact,controller,output,save,copies:()=>copies});
  await disposeEncodedArtifact(artifact);
 }finally{await fs.rm(root,{recursive:true,force:true})}
}
test('disk-backed delivery copies directly without staging and preserves existing destination',async()=>{
 await fixture(async({destination,source,output,save,copies})=>{
  const delivery=output(async()=>({filePath:destination}));
  assert.equal(await save(delivery),destination);
  assert.equal(await fs.readFile(destination,'utf8'),'encoded video');
  assert.equal(await fs.readFile(source,'utf8'),'encoded video');
  assert.equal(copies(),1);
  await fs.writeFile(destination,'existing');
  await assert.rejects(save(delivery),{code:'EEXIST'});
  assert.equal(await fs.readFile(destination,'utf8'),'existing');
 });
});
test('disk-backed delivery rejects forged or changed artifacts and respects cancellation',async()=>{
 await fixture(async({source,destination,artifact,controller,output,save,copies})=>{
  await assert.rejects(save(output(async()=>({filePath:destination})),{...artifact}));
  assert.equal(await save(output(async()=>({canceled:true}))),null);
  await assert.rejects(save(output(async()=>{await fs.writeFile(source,'changed');return {filePath:destination}})));
  controller.abort();
  await assert.rejects(save(output(async()=>({filePath:destination}))));
  assert.equal(copies(),0);
  await assert.rejects(fs.stat(destination),{code:'ENOENT'});
 });
});
test('disk-backed delivery stops if window closes during save dialog',async()=>{
 await fixture(async({destination,output,save,copies})=>{
  const delivery=output(async()=>{await delivery.closeWindow({});return {filePath:destination}});
  await assert.rejects(save(delivery),/window closed/);
  assert.equal(copies(),0);
 });
});
