'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {commands,normalizeState,commandEnabled} = require('../desktop/native-menu-contract.cjs');
test('command identifiers are unique and unknown commands are rejected',()=>{
 assert.equal(new Set(commands).size,commands.length);
 for(const id of ['unknown','constructor','__proto__',null]) assert.equal(commandEnabled(id,{project:true}),false);
});
test('no project permits only appropriate global commands',()=>{
 for(const id of commands) assert.equal(commandEnabled(id,{}),['new','open','preferences','help','keyboard-shortcuts'].includes(id),id);
 assert.equal(commandEnabled('clear-recent',{hasRecent:true}),true);
});
test('busy and modal states block all contract commands',()=>{
 for(const key of ['busy','modal']) for(const id of commands)
 assert.equal(commandEnabled(id,{project:true,hasRecent:true,canUndo:true,canRedo:true,[key]:true}),false,id);
});
test('history and transport reflect context',()=>{
 assert.equal(commandEnabled('undo',{project:true}),false);
 assert.equal(commandEnabled('undo',{project:true,canUndo:true}),true);
 assert.equal(commandEnabled('redo',{project:true,canRedo:true}),true);
 assert.equal(commandEnabled('play',{project:true}),true);
 assert.equal(commandEnabled('pause',{project:true}),false);
 assert.equal(commandEnabled('pause',{project:true,playing:true}),true);
 assert.equal(commandEnabled('stop',{project:true,playing:true}),true);
 assert.equal(commandEnabled('export-animatic',{project:true,playing:true}),false);
});
test('state accepts only explicit own boolean flags',()=>{
 const state=normalizeState(Object.assign(Object.create({project:true}),{busy:'true',modal:1,playing:true}));
 assert.equal(state.project,false);
 assert.equal(state.busy,false);
 assert.equal(state.modal,false);
 assert.equal(state.playing,true);
 assert.equal(Object.isFrozen(state),true);
});

test('selection-specific commands fail closed and honor eligibility',()=>{
 const cases={'delete-panel':'canDeletePanel','add-transition':'canAddTransition','edit-transition':'hasTransition','remove-transition':'hasTransition','delete-layer':'canDeleteLayer','layer-up':'canMoveLayer','flatten-layer':'canFlattenLayer','camera-add-key':'canAddCameraKey','camera-delete-key':'canDeleteCameraKey','camera-reset-key':'canResetCameraKey','camera-in':'hasPanel','camera-reset-scene':'hasPanel','rename-layer':'hasLayer'};
 for(const [id,flag] of Object.entries(cases)){
  assert.equal(commandEnabled(id,{project:true}),false,id);
  assert.equal(commandEnabled(id,{project:true,[flag]:true}),true,id);
  assert.equal(commandEnabled(id,{project:true,[flag]:true,playing:true}),false,id);
  assert.equal(commandEnabled(id,{project:true,[flag]:'true'}),false,id);
 }
 assert.equal(commandEnabled('camera-select-tool',{project:true}),true);
 assert.equal(commandEnabled('tool-camera',{project:true}),true);
});

test('audio selection, track capacity and paused stop eligibility',()=>{
 for(const [id,flag] of Object.entries({'new-audio-track':'canAddAudioTrack','delete-audio-track':'hasAudioTrack','delete-audio-clip':'hasAudioClip','mute-audio-track':'hasAudioTrack','audio-volume':'hasAudioTrack','stop':'canStop'})){
 assert.equal(commandEnabled(id,{project:true}),false,id);
 assert.equal(commandEnabled(id,{project:true,[flag]:true}),true,id);
 }
 assert.equal(commandEnabled('sound-import-audio',{project:true}),true);
 assert.equal(commandEnabled('pause',{project:true,playing:true}),true);
 assert.equal(commandEnabled('play',{project:true,playing:true}),false);
});

// Static wiring checks supplement the pure eligibility tests; native acceptance is still required.
test('native menu and renderer preserve guarded routing and recent project handoff',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const main=fs.readFileSync(path.join(__dirname,'../desktop/main.cjs'),'utf8');
 const renderer=fs.readFileSync(path.join(__dirname,'../src/App.tsx'),'utf8');
 assert.match(main,/!commandEnabled\(name,menuState\)/);
 assert.match(main,/recentFiles\.some\(f=>f\.id===name\.slice\(12\)\)/);
 assert.match(main,/recentTemplate\.submenu = recentFiles\.map/);
 assert.match(main,/nativeMenu = Menu\.buildFromTemplate\(menus\)/);
 assert.match(renderer,/if \(id\) void open\(id\)/);
 assert.match(renderer,/action !== 'save-and-close'/);
 assert.match(renderer,/Object\.hasOwn\(workspaceTargets,action\)/);
 for(const label of ['File','Edit','View','Play','Storyboard','Layer','Camera','Sound','Tools','Window','Help'])assert.ok(new RegExp('label:\\s*[\\\'"\\\"]'+label+'[\\\'"\\\"]').test(main),label);
});

test('camera animation activation requires eligible panel and idle state',()=>{
 const state={project:true,hasPanel:true,canAnimateCamera:true};
 assert.equal(commandEnabled('camera-animate',state),true);
 for(const patch of [{project:false},{canAnimateCamera:false},{playing:true},{busy:true},{modal:true}])
  assert.equal(commandEnabled('camera-animate',{...state,...patch}),false);
});
test('native import uses fixed user-activated events and existing renderer guards',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const main=fs.readFileSync(path.join(__dirname,'../desktop/main.cjs'),'utf8');
 const renderer=fs.readFileSync(path.join(__dirname,'../src/App.tsx'),'utf8');
 assert.match(main,/executeJavaScript\(script,true\)/);
 for(const kind of ['audio','image']){
  assert.ok(main.includes("new Event('native-menu-import-"+kind+"')"));
  assert.ok(renderer.includes("window.addEventListener('native-menu-import-"+kind+"'"));
  assert.ok(renderer.includes("window.removeEventListener('native-menu-import-"+kind+"'"));
 }
 assert.match(renderer,/enableSequentialPanelAnimation\(latest.current!,scene.id,panel.id\)/);
});

test('artwork commands require focused Drawing context and eligible selection/clipboard',()=>{
 const state={project:true,artworkContext:true,canCopyArtwork:true,canPasteArtwork:true};
 for(const id of ['art-cut','art-copy','art-paste','art-paste-in-place','art-select-all']) {
  assert.equal(commandEnabled(id,state),true,id);
  assert.equal(commandEnabled(id,{...state,artworkContext:false}),false,id);
  assert.equal(commandEnabled(id,{...state,playing:true}),false,id);
 }
 assert.equal(commandEnabled('art-cut',{...state,canCopyArtwork:false}),false);
 assert.equal(commandEnabled('art-copy',{...state,canCopyArtwork:false}),false);
 assert.equal(commandEnabled('art-paste',{...state,canPasteArtwork:false}),false);
 assert.equal(commandEnabled('art-paste-in-place',{...state,canPasteArtwork:false}),false);
 for(const key of ['artworkContext','canCopyArtwork','canPasteArtwork'])
  assert.equal(commandEnabled(key==='canPasteArtwork'?'art-paste':'art-copy',{...state,[key]:'true'}),false);
});
test('native clipboard menu preserves text fallback and uses guarded artwork routing',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const main=fs.readFileSync(path.join(__dirname,'../desktop/main.cjs'),'utf8');
 const renderer=fs.readFileSync(path.join(__dirname,'../src/App.tsx'),'utf8');
 assert.match(main,/menuState\.artworkContext/);
 assert.match(main,/action\('art-'\+operation\)/);
 assert.match(main,/web\[method\]\(\)/);
 for(const op of ['cut','copy','paste','paste-in-place','select-all'])assert.ok(main.includes("clipboardAction('"+op+"')"));
 assert.match(renderer,/document\.addEventListener\('focusin',publish\)/);
 assert.match(renderer,/setArtCommand\(c=>\(\{seq:c\.seq\+1,op:action\.slice\(4\)\}\)\)/);
});

test('scene duplication is guarded like panel duplication',()=>{
 const state={project:true,hasPanel:true};
 assert.equal(commandEnabled('duplicate-scene',state),true);
 for(const patch of [{hasPanel:false},{project:false},{playing:true},{busy:true},{modal:true}])
  assert.equal(commandEnabled('duplicate-scene',{...state,...patch}),false);
 const fs=require('node:fs'),path=require('node:path');
 const main=fs.readFileSync(path.join(__dirname,'../desktop/main.cjs'),'utf8');
 const renderer=fs.readFileSync(path.join(__dirname,'../src/App.tsx'),'utf8');
 assert.ok(main.includes('["Duplicate Scene","duplicate-scene"]'));
 assert.ok(renderer.includes("if (action === 'duplicate-scene') duplicateActiveScene()"));
});

test('A.2 structural menu move commands require exact boundary eligibility',()=>{
 const flags={'move-panel-earlier':'canMovePanelEarlier','move-panel-later':'canMovePanelLater','move-scene-earlier':'canMoveSceneEarlier','move-scene-later':'canMoveSceneLater'};
 for(const [command,flag] of Object.entries(flags)){
  const eligible={project:true,hasPanel:true,[flag]:true};
  assert.equal(commandEnabled(command,eligible),true,command);
  for(const patch of [{[flag]:false},{[flag]:'true'},{project:false},{playing:true},{modal:true},{busy:true}])
   assert.equal(commandEnabled(command,{...eligible,...patch}),false,command);
 }
 const fs=require('node:fs'),path=require('node:path');
 const main=fs.readFileSync(path.join(__dirname,'../desktop/main.cjs'),'utf8');
 const app=fs.readFileSync(path.join(__dirname,'../src/App.tsx'),'utf8');
 for(const id of Object.keys(flags)){
  assert.ok(main.includes('"'+id+'"'));
  assert.ok(app.includes("action === '"+id+"'"));
 }
});
test('A.3 navigation and stable drag cue are wired',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const app=fs.readFileSync(path.join(__dirname,'../src/App.tsx'),'utf8');
 const board=fs.readFileSync(path.join(__dirname,'../src/PanelBoard.tsx'),'utf8');
 assert.ok(app.includes('resolvePanelNavigation(latest.current,selectedId,destination)'));
 assert.ok(app.includes('Navigate storyboard panels'));
 for(const destination of ['first','previous','next','last'])
  assert.ok(app.includes("navigatePanel('"+destination+"')"));
 assert.ok(board.includes('cueRef.current?.kind'));
 assert.ok(board.includes('onMovePanelStep'));
});

test('A.4 scene deletion requires explicit eligibility and idle state',()=>{
 const state={project:true,canDeleteScene:true};
 assert.equal(commandEnabled('delete-scene',state),true);
 for(const patch of [{project:false},{canDeleteScene:false},{canDeleteScene:'true'},{playing:true},{busy:true},{modal:true}])
  assert.equal(commandEnabled('delete-scene',{...state,...patch}),false);
 const fs=require('node:fs'),path=require('node:path');
 const main=fs.readFileSync(path.join(__dirname,'../desktop/main.cjs'),'utf8');
 const app=fs.readFileSync(path.join(__dirname,'../src/App.tsx'),'utf8');
 assert.ok(main.includes('["Delete Scene…","delete-scene"]'));
 assert.ok(app.includes("if (action === 'delete-scene') void removeScene()"));
 assert.ok(app.includes('latest.current!==current||busyRef.current'));
});
