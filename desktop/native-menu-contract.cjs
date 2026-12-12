'use strict';
// Pure menu contract. No Electron or renderer dependencies.
const commands = Object.freeze([
 'new','open','save','save-as','undo','redo','preferences','export-pdf',
 'export-animatic','close-project','clear-recent','import-image','import-audio',
 'workspace-drawing','workspace-panel','workspace-timeline','workspace-pitch',
 'help','keyboard-shortcuts', ...['backward','forward'].flatMap(d=>Array.from({length:6},(_,n)=>`onion-${d}-${n}`)), 'export-png','export-camera-png','export-overlay-png','zoom-in','zoom-out','fit-canvas','safe-area','onion-toggle','play','pause','stop','first-panel','previous-panel','next-panel','last-panel'
]);
const known = new Set(commands);
const globalCommands = new Set(['new','open','preferences','clear-recent','help','keyboard-shortcuts']);
function normalizeState(value) {
 const state = Object.create(null);
 for (const key of ['project','busy','modal','playing','canUndo','canRedo','hasRecent'])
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
 if (command === 'undo') return s.canUndo && !s.playing;
 if (command === 'redo') return s.canRedo && !s.playing;
 if (command === 'pause' || command === 'stop') return s.playing;
 if (command === 'play') return !s.playing;
 return !s.playing;
}
module.exports = Object.freeze({commands, normalizeState, commandEnabled});
