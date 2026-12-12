import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import {createGuardedRendererDispatcher} from './guarded-renderer-dispatcher';
import {createGuardedRendererSession} from './guarded-renderer-session';
import {audioContext} from './audio-engine';
// One subscription per document, outside React StrictMode effect replay.
const guarded = window.desktop?.guardedExport;
if (guarded) {
  const dispatcher = createGuardedRendererDispatcher((project, identity) => createGuardedRendererSession(project, identity, audioContext()), message => guarded.reply(message));
  const unsubscribe = guarded.onRequest(request => { void dispatcher.handle(request); });
  window.addEventListener('pagehide', () => { unsubscribe(); void dispatcher.dispose().catch(() => {}); }, {once:true});
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
