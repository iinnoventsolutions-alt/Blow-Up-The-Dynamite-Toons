import test from 'node:test';
import assert from 'node:assert/strict';
import { makeProject, makeLayer, editPanelLayers, duplicatePanel, undo, redo, commit, newHistory, type Stroke } from '../src/model.ts';
import { editSelected, eraserMatrix, transformSelected, artworkMatrix, composeEraseMatrix, identityEraseMatrix } from '../src/artwork.ts';
import { copyArtwork,pasteArtwork } from '../src/artwork-clipboard.ts';
import { parseProject, serializeProject } from '../src/project-format.js';
import { convertProjectSettings } from '../src/project-settings.ts';
import { enableSequentialCameraStorage, resolveCompatibleCamera } from '../src/sequential-camera.ts';

const stroke=(id:string,x=100):Stroke=>({id,tool:'pencil',color:'#000000',size:20,points:[[x,100,1],[x+200,100,1]]});
const erase=(id='cut'):Stroke=>({id,tool:'eraser',color:'#000000',size:30,points:[[200,75,1],[200,125,1]],opacity:.5});
const fixture=()=>{
 const p=makeProject(),panel=p.scenes[0].panels[0],layer=panel.layers[0];
 layer.strokes=[stroke('first'),stroke('second'),erase(),stroke('later')];
 return {p,panel,layer,selected:[{layerId:layer.id,id:'first'}]};
};
test('historical layer is unchanged on read; moving one owner upgrades only the edited project',()=>{
 const {p,panel,layer,selected}=fixture();
 const before=serializeProject(p);assert.equal(parseProject(before).schemaVersion,4);
 const next=structuredClone(panel);
 transformSelected(next,selected,0,0,1,1,40,50);
 assert.deepEqual(eraserMatrix(next.layers[0].strokes[2],'first'),[1,0,0,1,40,50]);
 assert.deepEqual(eraserMatrix(next.layers[0].strokes[2],'second'),identityEraseMatrix());
 assert.equal(next.layers[0].strokes[2].eraseTransforms!.length,1);
 assert.deepEqual(next.layers[0].strokes[3],layer.strokes[3]);
 const edited=editPanelLayers(p,panel.id,next.layers);
 assert.equal(edited.schemaVersion,6);
 assert.deepEqual(parseProject(serializeProject(edited)),edited);
 assert.equal(serializeProject(p),before);
 const h=commit(newHistory(p),edited);
 assert.equal(undo(h).present.schemaVersion,4);
 assert.deepEqual(redo(undo(h)).present,edited);
});
test('affine transform composes through resize and rotation without replacing mask geometry',()=>{
 const {panel,layer,selected}=fixture(),original=structuredClone(layer.strokes[2].points);
 transformSelected(panel,selected,0,0,1,1,30,10);
 transformSelected(panel,selected,100,100,2,.5,3,4,Math.PI/3);
 assert.deepEqual(eraserMatrix(layer.strokes[2],'first'),composeEraseMatrix(artworkMatrix(100,100,2,.5,3,4,Math.PI/3),[1,0,0,1,30,10]));
 assert.deepEqual(layer.strokes[2].points,original);
});
test('clipboard owns relevant masks and excludes them as independent selected items; paste is isolated',()=>{
 const {panel,layer,selected}=fixture();
 const clipboard=copyArtwork(panel,[...selected,{layerId:layer.id,id:'cut'}],layer.id,'active');
 assert.equal(clipboard.length,1);
 const dest=makeProject().scenes[0].panels[0];dest.layers[0].strokes=[stroke('unrelated')];
 const result=pasteArtwork(dest,clipboard,dest.layers[0].id,{x:400,y:500})!;
 const [unrelated,copy,mask]=result.panel.layers[0].strokes;
 assert.equal(unrelated.id,'unrelated');assert.notEqual(copy.id,'first');assert.notEqual(mask.id,'cut');
 assert.deepEqual(mask.eraseTargets,[copy.id]);
 assert.equal(mask.eraseTransforms?.length,1);
 assert.deepEqual(mask.eraseTransforms![0].matrix,[1,0,0,1,200,400]);
 assert.equal(copy.tool,'pencil');assert(!('clipboardMasks' in copy));
 assert.equal(dest.layers[0].strokes.length,1);
});
test('scope, lock, deletion and duplication preserve reference integrity',()=>{
 const {p,panel,layer,selected}=fixture();
 layer.locked=true;transformSelected(panel,selected,0,0,1,1,20,20);assert.equal(layer.strokes[2].eraseTransforms,undefined);
 layer.locked=false;
 transformSelected(panel,selected,0,0,1,1,20,20);
 const pasted=pasteArtwork(panel,copyArtwork(panel,selected,layer.id,'active'),layer.id)!;
 const next=editPanelLayers(p,panel.id,pasted.panel.layers);
 const duplicated=duplicatePanel(next.scenes[0].panels[0]);
 const dupLayer=duplicated.layers[0],scoped=dupLayer.strokes.at(-1)!;
 assert.deepEqual(scoped.eraseTargets,[dupLayer.strokes.at(-2)!.id]);
 assert.notEqual(scoped.eraseTargets![0],pasted.selected[0].id);
 editSelected(pasted.panel,pasted.selected,()=>null);
 assert.equal(pasted.panel.layers[0].strokes.length,4);
});
test('future artwork never acquires earlier masks, and unrelated layers are unchanged',()=>{
 const {panel,layer}=fixture();const other=makeLayer();other.strokes=[stroke('other')];panel.layers.push(other);
 transformSelected(panel,[{layerId:layer.id,id:'later'}],0,0,1,1,40,50);
 assert.equal(layer.strokes[2].eraseTransforms,undefined);
 assert.deepEqual(other.strokes,[stroke('other')]);
});
test('schema 6 validation rejects forward, external, duplicate and invalid matrix references',()=>{
 const {p,panel,layer}=fixture();p.schemaVersion=6;
 const e=layer.strokes[2];e.eraseTargets=['first'];e.eraseTransforms=[{id:'first',matrix:[1,0,0,1,10,20]}];
 assert.doesNotThrow(()=>serializeProject(p));
 for(const corrupt of [
   (m:Stroke)=>{m.eraseTargets=['later'];},
   (m:Stroke)=>{m.eraseTargets=['missing'];},
   (m:Stroke)=>{m.eraseTargets=['first','first'];},
   (m:Stroke)=>{m.eraseTransforms=[{id:'second',matrix:[1,0,0,1,0,0]}];},
   (m:Stroke)=>{m.eraseTransforms=[{id:'first',matrix:[1,0,0,0,0,0]}];},
   (m:Stroke)=>{m.eraseTransforms=[{id:'first',matrix:[1,0,0,1,Infinity,0]}];},
 ]){
  const invalid=structuredClone(p);corrupt(invalid.scenes[0].panels[0].layers[0].strokes[2]);assert.throws(()=>serializeProject(invalid),/eraser|project number/i);
 }
 p.schemaVersion=5;assert.throws(()=>serializeProject(p),/schema 6/);
});
test('schema 6 resizes erasure translation and geometry and retains sequential camera support',()=>{
 const {p,panel,selected}=fixture();transformSelected(panel,selected,0,0,1,1,40,50);
 const next=editPanelLayers(p,panel.id,panel.layers);
 assert.equal(next.schemaVersion,6);
 const camera=enableSequentialCameraStorage(next,next.scenes[0].id);
 assert.equal(camera.schemaVersion,6);
 assert.doesNotThrow(()=>resolveCompatibleCamera(camera,camera.scenes[0].id,panel.id,0));
 const scaled=convertProjectSettings(camera,{width:960,height:540,fps:24});
 assert.equal(scaled.schemaVersion,6);
 const mask=scaled.scenes[0].panels[0].layers[0].strokes[2];
 assert.deepEqual(mask.points,[[100,37.5,1],[100,62.5,1]]);
 assert.deepEqual(eraserMatrix(mask,'first'),[1,0,0,1,20,25]);
 assert.equal(mask.size,15);
});
