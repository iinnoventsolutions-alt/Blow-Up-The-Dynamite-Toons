import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,symlink,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createEncodedArtifact,isEncodedArtifact,inspectEncodedArtifact,disposeEncodedArtifact}=require('../desktop/isolated-encoded-artifact.cjs');
test('encoded artifact is private, format-bound and disposable',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'artifact-test-'));
 try{
  const file=join(directory,'export.mp4');
  await writeFile(file,'video');
  const artifact=await createEncodedArtifact({directory,format:'mp4'});
  assert.deepEqual(artifact,{format:'mp4',size:5});
  assert.equal(isEncodedArtifact({...artifact}),false);
  await assert.rejects(inspectEncodedArtifact({...artifact},'mp4'));
  await assert.rejects(inspectEncodedArtifact(artifact,'mov'));
  assert.equal(await inspectEncodedArtifact(artifact,'mp4'),file);
  await Promise.all([disposeEncodedArtifact(artifact),disposeEncodedArtifact(artifact)]);
  await assert.rejects(stat(directory),{code:'ENOENT'});
  await assert.rejects(inspectEncodedArtifact(artifact,'mp4'));
 }finally{await rm(directory,{recursive:true,force:true})}
});
test('encoded artifact rejects empty, symlink and changed output',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'artifact-test-'));
 try{
  const file=join(directory,'export.mov');
  await writeFile(file,'');
  await assert.rejects(createEncodedArtifact({directory,format:'mov'}));
  await rm(file);
  await writeFile(join(directory,'other'),'video');
  await symlink(join(directory,'other'),file);
  await assert.rejects(createEncodedArtifact({directory,format:'mov'}));
  await rm(file);
  await writeFile(file,'video');
  const artifact=await createEncodedArtifact({directory,format:'mov'});
  await writeFile(file,'changed video');
  await assert.rejects(inspectEncodedArtifact(artifact,'mov'));
  await disposeEncodedArtifact(artifact);
 }finally{await rm(directory,{recursive:true,force:true})}
});
