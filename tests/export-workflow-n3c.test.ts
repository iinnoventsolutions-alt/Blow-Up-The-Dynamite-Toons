import test from 'node:test';
import assert from 'node:assert/strict';
import {makeProject} from '../src/model.ts';
import {exportFilename,exportFilenameError,suggestedExportStem,preferredVideoFormat,savePreferredVideoFormat,VIDEO_PREFERENCE_KEY,videoProgressLabel} from '../src/export-workflow.ts';
import {unifiedExportRoute} from '../src/unified-export-route.ts';
import {guardedProjectPreparation} from '../src/guarded-project-preparation.ts';
import {guardedDialogExport} from '../src/guarded-dialog-export.ts';
import {defaults,normalizePreferences} from '../src/preferences.ts';
import ipcContract from '../desktop/isolated-export-ipc-contract.cjs';
import destinationModule from '../desktop/export-destinations.cjs';
import preparationModule from '../desktop/guarded-export-preparation.cjs';
import outputModule from '../desktop/isolated-export-output.cjs';
import pdfModule from '../desktop/pdf-export.cjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('preferred format persists explicitly; corrupt or unavailable storage falls back to WebM',()=>{
 const values=new Map<string,string>();
 const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};
 assert.equal(preferredVideoFormat(storage),'webm');savePreferredVideoFormat(storage,'mov');
 assert.equal(preferredVideoFormat(storage),'mov');
 values.set(VIDEO_PREFERENCE_KEY,'exe');assert.equal(preferredVideoFormat(storage),'webm');
 assert.equal(preferredVideoFormat({getItem(){throw Error('storage blocked')}}),'webm');
 assert.throws(()=>savePreferredVideoFormat(storage,'exe' as never));
});
test('saved unavailable format cannot bypass actual route capability or bridge',()=>{
 const p=makeProject('Test');
 assert.equal(unifiedExportRoute('mov',{webm:true,mp4:true,mov:false},p,true,true),null);
 assert.equal(unifiedExportRoute('mov',{webm:true,mp4:true,mov:true},p,true,false),null);
 assert.equal(unifiedExportRoute('mov',{webm:true,mp4:true,mov:true},p,true,true),'guarded');
});
test('filename is bounded and route controls extension; traversal, suffix, slash and controls rejected',()=>{
 for(const ext of ['webm','mp4','mov','pdf','png'] as const){
  assert.equal(exportFilename('Draft 2.1',ext),'Draft 2.1.'+ext);
  for(const invalid of ['', '../secret','nested/report','C:\\private','-lead','a..b','x\n','x ','x.','name.mov','name.PNG','x'.repeat(91)])assert(exportFilenameError(invalid,ext));
 }
 for(const input of ['---','../../a.pdf','One.WebM.MOV','a'.repeat(120),'  foo ','例図'])assert.equal(exportFilenameError(suggestedExportStem(input),'mp4'),'');
});
test('custom guarded name is validated by unchanged native request contract; geometry and FPS unchanged',()=>{
 const p=makeProject('Title',1920,1080,24);
 const a=guardedProjectPreparation(p,'mp4'),b=guardedProjectPreparation(p,'mp4','Custom 2');
 assert.deepEqual({...a.request,outputName:'Custom 2.mp4'},b.request);
 assert.equal(a.text,b.text);assert.equal(p.title,'Title');
 assert.equal(ipcContract.validateExportRequest(b.request,{allowMp4Mov:true}).outputName,'Custom 2.mp4');
 assert.throws(()=>guardedProjectPreparation(p,'mp4','../unsafe'));
});
test('guarded dialog passes custom name only through approved existing request, cancel still no start',async()=>{
 const p=makeProject('Title');let name='',starts=0;
 const result=await guardedDialogExport(p,'mov',{
  prepare:async(_text,request)=>{name=request.outputName;return null;},
  start:async()=>{starts++;},cancelPreparation:async()=>{}
 },new AbortController().signal,undefined,'My export');
 assert.equal(result,false);assert.equal(name,'My export.mov');assert.equal(starts,0);
});
test('progress labels distinguish measured frame submission and finalization/publication',()=>{
 assert.equal(videoProgressLabel('frames',.5),'Submitting video frames… 50%');
 assert.match(videoProgressLabel('finalizing',1),/Finalizing/);
 assert.match(videoProgressLabel('cleanup',1),/published/);
});
test('PNG naming is optional and defaults to prior quick export',()=>{
 assert.equal(defaults.askPngFilename,false);
 assert.equal(normalizePreferences(null).askPngFilename,false);
 assert.equal(normalizePreferences({askPngFilename:true}).askPngFilename,true);
 assert.equal(normalizePreferences({askPngFilename:'yes'} as never).askPngFilename,false);
});
test('native destination memory persists only via confirmed success, falls back when missing',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'n3c-dest-'));
 try{
  const file=path.join(root,'prefs.json'),dir=path.join(root,'exports');await fs.mkdir(dir);
  const a=destinationModule.createExportDestinations({filePath:file});
  assert.equal(await a.suggest('a.mov'),'a.mov');await a.remember('relative.mov');
  assert.equal(await a.suggest('a.mov'),'a.mov');
  await a.remember(path.join(dir,'a.mov'));
  const b=destinationModule.createExportDestinations({filePath:file});
  assert.equal(await b.suggest('b.pdf'),path.join(dir,'b.pdf'));
  await fs.rm(dir,{recursive:true});assert.equal(await b.suggest('b.pdf'),'b.pdf');
  await fs.writeFile(file,'{bad');assert.equal(await destinationModule.createExportDestinations({filePath:file}).suggest('x.mp4'),'x.mp4');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('native preference write failure cannot turn completed operation into an error',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'n3c-dest-'));
 try{
  const prefs=destinationModule.createExportDestinations({filePath:path.join(root,'prefs.json'),write:async()=>{throw Error('read only')}});
  await prefs.remember(path.join(root,'x.mov'));assert.equal(await prefs.suggest('a.mov'),path.join(root,'a.mov'));
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('guarded preparation remembers only published output; canceled chooser does not start or remember',async()=>{
 const events:string[]=[];let canceled=true,published=true;
 const request=guardedProjectPreparation(makeProject('title'),'mp4').request;
 const pending=preparationModule.createGuardedPreparation({
  authenticate:()=>{},window:{},
  exportDestinations:{suggest:async(n:string)=>'/tmp/'+n,remember:async(p:string)=>{events.push('remember '+p);}},
  dialog:{showSaveDialog:async(_w:unknown,o:{defaultPath:string})=>{events.push(o.defaultPath);return {canceled,filePath:'/tmp/out.mp4'};}},
  runtime:{publish:()=>1,begin:()=>({id:'one',run:async()=>({published})}),cancel:async()=>{}}
 });
 assert.equal(await pending.prepare({},'snapshot',request),null);
 assert.deepEqual(events,['/tmp/title.mp4']);canceled=false;
 await pending.prepare({},'snapshot',request);await pending.start({},'one');
 assert.deepEqual(events,['/tmp/title.mp4','/tmp/title.mp4','remember /tmp/out.mp4']);
 published=false;await pending.prepare({},'snapshot',request);await pending.start({},'one');
 assert.equal(events.filter(x=>x.startsWith('remember')).length,1);
});
test('legacy exclusive publication leaves existing file unchanged and remembers only successful save',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'n3c-output-'));
 try{
  const destination=path.join(root,'x.mov');await fs.writeFile(destination,'existing');
  const remembered:string[]=[];
  const out=outputModule.createIsolatedExportOutput({
   window:{},sessions:{closeOwner:async()=>{}},formatPolicy:{capabilities:{mov:true}},
   dialog:{showSaveDialog:async()=>({canceled:false,filePath:destination})},
   exportDestinations:{suggest:async(n:string)=>path.join(root,n),remember:async(p:string)=>{remembered.push(p);}}
  });
  const save=()=>out.save({},'x.mov',Uint8Array.from([1,2,3]),new AbortController().signal,'mov');
  await assert.rejects(save());assert.equal(await fs.readFile(destination,'utf8'),'existing');assert.deepEqual(remembered,[]);
  await fs.unlink(destination);assert.equal(await save(),destination);assert.deepEqual(remembered,[destination]);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('PDF remembers only confirmed paths; suffix correction requires a second confirmation',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'n3c-pdf-'));
 try{
  const remembered:string[]=[];let filePath=path.join(root,'wrong'),canceled=false, cancelCorrection=false, confirmCorrection=false;
  const requests:string[]=[];
  const inputs={win:{},shell:{openPath:async()=>''},dialog:{showSaveDialog:async(_:unknown,options:{defaultPath:string,title?:string})=>{
   requests.push(options.defaultPath);
   const correction=options.title==='Confirm PDF destination';
   return {canceled:canceled||(cancelCorrection&&correction),filePath:confirmCorrection&&correction?options.defaultPath:filePath};
  }},
   exportDestinations:{suggest:async(n:string)=>path.join(root,n),remember:async(p:string)=>{remembered.push(p);}}};
  const bytes=Uint8Array.from(Buffer.from('%PDF-1.7\n%%EOF')).buffer;
  await assert.rejects(pdfModule.exportPdf(bytes,'custom.pdf',false,inputs),/extension/);
  await assert.rejects(fs.stat(filePath+'.pdf'));assert.deepEqual(remembered,[]);
  assert.equal(requests.at(-1),filePath+'.pdf');
  await fs.writeFile(filePath+'.pdf','existing PDF');
  cancelCorrection=true;
  assert.equal(await pdfModule.exportPdf(bytes,'custom.pdf',false,inputs),null);
  assert.equal(await fs.readFile(filePath+'.pdf','utf8'),'existing PDF');assert.deepEqual(remembered,[]);
  cancelCorrection=false;confirmCorrection=true;
  assert.deepEqual(await pdfModule.exportPdf(bytes,'custom.pdf',false,inputs),{name:'wrong.pdf'});
  assert.match(await fs.readFile(filePath+'.pdf','utf8'),/^%PDF-/);
  assert.deepEqual(remembered,[filePath+'.pdf']);remembered.length=0;
  canceled=true;assert.equal(await pdfModule.exportPdf(bytes,'custom.pdf',false,inputs),null);assert.deepEqual(remembered,[]);
  filePath=path.join(root,'custom.pdf');canceled=false;
  assert.deepEqual(await pdfModule.exportPdf(bytes,'custom.pdf',false,inputs),{name:'custom.pdf'});
  assert.deepEqual(remembered,[filePath]);assert.match(await fs.readFile(filePath,'utf8'),/^%PDF-/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
