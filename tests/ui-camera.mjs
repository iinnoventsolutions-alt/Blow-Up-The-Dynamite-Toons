import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { cameraAt, makeProject, makePanel, uid } from '../src/model.ts';
const server=spawn(process.execPath,['desktop/preview.cjs'],{stdio:'ignore'}),url='http://127.0.0.1:4317';
for(let i=0;i<100;i++){try{if((await fetch(url)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
const page=await browser.newPage({viewport:{width:1500,height:1000},acceptDownloads:true});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
const wait=()=>page.waitForTimeout(100);
const save=async()=>{const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Save project',exact:true}).click();return JSON.parse(await readFile(await (await pending).path(),'utf8'));};
const number=async(label,value)=>{const input=page.getByLabel(label,{exact:true});await input.fill(String(value));await input.press('Enter');await wait();};
const pixels=async locator=>locator.evaluate(c=>{const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let sum=0;for(let i=0;i<d.length;i+=4)sum=(sum+d[i]*3+d[i+1]*5+d[i+2]*7+i)%1000000007;return sum;});
try{
 // C2.5-F0: picker should sample the visible pixel despite the 25% drawing margin.
 const pickerProject=makeProject('C2.5 picker offset diagnostic');
 pickerProject.scenes[0].panels[0].layers[0].strokes=[{id:uid(),tool:'shape',shape:'rectangle',color:'#17b94b',fill:'#17b94b',size:1,points:[[400,330,1],[560,490,1]]}];
 await page.goto(url);
 await page.locator('input[type=file]').first().setInputFiles({name:'c2-5-picker.issb',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(pickerProject))});
 await wait();
 await page.getByRole('button',{name:'Drawing',exact:true}).click();
 await page.getByLabel('Drawing canvas',{exact:true}).waitFor();
 await page.getByTitle('Color Picker (I)',{exact:true}).click();
 const pickerSurface=page.getByLabel('Drawing tools surface',{exact:true});
 const pickerBox=await pickerSurface.boundingBox();
 assert(pickerBox,'C2.5 Drawing interaction surface is visible');
 const pickerX=pickerBox.x+pickerBox.width*(480+480)/2880;
 const pickerY=pickerBox.y+pickerBox.height*(400+270)/1620;
 const visibleColor=await page.getByLabel('Drawing canvas',{exact:true}).evaluate((c,{x,y})=>{const rect=c.getBoundingClientRect(),px=Math.floor((x-rect.x)/rect.width*c.width),py=Math.floor((y-rect.y)/rect.height*c.height),d=c.getContext('2d').getImageData(px,py,1,1).data;return '#'+[...d.slice(0,3)].map(v=>v.toString(16).padStart(2,'0')).join('');},{x:pickerX,y:pickerY});
 assert.equal(visibleColor,'#17b94b','C2.5 fixture: the pointer is over solid green artwork');
 await page.mouse.click(pickerX,pickerY);
 const pickedColor=await page.getByLabel('Tool color',{exact:true}).inputValue();
 assert.equal(pickedColor,visibleColor,'C2.5 picker must match the visible artwork pixel at the cursor');
 // C2.4: Drawing playback must retain artwork outside the original canvas
 // when the active camera viewport brings that artwork into frame.
 const outside=makeProject('C2.4 off-canvas camera visibility'),outsidePanel=outside.scenes[0].panels[0];
 outside.schemaVersion=5; // Sequential camera storage requires schema v5 on import.
 outsidePanel.duration=180;
 outsidePanel.layers[0].strokes=[{id:uid(),tool:'shape',shape:'rectangle',color:'#e80000',fill:'#e80000',size:1,points:[[2020,460,1],[2180,620,1]]}];
 outside.scenes[0].sequentialCamera={version:1,baseline:{x:2100,y:540,zoom:2,rotation:0},panels:{}};
 await page.goto(url);
 await page.locator('input[type=file]').first().setInputFiles({name:'c2-4-offcanvas.issb',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(outside))});
 await wait();
 // Explicitly select Drawing; fail with a useful diagnostic if the project
 // import did not reach the editor instead of timing out on an absent control.
 await page.getByRole('button',{name:'Drawing',exact:true}).click();
 await page.getByLabel('Drawing canvas',{exact:true}).waitFor();
 await page.locator('.stage-playback[aria-label="Drawing playback controls"]').getByRole('button',{name:'Play',exact:true}).click();
 await page.locator('canvas[aria-label="Storyboard playback preview"]').waitFor();
 await page.waitForTimeout(450);
 const offscreenPixel=await page.locator('canvas[aria-label="Storyboard playback preview"]').evaluate(c=>{const ctx=c.getContext('2d'),p=ctx.getImageData(Math.floor(c.width/2),Math.floor(c.height/2),1,1).data;return [...p]});
 assert(offscreenPixel[0]>170&&offscreenPixel[1]<90&&offscreenPixel[2]<90,`C2.4 camera-visible off-canvas red artwork must survive playback rendering; actual center pixel: ${offscreenPixel}`);
 await page.getByRole('button',{name:'Pause',exact:true}).click();
 const p=makeProject('Camera milestone');const s=p.scenes[0];s.panels.push(makePanel('Panel 2'));s.panels.forEach(panel=>{panel.duration=60;panel.layers[0].strokes=[{id:uid(),tool:'brush',color:'#ff5020',size:32,points:[[250,230,1],[500,800,1],[970,300,1],[1600,850,1]]}];});
 await page.goto(url);await page.locator('input[type=file]').first().setInputFiles({name:'camera.issb',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(p))});await wait();
 const drawing=page.getByLabel('Drawing canvas',{exact:true}),raw=await pixels(drawing);
 assert.equal(await page.locator('.camera-default-outline').count(),1,'Default camera outline is visible before camera keys are created');
 await page.getByTitle('camera (C)',{exact:true}).click();await page.getByRole('button',{name:'Add keyframe at beginning of current panel'}).click();await page.getByLabel('Scene camera time').fill('119');await page.getByRole('button',{name:'Add keyframe at end of current panel'}).click();await wait();
 assert.equal(await page.locator('.camera-key-list button').count(),2);
 const overlay=page.locator('.stage-paper .camera-overlay');
 // The scene-time slider seeks to frame 119, selecting Panel 2 (frames 60–119).
 assert.equal(await page.getByLabel('Scene camera time').inputValue(),'119','Camera test is on the second panel at the stationary checkpoint');
 assert.equal(await overlay.locator('.camera-intermediate').count(),0,'No intermediate outlines before an intermediate key exists');
 assert.equal(await overlay.locator('circle[data-frame="119"][data-mode="pan"]').count(),1,'Stationary camera retains editable OUT-frame handle');
 assert.equal(await overlay.locator('circle[data-frame="60"][data-mode="pan"]').count(),1,'Stationary camera retains the active second panel IN handle at frame 60');
 assert.equal(await overlay.locator('circle[data-frame="0"][data-mode="pan"]').count(),0,'Second panel overlay must not expose the first panel IN handle');
 assert.equal(await overlay.locator('circle[data-frame="119"][data-mode="rotate"]').count(),1,'Stationary OUT exposes cyan rotation handle');
 assert.equal(await overlay.locator('circle[data-frame="60"][data-mode="rotate"]').count(),1,'Stationary IN exposes cyan rotation handle');

 assert.equal(await overlay.locator('text').filter({hasText:/^IN$/}).count(),1,'Stationary camera displays exactly one IN endpoint label');
 assert.equal(await overlay.locator('text').filter({hasText:/^● IN$/}).count(),1,'Stationary camera displays exactly one IN selector');
 assert.equal(await overlay.locator('text').filter({hasText:/^OUT$/}).count(),1,'Stationary camera displays exactly one OUT endpoint label');
 assert.equal(await overlay.locator('text').filter({hasText:/^● OUT$/}).count(),1,'Stationary camera displays exactly one OUT selector');
 // RFU2: coincident camera frames must route pointer input only to the chosen endpoint.
 const inGroup=overlay.locator('[data-camera-endpoint="in"]');
 const outGroup=overlay.locator('[data-camera-endpoint="out"]');
 assert.equal(await outGroup.getAttribute('pointer-events'),'none','Overlapping OUT handle cannot intercept selected IN drag');
 await overlay.getByRole('button',{name:'Select camera OUT endpoint'}).click();await wait();
 assert.equal(await inGroup.getAttribute('pointer-events'),'none','Selecting OUT disables overlapping IN hit-testing');
 assert.notEqual(await outGroup.getAttribute('pointer-events'),'none','Selected OUT handle receives pointer input');
 await overlay.getByRole('button',{name:'Select camera IN endpoint'}).click();await wait();
 assert.equal(await outGroup.getAttribute('pointer-events'),'none','Selecting IN restores IN-only hit-testing');
 const cameraMask=page.getByRole('checkbox',{name:'Mask outside camera'});
 assert.equal(await cameraMask.isChecked(),false,'Camera masking is off by default');
 await cameraMask.check();assert.equal(await page.locator('.camera-outside-mask').count(),1,'Camera mask is visible when enabled');
 await cameraMask.uncheck();assert.equal(await page.locator('.camera-outside-mask').count(),0,'Camera mask can be disabled without changing artwork');
 // RDR-03.4A: explicit keyframe navigation exits endpoint editing so inspector edits do not create a key on the previous panel.
 await page.locator('.camera-key-list button').last().click();await wait();
 assert((await page.getByLabel('Active camera editing frame').innerText()).includes('playhead'),'Keyframe navigation clears the endpoint editing target');
 await number('Camera zoom',2);await number('Camera X',1250);await number('Camera rotation',12);
 await page.getByLabel('Camera interpolation',{exact:true}).selectOption('ease');let output=await save();assert.equal(output.scenes[0].camera[1].zoom,2);assert.equal(output.scenes[0].camera[1].rotation,12);
 await page.locator('.camera-key-list button').first().click();await wait();
 assert.equal(await overlay.locator('circle[data-frame="0"][data-mode="pan"]').count(),1,'First panel moving camera shows IN handle');
 assert.equal(await overlay.locator('circle[data-frame="59"][data-mode="pan"]').count(),1,'First panel moving camera shows OUT handle');
 assert.equal(await overlay.locator('text').filter({hasText:'IN'}).count(),2,'Moving camera displays IN label and selector');
 assert.equal(await overlay.locator('text').filter({hasText:'OUT'}).count(),2,'Moving camera displays OUT label and selector');
 await page.getByLabel('Scene camera time').fill('30');
 await page.getByRole('button',{name:'Add keyframe at current frame'}).click();await wait();
 assert.equal(await overlay.locator('.camera-intermediate').count(),1,'Intermediate camera outline appears within first panel');
 assert.equal(await overlay.locator('.camera-intermediate rect[data-mode="zoom"]').count(),4,'Intermediate camera offers four resize handles');
 assert.equal(await overlay.locator('.camera-intermediate circle[data-mode="pan"]').count(),1,'Intermediate camera offers a pan handle');
 const midCenter=overlay.locator('.camera-intermediate circle[data-frame="30"][data-mode="pan"]');
 const midBefore=(await save()).scenes[0].camera.find(k=>k.frame===30);assert(midBefore,'Intermediate key saved');
 const midBox=await midCenter.boundingBox();assert(midBox,'Intermediate pan handle visible');
 await page.mouse.move(midBox.x+midBox.width/2,midBox.y+midBox.height/2);await page.mouse.down();
 await page.mouse.move(midBox.x+midBox.width/2+35,midBox.y+midBox.height/2+12,{steps:8});await page.mouse.up();await wait();
 const midPanned=(await save()).scenes[0].camera.find(k=>k.frame===30);
 assert(midPanned.x>midBefore.x,'Dragging intermediate center changes its saved X position');
 await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();await wait();
 assert.equal((await save()).scenes[0].camera.find(k=>k.frame===30).x,midBefore.x,'Undo restores intermediate pan');
 await page.getByTitle('Redo (⌘/Ctrl Shift Z)',{exact:true}).click();await wait();
 assert.equal((await save()).scenes[0].camera.find(k=>k.frame===30).x,midPanned.x,'Redo restores intermediate pan');
 const midCorner=overlay.locator('.camera-intermediate rect[data-frame="30"]').first();
 const midCornerBox=await midCorner.boundingBox();assert(midCornerBox,'Intermediate resize handle visible');
 await page.mouse.move(midCornerBox.x+midCornerBox.width/2,midCornerBox.y+midCornerBox.height/2);await page.mouse.down();
 await page.mouse.move(midCornerBox.x+midCornerBox.width/2+28,midCornerBox.y+midCornerBox.height/2+18,{steps:8});await page.mouse.up();await wait();
 const midResized=(await save()).scenes[0].camera.find(k=>k.frame===30);
 assert(midResized.zoom>midPanned.zoom,'Dragging intermediate corner inward increases zoom');
 await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();await wait();
 assert.equal((await save()).scenes[0].camera.find(k=>k.frame===30).zoom,midPanned.zoom,'Undo restores intermediate zoom');
 await page.getByRole('button',{name:'Delete key',exact:true}).click();await wait();
 assert.equal(await overlay.locator('.camera-intermediate').count(),0,'Deleting intermediate key removes its overlay');
 await page.locator('.camera-key-list button').first().click();assert.equal(await pixels(drawing),raw,'Camera editing leaves drawing pixels unchanged');
 const center=page.locator('.stage-paper .camera-overlay circle[data-frame="0"][data-mode="pan"]');const box=await center.boundingBox();assert(box);await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+30,box.y+box.height/2+10,{steps:8});await page.mouse.up();await wait();output=await save();assert(output.scenes[0].camera[0].x>960,'Dragging the green camera center pans the IN key');
 await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();await wait();assert.equal(await page.getByLabel('Camera X',{exact:true}).inputValue(),'960');await page.getByTitle('Redo (⌘/Ctrl Shift Z)',{exact:true}).click();await wait();
 // RDR-03: dragging a camera endpoint must not seek away from the selected panel.
 // The former cameraDrag handler sought to the endpoint frame and could select a
 // different panel, remounting the overlay and causing the observed snapback.
 const selectedBeforeDrag=await page.locator('.timeline-clip.selected').count();
 const frameBeforeDrag=await page.getByLabel('Scene camera time').inputValue();
 const rdrHandle=page.locator('.stage-paper .camera-overlay circle[data-frame="0"][data-mode="pan"]');
 const rdrBox=await rdrHandle.boundingBox();assert(rdrBox);
 await page.mouse.move(rdrBox.x+rdrBox.width/2,rdrBox.y+rdrBox.height/2);
 await page.mouse.down();await page.mouse.move(rdrBox.x+rdrBox.width/2+12,rdrBox.y+rdrBox.height/2+7,{steps:5});await page.mouse.up();await wait();
 assert.equal(await page.getByLabel('Scene camera time').inputValue(),frameBeforeDrag,'RDR-03 dragging endpoint preserves playhead');
 assert.equal(await page.locator('.timeline-clip.selected').count(),selectedBeforeDrag,'RDR-03 drag does not disrupt panel selection');
 // RDR-03.3: selected endpoint owns overlapping pointer targets.
 await page.getByLabel('Select camera OUT endpoint').dispatchEvent('pointerdown',{bubbles:true});
 await wait();
 const rdrOutGroup=page.locator('.stage-paper .camera-overlay [data-camera-endpoint="out"]');
 const rdrInGroup=page.locator('.stage-paper .camera-overlay [data-camera-endpoint="in"]');
 assert.equal(await rdrOutGroup.getAttribute('pointer-events'),null,'RDR-03.3 selected OUT remains interactive');
 assert.equal(await rdrInGroup.getAttribute('pointer-events'),'none','RDR-03.3 unselected IN cannot intercept OUT drag');
 await page.getByLabel('Select camera IN endpoint').dispatchEvent('pointerdown',{bubbles:true});
 await wait();
 assert.equal(await rdrOutGroup.getAttribute('pointer-events'),'none','RDR-03.3 unselected OUT cannot intercept IN drag');
 assert.equal(await rdrInGroup.getAttribute('pointer-events'),null,'RDR-03.3 selected IN remains interactive');
 // RFU3: repeated release cycles must commit the latest pose and survive panel switching and reopening.
 const dragCenter=async(dx,dy)=>{const h=await center.boundingBox();assert(h,'Camera IN handle remains visible');await page.mouse.move(h.x+h.width/2,h.y+h.height/2);await page.mouse.down();await page.mouse.move(h.x+h.width/2+dx,h.y+h.height/2+dy,{steps:10});await page.mouse.up();await wait();};
 const initialDragX=(await save()).scenes[0].camera.find(k=>k.frame===0).x;
 await dragCenter(22,8);const firstRelease=(await save()).scenes[0].camera.find(k=>k.frame===0).x;assert(firstRelease>initialDragX,'RFU3 first release persists the latest IN position');
 // RDR-03 diagnostic: compare the rendered camera handle with the persisted key immediately
 // after pointer release, after a browser paint, and after switching panels. A saved key
 // alone cannot detect a visual snapback while React reconciles the temporary drag pose.
 const assertCameraVisual=async(label)=>{
  const saved=(await save()).scenes[0].camera.find(k=>k.frame===0);
  const displayed=Number(await center.getAttribute('cx'));
  assert(Math.abs(displayed-saved.x)<0.001,`RDR-03 ${label}: visible IN center ${displayed} differs from saved key ${saved.x}`);
 };
 await assertCameraVisual('first release');
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 await assertCameraVisual('after two animation frames');
 await dragCenter(19,7);const secondRelease=(await save()).scenes[0].camera.find(k=>k.frame===0).x;assert(secondRelease>firstRelease,'RFU3 second release persists without snap-back');
 await assertCameraVisual('second release');
 await page.getByLabel('Select Scene 1, Panel 2',{exact:true}).click();await wait();
 await page.getByLabel('Select Scene 1, Panel 1',{exact:true}).click();await wait();
 assert.equal((await save()).scenes[0].camera.find(k=>k.frame===0).x,secondRelease,'RFU3 panel switch retains committed pose');
 const reopened=await save();await page.locator('input[type=file]').first().setInputFiles({name:'rfu3-reopen.issb',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(reopened))});await wait();
 assert.equal((await save()).scenes[0].camera.find(k=>k.frame===0).x,secondRelease,'RFU3 save/reopen retains committed pose');
 // RDR-03.4D: alternating endpoint selection preserves playhead and key count.
 const stableFrame=await page.getByLabel('Scene camera time').inputValue();
 const keysBeforeSwitch=(await save()).scenes[0].camera.map(k=>k.frame);
 for(const endpoint of ['OUT','IN','OUT','IN']){
  await page.getByLabel(`Select camera ${endpoint} endpoint`).dispatchEvent('pointerdown',{bubbles:true});
  await wait();
  assert.equal(await page.getByLabel('Scene camera time').inputValue(),stableFrame,'Endpoint switching preserves playhead');
 }
 assert.deepEqual((await save()).scenes[0].camera.map(k=>k.frame),keysBeforeSwitch,'Endpoint switching does not create keys');
 // A rapid drag/release must persist its last position and remain undoable.
 const fastBefore=(await save()).scenes[0].camera.find(k=>k.frame===0).x;
 const fastHandle=await center.boundingBox();assert(fastHandle);
 const fx=fastHandle.x+fastHandle.width/2,fy=fastHandle.y+fastHandle.height/2;
 await page.mouse.move(fx,fy);await page.mouse.down();
 await page.mouse.move(fx+55,fy+24,{steps:2});await page.mouse.up();await wait();
 const fastAfter=(await save()).scenes[0].camera.find(k=>k.frame===0).x;
 assert(fastAfter>fastBefore,'Rapid pointer release persists camera pan');
 await assertCameraVisual('rapid release');
 await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();await wait();
 assert.equal((await save()).scenes[0].camera.find(k=>k.frame===0).x,fastBefore,'Undo restores rapid camera drag');
 // RDR-03.5 diagnostic: capture actual pointer event order and visible handle position.
 await page.evaluate(() => {
  window.__rdrCameraEvents=[];
  const el=document.querySelector('.stage-paper .camera-overlay');
  for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture']){
   el.addEventListener(type,e=>{
    const dot=el.querySelector('circle[data-frame="0"][data-mode="pan"]');
    window.__rdrCameraEvents.push({type,pointerId:e.pointerId,clientX:e.clientX,clientY:e.clientY,cx:dot?Number(dot.getAttribute('cx')):null,cy:dot?Number(dot.getAttribute('cy')):null});
   },{capture:true});
  }
 });
 // RDR-03.5: a release followed immediately by lostpointercapture must retain the last live pose.
 // Simulate the event ordering observed during rapid mouse releases, before a parent render.
 const raceBefore=(await save()).scenes[0].camera.find(k=>k.frame===0).x;
 const raceBox=await center.boundingBox();assert(raceBox);
 const raceX=raceBox.x+raceBox.width/2,raceY=raceBox.y+raceBox.height/2;
 await page.mouse.move(raceX,raceY);await page.mouse.down();
 await page.mouse.move(raceX+68,raceY+31,{steps:1});await page.mouse.up();
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const raceAfter=(await save()).scenes[0].camera.find(k=>k.frame===0).x;
 assert(raceAfter>raceBefore,'Rapid single-step release commits camera pose');
 const eventTrace=await page.evaluate(()=>window.__rdrCameraEvents);
 const downIndex=eventTrace.findIndex(e=>e.type==='pointerdown');
 const upIndex=eventTrace.findIndex((e,i)=>i>downIndex&&e.type==='pointerup');
 assert(downIndex>=0&&upIndex>downIndex,'Rapid drag emits pointerdown and pointerup');
 const releasedId=eventTrace[downIndex].pointerId;
 const lossIndex=eventTrace.findIndex((e,i)=>i>upIndex&&e.type==='lostpointercapture'&&e.pointerId===releasedId);
 assert(lossIndex>upIndex,'Pointer capture is lost after successful pointerup');
 const cancelled=eventTrace.slice(downIndex,upIndex+1).some(e=>e.type==='pointercancel'&&e.pointerId===releasedId);
 assert(!cancelled,'Successful rapid drag is not pointercancelled');
 // A late capture-loss notification must not reset the already committed camera pose.
 const releasePose=await page.evaluate(()=>{
  const dot=document.querySelector('.camera-overlay g[data-camera-endpoint="in"] circle[data-mode="pan"]');
  return dot?{x:Number(dot.getAttribute('cx')),y:Number(dot.getAttribute('cy'))}:null;
 });
 assert(releasePose&&Number.isFinite(releasePose.x),'Camera IN center is visible after capture loss');
 await page.evaluate(()=>{
  const svg=document.querySelector('.stage-paper .camera-overlay');
  svg.dispatchEvent(new PointerEvent('lostpointercapture',{bubbles:true,pointerId:77777}));
 });
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const retainedPose=await page.evaluate(()=>{
  const dot=document.querySelector('.camera-overlay g[data-camera-endpoint="in"] circle[data-mode="pan"]');
  return dot?{x:Number(dot.getAttribute('cx')),y:Number(dot.getAttribute('cy'))}:null;
 });
 assert.deepEqual(retainedPose,releasePose,'Late unrelated capture loss cannot reset a committed camera pose');
 await assertCameraVisual('single-step release after pointer capture loss');
 await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();await wait();
 assert.equal((await save()).scenes[0].camera.find(k=>k.frame===0).x,raceBefore,'Undo restores single-step release');
 // RDR-03.4D: pointer capture permits releasing outside the SVG while preserving the final pan.
 const offBefore=(await save()).scenes[0].camera.find(k=>k.frame===0).x;
 const offHandle=await center.boundingBox();assert(offHandle);
 const offX=offHandle.x+offHandle.width/2,offY=offHandle.y+offHandle.height/2;
 const stageBounds=await overlay.boundingBox();assert(stageBounds);
 await page.mouse.move(offX,offY);await page.mouse.down();
 const offTargetX=stageBounds.x+stageBounds.width+35;
 await page.mouse.move(offTargetX,offY,{steps:6});await page.mouse.up();await wait();
 const offAfter=(await save()).scenes[0].camera.find(k=>k.frame===0).x;
 assert(offAfter>offBefore,'Off-canvas pointer release commits camera position');
 assert(Number.isFinite(offAfter)&&offAfter<=16384&&offAfter>=-8192,'Off-canvas pan stays within camera bounds');
 await assertCameraVisual('off-canvas release');
 await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();await wait();
 assert.equal((await save()).scenes[0].camera.find(k=>k.frame===0).x,offBefore,'Undo restores off-canvas pan');
 // RDR-03.4D: zooming the drawing workspace must not change camera-space drag scaling.
 await page.getByTitle('Zoom in',{exact:true}).click();await wait();
 assert((await page.locator('.view-controls').innerText()).includes('125%'),'Drawing workspace zoom increased');
 const zoomedBefore=(await save()).scenes[0].camera.find(k=>k.frame===0).x;
 const zoomedHandle=await center.boundingBox();assert(zoomedHandle);
 const zoomedStartX=zoomedHandle.x+zoomedHandle.width/2,zoomedStartY=zoomedHandle.y+zoomedHandle.height/2;
 await page.mouse.move(zoomedStartX,zoomedStartY);await page.mouse.down();
 await page.mouse.move(zoomedStartX+25,zoomedStartY+8,{steps:5});await page.mouse.up();await wait();
 const zoomedAfter=(await save()).scenes[0].camera.find(k=>k.frame===0).x;
 assert(zoomedAfter>zoomedBefore,'Camera pan works in zoomed drawing workspace');
 await assertCameraVisual('zoomed workspace release');
 await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();await wait();
 assert.equal((await save()).scenes[0].camera.find(k=>k.frame===0).x,zoomedBefore,'Zoomed drag is undoable');
 await page.getByTitle('Zoom out',{exact:true}).click();await wait();
 const corner=page.locator('.stage-paper .camera-overlay rect[data-frame="0"]').first(),cornerBox=await corner.boundingBox();assert(cornerBox);
 const zoomBefore=Number(await page.getByLabel('Camera zoom',{exact:true}).inputValue());await page.mouse.move(cornerBox.x+cornerBox.width/2,cornerBox.y+cornerBox.height/2);await page.mouse.down();await page.mouse.move(cornerBox.x+cornerBox.width/2+35,cornerBox.y+cornerBox.height/2+20,{steps:8});await page.mouse.up();await wait();assert(Number(await page.getByLabel('Camera zoom',{exact:true}).inputValue())>zoomBefore,'Dragging a corner inward increases camera zoom');await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();await wait();
 const beforeCancel=await save(),cancelBox=await center.boundingBox();await page.mouse.move(cancelBox.x+cancelBox.width/2,cancelBox.y+cancelBox.height/2);await page.mouse.down();await page.mouse.move(cancelBox.x+cancelBox.width/2+20,cancelBox.y+cancelBox.height/2+10,{steps:5});await page.keyboard.press('Escape');await page.mouse.up();await wait();assert.deepEqual((await save()).scenes[0].camera,beforeCancel.scenes[0].camera,'Escape cancels a camera drag');
 await number('Key frame (scene)',10);assert.equal(await page.getByLabel('Key frame (scene)',{exact:true}).inputValue(),'10');await number('Key frame (scene)',119);assert((await page.getByRole('status').innerText()).includes('already occupies'));assert.equal(await page.getByLabel('Key frame (scene)',{exact:true}).inputValue(),'10');
 await number('Key frame (scene)',0);await page.getByRole('button',{name:'Panel',exact:true}).click();await wait();assert.equal(await page.locator('.panel-overview .camera-overlay').count(),2,'Panel thumbnails show camera movement');await page.screenshot({path:'test-results/camera-panel.png'});
 await page.getByRole('button',{name:'Timeline',exact:true}).click();await wait();assert.equal(await page.locator('.timeline-camera-lane button').count(),2);assert.equal(await page.locator('.filmstrip').count(),0);
 await page.getByTitle('Go to start',{exact:true}).click();await wait();const cameraCanvas=page.locator('.timeline-preview canvas'),inPixels=await pixels(cameraCanvas);
 await page.locator('.timeline-camera-lane button').last().click();await wait();assert.notEqual(await pixels(cameraCanvas),inPixels,'Camera pan, zoom and rotation change the rendered view');assert.equal(await page.locator('.timeline-clip.selected').getAttribute('data-panel-id'),s.panels[1].id);
 await page.getByTitle('Go to start',{exact:true}).click();await page.getByRole('button',{name:'Play',exact:true}).click();
  // AudioContext resume and schedule preparation are asynchronous on macOS/headless Chromium.
  // Poll for actual frame advancement instead of assuming startup completes within 300 ms.
  await page.waitForFunction(() => Number(document.querySelector('[role="slider"][aria-label="Timeline playhead"]')?.getAttribute('aria-valuenow')) > 0, {timeout:5000}).catch(async () => {
    const frame=await page.getByRole('slider',{name:'Timeline playhead'}).getAttribute('aria-valuenow');
    const status=await page.getByRole('status').allInnerTexts();
    throw new Error(`Timeline playback did not advance within 5 seconds (frame=${frame}, status=${status.join(' | ')})`);
  });
  await page.getByRole('button',{name:'Pause',exact:true}).click();await page.screenshot({path:'test-results/camera-timeline.png'});
 await page.getByRole('button',{name:'Pitch',exact:true}).click();await wait();const pitchIn=await pixels(page.locator('.pitch-screen canvas'));await page.locator('.camera-key-list button').last().click();await wait();assert.notEqual(await pixels(page.locator('.pitch-screen canvas')),pitchIn,'Pitch uses the same scene camera');
 await page.getByRole('button',{name:'Drawing',exact:true}).click();await page.locator('.camera-key-list button').first().click();await page.getByRole('tab',{name:'Panel'}).click();await number('Duration in seconds',5);await page.getByRole('tab',{name:'Camera'}).click();output=await save();assert.deepEqual(output.scenes[0].camera.map(k=>k.frame),[0,179]);
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Export overlay PNG',exact:true}).click();const exported=await pending;assert(exported.suggestedFilename().endsWith('-overlay.png'));assert((await readFile(await exported.path())).length>1000);
 output=await save();await page.locator('input[type=file]').first().setInputFiles({name:'roundtrip.issb',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(output))});await wait();assert.deepEqual((await save()).scenes[0].camera,output.scenes[0].camera);await page.screenshot({path:'test-results/camera-drawing.png'});
 await page.getByRole('button',{name:'Delete key',exact:true}).click();await wait();assert.equal(await page.locator('.camera-key-list button').count(),1);await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();await wait();assert.equal(await page.locator('.camera-key-list button').count(),2);
 // RFU4: transfer source OUT to destination START without disturbing destination OUT.
 await page.getByLabel('Scene camera time').fill('0');await wait();
 const rfu4Before=await save();
 const rfu4SourceEnd=rfu4Before.scenes[0].panels[0].duration-1;
 const rfu4DestStart=rfu4SourceEnd+1;
 const rfu4DestEnd=rfu4DestStart+rfu4Before.scenes[0].panels[1].duration-1;
 const rfu4SourcePose=cameraAt(rfu4Before.scenes[0],rfu4SourceEnd,rfu4Before);
 const rfu4DestOutBefore=cameraAt(rfu4Before.scenes[0],rfu4DestEnd,rfu4Before);
 await page.getByRole('button',{name:'Copy camera OUT from selected panel'}).click();
 const rfu4Paste=page.getByRole('button',{name:'Paste copied camera OUT as selected panel START'});
 assert(await rfu4Paste.isEnabled(),'RFU4 copy OUT enables paste as START');
 await page.getByLabel('Scene camera time').fill(String(rfu4DestEnd));await wait();
 await rfu4Paste.click();await wait();
 const rfu4After=await save();
 for(const key of ['x','y','zoom','rotation']) {
  assert(Math.abs(cameraAt(rfu4After.scenes[0],rfu4DestStart,rfu4After)[key]-rfu4SourcePose[key])<1e-8,'RFU4 destination START matches source OUT '+key);
  assert(Math.abs(cameraAt(rfu4After.scenes[0],rfu4DestEnd,rfu4After)[key]-rfu4DestOutBefore[key])<1e-8,'RFU4 destination OUT unchanged '+key);
 }
 await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();await wait();
 assert.deepEqual((await save()).scenes[0].camera,rfu4Before.scenes[0].camera,'RFU4 undo restores original camera keys');
 // A3: exercise the toolbar against two differently sized panels after the round trip.
 await page.locator('.camera-key-list button').first().click();await wait();
 const cameraBeforeCopy=await save();
 const sourceEnd=cameraBeforeCopy.scenes[0].panels[0].duration-1;
 const destinationStart=sourceEnd+1;
 const destinationEnd=destinationStart+cameraBeforeCopy.scenes[0].panels[1].duration-1;
 const sourceFrames=[0,Math.floor(sourceEnd/2),sourceEnd];
 const sourcePoses=project=>sourceFrames.map(frame=>{const {x,y,zoom,rotation}=cameraAt(project.scenes[0],frame,project);return {x,y,zoom,rotation};});
 const assertSamePoses=(actual,expected,message)=>{assert.equal(actual.length,expected.length,message);for(let i=0;i<actual.length;i++)for(const field of ['x','y','zoom','rotation'])assert(Math.abs(actual[i][field]-expected[i][field])<1e-8,`${message}: frame ${sourceFrames[i]} ${field}`);};
 const beforeSourcePoses=sourcePoses(cameraBeforeCopy);
 await page.getByRole('button',{name:'Copy camera from selected panel'}).click();
 const pasteButton=page.getByRole('button',{name:'Paste and fit camera on selected panel'});
 assert.equal(await pasteButton.isEnabled(),true,'Copy enables Paste & Fit');
 await page.getByLabel('Scene camera time').fill('179');await wait();
 assert(destinationStart>sourceEnd,'Destination begins after source panel');
 await pasteButton.click();await wait();
 const cameraAfterPaste=await save();
 assertSamePoses(sourcePoses(cameraAfterPaste),beforeSourcePoses,'Paste preserves source panel camera motion');
 assert(cameraAfterPaste.scenes[0].camera.some(k=>k.frame===destinationEnd),'Paste creates destination OUT key');
 await page.getByRole('button',{name:'Reset camera for selected panel'}).click();await wait();
 const cameraAfterReset=await save();
 assertSamePoses(sourcePoses(cameraAfterReset),beforeSourcePoses,'Reset preserves source panel camera motion');
 const inheritedResetPose=cameraAt(cameraBeforeCopy.scenes[0],sourceEnd,cameraBeforeCopy);
 for(const frame of [destinationStart,destinationEnd]){
  const resetPose=cameraAt(cameraAfterReset.scenes[0],frame,cameraAfterReset);
  for(const field of ['x','y','zoom','rotation']){
   assert(Math.abs(resetPose[field]-inheritedResetPose[field])<1e-8,'Reset restores inherited OUT pose: '+field);
  }
 }
 await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();await wait();
 assert.deepEqual((await save()).scenes[0].camera,cameraAfterPaste.scenes[0].camera,'Undo restores pasted camera');
 await page.getByTitle('Redo (⌘/Ctrl Shift Z)',{exact:true}).click();await wait();
 assert.deepEqual((await save()).scenes[0].camera,cameraAfterReset.scenes[0].camera,'Redo restores reset camera');
 await page.getByRole('button',{name:'Clear scene camera',exact:true}).click();await page.getByRole('button',{name:'Discard / Delete',exact:true}).click();await wait();assert.equal(await page.locator('.camera-key-list button').count(),0);assert.deepEqual(errors,[]);
 console.log('PASS camera: setup, numeric pan/zoom/rotation, drag pan, key retime/collision, undo/redo, thumbnail overlays, Timeline/Pitch rendering and playback, duration retiming, PNG export, save/reopen and deletion.');
}catch(e){await mkdir('test-results',{recursive:true});await page.screenshot({path:'test-results/camera-failure.png'});console.error(errors);throw e;}finally{await browser.close();server.kill();}
