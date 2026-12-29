import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {spawn} from 'node:child_process';

test('owned erasure retains real Canvas pixels across move, paste, opacity and shared playback',async()=>{
 const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4397','--strictPort'],{stdio:'ignore'});
 let browser;
 try{
  let ready=false;
  for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:4397')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
  assert(ready,'Vite test server did not start');
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const page=await browser.newPage();await page.goto('http://127.0.0.1:4397');
  const results=await page.evaluate(async()=>{
   const {makeProject,makeLayer}=await import('/src/model.ts');
   const {transformSelected}=await import('/src/artwork.ts');
   const {paintLayer,drawPanel,erasedAt}=await import('/src/render.ts');
   const {paintPlayback}=await import('/src/playback-render.ts');
   const {renderIsolatedProjectFrame}=await import('/src/deterministic-artwork-renderer.ts');
   const {copyArtwork,pasteArtwork}=await import('/src/artwork-clipboard.ts');
   const c=document.createElement('canvas');c.width=c.height=400;const ctx=c.getContext('2d',{willReadFrequently:true});
   const project=makeProject('Erase pixels',400,400);
   const panel=project.scenes[0].panels[0],layer=panel.layers[0];
   const line=(id,y,color='#000000')=>({id,tool:'pencil',color,size:30,points:[[40,y,1],[240,y,1]]});
   const mask=(id,x,opacity=1)=>({id,tool:'eraser',color:'#000000',size:40,points:[[x,20,1],[x,300,1]],opacity});
   const render=()=>{ctx.clearRect(0,0,400,400);paintLayer(ctx,layer,project);};
   const alpha=(x,y)=>ctx.getImageData(x,y,1,1).data[3];
   const checks=[];
   const check=(name,ok)=>checks.push({name,ok});
   layer.strokes=[line('a',80),line('b',200),mask('cut',120)];render();
   check('legacy transparency',alpha(120,80)===0&&alpha(120,200)===0);
   transformSelected(panel,[{layerId:layer.id,id:'a'}],0,0,1,1,80,40);render();
   check('move only selected owner',alpha(200,120)===0&&alpha(160,120)===255&&alpha(120,200)===0&&alpha(200,80)===0);
   check('erased hit is not a drawable pixel',erasedAt(layer,layer.strokes[0],200,120)&&!erasedAt(layer,layer.strokes[0],160,120));
   layer.strokes.push(line('later',120,'#ff0000'));render();check('subsequent artwork unaffected',alpha(200,120)===255);
   // Shared mask must retain exactly the original overlap alpha, including texture.
   for(const texture of ['solid','graphite','chalk']){
    layer.strokes=[line('a',80),line('b',80,'#ff0000'),{...mask('cut',120,.5),texture}];render();
    const before=ctx.getImageData(0,0,400,400).data;
    layer.strokes[2].eraseTransforms=[{id:'a',matrix:[1,0,0,1,0,0]},{id:'b',matrix:[1,0,0,1,0,0]}];render();
    const after=ctx.getImageData(0,0,400,400).data;
    check('shared mask pixel identity '+texture,after.every((v,i)=>v===before[i]));
   }
   layer.strokes=[line('a',80),line('middle',80),line('b',80,'#ff0000'),mask('cut',120,.5)];render();
   const sharedAlpha=alpha(120,80);
   transformSelected(panel,[{layerId:layer.id,id:'middle'}],0,0,1,1,0,100);render();
   check('unmoved overlap stays unchanged across a split partial mask',Math.abs(alpha(120,80)-sharedAlpha)<=1);
   check('independent moved partial mask follows',Math.abs(alpha(120,180)-sharedAlpha)<=1);
   layer.strokes=[line('a',80),mask('cut',120),line('b',200),mask('cut2',180,.5)];
   transformSelected(panel,[{layerId:layer.id,id:'a'}],0,0,1,1,50,40);render();
   check('nested erasures',alpha(170,120)===0&&alpha(230,120)>=126&&alpha(230,120)<=129&&alpha(180,200)>=126&&alpha(180,200)<=129);
   const copied=copyArtwork(panel,[{layerId:layer.id,id:'a'}],layer.id,'active');
   const output=pasteArtwork(panel,copied,layer.id,{x:180,y:330});
   layer.strokes=output.panel.layers[0].strokes;render();
   // Original line center = 190,120; paste shift = -10,+210.
   check('pasted cuts isolated',alpha(160,330)===0&&alpha(220,330)>=126&&alpha(220,330)<=129);
   project.schemaVersion=6;
   const lower=makeLayer('Lower');lower.strokes=[{id:'green',tool:'shape',shape:'rectangle',color:'#006600',fill:'#006600',size:1,points:[[0,0,1],[400,400,1]]}];
   panel.layers.unshift(lower);
   const p=document.createElement('canvas');drawPanel(p,panel,project,{width:400});
   const data=p.getContext('2d').getImageData(160,330,1,1).data;
   check('erasure reveals lower layer, not white',data[1]===102&&data[0]===0);
   const playback=document.createElement('canvas');paintPlayback(playback,project,0,400,[]);
   const frame=await renderIsolatedProjectFrame(project,0,{width:400});
   const expected=playback.getContext('2d').getImageData(0,0,400,400).data;
   check('isolated export and playback match',frame.pixels.every((v,i)=>v===expected[i]));
   return checks;
  });
  for(const result of results)assert(result.ok,result.name);
  console.log('PASS eraser compositor:',results.map(r=>r.name).join('; '));
 }finally{await browser?.close();server.kill();}
});
