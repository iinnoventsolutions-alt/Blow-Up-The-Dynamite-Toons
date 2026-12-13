const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  // Exposed bridge is inert until main registers trusted, developer-gated handlers.
  isolatedExport: Object.freeze({
    onAvailability: callback => {
      if (typeof callback !== 'function') throw new TypeError('Export availability callback required');
      const listener = (_event, enabled) => callback(enabled === true);
      ipcRenderer.on('isolated-export:available', listener);
      return () => ipcRenderer.removeListener('isolated-export:available', listener);
    },
    onCapabilities: callback => {
      if (typeof callback !== 'function') throw new TypeError('Export capabilities callback required');
      const listener = (_event, value) => callback({webm:true,mp4:value?.mp4===true,mov:value?.mov===true});
      ipcRenderer.on('isolated-export:capabilities', listener);
      return () => ipcRenderer.removeListener('isolated-export:capabilities', listener);
    },
    start: request => ipcRenderer.invoke('isolated-export:start', request),
    progress: id => ipcRenderer.invoke('isolated-export:progress', id),
    cancel: id => ipcRenderer.invoke('isolated-export:cancel', id),
    onRequest: callback => {
      if (typeof callback !== 'function') throw new TypeError('Export callback required');
      const listener = (_event, request) => callback(request);
      ipcRenderer.on('isolated-export:browser-request', listener);
      return () => ipcRenderer.removeListener('isolated-export:browser-request', listener);
    },
    reply: message => ipcRenderer.send('isolated-export:browser-reply', message),
    onComplete: callback => {
      if (typeof callback !== 'function') throw new TypeError('Export callback required');
      const listener = (_event, result) => callback(result);
      ipcRenderer.on('isolated-export:complete', listener);
      return () => ipcRenderer.removeListener('isolated-export:complete', listener);
    }
  }),
  // Fixed channels only; inert until the guarded main adapter is explicitly registered.
  guardedExport: Object.freeze({
    onProgress: callback => { const listener = (_event, update) => callback(update); ipcRenderer.on('guarded-export:progress', listener); return () => ipcRenderer.removeListener('guarded-export:progress', listener); },
    onRoute: callback => { const listener = (_event, enabled) => callback(enabled === true); ipcRenderer.on('guarded-export:route', listener); return () => ipcRenderer.removeListener('guarded-export:route', listener); },
    onRequest: callback => {
      if (typeof callback !== 'function') throw new TypeError('Guarded export callback required');
      const listener = (_event, request) => callback(request);
      ipcRenderer.on('guarded-export:renderer-request', listener);
      return () => ipcRenderer.removeListener('guarded-export:renderer-request', listener);
    },
    prepare: (text, request) => ipcRenderer.invoke('guarded-export:prepare', text, request),
    start: id => ipcRenderer.invoke('guarded-export:start', id),
    cancelPreparation: id => ipcRenderer.invoke('guarded-export:cancel-preparation', id),
    reply: message => ipcRenderer.send('guarded-export:renderer-reply', message)
  }),
  exportPdf: (data, name, openAfter) => ipcRenderer.invoke('export:pdf', data, name, openAfter),
  save: (text, saveAs) => ipcRenderer.invoke('project:save', text, saveAs),
  open: () => ipcRenderer.invoke('project:open'),
  recent: () => ipcRenderer.invoke('project:recent'),
  clearRecent: () => ipcRenderer.invoke('project:clear-recent'),
  openRecent: (id) => ipcRenderer.invoke('project:open-recent', id),
  newProject: () => ipcRenderer.invoke('project:new'),
  recovery: () => ipcRenderer.invoke('project:recovery'),
  recover: () => ipcRenderer.invoke('project:recover'),
  discardRecovery: () => ipcRenderer.invoke('project:discard-recovery'),
  snapshot: (text) => ipcRenderer.invoke('project:snapshot', text),
  setDirty: (dirty) => ipcRenderer.send('project:dirty', dirty),
  closeAfterSave: () => ipcRenderer.send('project:close-after-save'),
  cancelClose: () => ipcRenderer.send('project:cancel-close'),
  setMenuState: state => ipcRenderer.send('app:menu-state', state),
  claimStartupSplash: () => ipcRenderer.invoke('app:claim-startup-splash'),
  rendererReady: () => ipcRenderer.send('app:renderer-ready'),
  onAction: (callback) => { const handler = (_, action) => callback(action); ipcRenderer.on('app:action', handler); return () => ipcRenderer.removeListener('app:action', handler); }
});
