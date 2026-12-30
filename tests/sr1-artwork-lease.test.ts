import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {makeProject} from '../src/model.ts';
const url=new URL('../src/deterministic-artwork-renderer.ts',import.meta.url).href;
const state={releases:0,ready:async()=>{},paint:()=>{}};
const globals=globalThis as typeof globalThis & {__sr1ArtworkLease?:typeof state};
globals.__sr1ArtworkLease=state;
const hook=registerHooks({resolve(specifier,context,next){
 if(context.parentURL===url){
  const source=specifier==='./render.ts'?'export const retainImages=()=>({ready:globalThis.__sr1ArtworkLease.ready(),release:()=>globalThis.__sr1ArtworkLease.releases++});':specifier==='./playback-render.ts'?'export const paintPlayback=()=>globalThis.__sr1ArtworkLease.paint();':undefined;
  if(source)return {url:'data:text/javascript,'+encodeURIComponent(source),shortCircuit:true};
 }
 return next(specifier,context);
}});
const {renderIsolatedProjectFrame}=await import('../src/deterministic-artwork-renderer.ts');hook.deregister();
test('isolated artwork releases its lease on success, preparation failure, paint failure and cancellation',async()=>{
 const original=globalThis.document;
 globalThis.document={createElement:()=>({width:1,height:1,getContext:()=>({getImageData:()=>({data:new Uint8ClampedArray(4)})})})} as unknown as Document;
 const project=makeProject();
 try{
  await renderIsolatedProjectFrame(project,0);assert.equal(state.releases,1);
  state.ready=async()=>{throw new Error('decode failed');};
  await assert.rejects(renderIsolatedProjectFrame(project,0),/decode failed/);assert.equal(state.releases,2);
  state.ready=async()=>{};state.paint=()=>{throw new Error('paint failed');};
  await assert.rejects(renderIsolatedProjectFrame(project,0),/paint failed/);assert.equal(state.releases,3);
  const controller=new AbortController();state.ready=async()=>{controller.abort();};state.paint=()=>{};
  await assert.rejects(renderIsolatedProjectFrame(project,0,{signal:controller.signal}),{name:'AbortError'});assert.equal(state.releases,4);
 }finally{globalThis.document=original;delete globals.__sr1ArtworkLease;}
});
