import assert from 'node:assert/strict';
import test from 'node:test';
import { makeProject, makePanel, makeScene, makeLayer, uid, projectFrames, newHistory, commit, undo, redo, type Project, type Stroke } from '../src/model.ts';
import { convertProjectSettings, retimeFrame } from '../src/project-settings.ts';
import { parseProject, serializeProject } from '../src/project-format.js';
import { resolveCompatibleCamera } from '../src/sequential-camera.ts';
import { audioWindows, makeAudioTrack } from '../src/audio-model.ts';

const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC';
const pose = {x:960,y:540,zoom:1.2,rotation:12};
const basicStroke = (): Stroke => ({id:uid(),tool:'brush',color:'#123456',size:12,points:[[100,200,.6],[300,400,1]]});
const convert = (p:Project, patch:Partial<Pick<Project,'width'|'height'|'fps'>>) =>
  convertProjectSettings(p,{width:p.width,height:p.height,fps:p.fps,...patch});
function fixture() {
  const p=makeProject('N3C settings'), s=p.scenes[0], a=s.panels[0], b=makePanel('Panel 2');
  s.panels.push(b);
  a.layers[0].strokes = [
    {...basicStroke(),texture:'graphite',contours:[[[100,100,1],[200,100,1],[200,200,1]]]},
    {...basicStroke(),tool:'pencil',capStart:'square',capEnd:'round'},
    {...basicStroke(),tool:'eraser'},
    {...basicStroke(),tool:'shape',shape:'rectangle',outline:[[100,100,1],[200,100,1],[200,200,1]]},
    {...basicStroke(),tool:'fill',contours:[[[100,100,1],[200,100,1],[200,200,1]]]},
    {...basicStroke(),tool:'text',text:'Hello',font:'Arial',fontSize:48,bold:true,italic:false,align:'center',tracking:4,lineSpacing:1.2,indent:8,autoKern:true,textScaleX:1.4,rotation:22},
    {...basicStroke(),tool:'image',source:image,rotation:90},
  ];
  a.layers.push({...makeLayer('Bitmap','bitmap'),image,locked:true,visible:false,opacity:.7});
  a.staticCamera={...pose}; a.notes='Keep this note';
  p.transitions.push({id:uid(),fromId:a.id,toId:b.id,type:'dissolve',direction:'left',duration:24});
  const asset={id:uid(),name:'Audio',duration:20,sampleRate:48000,channels:2,peaks:[.1,.3],source:'data:audio/wav;base64,AAAA'};
  p.audioAssets.push(asset);
  const track=makeAudioTrack('Sound'); track.gain=.6;
  track.clips.push({id:uid(),assetId:asset.id,name:'Trim',start:24,offset:48,duration:72,gain:.4},
    {id:uid(),assetId:asset.id,name:'Beyond storyboard',start:360,offset:0,duration:48,gain:1});
  p.audioTracks.push(track);
  return p;
}
function rejected(p:Project, patch:Partial<Pick<Project,'width'|'height'|'fps'>>, pattern:RegExp) {
  const before=JSON.stringify(p);
  assert.throws(()=>convert(p,patch),pattern);
  assert.equal(JSON.stringify(p),before,'rejection must not mutate source');
}
test('same settings return original; no history entry',()=>{
  const p=fixture(), h=newHistory(p); assert.equal(convert(p,{}),p); assert.equal(commit(h,convert(p,{})),h);
});
test('same aspect downscale preserves all artwork and bitmap data; geometry scales, pressure unchanged',()=>{
  const p=fixture(), before=serializeProject(p), n=convert(p,{width:960,height:540});
  const a=p.scenes[0].panels[0], b=n.scenes[0].panels[0];
  assert.equal(serializeProject(p),before); assert.equal(p.id,n.id);
  assert.equal(a.id,b.id); assert.equal(a.notes,b.notes);
  assert.deepEqual(b.layers[1],a.layers[1]);
  for(const [i,s] of a.layers[0].strokes.entries()){
    const t=b.layers[0].strokes[i];
    assert.equal(t.id,s.id); assert.equal(t.size,s.size/2);
    assert.deepEqual(t.points,s.points.map(([x,y,z])=>[x/2,y/2,z]));
    if(s.contours)assert.deepEqual(t.contours,s.contours.map(path=>path.map(([x,y,z])=>[x/2,y/2,z])));
    if(s.outline)assert.deepEqual(t.outline,s.outline.map(([x,y,z])=>[x/2,y/2,z]));
  }
  const t=b.layers[0].strokes[5];assert.equal(t.fontSize,24);assert.equal(t.tracking,2);assert.equal(t.indent,4);
  assert.equal(t.textScaleX,1.4);assert.equal(t.lineSpacing,1.2);assert.equal(t.rotation,22);
  assert.equal(b.layers[0].strokes[6].source,image);
  assert.deepEqual(b.staticCamera,{...pose,x:480,y:270});
  assert.deepEqual(n.audioTracks,p.audioTracks);assert.deepEqual(n.transitions,p.transitions);
});
test('same aspect upscale and portrait resize',()=>{
  const p=fixture(), n=convert(p,{width:3840,height:2160});
  assert.equal(n.scenes[0].panels[0].layers[0].strokes[5].fontSize,96);
  assert.deepEqual(convert(makeProject('portrait',1080,1920),{width:720,height:1280}).height,1280);
});
test('resolution, bounds, texture and bitmap restrictions are atomic',()=>{
  const p=fixture();
  rejected(p,{width:1080,height:1920},/aspect ratio/);
  rejected(p,{width:0,height:0},/64 to 8192/);
  rejected(p,{width:7680,height:4320},/bitmap editing/);
  p.scenes[0].panels[0].layers[0].strokes[0].size=1;
  rejected(p,{width:960,height:540},/textured stroke/);
  p.scenes[0].panels[0].layers[0].strokes[0].size=12;
  p.scenes[0].panels[0].layers[0].strokes[1].points[0][0]=12000;
  rejected(p,{width:3840,height:2160},/project limits/);
});
test('legacy schema and camera endpoints preserved during combined conversion',()=>{
  const p=fixture(),s=p.scenes[0]; s.camera=[0,24,119,120,239].map(frame=>({id:uid(),frame,...pose,interpolation:'ease'}));
  const n=convert(p,{width:3840,height:2160,fps:30});
  assert.equal(n.schemaVersion,4);assert.deepEqual(n.scenes[0].camera.map(k=>k.frame),[0,30,149,150,299]);
  assert.deepEqual(n.scenes[0].camera.map(k=>k.id),s.camera.map(k=>k.id));
  assert.equal(n.scenes[0].camera[1].x,1920);
  assert.equal(n.scenes[0].camera[1].interpolation,'ease');
  assert.equal(projectFrames(n)/n.fps,projectFrames(p)/p.fps);
  assert.equal(n.transitions[0].duration,30);
  assert.deepEqual(n.audioAssets,p.audioAssets);
  assert.deepEqual(n.audioTracks[0].clips.map(c=>[c.start,c.offset,c.duration]),[[30,60,90],[450,0,60]]);
  assert.deepEqual(audioWindows(n,0).map(w=>[w.delay,w.offset,w.duration]),audioWindows(p,0).map(w=>[w.delay,w.offset,w.duration]));
});
test('sequential IN, OUT, intermediate offsets, inheritance and static/break survive',()=>{
  const p=fixture(),s=p.scenes[0],a=s.panels[0],b=s.panels[1],c=makePanel('Break'),d=makePanel('Static');
  s.panels.push(c,d);p.schemaVersion=5;s.sequentialCamera={version:1,baseline:{...pose},panels:{
    [a.id]:{mode:'animated',inPose:{...pose,x:900},keys:[
      {frame:24,x:100,y:-20,zoom:1.1,rotation:2,interpolation:'hold'},
      {frame:119,x:200,y:30,zoom:1.2,rotation:6,interpolation:'ease'}]},
    [b.id]:{mode:'inherit'},[c.id]:{mode:'break',pose:{...pose,x:300}},[d.id]:{mode:'static',pose:{...pose,x:500}}}};
  const n=convert(p,{width:960,height:540,fps:48}), config=n.scenes[0].sequentialCamera!;
  const state=config.panels[a.id]; assert.equal(state.mode,'animated');if(state.mode!=='animated')throw Error('wrong state');
  assert.equal(state.inPose?.x,450);assert.deepEqual(state.keys.map(k=>k.frame),[48,239]);
  assert.equal(state.keys[0].x,50);assert.equal(state.keys[0].zoom,1.1);
  assert.equal(config.baseline?.x,480);assert.equal(config.panels[c.id].mode,'break');
  const oldIn=resolveCompatibleCamera(p,s.id,b.id,0).pose, newIn=resolveCompatibleCamera(n,s.id,b.id,0).pose;
  assert.deepEqual(newIn,{...oldIn,x:oldIn.x/2,y:oldIn.y/2});
  assert.equal(n.schemaVersion,5);
});
test('all valid target FPS and cumulative rounding across scenes, without per-panel drift',()=>{
  const p=makeProject('Rounding');p.scenes[0].panels[0].duration=13;
  p.scenes[0].panels.push({...makePanel(),duration:13});
  p.scenes.push(makeScene());p.scenes[1].panels[0].duration=13;
  for(const fps of [12,24,25,30,48,50,60]){
    const n=convert(p,{fps});let old=0,now=0;
    for(const [si,s] of p.scenes.entries())for(const [pi,panel] of s.panels.entries()){
      old+=panel.duration;now+=n.scenes[si].panels[pi].duration;
      assert.equal(now,retimeFrame(old,p.fps,fps));
      assert(Math.abs(now/fps-old/p.fps)<=.5/fps+1e-10);
    }
  }
  rejected(p,{fps:29},/supported/);
});
test('decrease FPS and retain audio beyond video',()=>{
  const p=fixture(),n=convert(p,{fps:12});
  assert.equal(projectFrames(n),120);assert.equal(n.audioTracks[0].clips[1].start,180);
  assert.equal(n.transitions[0].duration,12);
});
test('reject transition collapse, panel collapse and excessive panel duration',()=>{
  const p=fixture();p.transitions[0].duration=2;rejected(p,{fps:12},/transition/);
  const tiny=makeProject('Tiny',1920,1080,60);tiny.scenes[0].panels[0].duration=1;rejected(tiny,{fps:12},/Panel/);
  const large=makeProject();large.scenes[0].panels[0].duration=360000;rejected(large,{fps:60},/Panel/);
});
test('reject colliding legacy keys and sequential intermediate endpoint collapse',()=>{
  const p=fixture(),s=p.scenes[0],a=s.panels[0];
  s.camera=[3,4].map(frame=>({id:uid(),frame,...pose,interpolation:'linear'}));
  rejected(p,{fps:12},/Legacy camera/);
  s.camera=[];p.schemaVersion=5;s.sequentialCamera={version:1,panels:{[a.id]:{mode:'animated',keys:[
    {frame:118,x:1,y:1,zoom:1,rotation:0,interpolation:'linear'},
    {frame:119,x:2,y:2,zoom:1,rotation:0,interpolation:'linear'}]}}};
  rejected(p,{fps:12},/Camera keys/);
});
test('reject source audio trim that cannot fit destination frame grid',()=>{
  const p=fixture();p.audioAssets[0].duration=1.1;
  p.audioTracks[0].clips=[{...p.audioTracks[0].clips[0],start:0,offset:25,duration:1}];
  rejected(p,{fps:12},/Audio clip/);
});
test('reject resolved relative camera pose outside existing absolute bounds',()=>{
  const p=fixture();p.schemaVersion=5;const s=p.scenes[0],a=s.panels[0];
  s.sequentialCamera={version:1,baseline:{x:6000,y:540,zoom:1,rotation:0},panels:{[a.id]:{mode:'animated',keys:[
    {frame:119,x:5000,y:0,zoom:1,rotation:0,interpolation:'linear'}]}}};
  rejected(p,{width:3840,height:2160},/resolved sequential camera/);
});
test('combined operation is one history entry; redo and persistence preserve exact content',()=>{
  const p=fixture(),next=convert(p,{fps:30,width:3840,height:2160});
  const h=commit(newHistory(p),next);
  assert.equal(h.past.length,1);assert.equal(h.present,next);
  const u=undo(h);assert.equal(u.present,p);assert.equal(redo(u).present,next);
  assert.deepEqual(parseProject(serializeProject(next)),next);
});
