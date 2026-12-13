import test from 'node:test';
import assert from 'node:assert/strict';
import {canReusePreviousFrame,type FrameReuseState} from '../src/static-frame-reuse.ts';
const base:FrameReuseState={session:{},snapshot:{},index:0,sceneId:'s',panelId:'p',width:1920,height:1080,transitionActive:false,camera:{x:12,y:34,zoom:1.5,rotation:15}};
const next={...base,index:1};
test('D8-B1 identical consecutive static poses are eligible',()=>{
  assert.equal(canReusePreviousFrame(base,next),true);
  assert.equal(canReusePreviousFrame(undefined,next),false);
});
test('D8-B1 any camera change invalidates reuse',()=>{
  for(const key of ['x','y','zoom','rotation'] as const)
    assert.equal(canReusePreviousFrame(base,{...next,camera:{...next.camera,[key]:next.camera[key]+0.000001}}),false,key);
});
test('D8-B1 transitions invalidate either side of a pair',()=>{
  assert.equal(canReusePreviousFrame({...base,transitionActive:true},next),false);
  assert.equal(canReusePreviousFrame(base,{...next,transitionActive:true}),false);
});
test('D8-B1 session, snapshot, geometry and timeline boundaries invalidate reuse',()=>{
  for(const patch of [{session:{}},{snapshot:{}},{sceneId:'other'},{panelId:'other'},{width:1280},{height:720},{index:0},{index:2}])
    assert.equal(canReusePreviousFrame(base,{...next,...patch}),false);
});
test('D8-B1 invalid metadata fails closed',()=>{
  for(const patch of [{index:NaN},{width:0},{height:1.5},{sceneId:''},{panelId:''},{camera:{...next.camera,x:NaN}},{camera:{...next.camera,rotation:Infinity}},{camera:{...next.camera,zoom:0}}])
    assert.equal(canReusePreviousFrame(base,{...next,...patch}),false);
});
