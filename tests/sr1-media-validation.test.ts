import test from 'node:test';
import assert from 'node:assert/strict';
import {embeddedAudioPayload,inspectEmbeddedImage,MAX_AUDIO_INPUT_BYTES,validateProject} from '../src/project-format.js';
import {makeProject,makePanel} from '../src/model.ts';
import {resolveSequentialCamera} from '../src/sequential-camera.ts';
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC';
test('IM01–03/05: valid generated PNG, malformed data, MIME and dimensions',()=>{
 assert.deepEqual(inspectEmbeddedImage(png),{width:1,height:1});
 assert.throws(()=>inspectEmbeddedImage(png.replace('image/png','image/jpeg')),/Invalid embedded image/);
 assert.throws(()=>inspectEmbeddedImage('data:image/png;base64,AA=='),/Invalid embedded image/);
 const bytes=Buffer.from(png.split(',')[1],'base64');
 bytes.writeUInt32BE(16777217,16);
 assert.throws(()=>inspectEmbeddedImage('data:image/png;base64,'+bytes.toString('base64')),/Invalid embedded image/);
 const p=makeProject();p.scenes[0].panels[0].layers[0].image=png;
 assert.equal(validateProject(p),p);
});
test('AU01/02: exact binary size and canonical padding',()=>{
 assert.equal(embeddedAudioPayload('data:audio/wav;base64,AA=='),'AA==');
 for(const value of ['A===','AB==','AAAA=','A A=','AAAA===='])assert.throws(()=>embeddedAudioPayload('data:audio/wav;base64,'+value),/Invalid embedded audio/);
 const at=Buffer.alloc(MAX_AUDIO_INPUT_BYTES).toString('base64');
 assert.equal(embeddedAudioPayload('data:audio/wav;base64,'+at),at);
 const above=Buffer.alloc(MAX_AUDIO_INPUT_BYTES+1).toString('base64');
 assert.throws(()=>embeddedAudioPayload('data:audio/wav;base64,'+above),/25 MB/);
});
test('CA01–04: validate explicit IN, resolved OUT and downstream inheritance',()=>{
 const p=makeProject(),scene=p.scenes[0];p.schemaVersion=5;scene.panels.push(makePanel('Next'));
 const first=scene.panels[0],second=scene.panels[1];
 const start={x:16000,y:500,zoom:10,rotation:0};
 const key={frame:1,x:300,y:0,zoom:5,rotation:0,interpolation:'linear' as const};
 scene.sequentialCamera={version:1,baseline:start,panels:{[first.id]:{mode:'animated',keys:[key]}}};
 assert.equal(validateProject(p),p);
 assert.equal(resolveSequentialCamera(scene,p,scene.sequentialCamera,second.id,0).pose.x,16300);
 for(const inPose of [null,{...start,zoom:0},{...start,x:17000}]){
  const bad=structuredClone(p);Object.assign(bad.scenes[0].sequentialCamera!.panels[first.id],{inPose});
  assert.throws(()=>validateProject(bad));
 }
 const bad=structuredClone(p),state=bad.scenes[0].sequentialCamera!.panels[first.id];
 if(state.mode!=='animated')throw Error('fixture');
 state.keys[0].x=500;
 assert.throws(()=>validateProject(bad));
 assert.throws(()=>resolveSequentialCamera(bad.scenes[0],bad,bad.scenes[0].sequentialCamera!,second.id,0),/Resolved sequential/);
});
