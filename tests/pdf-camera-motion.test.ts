import test from 'node:test';
import assert from 'node:assert/strict';
import { makePanel, makeProject } from '../src/model.ts';
import { enableSequentialCameraStorage, enableSequentialPanelAnimation, setSequentialCameraOut, setSequentialIntermediateKey, resolveCompatibleCamera, defaultCamera } from '../src/sequential-camera.ts';
import { pdfPanelCameraMotion, pdfPanelStartPose, pdfCameraPresentation } from '../src/pdf-camera-motion.ts';

const moved={x:1350,y:750,zoom:2.1,rotation:19};

function sequentialFixture(){
 const basic=makeProject();
 basic.scenes[0].panels.push(makePanel('Second'),makePanel('Third'));
 return enableSequentialCameraStorage(basic,basic.scenes[0].id);
}

test('CM.2 sequential animated camera IN/OUT and intermediate keys reach PDF sampler',()=>{
 let p=sequentialFixture(),s=p.scenes[0],panel=s.panels[1];
 p=enableSequentialPanelAnimation(p,s.id,panel.id);
 p=setSequentialIntermediateKey(p,s.id,panel.id,55,{...moved,x:1120});
 p=setSequentialCameraOut(p,s.id,panel.id,moved);
 const before=structuredClone(p),motion=pdfPanelCameraMotion(p,s.id,panel.id);
 assert.equal(motion.moving,true);
 assert.deepEqual(motion.frames.slice(0,1),[0]);
 assert.equal(motion.frames.at(-1),panel.duration-1);
 assert(motion.frames.includes(55));
 assert.deepEqual(motion.poses[motion.frames.indexOf(55)],resolveCompatibleCamera(p,s.id,panel.id,55).pose);
 assert.deepEqual(motion.poses.at(-1),moved);
 assert.deepEqual(pdfPanelStartPose(p,s.id,panel.id),resolveCompatibleCamera(p,s.id,panel.id,0).pose);
 assert.deepEqual(p,before,'PDF camera sampling must not modify the project');
});

test('CM.2 inherited, static and default sequential panels emit no false movement',()=>{
 let p=sequentialFixture(),s=p.scenes[0];
 for(const panel of s.panels) assert.equal(pdfPanelCameraMotion(p,s.id,panel.id).moving,false);
 p=enableSequentialPanelAnimation(p,s.id,s.panels[0].id);
 p=setSequentialCameraOut(p,s.id,s.panels[0].id,moved);
 for(const panel of s.panels.slice(1)){
  const result=pdfPanelCameraMotion(p,s.id,panel.id);
  assert.equal(result.moving,false);
  assert.deepEqual(result.poses[0],moved);
 }
});

test('CM.2 detects excursions that return to the original IN / OUT',()=>{
 let p=sequentialFixture(),s=p.scenes[0],panel=s.panels[0];
 p=enableSequentialPanelAnimation(p,s.id,panel.id);
 p=setSequentialIntermediateKey(p,s.id,panel.id,40,moved);
 p=setSequentialCameraOut(p,s.id,panel.id,defaultCamera(p));
 const result=pdfPanelCameraMotion(p,s.id,panel.id);
 assert.equal(result.moving,true);
 assert.deepEqual(result.poses.at(-1),result.poses[0]);
 assert(result.frames.includes(40));
});

test('CM.2 legacy keyed camera and static-camera fallback remain compatible',()=>{
 const p=makeProject(),s=p.scenes[0],first=s.panels[0];
 s.panels.push(makePanel('Next'));
 s.camera=[
  {id:'a',frame:0,...defaultCamera(p),interpolation:'linear'},
  {id:'b',frame:55,...moved,interpolation:'ease'},
  {id:'c',frame:first.duration-1,...defaultCamera(p),interpolation:'linear'}
 ];
 const result=pdfPanelCameraMotion(p,s.id,first.id);
 assert.equal(result.moving,true);
 assert(result.frames.includes(55));
 assert.deepEqual(result.poses.at(-1),defaultCamera(p));
 const staticProject=makeProject();
 staticProject.scenes[0].panels[0].staticCamera=moved;
 assert.equal(pdfPanelCameraMotion(staticProject,staticProject.scenes[0].id,staticProject.scenes[0].panels[0].id).moving,false);
 assert.deepEqual(pdfPanelStartPose(staticProject,staticProject.scenes[0].id,staticProject.scenes[0].panels[0].id),moved);
});

test('CM.2 camera framing and artwork modes remain dispatched by PDF renderer',async()=>{
 const {readFile}=await import('node:fs/promises');
 const source=await readFile(new URL('../src/pdf-export.ts',import.meta.url),'utf8');
 assert.match(source,/s\.imageMode==='camera'\?pdfPanelStartPose/);
 assert.match(source,/const motion=pdfPanelCameraMotion/);
 assert.match(source,/if\(presentation==='default'\)return canvas/);
 assert.doesNotMatch(source,/!entry\.scene\.camera\.length/);
});

test('CM.2-R2 default, inherited and animated presentation follow effective camera',()=>{
 let p=sequentialFixture(),s=p.scenes[0],first=s.panels[0],second=s.panels[1];
 assert.equal(pdfCameraPresentation(p,pdfPanelCameraMotion(p,s.id,first.id)),'default');
 p=enableSequentialPanelAnimation(p,s.id,first.id);
 p=setSequentialCameraOut(p,s.id,first.id,moved);
 assert.equal(pdfCameraPresentation(p,pdfPanelCameraMotion(p,s.id,first.id)),'animated');
 assert.equal(pdfCameraPresentation(p,pdfPanelCameraMotion(p,s.id,second.id)),'static');
});
test('CM.2-R2 every nondefault transform dimension produces a static frame',()=>{
 const p=makeProject(),s=p.scenes[0],panel=s.panels[0],d=defaultCamera(p);
 for(const pose of [{...d,x:d.x+1},{...d,y:d.y+1},{...d,zoom:1.2},{...d,rotation:10}]){
  panel.staticCamera=pose;
  assert.equal(pdfCameraPresentation(p,pdfPanelCameraMotion(p,s.id,panel.id)),'static');
 }
});
test('CM.2-R2 return-to-IN motion retains animated presentation',()=>{
 let p=sequentialFixture(),s=p.scenes[0],panel=s.panels[0];
 p=enableSequentialPanelAnimation(p,s.id,panel.id);
 p=setSequentialIntermediateKey(p,s.id,panel.id,40,moved);
 p=setSequentialCameraOut(p,s.id,panel.id,defaultCamera(p));
 assert.equal(pdfCameraPresentation(p,pdfPanelCameraMotion(p,s.id,panel.id)),'animated');
});
