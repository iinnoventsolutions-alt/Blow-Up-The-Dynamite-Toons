import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { makeProject } from '../src/model.ts';

const server=spawn(process.execPath,['desktop/preview.cjs'],{stdio:'ignore'});
let browser;
try{
 let ready=false;
 for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:4317')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
 assert(ready,'Production preview did not start');
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
 const page=await browser.newPage({viewport:{width:1500,height:1000},acceptDownloads:true});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 const wait=()=>page.waitForTimeout(200);
 const load=async p=>{await page.locator('input[type=file]').first().setInputFiles({name:'eraser.issb',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(p))});await wait();};
 const save=async()=>{const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Save project',exact:true}).click();return JSON.parse(await readFile(await (await pending).path(),'utf8'));};
 const choose=async name=>{await page.getByTitle(name,{exact:true}).click();await wait();};
 const screen=async(x,y)=>page.locator('.art-interaction').evaluate((s,[x,y])=>{const p=new DOMPoint(x,y).matrixTransform(s.getScreenCTM());return{x:p.x,y:p.y};},[x,y]);
 const click=async(x,y)=>{const p=await screen(x,y);await page.mouse.click(p.x,p.y);await wait();};
 const drag=async(x,y,z,w)=>{const a=await screen(x,y),b=await screen(z,w);await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:20});await page.mouse.up();await wait();};
 const pixel=async(x,y)=>{const v=await page.locator('.art-interaction').evaluate(s=>{const b=s.viewBox.baseVal;return{x:b.x,y:b.y,width:b.width,height:b.height};});return page.getByLabel('Drawing canvas',{exact:true}).evaluate((c,[x,y])=>c.getContext('2d').getImageData(Math.floor(c.width*x),Math.floor(c.height*y),1,1).data[0],[(x-v.x)/v.width,(y-v.y)/v.height]);};
 const line=(id,y)=>({id,tool:'pencil',color:'#000000',size:60,points:[[300,y,1],[900,y,1]]});
 const strokes=p=>p.scenes[0].panels[0].layers[0].strokes;
 await page.goto('http://127.0.0.1:4317');
 for(const legacy of [true,false]){
  const p=makeProject('Vector eraser');
  strokes(p).push(line('a',350),line('b',650));
  if(legacy)strokes(p).push({id:'legacy-cut',tool:'eraser',color:'#000000',size:100,points:[[600,250,1],[600,750,1]]});
  await load(p);
  if(!legacy){
   await choose('eraser (E)');await page.getByLabel('Stroke width',{exact:true}).fill('100');
   await drag(600,250,600,750);
   assert.equal((await save()).schemaVersion,6,'New vector erasure opts into schema 6');
  }else assert.equal((await save()).schemaVersion,4,'Opening a legacy project does not migrate it');
  assert((await pixel(600,350))>240&&(await pixel(600,650))>240,'Both strokes initially erased');
  await choose('Select (V)');
  await page.getByLabel('Selection mode',{exact:true}).selectOption('individual');
  await page.getByLabel('Selection scope',{exact:true}).selectOption('active');
  await click(400,350);assert.equal(await page.locator('.art-interaction rect[data-mode=move]').count(),1);
  await drag(400,350,600,250);
  assert((await pixel(800,250))>240,'Erased gap moves with selected artwork');
  assert((await pixel(700,250))<40,'Adjacent surviving artwork moves');
  assert((await pixel(600,650))>240,'Unselected cut remains');
  const after=await save();assert.equal(after.schemaVersion,6);assert.equal(strokes(after).filter(s=>s.tool==='eraser').length,1);
  const owner=strokes(after).find(s=>s.tool==='eraser').eraseTransforms;
  assert.equal(owner.length,1);assert.equal(owner[0].id,'a');
  await choose('Undo (⌘/Ctrl Z)');assert((await pixel(600,350))>240&&(await pixel(700,350))<40);
  await choose('Redo (⌘/Ctrl Shift Z)');assert((await pixel(800,250))>240&&(await pixel(700,250))<40);
  await load(after);assert((await pixel(800,250))>240&&(await pixel(700,250))<40,'Save/reopen retains moved gap');
 }
 assert.deepEqual(errors,[]);
 console.log('PASS browser UI drawing: legacy and new vector erasure, selective move, undo/redo, save/reopen');
}finally{await browser?.close();server.kill();}
