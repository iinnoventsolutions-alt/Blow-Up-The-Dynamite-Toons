'use strict';
// Pure menu contract. No Electron or renderer dependencies.
const commands = Object.freeze([
 'sound-import-audio','new-audio-track','new-track-imports','delete-audio-track','delete-audio-clip','mute-audio-track','audio-volume','new-scene','duplicate-scene','delete-scene','new-panel','duplicate-panel','move-panel-earlier','move-panel-later','move-scene-earlier','move-scene-later','delete-panel','rename-scene','rename-panel','panel-duration','add-transition','edit-transition','remove-transition','new-vector-layer','new-bitmap-layer','rename-layer','delete-layer','layer-up','layer-opacity','layer-lock','layer-visibility','flatten-layer','camera-animate','camera-in','camera-out','camera-add-key','camera-delete-key','camera-reset-key','camera-reset-panel','camera-reset-scene','tool-select','tool-select-color','tool-brush','tool-pencil','tool-contour','tool-pencil-editor','tool-eraser','tool-bucket','tool-shape','tool-text','tool-picker','tool-hand','tool-zoom','tool-rotate-view','tool-camera','camera-select-tool',
 'new','open','save','save-as','undo','redo','preferences','export-pdf',
 'art-cut','art-copy','art-paste','art-paste-in-place','art-select-all',
 'export-animatic','close-project','clear-recent','import-image','import-audio',
 'workspace-drawing','workspace-panel','workspace-timeline','workspace-pitch',
 'help','keyboard-shortcuts', ...['backward','forward'].flatMap(d=>Array.from({length:6},(_,n)=>`onion-${d}-${n}`)), 'export-png','export-camera-png','export-overlay-png','zoom-in','zoom-out','fit-canvas','safe-area','onion-toggle','play','pause','stop','first-panel','previous-panel','next-panel','last-panel'
]);
const known = new Set(commands);
const globalCommands = new Set(['new','open','preferences','clear-recent','help','keyboard-shortcuts']);
function normalizeState(value) {
 const state = Object.create(null);
 for (const key of ['project','busy','modal','playing','canUndo','canRedo','hasRecent','hasPanel','hasLayer','canDeletePanel','canDeleteScene','canAddTransition','hasTransition','canDeleteLayer','canMoveLayer','canFlattenLayer','canAnimateCamera','canAddCameraKey','canDeleteCameraKey','canResetCameraKey','canAddAudioTrack','hasAudioTrack','hasAudioClip','canStop','canMovePanelEarlier','canMovePanelLater','canMoveSceneEarlier','canMoveSceneLater','artworkContext','canCopyArtwork','canPasteArtwork'])
   state[key] = value != null && Object.hasOwn(value,key) && value[key] === true;
 return Object.freeze(state);
}
function commandEnabled(command, input) {
 if (!known.has(command)) return false;
 const s = normalizeState(input);
 if (s.busy || s.modal) return false;
 if (command === 'clear-recent') return s.hasRecent;
 if (globalCommands.has(command)) return true;
 if (!s.project) return false;
 if (command.startsWith('art-')) {
  if (!s.artworkContext || s.playing) return false;
  if (command==='art-cut'||command==='art-copy') return s.canCopyArtwork;
  if (command==='art-paste'||command==='art-paste-in-place') return s.canPasteArtwork;
  return command==='art-select-all';
 }
 const requirements = {
  'new-audio-track':'canAddAudioTrack','delete-audio-track':'hasAudioTrack','delete-audio-clip':'hasAudioClip','mute-audio-track':'hasAudioTrack','audio-volume':'hasAudioTrack',
  'move-panel-earlier':'canMovePanelEarlier','move-panel-later':'canMovePanelLater','move-scene-earlier':'canMoveSceneEarlier','move-scene-later':'canMoveSceneLater','duplicate-scene':'hasPanel','duplicate-panel':'hasPanel','rename-panel':'hasPanel','panel-duration':'hasPanel','rename-scene':'hasPanel','delete-panel':'canDeletePanel','delete-scene':'canDeleteScene',
  'add-transition':'canAddTransition','edit-transition':'hasTransition','remove-transition':'hasTransition',
  'new-vector-layer':'hasPanel','new-bitmap-layer':'hasPanel','rename-layer':'hasLayer','layer-opacity':'hasLayer','layer-lock':'hasLayer','layer-visibility':'hasLayer','delete-layer':'canDeleteLayer','layer-up':'canMoveLayer','flatten-layer':'canFlattenLayer',
  'camera-animate':'canAnimateCamera','camera-in':'hasPanel','camera-out':'hasPanel','camera-add-key':'canAddCameraKey','camera-delete-key':'canDeleteCameraKey','camera-reset-key':'canResetCameraKey','camera-reset-panel':'hasPanel','camera-reset-scene':'hasPanel'
 };
 if (Object.hasOwn(requirements,command)&&!s[requirements[command]]) return false;
 if (command === 'undo') return s.canUndo && !s.playing;
 if (command === 'redo') return s.canRedo && !s.playing;
 if (command === 'pause') return s.playing;
 if (command === 'stop') return s.playing || s.canStop;
 if (command === 'play') return !s.playing;
 return !s.playing;
}
module.exports = Object.freeze({commands, normalizeState, commandEnabled});
