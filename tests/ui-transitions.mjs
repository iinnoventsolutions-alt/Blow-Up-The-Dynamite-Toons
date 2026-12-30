import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import {mkdir,readFile} from 'node:fs/promises';
import {makeProject,makePanel,makeScene,uid} from '../src/model.ts';
const server=spawn(process.execPath,['desktop/preview.cjs'],{stdio:'ignore'});for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:4317')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});const page=await browser.newPage({viewport:{width:1500,height:1000},acceptDownloads:true});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());const wait=()=>page.waitForTimeout(180);
const load=async p=>{await page.locator('input[type=file]').first().setInputFiles({name:'text-playback.issb',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(p))});await wait();};
const save=async()=>{const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Save project',exact:true}).click();const output=JSON.parse(await readFile(await (await pending).path(),'utf8'));await page.getByRole('button',{name:'Save project',exact:true}).waitFor({state:'visible'});return output;};

try{
 await page.goto('http://127.0.0.1:4317');
 const p=makeProject('Transitions');p.scenes[0].panels.push(makePanel('Panel 2'));p.scenes.push(makeScene('Scene 2'));const panels=p.scenes.flatMap(s=>s.panels);panels.forEach((panel,i)=>{panel.layers[0].strokes=[{id:uid(),tool:'shape',shape:'rectangle',fill:['#ff0000','#0000ff','#00ff00'][i],color:'#000000',size:1,points:[[0,0,1],[1920,1080,1]]}];});
 await load(p);await page.getByTitle('Add transition after selected panel',{exact:true}).click();await wait();assert(await page.getByLabel('Transition type',{exact:true}).isVisible());let saved=await save();assert.equal(saved.transitions.length,1);assert.equal(saved.schemaVersion,4);assert.equal(saved.scenes[0].panels[0].duration,120);assert.equal(await page.locator('.transition-marker').count(),1);
 await page.getByLabel('Transition type',{exact:true}).selectOption('edge-wipe');await page.getByLabel('Transition direction',{exact:true}).selectOption('right');assert.equal((await save()).transitions[0].type,'edge-wipe');
 await page.getByRole('button',{name:'Panel properties',exact:true}).click();await page.getByRole('button',{name:'Select Edge Wipe transition',exact:true}).click();assert(await page.getByLabel('Transition type',{exact:true}).isVisible());
 await page.getByTitle('Delete selected transition',{exact:true}).click();assert.equal((await save()).transitions.length,0);await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();assert.equal((await save()).transitions.length,1);
 await page.locator('.filmstrip .panel-image-button').nth(1).click();await page.getByTitle('Add transition after selected panel',{exact:true}).click();saved=await save();assert.equal(saved.transitions.length,2);assert.equal(saved.transitions[1].toId,p.scenes[1].panels[0].id);await page.getByRole('button',{name:'Panel',exact:true}).click();assert.equal(await page.locator('.transition-marker').count(),2);await page.getByRole('button',{name:'Select Dissolve transition',exact:true}).click();assert(await page.getByLabel('Transition type',{exact:true}).isVisible());await page.screenshot({path:'test-results/transitions-panel.png'});
 await page.getByRole('button',{name:'Timeline',exact:true}).click();assert.equal(await page.locator('.timeline-clip>.transition-marker').count(),2);
 const sample=async(x,y)=>page.getByLabel('Storyboard playback preview',{exact:true}).evaluate((c,p)=>[...c.getContext('2d').getImageData(p[0],p[1],1,1).data],[x,y]);
 for(const type of ['dissolve','edge-wipe','clock-wipe','slide']){await page.locator('.timeline-clip>.transition-marker').first().click();await page.getByLabel('Transition type',{exact:true}).selectOption(type);await page.getByRole('button',{name:'Preview transition',exact:true}).click();const slider=page.getByRole('slider',{name:'Timeline playhead',exact:true});await slider.focus();await slider.press('ArrowRight',{delay:5});for(let i=0;i<11;i++)await slider.press('ArrowRight');await wait();const left=await sample(300,500),right=await sample(1600,500);if(type==='dissolve'){assert(left[0]>70&&left[2]>70);}else if(type==='clock-wipe'){const top=await sample(960,100),bottom=await sample(960,900);assert(top[0]!==bottom[0]);}else {assert(left[2]>200&&right[0]>200,type+' reveals from left');}await page.screenshot({path:'test-results/transition-'+type+'.png'});}
 // Drawing and Pitch share the same transition renderer.
 await page.getByRole('button',{name:'Drawing',exact:true}).click();await page.getByRole('button',{name:'Preview transition',exact:true}).click();assert(await page.getByLabel('Storyboard playback preview',{exact:true}).isVisible());assert.equal(await page.locator('.onion-skin-surface').count(),0);await page.getByRole('button',{name:'Pitch',exact:true}).click();assert(await page.getByLabel('Storyboard playback preview',{exact:true}).isVisible());
 saved=await save();await load(saved);assert.equal((await save()).transitions.length,2);await page.locator('.filmstrip .panel-image-button').nth(2).click();assert.equal(await page.getByTitle('Add transition after selected panel',{exact:true}).isEnabled(),false);
 await page.getByRole('button',{name:'Drawing',exact:true}).click();

 const firstPanelId=p.scenes[0].panels[0].id;
 const firstPanel=page.locator('.filmstrip article[data-panel-id="'+firstPanelId+'"]');

 await firstPanel.locator('.panel-image-button').click();
 await page.locator('.filmstrip article.selected[data-panel-id="'+firstPanelId+'"]').waitFor();

 const beforeDuplicate=await save();

 await page.getByTitle('Duplicate selected panel',{exact:true}).click();

 const duplicated=await save();

 assert.equal(duplicated.scenes[0].panels.length,3);
 const copy=duplicated.scenes[0].panels[1];
 assert.notEqual(copy.id,firstPanelId);

 const expectedTransitions=beforeDuplicate.transitions.map(t=>
  t.fromId===firstPanelId?{...t,fromId:copy.id}:t
 );

 assert.deepEqual(duplicated.transitions,expectedTransitions,
  'Outgoing transition transfers without cloning or losing transitions');

 await page.getByTitle('Undo (⌘/Ctrl Z)',{exact:true}).click();

 const restored=await save();
 assert.deepEqual(restored,beforeDuplicate,
  'Undo restores original panels and transitions');

 console.log('PASS A.1: transition boundary transfer and undo');
 await page.locator('.transition-marker').first().click();const duration=page.getByLabel('Duration in seconds',{exact:true});await duration.fill('99');await duration.press('Enter');assert((await page.getByRole('status').innerText()).includes('fit within'));assert.equal((await save()).transitions[0].duration,24);
 await page.setViewportSize({width:1100,height:740});await page.screenshot({path:'test-results/transitions-compact.png'});assert.deepEqual(errors,[]);console.log('PASS transitions: controls/properties, cross-scene markers, delete/undo, four effects, Drawing/Timeline/Pitch rendering, round trip, duplication policy, invalid duration, compact UI.');
}finally{await browser.close();server.kill();}
