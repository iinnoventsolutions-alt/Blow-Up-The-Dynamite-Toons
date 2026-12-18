const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const crypto = require('node:crypto');
const { atomicWrite, readProject } = require('./persistence.cjs');
const { windowIsUsable, sendToWindow, closeWindow } = require('./window-lifecycle.cjs');
const { assertTrustedSender } = require('./ipc-security.cjs');
const { createIsolatedExportRuntime } = require('./isolated-export-runtime.cjs');
const { createTrustedProjectRegistry } = require('./isolated-export-project-registry.cjs');
const { createIsolatedElectronExportHarness } = require('./isolated-electron-export-harness.cjs');
const { packagedEncoder } = require('./isolated-ffmpeg.cjs');
const { createExportFormatPolicy } = require('./isolated-export-format-policy.cjs');
const {guardedRouteRequested,guardedRouteCapabilities}=require('./guarded-route-policy.cjs');
const { createGuardedWindowExport } = require('./guarded-window-export.cjs');
const { createGuardedPreparation } = require('./guarded-export-preparation.cjs');
const { registerGuardedPreparationIpc } = require('./guarded-preparation-ipc.cjs');
const metadata = require('../src/build-info.json');
const { createSplashSession } = require('./splash-session.cjs');
const splashSession = createSplashSession();
const previousDataDirectory = app.getPath('userData');
// Preserve packaged recovery/preferences across the display-name correction.
const stableDataDirectory = path.basename(previousDataDirectory) === metadata.name
  ? path.join(app.getPath('appData'), 'Innovent Professional Storyboard') : previousDataDirectory;
app.setName(metadata.name);
app.setPath('userData', stableDataDirectory);
app.setAboutPanelOptions({ applicationName: metadata.name, applicationVersion: `Version ${metadata.version}`, version: `Build ${metadata.build}` });
let win, currentPath = null, dirty = false, closePrompt = false, quitRequested = false, pendingAction = null, recentFiles = [], saveQueue = Promise.resolve();
// Export metadata is derived from main-process validated project state.
const exportProjects = createTrustedProjectRegistry({inspectProject(project) {
  const frameCount = project.scenes.reduce((total, scene) => total + scene.panels.reduce((sum, panel) => sum + panel.duration, 0), 0);
  return {id:project.id,width:project.width,height:project.height,fps:project.fps,frameCount};
}});
const pagePath = path.join(__dirname, '../dist/index.html');
const pageURL = pathToFileURL(pagePath).href;
const dataPath = (name) => path.join(app.getPath('userData'), name);
const exportDestinations=require('./export-destinations.cjs').createExportDestinations({filePath:dataPath('export-destination.json')});
function trusted(event) { assertTrustedSender(event, win, pageURL, windowIsUsable); }
function handle(channel, fn) { ipcMain.handle(channel, async (event, ...args) => { trusted(event); try { return { ok: true, value: await fn(...args) }; } catch (error) { return { ok: false, error: error.message || 'Operation failed.' }; } }); }
const queued = (fn) => { const result = saveQueue.then(fn); saveQueue = result.catch(() => {}); return result; };
async function remember(filePath) {
  const existing = recentFiles.find(f => f.path === filePath);
  recentFiles = [{ id: existing?.id || crypto.randomUUID(), path: filePath, name: path.basename(filePath) }, ...recentFiles.filter(f => f.path !== filePath)].slice(0, 12);
  await atomicWrite(dataPath('recent.json'), JSON.stringify(recentFiles));
}
async function openPath(filePath) { const text = await readProject(filePath); const {parseProject} = await import('../src/project-format.js'); exportProjects.clear(); exportProjects.publish(parseProject(text)); currentPath = filePath; await remember(filePath); return { text, name: path.basename(filePath) }; }
app.whenReady().then(async () => {
  // Packaged MP4/MOV is eligible only after the bundled 7.1.5 runtime passes its independent capability probe.
  const mp4MovEligible=process.platform==='darwin' && (app.isPackaged || (process.env.RFDR_ENABLE_PRODUCTION_EXPORT==='1' && process.env.V1124_ENABLE_MP4_MOV==='1'));
  const formatPolicy = await createExportFormatPolicy({resourcesPath:process.resourcesPath,enableMp4Mov:mp4MovEligible});
  // Keep the legacy WebM harness independent; never register experimental MP4/MOV as a packaged fallback.
  const legacyFormatPolicy=app.isPackaged?await createExportFormatPolicy({resourcesPath:process.resourcesPath}):formatPolicy;
  try { const list = JSON.parse(await fs.readFile(dataPath('recent.json'), 'utf8')); if (Array.isArray(list)) recentFiles = list.filter(f => typeof f.id === 'string' && typeof f.path === 'string' && typeof f.name === 'string').slice(0, 12); } catch {}
  handle('app:claim-startup-splash', () => splashSession.claim());
  handle('project:recent', () => recentFiles.map(({ id, name }) => ({ id, name })));
  // Only clear the recent-file index; never unlink user project files or recovery.
  handle('project:clear-recent', () => queued(async () => {
    await atomicWrite(dataPath('recent.json'), '[]');
    recentFiles = [];
  }));
  handle('project:open-recent', async (id) => { const entry = recentFiles.find(f => f.id === id); if (!entry) throw new Error('Recent project is unavailable.'); return queued(() => openPath(entry.path)); });
  handle('project:open', async () => {
    const result = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: metadata.name, extensions: ['issb', 'innovent'] }] });
    if (result.canceled) return null;
    return queued(() => openPath(result.filePaths[0]));
  });
  handle('export:pdf', (data, name, openAfter) => queued(() => require('./pdf-export.cjs').exportPdf(data, name, openAfter, { dialog, shell, win, exportDestinations })));
  handle('project:new', () => queued(async () => { currentPath = null; exportProjects.clear(); }));
  handle('project:save', (text, saveAs) => queued(async () => {
    const { parseProject } = await import('../src/project-format.js'); const project = parseProject(text);
    let destination = currentPath;
    if (!destination || saveAs === true || path.extname(destination).toLowerCase() !== '.issb') {
      const result = await dialog.showSaveDialog(win, { defaultPath: destination ? destination.replace(/\.[^.]+$/, '.issb') : `${project.title.replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 100) || 'Storyboard'}.issb`, filters: [{ name: metadata.name, extensions: ['issb'] }] });
      if (result.canceled) return null; destination = result.filePath;
      if (!destination.toLowerCase().endsWith('.issb')) destination += '.issb';
    }
    await atomicWrite(destination, text); exportProjects.clear(); exportProjects.publish(project); currentPath = destination; await remember(destination);
    return { name: path.basename(destination) };
  }));
  handle('project:snapshot', (text) => queued(async () => { const { parseProject } = await import('../src/project-format.js'); const project = parseProject(text); await atomicWrite(dataPath('recovery.innovent'), text); exportProjects.clear(); exportProjects.publish(project); }));
  handle('project:recovery', async () => { try { const text = await readProject(dataPath('recovery.innovent')); return { title: JSON.parse(text).title }; } catch { return null; } });
  handle('project:recover', () => queued(async () => { const text = await readProject(dataPath('recovery.innovent')); const {parseProject} = await import('../src/project-format.js'); exportProjects.clear(); exportProjects.publish(parseProject(text)); currentPath = null; return { text, name: 'Recovered project — save a copy' }; }));
  handle('project:discard-recovery', () => queued(() => fs.rm(dataPath('recovery.innovent'), { force: true })));
  ipcMain.on('project:dirty', (event, value) => { trusted(event); if (typeof value === 'boolean') dirty = value; });
  ipcMain.on('project:close-after-save', (event) => { trusted(event); if (!dirty) closeWindow(win); });
  ipcMain.on('project:cancel-close', (event) => { trusted(event); quitRequested = false; });
  let guardedPreparation = null;
  const {createGuardedWindowRecovery}=require('./guarded-window-recovery.cjs');
  const guardedRecovery=createGuardedWindowRecovery();
  registerGuardedPreparationIpc({ipcMain,authenticate:trusted,getBinding:()=>guardedPreparation});
  const { normalizeState, commandEnabled } = require('./native-menu-contract.cjs');
  let menuState = normalizeState(null);
  ipcMain.on('app:menu-state', (event, state) => { trusted(event); menuState = normalizeState(state); refreshMenuState(); });
  let publishExportCapabilities = () => {};
  ipcMain.on('app:renderer-ready', (event) => { trusted(event); publishExportCapabilities(); if (pendingAction) { const name = pendingAction; pendingAction = null; sendToWindow(win, 'app:action', name); } });
  const action = (name) => () => {
    if (name.startsWith('open-recent:')) { if (!commandEnabled('open',menuState)||!recentFiles.some(f=>f.id===name.slice(12))) return; }
    else if (name!=='performance-diagnostics'&&!commandEnabled(name,menuState)) return;
    if (windowIsUsable(win)) {
      // Fixed scripts only: native menu clicks need Chromium user activation for file inputs.
      const script = name==='import-image' ? "window.dispatchEvent(new Event('native-menu-import-image'))" :
        name==='import-audio'||name==='sound-import-audio' ? "window.dispatchEvent(new Event('native-menu-import-audio'))" : null;
      if (script) { const target=win; void target.webContents.executeJavaScript(script,true).catch(()=>{if(windowIsUsable(target))dialog.showErrorBox('Unable to import','The file picker could not be opened. Please try again.');}); return; }
      sendToWindow(win, 'app:action', name); return;
    }
    if (guardedQuit.pending()) return;
    pendingAction = name;
    createWindow();
  };
  const requestQuit = () => { quitRequested = true; if (windowIsUsable(win)) closeWindow(win); else app.quit(); };
  const {createGuardedQuit}=require('./guarded-quit.cjs');
  const guardedQuit=createGuardedQuit({
    app,recovery:guardedRecovery,
    enabled:()=>guardedRouteRequested({isPackaged:app.isPackaged,platform:process.platform,testExportOptIn:process.env.RFDR_ENABLE_PRODUCTION_EXPORT==='1',env:process.env}) && formatPolicy.capabilities.mp4 && formatPolicy.capabilities.mov,
    hasWindow:()=>!!win&&!win.isDestroyed(),
    requestClose:()=>{quitRequested=true;if(win&&!win.isDestroyed())win.close();},
    onFailure:error=>{
      quitRequested=false;
      console.error('[Guarded export] Quit cleanup failed:',error?.name??'Error');
      dialog.showErrorBox('Unable to quit safely','Export cleanup is incomplete. Please try Quit again.');
    }
  });
  const menus = [];
  if (process.platform === 'darwin') menus.push({ label: metadata.name, submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { type: 'separator' }, { label: 'Quit', accelerator: 'Cmd+Q', click: requestQuit }] });
  menus.push({ label: 'File', submenu: [{ label: 'New Project', id:'new', accelerator: 'CmdOrCtrl+N', click: action('new') }, { label: 'Open…', id:'open', accelerator: 'CmdOrCtrl+O', click: action('open') }, { type: 'separator' }, { label: 'Save', accelerator: 'CmdOrCtrl+S', id: 'save', click: action('save') }, { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', id: 'save-as', click: action('save-as') }, { type: 'separator' }, { label: 'Export PDF…', id: 'export-pdf', click: action('export-pdf') }, { type: 'separator' }, { label: 'Close', click: () => closeWindow(win) }] });
  // Keep native text operations intact while routing drawing edits through the guarded renderer contract.
  const clipboardAction = (operation) => () => {
    if (!windowIsUsable(win)) return;
    if (menuState.artworkContext) { action('art-'+operation)(); return; }
    const web = win.webContents;
    const method = operation==='select-all'?'selectAll':operation==='paste-in-place'?'paste':operation;
    if (typeof web[method]==='function') web[method]();
  };
  menus.push({ label: 'Edit', submenu: [
    { label: 'Undo', accelerator: 'CmdOrCtrl+Z', id: 'undo', click: action('undo') },
    { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', id: 'redo', click: action('redo') },
    { type: 'separator' },
    { label: 'Cut', accelerator: 'CmdOrCtrl+X', id:'edit-cut', click:clipboardAction('cut') },
    { label: 'Copy', accelerator: 'CmdOrCtrl+C', id:'edit-copy', click:clipboardAction('copy') },
    { label: 'Paste', accelerator: 'CmdOrCtrl+V', id:'edit-paste', click:clipboardAction('paste') },
    { label: 'Paste in Place', accelerator: 'CmdOrCtrl+Shift+V', id:'edit-paste-in-place', click:clipboardAction('paste-in-place') },
    { label: 'Select All', accelerator: 'CmdOrCtrl+A', id:'edit-select-all', click:clipboardAction('select-all') },
    { type: 'separator' }, { label: 'Preferences…', id:'preferences', click: action('preferences') }
  ] });
  const {createGuardedReloadMenu}=require('./guarded-reload.cjs');
  const reloadMenu=createGuardedReloadMenu({app,platform:process.platform,env:process.env,getWindow:()=>win,canReload:()=>!dirty&&!closePrompt&&!quitRequested&&!guardedQuit.pending(),pageURL});
  menus.push({ label: 'View', submenu: [{ role: 'togglefullscreen' }, { type: 'separator' }, { label: 'Performance Diagnostics', accelerator: 'CmdOrCtrl+Shift+I', click: action('performance-diagnostics') }, ...reloadMenu] });
  const commandItem = (label,id) => ({label,id,click:()=>{if(commandEnabled(id,menuState))action(id)();}});
  const fileMenu = menus.find(m=>m.label==='File').submenu;
  const pdfItem = fileMenu.find(i=>i.id==='export-pdf');
  fileMenu.splice(fileMenu.indexOf(pdfItem),1,
    {label:'Import',submenu:[commandItem('Image as Layer…','import-image'),commandItem('Audio…','import-audio')]},
    {label:'Export',submenu:[commandItem('Animatic…','export-animatic'),pdfItem,commandItem('Current Panel PNG…','export-png'),commandItem('Camera View PNG…','export-camera-png'),commandItem('Camera Overlay PNG…','export-overlay-png')]});
  fileMenu.splice(2,0,{label:'Open Recent',id:'open-recent-menu',submenu:[]});
  const closeItem = fileMenu.find(i=>i.label==='Close');
  closeItem.label='Close Project'; closeItem.accelerator='CmdOrCtrl+W';
  if(process.platform==='darwin'){
    const editMenu=menus.find(m=>m.label==='Edit').submenu;
    const prefIndex=editMenu.findIndex(i=>i.label==='Preferences…');
    const [preferencesItem]=editMenu.splice(prefIndex,1);
    if(editMenu.at(-1)?.type==='separator')editMenu.pop();
    preferencesItem.accelerator='Cmd+,';
    menus[0].submenu.splice(1,0,preferencesItem);
    menus[0].submenu.splice(menus[0].submenu.findIndex(i=>i.role==='hideOthers')+1,0,{role:'unhide'});
  }
  const viewMenu = menus.find(m=>m.label==='View').submenu;
  viewMenu.unshift(...[['Drawing','workspace-drawing'],['Panel','workspace-panel'],['Timeline','workspace-timeline'],['Pitch','workspace-pitch'],['Zoom In','zoom-in'],['Zoom Out','zoom-out'],['Fit Canvas','fit-canvas'],['Safe Area Guides','safe-area'],['Onion Skin','onion-toggle']].map(([label,id])=>commandItem(label,id)),{type:'separator'});
  const onionIndex=viewMenu.findIndex(i=>i.id==='onion-toggle');
  viewMenu.splice(onionIndex,1,{label:'Onion Skin',submenu:[commandItem('Show / Hide','onion-toggle'),...['backward','forward'].map(d=>({label:d==='backward'?'Previous Panels':'Next Panels',submenu:Array.from({length:6},(_,n)=>commandItem(String(n),`onion-${d}-${n}`))}))]});
  menus.push({label:'Play',submenu:[["Play / Resume","play"],["Pause","pause"],["Stop","stop"],["First Panel","first-panel"],["Previous Panel","previous-panel"],["Next Panel","next-panel"],["Last Panel","last-panel"]].map(([label,id])=>commandItem(label,id))});
  menus.push({label:"Storyboard",submenu:[...[["New Scene","new-scene"],["Duplicate Scene","duplicate-scene"],["Delete Scene…","delete-scene"],["New Panel","new-panel"],["Duplicate Panel","duplicate-panel"],["Move Panel Earlier","move-panel-earlier"],["Move Panel Later","move-panel-later"],["Move Scene Earlier","move-scene-earlier"],["Move Scene Later","move-scene-later"],["Delete Panel","delete-panel"],["Rename Scene…","rename-scene"],["Rename Panel…","rename-panel"],["Change Panel Duration…","panel-duration"],["Add Transition","add-transition"],["Edit Selected Transition","edit-transition"],["Remove Selected Transition","remove-transition"]].map(([label,id])=>commandItem(label,id))]});
  menus.push({label:"Layer",submenu:[...[["New Vector Layer","new-vector-layer"],["New Bitmap Layer","new-bitmap-layer"],["Rename Layer…","rename-layer"],["Delete Layer","delete-layer"],["Move Up","layer-up"],["Opacity…","layer-opacity"],["Lock / Unlock","layer-lock"],["Show / Hide","layer-visibility"],["Flatten to Bitmap","flatten-layer"]].map(([label,id])=>commandItem(label,id))]});
  menus.push({label:"Camera",submenu:[...[["Select Camera Tool","camera-select-tool"],["Animate In/Out","camera-animate"],["Select IN","camera-in"],["Select OUT","camera-out"],["Add Intermediate Keyframe","camera-add-key"],["Delete Selected Keyframe","camera-delete-key"]].map(([label,id])=>commandItem(label,id)),{label:'Reset Camera',submenu:[commandItem('Selected Keyframe','camera-reset-key'),commandItem('Panel','camera-reset-panel'),commandItem('Scene','camera-reset-scene')]}]});
  menus.push({label:'Sound',submenu:[["Import Audio…","import-audio"],["New Audio Track","new-audio-track"],["New-Track Imports","new-track-imports"],["Delete Track","delete-audio-track"],["Delete Selected Clip","delete-audio-clip"],["Mute / Unmute","mute-audio-track"],["Adjust Volume…","audio-volume"]].map(([label,id])=>commandItem(label,id==='import-audio'?'sound-import-audio':id))});
  menus.push({label:"Tools",submenu:[...[["Select (V)","tool-select"],["Select Color","tool-select-color"],["Brush (B)","tool-brush"],["Pencil (P)","tool-pencil"],["Contour","tool-contour"],["Pencil Editor","tool-pencil-editor"],["Eraser (E)","tool-eraser"],["Paint Bucket (F)","tool-bucket"],["Shape (U)","tool-shape"],["Text (T)","tool-text"],["Color Picker (I)","tool-picker"],["Hand / Pan (H)","tool-hand"],["Zoom (Z)","tool-zoom"],["Rotate View (R)","tool-rotate-view"],["Camera (C)","tool-camera"]].map(([label,id])=>commandItem(label,id))]});
  menus.push({label:'Window',submenu:[{role:'minimize'},{role:'zoom'},{role:'front'}]});
  menus.push({label:'Help',submenu:[commandItem('Storyboard Help','help'),commandItem('Keyboard Shortcuts','keyboard-shortcuts')]});
  const contextualCommands = ['new','open','preferences',...["play","pause","stop","first-panel","previous-panel","next-panel","last-panel","sound-import-audio","new-audio-track","new-track-imports","delete-audio-track","delete-audio-clip","mute-audio-track","audio-volume"],"camera-select-tool","camera-animate",...["new-scene","duplicate-scene","delete-scene","new-panel","duplicate-panel","move-panel-earlier","move-panel-later","move-scene-earlier","move-scene-later","delete-panel","rename-scene","rename-panel","panel-duration","add-transition","edit-transition","remove-transition","new-vector-layer","new-bitmap-layer","rename-layer","delete-layer","layer-up","layer-opacity","layer-lock","layer-visibility","flatten-layer","tool-camera","camera-in","camera-out","camera-add-key","camera-delete-key","tool-select","tool-select-color","tool-brush","tool-pencil","tool-contour","tool-pencil-editor","tool-eraser","tool-bucket","tool-shape","tool-text","tool-picker","tool-hand","tool-zoom","tool-rotate-view","camera-reset-key","camera-reset-panel","camera-reset-scene"],'save','save-as','export-pdf','undo','redo','clear-recent','import-audio','export-animatic','export-png','export-camera-png','export-overlay-png','workspace-drawing','workspace-panel','workspace-timeline','workspace-pitch','zoom-in','zoom-out','fit-canvas','safe-area','onion-toggle','help','keyboard-shortcuts','import-image',...['backward','forward'].flatMap(d=>Array.from({length:6},(_,n)=>`onion-${d}-${n}`))];
  for (const menu of menus) for (const item of menu.submenu) {
    if (item.id && contextualCommands.includes(item.id)) item.enabled = false;
  }
  let nativeMenu;
  let recentSignature = null;
  function refreshMenuState() {
    const signature = JSON.stringify(recentFiles.map(({id,name})=>[id,name]));
    if (!nativeMenu || signature !== recentSignature) {
      recentSignature = signature;
      const recentTemplate = fileMenu.find(i=>i.id==='open-recent-menu');
      recentTemplate.submenu = recentFiles.map(({id,name})=>({label:name.replace(/&/g,'&&'),click:action('open-recent:'+id)}));
      if (!recentFiles.length) recentTemplate.submenu.push({label:'No Recent Projects',enabled:false});
      recentTemplate.submenu.push({type:'separator'},commandItem('Clear Recent Projects…','clear-recent'));
      nativeMenu = Menu.buildFromTemplate(menus);
      Menu.setApplicationMenu(nativeMenu);
    }
    const recentMenu = nativeMenu.getMenuItemById('open-recent-menu');
    if (recentMenu) recentMenu.enabled = commandEnabled('open',menuState);
    for (const item of recentMenu?.submenu?.items??[]) if (!item.id && item.type!=='separator' && item.label!=='No Recent Projects') item.enabled=commandEnabled('open',menuState);
    for (const id of contextualCommands) {
      const item = nativeMenu.getMenuItemById(id);
      if (item) item.enabled = commandEnabled(id, menuState);
    }
  }
  refreshMenuState();
  function createWindow() {
    win = new BrowserWindow({ width: 1500, height: 1000, minWidth: 1100, minHeight: 740, backgroundColor: '#101821', title: metadata.name, icon: path.join(__dirname, '../dist/innovent-icon.png'), webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    const thisWindow = win;
    // Production exports activate only with a verified, bundled macOS encoder.
    // Developer test mode remains opt-in and cannot bypass packaged runtime validation.
    const testExportOptIn = process.env.RFDR_ENABLE_PRODUCTION_EXPORT === '1' &&
      (!app.isPackaged || (require('node:fs').existsSync(path.join(process.resourcesPath, 'rfdr-test-export.marker')) && process.env.RFDR_TEST_EXPORT === '1'));
    let productionExportReady = false;
    if (app.isPackaged && process.platform === 'darwin') {
      try { packagedEncoder(process.resourcesPath); productionExportReady = true; }
      catch (error) { console.error('[R1.2] Bundled FFmpeg unavailable:', error.message); }
    }
    const legacyExportOptIn = app.isPackaged ? productionExportReady : testExportOptIn;
    const guardedProductionAuthorized = app.isPackaged && formatPolicy.capabilities.mp4 && formatPolicy.capabilities.mov;
    const exportOptIn = app.isPackaged ? guardedProductionAuthorized : testExportOptIn;
    const isolatedExportRuntime = legacyExportOptIn
      ? createIsolatedElectronExportHarness({ipcMain, window: thisWindow, pageURL, windowIsUsable, registry: exportProjects, resourcesPath: process.resourcesPath, dialog, exportDestinations, formatPolicy:legacyFormatPolicy, enabled: true})
      : createIsolatedExportRuntime({ipcMain, window: thisWindow, pageURL, windowIsUsable});
    // Separate opt-in for the guarded route; legacy developer WebM remains independent.
    const guardedRequested = guardedRouteRequested({isPackaged:app.isPackaged,platform:process.platform,testExportOptIn,env:process.env});
    const {createGuardedDocumentLifecycle}=require('./guarded-document-lifecycle.cjs');
    const lifecycle=createGuardedDocumentLifecycle({
      window:thisWindow,recovery:guardedRecovery,
      createRuntime:live=>createGuardedWindowExport({ipcMain,window:thisWindow,pageURL,windowIsUsable:w=>live()&&windowIsUsable(w),isPackaged:app.isPackaged,platform:process.platform,developmentOptIn:guardedRequested,productionAuthorized:guardedProductionAuthorized,capabilities:formatPolicy.capabilities,resourcesPath:process.resourcesPath}),
      createPreparation:(runtime,live)=>createGuardedPreparation({runtime,dialog,exportDestinations,window:thisWindow,authenticate:event=>assertTrustedSender(event,thisWindow,pageURL,w=>live()&&windowIsUsable(w))}),
      onBinding:binding=>{if(win===thisWindow)guardedPreparation=binding;},
      onError:error=>console.error('[Guarded export] Document lifecycle failed:',error?.name??'Error')
    });
    publishExportCapabilities = () => {
      if (!windowIsUsable(thisWindow)||win!==thisWindow) return;
      thisWindow.webContents.send('isolated-export:available', legacyExportOptIn && testExportOptIn);
      thisWindow.webContents.send('guarded-export:route', Boolean(guardedRequested));
      const binding=lifecycle.binding();
      const publish=ready=>{
        if(win!==thisWindow||!windowIsUsable(thisWindow)||binding!==lifecycle.binding())return;
        thisWindow.webContents.send('isolated-export:capabilities',guardedRouteCapabilities({requested:guardedRequested,ready,exportOptIn,capabilities:formatPolicy.capabilities}));
      };
      publish(false);
      if(binding)void binding.then(preparation=>publish(!!preparation)).catch(()=>publish(false));
    };
    thisWindow.webContents.on('did-finish-load', publishExportCapabilities);
    thisWindow.on('closed', () => { void isolatedExportRuntime.dispose().catch(error => console.error('[Export] Window cleanup failed:', error?.name ?? 'Error')); });
    thisWindow.on('closed', () => {
      if (win === thisWindow) { win = null; menuState = normalizeState(null); refreshMenuState(); }
      closePrompt = false;
      if (quitRequested) app.quit();
    });
    thisWindow.on('close', (event) => {
      if (!dirty) return;
      event.preventDefault();
      if (closePrompt) return;
      closePrompt = true;
      void (async () => {
        try {
          const result = await dialog.showMessageBox(thisWindow, { type: 'question', message: 'Save changes before closing?', detail: 'Your project has unsaved changes.', buttons: ['Save', 'Discard', 'Cancel'], defaultId: 0, cancelId: 2 });
          if (win !== thisWindow || !windowIsUsable(thisWindow)) return;
          if (result.response === 2) quitRequested = false;
          if (result.response === 0) sendToWindow(thisWindow, 'app:action', 'save-and-close');
          if (result.response === 1) {
            await queued(() => fs.rm(dataPath('recovery.innovent'), { force: true }));
            if (win !== thisWindow || !windowIsUsable(thisWindow)) return;
            dirty = false;
            closeWindow(thisWindow);
          }
        } catch (error) {
          quitRequested = false;
          if (windowIsUsable(thisWindow)) dialog.showErrorBox('Unable to close project', error.message || String(error));
        } finally {
          closePrompt = false;
        }
      })();
    });
    void thisWindow.loadFile(pagePath);
  }
  createWindow();
  app.on('activate', () => { if (!guardedQuit.pending() && BrowserWindow.getAllWindows().length === 0) { currentPath = null; dirty = false; createWindow(); } });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
