import test from 'node:test';
import assert from 'node:assert/strict';
import {makePanel,makeLayer,type Stroke} from '../src/model.ts';
import {bounds} from '../src/artwork.ts';
import {copyArtwork,pasteArtwork} from '../src/artwork-clipboard.ts';

function fixture(){
 const panel=makePanel(), layer=panel.layers[0];
 const stroke:Stroke={id:'source',tool:'pencil',color:'#000000',size:2,points:[[10,20,1],[30,40,1]]};
 layer.strokes.push(stroke);
 return {panel,layer,stroke,selection:[{layerId:layer.id,id:stroke.id}]};
}
test('copy is independent and does not mutate source',()=>{
 const {panel,layer,stroke,selection}=fixture(), before=structuredClone(panel);
 const clipboard=copyArtwork(panel,selection,layer.id,'active');
 assert.deepEqual(panel,before);
 stroke.points[0][0]=99;
 assert.equal(clipboard[0].points[0][0],10);
});
test('copy respects scope, visibility, lock and excludes erasers',()=>{
 const {panel,layer,stroke,selection}=fixture();
 const other=makeLayer(), hidden=makeLayer(), locked=makeLayer();
 hidden.visible=false;locked.locked=true;
 for(const l of [other,hidden,locked]){l.strokes.push({...stroke,id:l.id});selection.push({layerId:l.id,id:l.id});}
 panel.layers.push(other,hidden,locked);
 layer.strokes.push({...stroke,id:'erase',tool:'eraser'});selection.push({layerId:layer.id,id:'erase'});
 assert.equal(copyArtwork(panel,selection,layer.id,'active').length,1);
 assert.equal(copyArtwork(panel,selection,layer.id,'visible').length,2);
});
test('paste in place preserves coordinates and assigns fresh identifiers',()=>{
 const {panel,layer,stroke,selection}=fixture(), target=makePanel();
 const clipboard=copyArtwork(panel,selection,layer.id,'active');
 const a=pasteArtwork(target,clipboard,target.layers[0].id)!;
 const b=pasteArtwork(target,clipboard,target.layers[0].id)!;
 const pasted=a.panel.layers[0].strokes[0];
 assert.deepEqual(pasted.points,stroke.points);
 assert.notEqual(pasted.id,stroke.id);
 assert.notEqual(pasted.id,b.panel.layers[0].strokes[0].id);
 assert.equal(target.layers[0].strokes.length,0);
 assert.deepEqual(a.selected,[{layerId:target.layers[0].id,id:pasted.id}]);
});
test('centered paste preserves relative geometry',()=>{
 const {panel,layer,stroke,selection}=fixture();
 layer.strokes.push({...stroke,id:'second',points:[[60,70,1],[80,90,1]]});
 selection.push({layerId:layer.id,id:'second'});
 const clipboard=copyArtwork(panel,selection,layer.id,'active');
 const target=makePanel(), result=pasteArtwork(target,clipboard,target.layers[0].id,{x:200,y:300})!;
 const [a,b]=result.panel.layers[0].strokes, boxes=[bounds(a),bounds(b)];
 assert.equal(b.points[0][0]-a.points[0][0],50);
 assert.equal(b.points[0][1]-a.points[0][1],50);
 assert.ok(Math.abs((Math.min(...boxes.map(x=>x.x))+Math.max(...boxes.map(x=>x.x+x.width)))/2-200)<1e-8);
 assert.ok(Math.abs((Math.min(...boxes.map(x=>x.y))+Math.max(...boxes.map(x=>x.y+x.height)))/2-300)<1e-8);
});
test('invalid destination and empty clipboard are no-ops',()=>{
 const {panel,layer,selection}=fixture(), clipboard=copyArtwork(panel,selection,layer.id,'active');
 assert.equal(pasteArtwork(panel,clipboard,'missing'),null);
 assert.equal(pasteArtwork(panel,[],layer.id),null);
 layer.locked=true;assert.equal(pasteArtwork(panel,clipboard,layer.id),null);
 layer.locked=false;layer.visible=false;assert.equal(pasteArtwork(panel,clipboard,layer.id),null);
});
