import {copySequentialPanelCamera, pasteSequentialPanelCamera, type SequentialCameraClipboard} from './sequential-camera-clipboard';
import {readEmbeddedImage} from './image-import';
import PreferencesDialog from './PreferencesDialog';
import ProjectSettingsDialog from './ProjectSettingsDialog';
import {convertProjectSettings, retimeFrame, sameSettings, type ProjectSettings} from './project-settings';
import HelpAbout from './HelpAbout';
import StartupSplash from './StartupSplash';
import { loadPreferences, nextName } from './preferences';
import { preferredVideoFormat,savePreferredVideoFormat,suggestedExportStem,exportFilename,exportFilenameError,videoProgressLabel } from './export-workflow';
import { removeStoryboardPanel, removeStoryboardScene } from './model';
import { duplicateStoryboardPanel, duplicateStoryboardScene } from './structural-duplication';
import { lazy, Suspense } from 'react';
const PdfExportDialog=lazy(()=>import('./PdfExportDialog'));
const PerformanceDiagnostics=lazy(()=>import('./PerformanceDiagnostics'));
import { browserRecent,clearBrowserRecent,rememberBrowserProject,browserRecovery,snapshotBrowserProject,clearBrowserRecovery } from './browser-store';
import { exportAnimatic } from './animatic-export';
import {unifiedExportRoute} from './unified-export-route';
import {guardedDialogExport,PublishedCleanupPending,ExportCleanupPending} from './guarded-dialog-export';
import {exportFormats,exportProfile,extendedExportProfile,exportFormatStatus,EXTENDED_EXPORT_MAX_SECONDS,EXTENDED_EXPORT_MAX_FRAMES,GUARDED_EXPORT_MAX_SECONDS,GUARDED_EXPORT_MAX_FRAMES,GUARDED_ENCODED_OUTPUT_MAX_BYTES,type ExportFormat,type ExportCapabilities,DESKTOP_ENCODED_OUTPUT_MAX_BYTES} from './export-capabilities';
import { attachIsolatedStoryboardRenderer } from './isolated-electron-renderer';
import {createStaticFrameCache,type StaticFrameCache} from './static-frame-cache';
import AudioProperties from './AudioProperties';
import type { AudioSelection } from './AudioLanes';
import { audioContext, importAudio, releaseUnusedAudio, resetAudioCache } from './audio-engine';
import { makeAudioClip,makeAudioTrack,pruneAudioAssets,audioEnd,audioScheduleKey } from './audio-model';
import useAudioPlayback from './useAudioPlayback';
import PlaybackPreview from './PlaybackPreview';
import TransitionProperties from './TransitionProperties';
import { addTransition } from './transitions';
import { defaultOnion, skinCount, type OnionSettings } from './onion';
import PlaybackControls from './PlaybackControls';
import { defaultToolOptions, type ToolOptions, type Selected } from './artwork';
import type { ArtworkClipboard } from './artwork-clipboard';
import ToolProperties from './ToolProperties';
import ToolIcon, { toolTitles, type IconStyle } from './ToolIcon';
import { flattenLayer } from './render';
import CameraInspector from './CameraInspector';
import {resetCameraScope, deleteCameraKeyframe} from './camera-workflow';
import { setSequentialCameraOut, setSequentialFirstPanelIn, setSequentialStaticCamera, enableSequentialPanelAnimation, setSequentialIntermediateKey, deleteSequentialIntermediateKey, enableSequentialCameraStorage, assessLegacyCameraMigration, resolveCameraForPNGExport } from './sequential-camera';
import { putCameraKey, moveCameraKey, sceneStart, localPanelStart, copyPanelCamera, pastePanelCamera, copyPanelCameraOut, pasteCameraOutAsStart, resetPanelCamera, type PanelCameraClipboard, type CameraPose } from './camera';
import { cameraAt, type CameraKey } from './model';
import { Profiler, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { DrawingCanvas, Thumbnail, type Tool } from './Canvas';
import { allPanels, changeDuration, commit, commitChanged, duplicatePanel, editProject, editPanelLayers, findPanel, makeLayer, makePanel, makeProject, makeScene, newHistory, projectFrames, redo, sceneFrames, timecode, undo, type History, type Layer, type Panel, type Project, type Scene } from './model';
import { parseProject, serializeProject, serializeArtworkProject } from './project-format.js';
import { drawPanel, preloadImages } from './render';
import {resetImageCache} from './image-cache';
import { BUILD_LABEL, PRODUCT_NAME } from './build-info';
import {recordPerformance,diagnosticsEnabled} from './performance-diagnostics';
import DurationInput from './DurationInput';
import PanelBoard from './PanelBoard';
import MovePanelsDialog from './MovePanelsDialog';
import TimelineWorkspace from './TimelineWorkspace';
import { movePanels, moveScene, panelStart, panelAtFrame, type PanelMove } from './model';
import { movePanelByStep, moveSceneByStep, resolvePanelNavigation, type ReorderDirection, type PanelNavigation } from './structural-navigation';

type Workspace = 'Drawing' | 'Panel' | 'Timeline' | 'Pitch';
// Validate byte limits before committing an edit; reuse that serialization on
// the next render without retaining full JSON for every undo-history entry.
let textProject:Project|undefined,textValue='';
function projectText(project:Project, artworkCommit=false){if(textProject!==project){const text=artworkCommit?serializeArtworkProject(project,diagnosticsEnabled()?recordPerformance:undefined):serializeProject(project);textProject=project;textValue=text;}return textValue;}
const fileDownload = (text: string, name: string, type = 'application/json') => { const url = URL.createObjectURL(new Blob([text], { type })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
const resultValue = <T,>(result: { ok: true; value: T } | { ok: false; error: string }): T => { if (!result.ok) throw new Error(result.error); return result.value; };
function Button({ children, onClick, title, disabled, className = '' }: { children: ReactNode; onClick: () => void; title?: string; disabled?: boolean; className?: string }) { return <button className={className} onClick={onClick} title={title} disabled={disabled}>{children}</button>; }
function Numeric({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value)); useEffect(() => setText(String(value)), [value]);
  const apply = () => { const n = Number(text); if (Number.isInteger(n) && n >= min && n <= max) onChange(n); setText(String(value)); };
  return <label className="field"><span>{label}</span><input aria-label={label} type="number" value={text} min={min} max={max} onChange={e => setText(e.target.value)} onBlur={apply} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>;
}
function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null); useEffect(() => { ref.current?.showModal(); return () => ref.current?.close(); }, []);
  return <dialog ref={ref} onCancel={e => { e.preventDefault(); close(); }}><div className="dialog-head"><h2>{title}</h2><Button onClick={close} title="Close dialog">×</Button></div>{children}</dialog>;
}
export default function App() {
  const [history, setHistory] = useState<History | null>(null), project = history?.present;
  // Read-only renderer endpoint. The trusted main process still controls whether
  // FFmpeg sessions may start; normal Export Animatic remains unchanged.
  const [ffmpegAvailable, setFfmpegAvailable] = useState(false);
  useEffect(() => window.desktop?.isolatedExport?.onAvailability(setFfmpegAvailable), []);
  const [guardedRoute,setGuardedRoute]=useState(false);
  useEffect(()=>window.desktop?.guardedExport?.onRoute(setGuardedRoute),[]);
  const [capabilities,setCapabilities]=useState<ExportCapabilities>({webm:true,mp4:false,mov:false});
  const [selectedFormat,setSelectedFormat]=useState<ExportFormat>('webm');
  const [exportStem,setExportStem]=useState(''),[preferredFormat,setPreferredFormat]=useState<ExportFormat>(()=>{try{return preferredVideoFormat(localStorage);}catch{return 'webm';}});
  const [pngNaming,setPngNaming]=useState<{mode?:'camera'|'overlay';source:Project;panelId:string}|null>(null),[pngStem,setPngStem]=useState('');
  const [activeExportFormat,setActiveExportFormat]=useState<ExportFormat>('webm');
  const [activeExportRoute,setActiveExportRoute]=useState<'browser'|'legacy'|'guarded'>('browser');
  useEffect(()=>window.desktop?.isolatedExport?.onCapabilities?.(setCapabilities),[]);
  const isolatedProjectRef = useRef<Project | null>(null);
  const isolatedExportSnapshotRef = useRef<Project | null>(null);
  const isolatedFrameCacheRef = useRef<StaticFrameCache | null>(null);
  isolatedProjectRef.current = project ?? null;
  useEffect(() => {
    const channel = window.desktop?.isolatedExport;
    if (!channel) return;
    return attachIsolatedStoryboardRenderer(channel, () => isolatedExportSnapshotRef.current ?? isolatedProjectRef.current,capabilities.mp4&&capabilities.mov,p=>p===isolatedExportSnapshotRef.current?isolatedFrameCacheRef.current??undefined:undefined);
  }, [capabilities.mp4,capabilities.mov]);
  const [inspectorTab, setInspectorTab] = useState<'Tools'|'Camera'|'Panel'|'Layers'>('Panel');
  const [maskOutsideCamera,setMaskOutsideCamera] = useState(false);
  const [cameraClipboard,setCameraClipboard] = useState<PanelCameraClipboard|null>(null);
  const [sequentialCameraClipboard,setSequentialCameraClipboard] = useState<SequentialCameraClipboard|null>(null);
  const [cameraOutClipboard,setCameraOutClipboard] = useState<CameraPose|null>(null);
  const [cameraTarget,setCameraTarget] = useState<{panelId:string;endpoint:'in'|'out'|'intermediate';frame:number}|null>(null);
  const [workspace, setWorkspace] = useState<Workspace>('Drawing'), [selectedId, setSelectedId] = useState(''), [layerSelection, setLayerSelection] = useState<Record<string, string>>({});
  const [tool, setTool] = useState<Tool>('brush'), [color, setColor] = useState('#172b43'), [size, setSize] = useState(8), [zoom, setZoom] = useState(1), [canvasReset, setCanvasReset] = useState(0);
  const [savedText, setSavedText] = useState(''), [fileName, setFileName] = useState(''), [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [preferences, setPreferences] = useState(loadPreferences);
  const [settingsSource,setSettingsSource]=useState<Project|null>(null);
  const [showPdf,setShowPdf]=useState(false),[showPerformance,setShowPerformance]=useState(false);
  const [showNew, setShowNew] = useState(false), [showPreferences, setShowPreferences] = useState(false), [showHelp,setShowHelp]=useState(false), [helpCategory,setHelpCategory]=useState('All');
  const [confirm, setConfirm] = useState<{ message: string; resolve: (yes: boolean) => void } | null>(null);
  const [recent, setRecent] = useState<{ id: string; name: string }[]>([]), [recovery, setRecovery] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('Untitled storyboard'), [newSubtitle, setNewSubtitle] = useState(''), [newWidth, setNewWidth] = useState(preferences.defaultWidth), [newHeight, setNewHeight] = useState(preferences.defaultHeight), [newFps, setNewFps] = useState(preferences.defaultFps);
  const [onion,setOnion]=useState<OnionSettings>(()=>{try{const p=JSON.parse(localStorage.getItem('innovent.onion')||'null');return p?{enabled:p.enabled===true,backward:skinCount(p.backward),forward:skinCount(p.forward)}:defaultOnion;}catch{return defaultOnion;}});
  useEffect(()=>{try{localStorage.setItem('innovent.onion',JSON.stringify(onion));}catch{}},[onion]);
  const [audioSelection,setAudioSelection]=useState<AudioSelection|null>(null),[importingAudio,setImportingAudio]=useState(false);
  useEffect(()=>{if(project)releaseUnusedAudio(project.audioAssets);},[project]);
  const audioInput=useRef<HTMLInputElement>(null);
  const guardedRecovery=useRef<string|null>(null);
  const [guardedProgressLabel,setGuardedProgressLabel]=useState<string|null>(null);
  const [guardedCancelling,setGuardedCancelling]=useState(false);
  const [exportProgress,setExportProgress]=useState<number|null>(null),exportAbort=useRef<AbortController|null>(null);
  const [showExportFormats,setShowExportFormats]=useState(false);
  const [transitionId,setTransitionId]=useState('');
  const transition=project?.transitions.find(t=>t.id===transitionId);
  const [drawingPreview,setDrawingPreview]=useState(false);
  const [playing, setPlaying] = useState(false), [playFrame, setPlayFrame] = useState(0);
  const [timelineSeekRevision, setTimelineSeekRevision] = useState(0);
  const [toolOptions,setToolOptions]=useState<ToolOptions>({...defaultToolOptions,selectionMode:preferences.selectionMode,gap:preferences.gap}),[artSelection,setArtSelection]=useState<Selected[]>([]),[artClipboard,setArtClipboard]=useState<ArtworkClipboard>([]),[artCommand,setArtCommand]=useState({seq:0,op:''}),[viewRotation,setViewRotation]=useState(0),[newLayerKind,setNewLayerKind]=useState<'vector'|'bitmap'>(preferences.defaultLayerKind);
  const [selectedPanels, setSelectedPanels] = useState<string[]>([]), [showMove, setShowMove] = useState(false);
  const openInput = useRef<HTMLInputElement>(null), imageInput = useRef<HTMLInputElement>(null), savedRef = useRef(savedText), latest = useRef(project), historyRef = useRef(history), busyRef = useRef(false), projectInstallEpoch=useRef(0);
  latest.current = project; historyRef.current = history; savedRef.current = savedText;
  const selected = project ? findPanel(project, selectedId) || allPanels(project)[0] : undefined;
  const panel = selected?.panel, scene = selected?.scene;
  const cameraFrame = scene && project ? Math.max(0,Math.min(sceneFrames(scene)-1,playFrame-sceneStart(project,scene))) : 0;
  const activeCameraTarget = panel && scene && cameraTarget?.panelId===panel.id && cameraTarget.frame>=localPanelStart(scene,panel) && cameraTarget.frame<=localPanelStart(scene,panel)+panel.duration-1 ? cameraTarget : null;
  const cameraEditFrame = activeCameraTarget?.frame ?? cameraFrame;
  const layerId = panel ? layerSelection[panel.id] || panel.layers.at(-1)!.id : '';
  const layer = panel?.layers.find(l => l.id === layerId) || panel?.layers.at(-1);
  const currentText = useMemo(()=>project ? projectText(project) : '',[project]), dirty = !!project && currentText !== savedText;
  const report = useCallback((text: string) => setMessage(text), []);
  const ask = (message: string) => new Promise<boolean>(resolve => setConfirm({ message, resolve }));
  const confirmDiscard = async () => !latest.current || serializeProject(latest.current) === savedRef.current || await ask('Discard unsaved changes to the current project? A saved file will remain unchanged.');
  const refreshRecent = async () => { try { if (window.desktop) setRecent(resultValue(await window.desktop.recent())); else setRecent((await browserRecent()).map((r: { id: string; name: string }) => ({ id: r.id, name: r.name }))); } catch {} };
  useEffect(() => {
    refreshRecent();
    (async () => { try { if (window.desktop) setRecovery(resultValue(await window.desktop.recovery())?.title || null); else { const raw = await browserRecovery(); if (raw) setRecovery(parseProject(raw).title); } } catch {} })();
  }, []);
  useEffect(()=>{setNewLayerKind(preferences.defaultLayerKind);},[preferences.defaultLayerKind]);
  useEffect(()=>{setToolOptions(o=>({...o,selectionMode:preferences.selectionMode,gap:preferences.gap}));},[preferences.selectionMode,preferences.gap]);
  useEffect(()=>{if(project&&preferences.rememberWorkspace)try{localStorage.setItem('iinnovent.workspace',workspace);}catch{}},[workspace,project?.id,preferences.rememberWorkspace]);
  useEffect(() => { try { localStorage.setItem('innovent.preferences', JSON.stringify(preferences)); } catch { report('Preferences could not be stored on this device.'); } }, [preferences]);
  useEffect(() => { window.desktop?.setDirty(dirty); }, [dirty]);
  useEffect(() => {
    let previous = '';
    const start=scene&&panel?localPanelStart(scene,panel):0;
    const cameraState=scene&&panel?scene.sequentialCamera?.panels[panel.id]:undefined;
    const keys=cameraState?.mode==='animated'?cameraState.keys:[];
    const endpoint=activeCameraTarget?.endpoint??null;
    const local=cameraEditFrame-start;
    const currentLocal=Math.floor(cameraFrame-start);
    const intermediate=!!panel&&endpoint==='intermediate'&&keys.some(k=>k.frame===local&&local>0&&local<panel.duration-1);
    const legacyKey=!!scene?.camera.some(k=>k.frame===cameraEditFrame);
    const canDeleteCameraKey=!!panel&&(scene?.sequentialCamera?intermediate||(endpoint==='out'&&keys.some(k=>k.frame===panel.duration-1)):legacyKey);
    const canResetCameraKey=!!panel&&(scene?.sequentialCamera?(endpoint==='in'&&scene.panels[0]?.id===panel.id)||(endpoint==='out'&&cameraState?.mode==='animated')||intermediate||cameraState?.mode==='static'||cameraState?.mode==='break':legacyKey);
    const publish = () => {
      const focus=document.activeElement;
      const typing=focus instanceof HTMLElement&&(focus.matches('input,textarea,select')||focus.isContentEditable||!!focus.closest('[contenteditable="true"]'));
      const artworkContext=workspace==='Drawing'&&!drawingPreview&&!!panel&&['select','contour','pencil-editor','text'].includes(tool)&&!typing;
      const state = {
      project: !!project, busy: busy || busyRef.current || importingAudio || exportProgress !== null,
      modal: !!document.querySelector('dialog[open]') || !!settingsSource || showNew || showPreferences || showHelp || showPdf || showExportFormats || !!pngNaming || showMove || !!confirm,
      playing, canUndo: !!history?.past.length, canRedo: !!history?.future.length, hasRecent: recent.length > 0,
      artworkContext,canCopyArtwork:artworkContext&&artSelection.length>0,
      canPasteArtwork:artworkContext&&artClipboard.length>0&&!!layer&&layer.visible&&!layer.locked,
      hasPanel:!!panel,hasLayer:!!layer,canDeletePanel:!!scene&&scene.panels.length>1,canDeleteScene:!!scene&&!!project&&project.scenes.length>1,
       canMovePanelEarlier:!!scene&&!!panel&&scene.panels.findIndex(p=>p.id===panel.id)>0,
       canMovePanelLater:!!scene&&!!panel&&scene.panels.findIndex(p=>p.id===panel.id)<scene.panels.length-1,
       canMoveSceneEarlier:!!project&&!!scene&&project.scenes.findIndex(s=>s.id===scene.id)>0,
       canMoveSceneLater:!!project&&!!scene&&project.scenes.findIndex(s=>s.id===scene.id)<project.scenes.length-1,
      canAddTransition:!!project&&!!panel&&panel.duration>=2&&allPanels(project).at(-1)?.panel.id!==panel.id,
      hasTransition:!!transition,canDeleteLayer:!!layer&&!layer.locked&&!!panel&&panel.layers.length>1,
      canMoveLayer:!!layer&&!!panel&&panel.layers.at(-1)?.id!==layer.id,
      canFlattenLayer:!!layer&&!layer.locked&&layer.kind!=='bitmap',
      canAnimateCamera:!!scene?.sequentialCamera&&!!panel&&panel.duration>=2&&cameraState?.mode!=='animated',
      canAddCameraKey:!!panel&&cameraState?.mode==='animated'&&currentLocal>0&&currentLocal<panel.duration-1&&!keys.some(k=>k.frame===currentLocal),
      canDeleteCameraKey,canResetCameraKey,
      canAddAudioTrack:!!project&&project.audioTracks.length<32,
      hasAudioTrack:!!project?.audioTracks.some(t=>t.id===audioSelection?.trackId),
      hasAudioClip:!!project?.audioTracks.some(t=>t.id===audioSelection?.trackId&&t.clips.some(c=>c.id===audioSelection?.clipId)),
      canStop:playing||playFrame>0
      };
      const signature = JSON.stringify(state);
      if (signature !== previous) { previous = signature; window.desktop?.setMenuState?.(state); }
    };
    if (!window.desktop?.setMenuState) return;
    publish();
    const observer = new MutationObserver(publish);
    observer.observe(document.body, {subtree:true,childList:true,attributes:true,attributeFilter:['open']});
    document.addEventListener('focusin',publish);
    document.addEventListener('focusout',publish);
    return () => {observer.disconnect();document.removeEventListener('focusin',publish);document.removeEventListener('focusout',publish);};
  }, [project, busy, importingAudio, exportProgress, settingsSource, showNew, showPreferences, showHelp, showPdf, showExportFormats, pngNaming, showMove, confirm, playing, history, recent, panel, scene, layer, transition, cameraFrame, cameraEditFrame, activeCameraTarget, audioSelection, playFrame, workspace, drawingPreview, tool, artSelection, artClipboard]);
  useEffect(() => { const timer = setTimeout(() => setMessage(''), 7000); return () => clearTimeout(timer); }, [message]);
  useEffect(() => {
    const prevent = (event: BeforeUnloadEvent) => { if (latest.current && serializeProject(latest.current) !== savedRef.current) { event.preventDefault(); event.returnValue = ''; } };
    if (!window.desktop) window.addEventListener('beforeunload', prevent); return () => window.removeEventListener('beforeunload', prevent);
  }, []);
  useEffect(() => {
    if (!project) return;
    if (!dirty) { if (window.desktop) window.desktop.discardRecovery().catch(() => {}); else void clearBrowserRecovery().catch(()=>{}); return; }
    if(workspace==='Pitch'&&!preferences.recoverInPitch)return;
    const timer = setTimeout(async () => { try { if (window.desktop) resultValue(await window.desktop.snapshot(currentText)); else await snapshotBrowserProject(currentText); } catch { report('Recovery snapshot could not be stored. Save the project to a file.'); } }, preferences.autosaveSeconds * 1000);
    return () => clearTimeout(timer);
  }, [currentText, dirty, preferences.autosaveSeconds,preferences.recoverInPitch,workspace]);
  const cameraStructureNoticeShown = useRef(false);
  const transitionNotice=(before:Project,after:Project)=>{const structural=allPanels(before).map(e=>e.panel.id).join(',')!==allPanels(after).map(e=>e.panel.id).join(',');const removed=before.transitions.filter(t=>!after.transitions.some(n=>n.id===t.id));if(structural&&!removed.length&&before.scenes.some(s=>s.camera.length)&&!cameraStructureNoticeShown.current){cameraStructureNoticeShown.current=true;report('Camera motion stays with each panel; boundary keys may be added. Audio stays at absolute project times. Undo restores the edit.');}if(structural&&removed.length)report(`${removed.length} transition(s) removed because their panels are no longer adjacent. Undo restores them.`);else if(before.transitions.some(t=>after.transitions.some(n=>n.id===t.id&&n.duration<t.duration)&&findPanel(before,t.fromId)?.panel.duration!==findPanel(after,t.fromId)?.panel.duration)||(!structural&&removed.length&&removed.some(t=>findPanel(after,t.fromId)?.panel.duration===1)))report('Transition duration adjusted to fit the shortened panel; a one-frame panel cannot contain a transition. Undo restores it.');};
  const edit = (fn: (draft: Project) => void, prepared?: (project: Project) => Project) => { setPlaying(false); try {
    const h=historyRef.current;if(!h)return false;
    const profiling=diagnosticsEnabled(),started=profiling?performance.now():0;
    const beforeText=projectText(h.present);
    const cloneAt=profiling?performance.now():0;
    const proposed=prepared?prepared(h.present):editProject(h.present,fn);
    if(profiling){recordPerformance('Artwork commit: prepare and validate',performance.now()-cloneAt);recordPerformance('Artwork commit: prior project text lookup',cloneAt-started);}
    const serializedAt=profiling?performance.now():0;
    const nextText=projectText(proposed,!!prepared);
    if(profiling)recordPerformance('Artwork commit: serialize',performance.now()-serializedAt);
    if(beforeText===nextText)return true;
    const historyAt=profiling?performance.now():0;
    const next=commitChanged(h,proposed,preferences.undoLevels);
    transitionNotice(h.present,next.present);
    historyRef.current=next;latest.current=next.present;setHistory(next);
    if(profiling){recordPerformance('Artwork commit: history and state enqueue',performance.now()-historyAt);recordPerformance('Artwork commit: state/history setup',performance.now()-started);}
    return true;
  }catch(e){report((e as Error).message);return false;} };
  const editPanel = (fn: (p: Panel, s: Scene) => void, id = panel?.id) => edit(p => { const found = findPanel(p, id!); if (found) fn(found.panel, found.scene); });
  const editLayer = (fn: (l: Layer) => void, panelId = panel?.id, id = layer?.id) => editPanel(p => { const l = p.layers.find(l => l.id === id); if (l) fn(l); }, panelId);
  const select = (id: string, selectedLayer?: string) => {
    const profiling=diagnosticsEnabled(),started=profiling?performance.now():0;
    const prior=selectedId,from=latest.current?allPanels(latest.current).findIndex(e=>e.panel.id===prior):-1;
    const to=latest.current?allPanels(latest.current).findIndex(e=>e.panel.id===id):-1;
    setAudioSelection(null); setTransitionId(''); setDrawingPreview(false); setPlaying(false); setCameraTarget(null); setSelectedId(id);
    if (latest.current) setPlayFrame(panelStart(latest.current, id));
    if (selectedLayer) setLayerSelection(prev => ({ ...prev, [id]: selectedLayer }));
    if(profiling&&prior!==id){
      recordPerformance('Panel navigation: handler',performance.now()-started);
      // Identifies the selected destination and whether the jump crossed scenes.
      const fromScene=latest.current?.scenes.findIndex(s=>s.panels.some(p=>p.id===prior))??-1;
      const toScene=latest.current?.scenes.findIndex(s=>s.panels.some(p=>p.id===id))??-1;
      recordPerformance(fromScene!==toScene?'Panel navigation: cross-scene jump':'Panel navigation: same-scene jump',Math.abs(to-from));
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        if(diagnosticsEnabled())recordPerformance('Panel navigation: click to second frame',performance.now()-started);
      }));
    }
  };
  const install = (value: Project, name: string, clean: boolean) => { projectInstallEpoch.current++; resetImageCache(); resetAudioCache(); setArtClipboard([]); setArtSelection([]); setAudioSelection(null); setTransitionId(''); const h = newHistory(value); historyRef.current = h; latest.current = value; savedRef.current = clean ? serializeProject(value) : ''; setHistory(h); setSelectedId(allPanels(value)[0].panel.id); setSelectedPanels([]); setShowMove(false); setLayerSelection({}); setSavedText(clean ? serializeProject(value) : ''); setFileName(name); let restored='Drawing';if(preferences.rememberWorkspace)try{const v=localStorage.getItem('iinnovent.workspace');if(['Drawing','Panel','Timeline','Pitch'].includes(v||''))restored=v!;}catch{}setWorkspace(restored as Workspace); setDrawingPreview(false); setPlaying(false); setPlayFrame(0); setRecovery(null); setZoom(1); };
  const save = async (saveAs = false, closeAfter = false): Promise<boolean> => {
    if(document.activeElement instanceof HTMLElement&&document.activeElement.matches('.inline-art-text'))document.activeElement.blur();
    const value = latest.current; if (!value || busyRef.current) { if(closeAfter) window.desktop?.cancelClose(); return false; }
    busyRef.current = true; setBusy(true);
    try {
      const text = projectText(value);
      if (window.desktop) { const result = resultValue(await window.desktop.save(text, saveAs)); if (!result) { if(closeAfter) window.desktop.cancelClose(); return false; } setFileName(result.name); }
      else {
        const name = `${value.title.replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 100) || 'Storyboard'}.issb`; fileDownload(text, name); setFileName(name);
        try { await rememberBrowserProject({id:value.id,name,text}); } catch { report('File downloaded. Browser project storage is full.'); }
      }
      savedRef.current = text; setSavedText(text); await refreshRecent();
      if (window.desktop) { resultValue(await window.desktop.discardRecovery()); window.desktop.setDirty(!!latest.current && serializeProject(latest.current) !== text); }
      else await clearBrowserRecovery().catch(()=>{});
      report(window.desktop ? 'Project saved.' : 'Project file downloaded.');
      if (closeAfter && window.desktop) window.desktop.closeAfterSave();
      return true;
    } catch (e) { if(closeAfter) window.desktop?.cancelClose(); report((e as Error).message); return false; } finally { busyRef.current = false; setBusy(false); }
  };
  const open = async (recentId?: string) => {
    if (busyRef.current || !await confirmDiscard()) return;
    if (!window.desktop && !recentId) { openInput.current?.click(); return; }
    busyRef.current = true; setBusy(true);
    try {
      let value: { text: string; name: string } | null;
      if (window.desktop) value = resultValue(recentId ? await window.desktop.openRecent(recentId) : await window.desktop.open());
      else value = (await browserRecent()).find((r: { id: string }) => r.id === recentId) || null;
      if (value) { const parsed = parseProject(value.text); install(parsed, value.name, true); report('Project opened.'); await refreshRecent(); }
    } catch (e) { report((e as Error).message); } finally { busyRef.current = false; setBusy(false); }
  };
  const clearRecent = async () => {
    if(busyRef.current || recent.length===0 || !await ask('Clear the recent-project list? This removes shortcuts only. Your saved project files and recovery data will not be deleted.'))return;
    busyRef.current=true;setBusy(true);
    try {
      if(window.desktop) resultValue(await window.desktop.clearRecent());
      else await clearBrowserRecent();
      await refreshRecent();
      report('Recent projects cleared. Project files were not deleted.');
    } catch(e) {report((e as Error).message);}
    finally {busyRef.current=false;setBusy(false);}
  };
  const beginNew = async () => { if (!busyRef.current && await confirmDiscard()){setNewWidth(preferences.defaultWidth);setNewHeight(preferences.defaultHeight);setNewFps(preferences.defaultFps);setShowNew(true);} };
  const create = async () => { try { const value = makeProject(newTitle.trim() || 'Untitled storyboard', newWidth, newHeight, newFps, newSubtitle); value.scenes[0].name=nextName('Scene',[],preferences.sceneDigits,preferences.sceneIncrement);value.scenes[0].panels[0].name=nextName('Panel',[],preferences.panelDigits);value.scenes[0].panels[0].layers[0].kind=preferences.defaultLayerKind;value.scenes[0].panels[0].duration = preferences.defaultSeconds * newFps; if (window.desktop) resultValue(await window.desktop.newProject()); const sequential=enableSequentialCameraStorage(value,value.scenes[0].id); install(sequential, '', false); setShowNew(false); report('Project created with sequential camera enabled.'); } catch (e) { report((e as Error).message); } };
  const refreshSettingsView=(before:Project,after:Project)=>{
    setCameraTarget(null);setArtSelection([]);setCanvasReset(n=>n+1);
    setTimelineSeekRevision(n=>n+1);
    const frame=Math.max(0,Math.min(projectFrames(after)-1,retimeFrame(playFrame,before.fps,after.fps)));
    setPlayFrame(frame);setSelectedId(panelAtFrame(after,frame).panel.id);
  };
  const historyAction = (direction: 'undo' | 'redo') => { const h = historyRef.current; if (h) { const next = direction === 'undo' ? undo(h) : redo(h); historyRef.current = next; latest.current = next.present; setHistory(next); setPlaying(false); if(!sameSettings(h.present,next.present))refreshSettingsView(h.present,next.present); } };
  const openProjectSettings=()=>{
    if(!latest.current||busyRef.current||busy||importingAudio||exportProgress!==null||playing||guardedRecovery.current||document.querySelector('dialog[open], .stage-area[aria-busy="true"]'))return;
    setSettingsSource(latest.current);
  };
  const applyProjectSettings=(settings:ProjectSettings)=>{
    const h=historyRef.current;
    if(!h||h.present!==settingsSource||latest.current!==settingsSource||busyRef.current||busy||playing||importingAudio||exportProgress!==null||guardedRecovery.current||document.querySelector('.stage-area[aria-busy="true"]'))
      throw new Error('The project or application state changed. Close Project Settings and try again.');
    const next=convertProjectSettings(h.present,settings);
    if(next!==h.present){
      projectText(next);
      const committed=commitChanged(h,next,preferences.undoLevels);
      historyRef.current=committed;latest.current=next;setHistory(committed);
      setPlaying(false);refreshSettingsView(h.present,next);
      report('Project settings applied. Undo restores the previous project.');
    }
    setSettingsSource(null);
  };
  useEffect(() => { if (!project) return; if (!findPanel(project, selectedId)) setSelectedId(allPanels(project)[0].panel.id); if (panel && !panel.layers.some(l => l.id === layerId)) setLayerSelection(prev => ({ ...prev, [panel.id]: panel.layers.at(-1)!.id })); }, [project, selectedId, layerId]);
  const actions = useRef<(action: string) => void>(() => {});
  actions.current = (action) => { if (action !== 'save-and-close' && (document.querySelector('dialog[open]') || busyRef.current || busy || importingAudio || exportProgress !== null)) return; if (action === 'new') void beginNew(); if (action === 'open') void open(); if (action === 'save') void save(); if(action==='export-pdf'&&project){setPlaying(false);setShowPdf(true);} if (action === 'save-as') void save(true); if (action === 'save-and-close') void save(false, true); if (['art-cut','art-copy','art-paste','art-paste-in-place','art-select-all'].includes(action)) { if (workspace==='Drawing' && !drawingPreview && panel && ['select','contour','pencil-editor','text'].includes(tool)) setArtCommand(c=>({seq:c.seq+1,op:action.slice(4)})); return; } if (action === 'undo' || action === 'redo') historyAction(action); if (action === 'preferences') setShowPreferences(true); if(action==='performance-diagnostics')setShowPerformance(v=>!v); if (action === 'toggle-play') togglePlay();
    if (action === 'help' || action === 'keyboard-shortcuts') { setHelpCategory(action === 'help' ? 'All' : 'Drawing'); setShowHelp(true); }
    if (busyRef.current || busy || importingAudio || exportProgress !== null) return;
    if (action.startsWith('open-recent:')) { const id = action.slice(12); if (id) void open(id); return; }
    if (action === 'clear-recent') void clearRecent();
    if (!project) return;
    if (action === 'export-animatic') openExportFormats();
    if (action === 'export-png') void exportPNG();
    if (action === 'export-camera-png') void exportPNG('camera');
    if (action === 'export-overlay-png') void exportPNG('overlay');
    const workspaceTargets: Record<string, Workspace> = {'workspace-drawing':'Drawing','workspace-panel':'Panel','workspace-timeline':'Timeline','workspace-pitch':'Pitch'};
    const target = Object.hasOwn(workspaceTargets,action)?workspaceTargets[action]:undefined;
    if (target) { setPlaying(false); setDrawingPreview(false); setWorkspace(target); if (target === 'Pitch' && panel) { const ps = allPanels(project), index = ps.findIndex(p => p.panel.id === panel.id); setPlayFrame(ps.slice(0,index).reduce((n,p)=>n+p.panel.duration,0)); } }
    if (action === 'zoom-in') setZoom(z=>Math.min(3,z+0.25));
    if (action === 'zoom-out') setZoom(z=>Math.max(0.25,z-0.25));
    if (action === 'fit-canvas') { setZoom(1); setViewRotation(0); setCanvasReset(n=>n+1); }
    if (action === 'safe-area') setPreferences(p=>({...p,guides:!p.guides}));
    if (action === 'onion-toggle') setOnion(o=>({...o,enabled:!o.enabled}));
    if (action === 'import-audio'||action==='sound-import-audio') audioInput.current?.click();
    if (action === 'import-image') imageInput.current?.click();
    if(action==='play'&&!playing){togglePlay();return;}
    if(action==='pause'&&playing){togglePlay();return;}
    if(action==='stop'){stopPlayback();return;}
    if (playing) return;
    if(['first-panel','previous-panel','next-panel','last-panel'].includes(action)){
      navigatePanel(action==='first-panel'?'first':action==='last-panel'?'last':action==='previous-panel'?'previous':'next');return;
    }
    if(action==='new-audio-track'&&project.audioTracks.length<32)addAudioTrack();
    if(action==='new-track-imports')setAudioSelection(null);
    if(action==='delete-audio-track')void deleteAudioTrack();
    const menuTrack=project.audioTracks.find(t=>t.id===audioSelection?.trackId);
    const menuClip=menuTrack?.clips.find(c=>c.id===audioSelection?.clipId);
    if(menuTrack&&action==='mute-audio-track')audioEdit(p=>{const t=p.audioTracks.find(t=>t.id===menuTrack.id);if(t)t.mute=!t.mute;});
    if(menuTrack&&menuClip&&action==='delete-audio-clip'){
      audioEdit(p=>{const t=p.audioTracks.find(t=>t.id===menuTrack.id);if(t)t.clips=t.clips.filter(c=>c.id!==menuClip.id);pruneAudioAssets(p);});
      selectAudio({trackId:menuTrack.id});
    }
    if(menuTrack&&action==='audio-volume')requestAnimationFrame(()=>document.querySelector<HTMLInputElement>(menuClip?'input[aria-label="Audio clip volume"]':'input[aria-label="Audio track volume"]')?.focus());
    if (action === 'new-scene') addScene();
    if (action === 'new-panel') addPanel();
    if (action === 'duplicate-panel') duplicateActivePanel();
    if (action === 'duplicate-scene') duplicateActiveScene();
    if (action === 'move-panel-earlier' && panel) reorderPanelStep(panel.id,'earlier');
    if (action === 'move-panel-later' && panel) reorderPanelStep(panel.id,'later');
    if (action === 'move-scene-earlier' && scene) reorderSceneStep(scene.id,'earlier');
    if (action === 'move-scene-later' && scene) reorderSceneStep(scene.id,'later');
    if (action === 'delete-panel') void removePanel();
    if (action === 'delete-scene') void removeScene();
    if (action === 'add-transition' && panel && panel.duration >= 2 && allPanels(project).at(-1)?.panel.id !== panel.id) createTransition();
    if (action === 'remove-transition' && transition) deleteTransition();
    if (action === 'new-vector-layer') addLayer(panel?.id,'vector');
    if (action === 'new-bitmap-layer') addLayer(panel?.id,'bitmap');
    if (['rename-scene','rename-panel','panel-duration','rename-layer','layer-opacity'].includes(action)) {
      setAudioSelection(null); setTransitionId('');
      const layerField = action==='rename-layer'||action==='layer-opacity';
      setInspectorTab(layerField?'Layers':'Panel');
      const selectedLayerId=layer?.id;
      requestAnimationFrame(()=>{
        const label=action==='rename-scene'?'Scene name':action==='rename-panel'?'Panel name':action==='layer-opacity'?'Layer opacity':'';
        const field=action==='rename-layer'
          ? Array.from(document.querySelectorAll<HTMLInputElement>('.layer-row.active input')).find(input=>!!selectedLayerId)
          : label ? document.querySelector<HTMLInputElement>('input[aria-label="'+label+'"]')
          : document.querySelector<HTMLInputElement>('.inspector-scroll input[aria-label="Duration in seconds"], .inspector-scroll input[aria-label="Duration in frames"]');
        field?.focus(); if(field?.type==='text')field.select();
      });
    }
    if (action==='edit-transition' && transition) { selectTransition(transition.id); requestAnimationFrame(()=>document.querySelector<HTMLElement>('.inspector-scroll select, .inspector-scroll input')?.focus()); }
    if (layer && panel) {
      if(action==='layer-lock') editLayer(l=>{l.locked=!l.locked;});
      if(action==='layer-visibility') editLayer(l=>{l.visible=!l.visible;});
      if(action==='layer-up' && panel.layers.at(-1)?.id!==layer.id) editPanel(p=>{const n=p.layers.findIndex(l=>l.id===layer.id);if(n>=0&&n<p.layers.length-1)[p.layers[n],p.layers[n+1]]=[p.layers[n+1],p.layers[n]];});
      if(action==='delete-layer' && !layer.locked && panel.layers.length>1) void (async()=>{if(await ask(`Delete layer “${layer.name}”? You can undo this.`))editPanel(p=>{if(p.layers.length>1&&p.layers.some(l=>l.id===layer.id&&!l.locked))p.layers=p.layers.filter(l=>l.id!==layer.id);},panel.id);})();
      if(action==='flatten-layer' && !layer.locked && layer.kind!=='bitmap') void (async()=>{try{const bitmap=await flattenLayer(layer,project);if(latest.current?.id!==project.id)return;editPanel(p=>{const n=p.layers.findIndex(l=>l.id===layer.id);if(n>=0&&!p.layers[n].locked)p.layers[n]=bitmap;},panel.id);}catch(e){report((e as Error).message);}})();
    }
    if (action.startsWith('camera-') && scene && panel) {
      setAudioSelection(null);setTransitionId('');setWorkspace('Drawing');setTool('camera');setInspectorTab('Camera');setDrawingPreview(false);
      const start=localPanelStart(scene,panel), end=start+panel.duration-1;
      const state=scene.sequentialCamera?.panels[panel.id];
      const keys=state?.mode==='animated'?state.keys:[];
      const endpoint=activeCameraTarget?.endpoint??null;
      const local=cameraEditFrame-start;
      const intermediate=endpoint==='intermediate'&&keys.some(k=>k.frame===local&&local>0&&local<panel.duration-1);
      const first=scene.panels[0]?.id===panel.id;
      const canDelete=scene.sequentialCamera?intermediate||(endpoint==='out'&&keys.some(k=>k.frame===panel.duration-1)):scene.camera.some(k=>k.frame===cameraEditFrame);
      const canReset=scene.sequentialCamera?(endpoint==='in'&&first)||(endpoint==='out'&&state?.mode==='animated')||intermediate||state?.mode==='static'||state?.mode==='break':canDelete;
      if(action==='camera-in'||action==='camera-out'){
        const edge=action==='camera-in'?'in':'out', frame=edge==='in'?start:end;
        seek(sceneStart(project,scene)+frame);
        if(!scene.sequentialCamera||edge==='out'||first)setCameraTarget({panelId:panel.id,endpoint:edge,frame});
      }
      if(action==='camera-animate'&&scene.sequentialCamera&&panel.duration>=2&&state?.mode!=='animated'){
        try{installEdit(enableSequentialPanelAnimation(latest.current!,scene.id,panel.id));}catch(e){report((e as Error).message);}
      }
      if(action==='camera-add-key'&&state?.mode==='animated'){
        const frame=Math.floor(cameraFrame-start);
        if(frame>0&&frame<panel.duration-1&&!keys.some(k=>k.frame===frame))try{installEdit(setSequentialIntermediateKey(latest.current!,scene.id,panel.id,frame));setPlayFrame(playFrame);}catch(e){report((e as Error).message);}
      }
      if(action==='camera-delete-key'&&canDelete)void(async()=>{try{
        if(scene.sequentialCamera&&endpoint==='out'&&!(await ask('Delete this explicit OUT key? Downstream panels may inherit a different final pose. You can undo this.')))return;
        if(latest.current?.id!==project.id)return;
        installEdit(deleteCameraKeyframe(latest.current,scene.id,panel.id,endpoint,cameraEditFrame));setCameraTarget(null);
      }catch(e){report((e as Error).message);}})();
      if(action==='camera-reset-key'||action==='camera-reset-panel'||action==='camera-reset-scene')void(async()=>{try{
        const scope=action==='camera-reset-key'?'key':action==='camera-reset-panel'?'panel':'scene';
        if(scope==='key'&&!canReset)return;
        if(scope==='scene'&&!(await ask('Reset the entire scene camera to the default framing? All scene camera animations will be cleared. You can undo this.')))return;
        if(latest.current?.id!==project.id)return;
        installEdit(resetCameraScope(latest.current,scene.id,panel.id,scope,endpoint,cameraEditFrame));setCameraTarget(null);
      }catch(e){report((e as Error).message);}})();
    }
    const menuTool = action==='camera-select-tool'?'camera':action.startsWith('tool-') ? action.slice(5) : '';
    if (['select','select-color','brush','pencil','contour','pencil-editor','eraser','bucket','shape','text','picker','hand','zoom','rotate-view','camera'].includes(menuTool)) {
      const t = menuTool as Tool;
      setTool(t); setInspectorTab(t==='camera'?'Camera':'Tools'); setAudioSelection(null); setDrawingPreview(false); setPlaying(false); setWorkspace('Drawing');
    }
    const onionCount = /^onion-(backward|forward)-([0-5])$/.exec(action);
    if (onionCount) setOnion(o=>({...o,[onionCount[1]]:Number(onionCount[2])}));
 };
  useEffect(() => { const unsubscribe = window.desktop?.onAction(action => actions.current(action)); const audio=()=>actions.current('import-audio'); const image=()=>actions.current('import-image'); window.addEventListener('native-menu-import-audio',audio); window.addEventListener('native-menu-import-image',image); window.desktop?.rendererReady(); return ()=>{unsubscribe?.();window.removeEventListener('native-menu-import-audio',audio);window.removeEventListener('native-menu-import-image',image);}; }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && (e.target.matches('input, textarea, select') || e.target.isContentEditable)) { if (!window.desktop && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); (e.target as HTMLElement).blur(); actions.current(e.shiftKey ? 'save-as' : 'save'); } return; }
      if ((e.metaKey || e.ctrlKey) && !window.desktop && workspace==='Drawing' && !drawingPreview && ['select','contour','pencil-editor','text'].includes(tool)) {
        const key=e.key.toLowerCase();
        const op=key==='x'?'cut':key==='c'?'copy':key==='a'?'select-all':key==='v'?(e.shiftKey?'paste-in-place':'paste'):null;
        if(op){e.preventDefault();actions.current('art-'+op);return;}
      }
      if(workspace==='Panel'&&e.altKey&&e.shiftKey&&!e.metaKey&&!e.ctrlKey){
        const action=e.key==='ArrowUp'?'move-panel-earlier':e.key==='ArrowDown'?'move-panel-later':e.key==='ArrowLeft'?'move-scene-earlier':e.key==='ArrowRight'?'move-scene-later':null;
        if(action){e.preventDefault();actions.current(action);return;}
      }
      if (e.metaKey || e.ctrlKey) { const action = { s: e.shiftKey ? 'save-as' : 'save', o: 'open', n: 'new', z: e.shiftKey ? 'redo' : 'undo' }[e.key.toLowerCase()]; if (action && !window.desktop) { e.preventDefault(); actions.current(action); } return; }
      if (document.querySelector('dialog[open]')) return;
      const t = { v:'select', b:'brush', p:'pencil', t:'text', e:'eraser', f:'bucket', u:'shape', i:'picker', h:'hand', c:'camera', r:'rotate-view', z:'zoom' }[e.key.toLowerCase()] as Tool | undefined; if (t) { setTool(t); if(workspace==='Drawing'){setAudioSelection(null);setDrawingPreview(false);setPlaying(false);} }
      if ((workspace === 'Pitch' || workspace === 'Timeline') && e.code === 'Space') { e.preventDefault(); actions.current('toggle-play'); }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [workspace,drawingPreview,tool]);
  useAudioPlayback(project,playing,playFrame,frame=>{setPlayFrame(frame);if(project)setSelectedId(panelAtFrame(project,frame).panel.id);},()=>setPlaying(false),report);
  const addPanel = () => { if (!scene) return; const p = makePanel(nextName('Panel',scene.panels.map(p=>p.name),preferences.panelDigits), project!.fps); p.duration = preferences.defaultSeconds * project!.fps;p.layers[0].kind=preferences.defaultLayerKind; edit(draft => draft.scenes.find(s => s.id === scene.id)!.panels.push(p)); select(p.id); };
  const addScene = () => { if (!project) return; const s = makeScene(nextName('Scene',project.scenes.map(s=>s.name),preferences.sceneDigits,preferences.sceneIncrement), project.fps); s.panels[0].name=nextName('Panel',[],preferences.panelDigits);s.panels[0].layers[0].kind=preferences.defaultLayerKind;s.panels[0].duration = preferences.defaultSeconds * project.fps; edit(draft => { if (draft.scenes.every(existing=>!!existing.sequentialCamera)) { s.sequentialCamera={version:1,panels:{}}; if(draft.schemaVersion===4)draft.schemaVersion=5; } draft.scenes.push(s); }); select(s.panels[0].id); };
  const addLayer = (id = panel?.id, kind = newLayerKind) => { const found = project && findPanel(project, id!); if (!found) return; const l = makeLayer(`Layer ${found.panel.layers.length + 1}`,kind); editPanel(p => p.layers.push(l), id); select(id!, l.id); };
  const removePanel = async () => {if(!panel||!project)return;if(scene!.panels.length<=1){report('Keep at least one panel per scene.');return;}if(await ask(`Delete “${panel.name}” and its layers? Its camera keys are removed; remaining camera motion and absolute audio times are preserved. You can undo this.`)){try{installEdit(removeStoryboardPanel(historyRef.current!.present,panel.id));}catch(e){report((e as Error).message);}}};
  const removeScene=async()=>{
    const current=latest.current,target=scene;
    if(!current||!target||busyRef.current||playing||confirm)return;
    if(current.scenes.length<=1){report('Keep at least one scene.');return;}
    if(!await ask(`Delete “${target.name}” and its ${target.panels.length} panel(s), including artwork, notes and camera data? Associated transitions will be removed. Audio stays at absolute project times. You can undo this.`))return;
    if(latest.current!==current||busyRef.current){report('Project changed. Please retry scene deletion.');return;}
    try{const next=removeStoryboardScene(current,target.id);installEdit(next.project);setSelectedPanels([]);select(next.panelId);}catch(e){report((e as Error).message);}
  };
  const duplicateActivePanel=()=>{if(!panel||!project)return;try{const next=duplicateStoryboardPanel(project,panel.id);installEdit(next.project);select(next.panelId);}catch(e){report((e as Error).message);}};
  const duplicateActiveScene=(id=scene?.id)=>{if(!id||!latest.current)return;try{const next=duplicateStoryboardScene(latest.current,id);installEdit(next.project);if(next.panelId)select(next.panelId);}catch(e){report((e as Error).message);}};
  const installEdit = (next: Project) => {const h=historyRef.current;if(!h)return;const previousText=projectText(h.present),nextText=projectText(next);if(previousText===nextText)return;transitionNotice(h.present,next);const committed=commitChanged(h,next,preferences.undoLevels);historyRef.current=committed;latest.current=next;setHistory(committed);setPlaying(false);setPlayFrame(panelStart(next,selectedId));};
  const applyMoves = (moves: PanelMove[]): boolean => { try { if (!latest.current) return false; installEdit(movePanels(latest.current, moves)); setSelectedPanels([]); return true; } catch (e) { report((e as Error).message); return false; } };
  const dropPanels = (ids: string[], sceneId: string, beforeId: string | null) => { applyMoves(ids.map(panelId => ({ panelId, sceneId, beforePanelId: beforeId }))); };
  const reorderScene = (id: string, beforeId: string | null) => { try { if (latest.current) installEdit(moveScene(latest.current, id, beforeId)); } catch (e) { report((e as Error).message); } };
  const reorderPanelStep=(id:string,direction:ReorderDirection)=>{
    try{if(latest.current){installEdit(movePanelByStep(latest.current,id,direction));select(id);}}
    catch(e){report((e as Error).message);}
  };
  const reorderSceneStep=(id:string,direction:ReorderDirection)=>{
    try{if(latest.current)installEdit(moveSceneByStep(latest.current,id,direction));}
    catch(e){report((e as Error).message);}
  };
  const navigatePanel=(destination:PanelNavigation)=>{
    try{if(!latest.current||!selectedId)return;
      const target=resolvePanelNavigation(latest.current,selectedId,destination);
      select(target.panelId);
    }catch(e){report((e as Error).message);}
  };
  const seek = (frame: number) => { if (!latest.current) return; const bounded = Math.max(0, Math.min(projectFrames(latest.current) - 1, Math.floor(frame))); setCameraTarget(null); setTimelineSeekRevision(n => n + 1); setPlaying(false); setPlayFrame(bounded); setSelectedId(panelAtFrame(latest.current, bounded).panel.id); };
  const stopPlayback = () => {
    setPlaying(false);
    setPlayFrame(0);
    if(latest.current)setSelectedId(allPanels(latest.current)[0].panel.id);
    setCameraTarget(null);
    setDrawingPreview(false);
    setTimelineSeekRevision(n=>n+1);
  };
  const togglePlay = () => {
    if(playing){setPlaying(false);return;} // Pause preserves the shared playhead for resume.
    if(!latest.current)return;
    setCameraTarget(null);
    if(workspace==='Drawing')setDrawingPreview(true);
    if(playFrame>=projectFrames(latest.current)-1){setPlayFrame(0);setSelectedId(allPanels(latest.current)[0].panel.id);}
    void audioContext().resume().catch(e=>report(e.message));
    setPlaying(true);
  };
  const resizeDuration = (id: string, frames: number): boolean => { try { const h = historyRef.current; if (!h) return false; const next = editProject(h.present, draft => { const found = findPanel(draft, id); if (!found) throw new Error('Panel no longer exists.'); changeDuration(found.scene, found.panel, frames); }); transitionNotice(h.present,next); projectText(next);const updated = commit(h, next, preferences.undoLevels); historyRef.current = updated; latest.current = next; setHistory(updated); setPlaying(false); return true; } catch (e) { report((e as Error).message); return false; } };
  useEffect(() => { if (!project) return; setPlayFrame(frame => Math.min(frame, projectFrames(project) - 1)); setSelectedPanels(ids => ids.filter(id => !!findPanel(project, id))); }, [project]);
  const discardRecovery = async () => { if (!await ask('Discard the recovery snapshot? Unsaved changes in it cannot be restored. Saved project files are unaffected.')) return; try { if (window.desktop) resultValue(await window.desktop.discardRecovery()); else await clearBrowserRecovery(); setRecovery(null); report('Recovery snapshot discarded.'); } catch (e) { report((e as Error).message); } };
  const recover = async () => { try { if (!await confirmDiscard()) return; let text: string; if (window.desktop) text = resultValue(await window.desktop.recover()).text; else text = (await browserRecovery())!; install(parseProject(text), '', false); report('Recovery restored. Save a project file to keep it.'); } catch (e) { report((e as Error).message); } };
  const exportPNG = async (mode?: 'camera' | 'overlay',stem?:string) => {
    if(!panel||!project||busyRef.current)return;
    const suggested=suggestedExportStem(panel.name+(mode?'-'+mode:''));
    if(preferences.askPngFilename&&stem===undefined){
      setPngStem(suggested);setPngNaming({mode,source:project,panelId:panel.id});return;
    }
    try{
      const name=exportFilename(stem??suggested,'png');
      await preloadImages(panel);
      const canvas=document.createElement('canvas');
      drawPanel(canvas,panel,project,{width:Math.max(1,Math.floor(Math.min(project.width,preferences.pngMaxEdge,preferences.pngMaxEdge*project.width/project.height))),camera:mode==='camera'?resolveCameraForPNGExport(project,scene!.id,panel.id,cameraFrame):undefined,overlay:mode==='overlay'?scene:undefined});
      canvas.toBlob(blob=>{if(!blob){report('PNG could not be created.');return;}const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);report('PNG download initiated.');});
    }catch(e){report((e as Error).message);}
  };
  const editCamera = (values: Partial<CameraKey>, frame = cameraEditFrame) => { if (!scene || !project || scene.sequentialCamera) return; edit(draft => putCameraKey(draft.scenes.find(s=>s.id===scene.id)!,draft,frame,values)); };
  const activateSequentialScene = () => { if(!project||!scene)return;const check=assessLegacyCameraMigration(project,scene.id);if(!check.safe||!check.project){report('Sequential camera cannot be enabled for this scene: '+(check.reason||'Legacy camera data is present.'));return;}installEdit(check.project);report('Sequential camera enabled for this scene.');};
  const cameraDrag = (frame: number, pose: CameraPose) => { if (!scene || !project) return; if(scene.sequentialCamera){try{if(!panel||!latest.current)return;const frameBeforeEdit=playFrame;const cameraState=scene.sequentialCamera.panels[panel.id];const localFrame=frame-localPanelStart(scene,panel);const intermediate=cameraState?.mode==='animated'&&cameraState.keys.some(k=>k.frame===localFrame&&k.frame>0&&k.frame<panel.duration-1);installEdit(cameraState?.mode==='animated'?(scene.panels[0]?.id===panel.id&&activeCameraTarget?.endpoint==='in'?setSequentialFirstPanelIn(latest.current,scene.id,panel.id,pose):intermediate?setSequentialIntermediateKey(latest.current,scene.id,panel.id,localFrame,pose):setSequentialCameraOut(latest.current,scene.id,panel.id,pose)):setSequentialStaticCamera(latest.current,scene.id,panel.id,pose));setPlayFrame(frameBeforeEdit);}catch(error){report((error as Error).message);}return;} if (!scene.camera.some(key => key.frame >= localPanelStart(scene,panel!) && key.frame < localPanelStart(scene,panel!) + panel!.duration) && (scene.camera.length === 0 || !!panel?.staticCamera)) { edit(draft => { const target = findPanel(draft,panel!.id); if (target) target.panel.staticCamera = {...pose}; }); return; } editCamera(pose,frame); };
  const retimeKey = (id: string, frame: number) => { if (!latest.current || !scene) return; try { const next=editProject(latest.current,draft=>moveCameraKey(draft.scenes.find(s=>s.id===scene.id)!,id,frame)); installEdit(next); seek(sceneStart(next,next.scenes.find(s=>s.id===scene.id)!)+frame); } catch(e) { report((e as Error).message); } };
  const layerMini = (p: Panel) => { const id = layerSelection[p.id] || p.layers.at(-1)!.id; const l = p.layers.find(l => l.id === id) || p.layers.at(-1)!; return <div className="mini-layers" onClick={e => e.stopPropagation()}><select aria-label={`Layer for ${p.name}`} value={l.id} onChange={e => select(p.id, e.target.value)}>{[...p.layers].reverse().map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select><Button title={`Toggle visibility for ${p.name}`} onClick={() => editLayer(l => { l.visible = !l.visible; }, p.id, l.id)}>{l.visible ? '◉' : '○'}</Button><Button title={`Toggle lock for ${p.name}`} onClick={() => editLayer(l => { l.locked = !l.locked; }, p.id, l.id)}>{l.locked ? '▣' : '◇'}</Button><Button title={`Add layer to ${p.name}`} onClick={() => addLayer(p.id)}>+</Button><Button title={`Delete layer from ${p.name}`} disabled={p.layers.length <= 1 || l.locked} onClick={async () => { if (await ask(`Delete layer “${l.name}”? You can undo this.`)) editPanel(p => { p.layers = p.layers.filter(layer => layer.id !== l.id); }, p.id); }}>−</Button></div>; };
  const selectTransition=(id:string)=>{setAudioSelection(null);const t=latest.current?.transitions.find(t=>t.id===id);if(!t)return;select(t.fromId);setTransitionId(id);};
  const createTransition=()=>{if(!project||!panel)return;try{let id='';edit(draft=>{id=addTransition(draft,panel.id).id;});if(id)setTransitionId(id);}catch(e){report((e as Error).message);}};
  const deleteTransition=()=>{if(transition)edit(draft=>{draft.transitions=draft.transitions.filter(t=>t.id!==transition.id);});setTransitionId('');};
  const transitionButtons=<div className="transition-toolbar" aria-label="Transition controls"><Button title="Add transition after selected panel" disabled={!panel||panel.duration<2||allPanels(project!).at(-1)?.panel.id===panel.id} onClick={createTransition}>+ Transition</Button><Button title="Delete selected transition" disabled={!transition} onClick={deleteTransition}>− Transition</Button></div>;
  const selectAudio=(selection:AudioSelection)=>{setPlaying(false);setTransitionId('');setAudioSelection(selection);};
  const audioEdit=(fn:(p:Project)=>void)=>{try{const h=historyRef.current;if(!h)return;const next=editProject(h.present,fn);projectText(next);const changed=audioScheduleKey(h.present)!==audioScheduleKey(next),committed=commit(h,next,preferences.undoLevels);historyRef.current=committed;latest.current=next;setHistory(committed);if(changed)setPlaying(false);}catch(e){report((e as Error).message);}};
  const addAudioTrack=()=>{const track=makeAudioTrack(`Audio ${project!.audioTracks.length+1}`);edit(p=>p.audioTracks.push(track));selectAudio({trackId:track.id});};
  const importAudioFiles=async(files:File[])=>{if(!files.length||!latest.current||busyRef.current)return;const original=latest.current,epoch=projectInstallEpoch.current,id=original.id,fps=original.fps,start=playFrame,trackId=audioSelection?.trackId;busyRef.current=true;setImportingAudio(true);setPlaying(false);try{const assets:Awaited<ReturnType<typeof importAudio>>[]=[];for(const file of files){assets.push(await importAudio(file,fps));if([...latest.current!.audioAssets,...assets].reduce((n,a)=>n+a.duration*audioContext().sampleRate*a.channels*4,0)>512*1024*1024)throw new Error('This import would exceed the 512 MB decoded-audio budget. Use shorter or fewer files.');}if(projectInstallEpoch.current!==epoch||latest.current?.id!==id||latest.current.fps!==fps)throw new Error('Project changed during audio import. Import again into the current project.');if([...latest.current.audioAssets,...assets].reduce((n,a)=>n+a.duration*audioContext().sampleRate*a.channels*4,0)>512*1024*1024)throw new Error('This import would exceed the 512 MB decoded-audio budget. Use shorter or fewer files.');let selected:AudioSelection|null=null;const next=editProject(latest.current!,p=>{for(const asset of assets){p.audioAssets.push(asset);let track=trackId?p.audioTracks.find(t=>t.id===trackId):undefined;if(!track){track=makeAudioTrack(asset.name.replace(/\.[^.]+$/,'').slice(0,200));p.audioTracks.push(track);}const clip=makeAudioClip(asset,p.fps,start);track.clips.push(clip);selected={trackId:track.id,clipId:clip.id};}});installEdit(next);if(selected)setAudioSelection(selected);setTransitionId('');report(`${assets.length} audio file(s) imported and embedded in the project.`);}catch(e){releaseUnusedAudio(latest.current?.audioAssets||[]);report((e as Error).message);}finally{busyRef.current=false;setImportingAudio(false);}};
  const deleteAudioTrack=async()=>{if(!audioSelection)return;const id=audioSelection.trackId;if(!preferences.warnDeleteAudio||await ask('Delete this audio track and its clips? You can undo this.')){edit(p=>{p.audioTracks=p.audioTracks.filter(t=>t.id!==id);pruneAudioAssets(p);});setAudioSelection(null);}};
  useEffect(()=>{if(audioSelection&&project&&!project.audioTracks.some(t=>t.id===audioSelection.trackId))setAudioSelection(null);},[project,audioSelection]);
  const openExportFormats=()=>{
    if(!project||busyRef.current)return;
    setSelectedFormat(preferredFormat);setExportStem(suggestedExportStem(project.title));setShowExportFormats(true);
  };
  const rememberVideoFormat=()=>{
    try{savePreferredVideoFormat(localStorage,selectedFormat);setPreferredFormat(selectedFormat);report('Preferred export format saved.');}
    catch{report('Preferred export format could not be saved.');}
  };
  const exportVideo=async(stem:string)=>{
    if(!project||busyRef.current)return;
    const name=exportFilename(stem,'webm');
    setActiveExportFormat('webm');setActiveExportRoute('browser');setPlaying(false);busyRef.current=true;
    const abort=new AbortController();exportAbort.current=abort;setExportProgress(0);
    setGuardedProgressLabel('Preparing recording…');setGuardedCancelling(false);
    const cancelling=()=>{setGuardedCancelling(true);setGuardedProgressLabel('Cancelling — waiting for recording cleanup…');};
    abort.signal.addEventListener('abort',cancelling,{once:true});
    let lastProgressAt=performance.now(),lastProgress=0,finalizing=false;
    const updateProgress=(value:number)=>{if(abort.signal.aborted||finalizing||value<=lastProgress)return;const now=performance.now();if(value<1&&now-lastProgressAt<250)return;lastProgressAt=now;lastProgress=value;setExportProgress(value);setGuardedProgressLabel('Recording video… '+Math.round(value*100)+'%');};
    try{
      const blob=await exportAnimatic(project,abort.signal,updateProgress,phase=>{
        if(abort.signal.aborted)return;
        finalizing=phase==='finalizing';
        setGuardedProgressLabel(phase==='recording'?'Recording video… 0%':'Finalizing WebM recording…');
      });
      abort.signal.throwIfAborted();
      setGuardedProgressLabel('Starting download…');
      const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      report('WebM recording complete — download initiated.');
    }catch(e){report(abort.signal.aborted?'Export cancelled.':(e as Error).message);}
    finally{abort.signal.removeEventListener('abort',cancelling);setGuardedProgressLabel(null);setGuardedCancelling(false);busyRef.current=false;exportAbort.current=null;setExportProgress(null);}
  };
  // Developer-only FFmpeg acceptance path; the existing MediaRecorder export is untouched.
  const exportVideoFfmpeg = async (format:ExportFormat='webm',stem=suggestedExportStem(project?.title||'Storyboard')) => {
    const channel = window.desktop?.isolatedExport;
    if (!project || !channel || !window.desktop || busyRef.current) return;
    if(format!=='webm'&&(!capabilities[format]||!extendedExportProfile(project).eligible))return;
    setActiveExportFormat(format);setActiveExportRoute('legacy');
    busyRef.current = true;
    setPlaying(false);
    const abort = new AbortController();
    exportAbort.current = abort;
    setExportProgress(0);setGuardedProgressLabel('Preparing desktop export…');setGuardedCancelling(false);
    const snapshot = structuredClone(project);
    isolatedExportSnapshotRef.current = snapshot;
    isolatedFrameCacheRef.current = createStaticFrameCache();
    let unsubscribe: (() => void) | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let sessionId: string | undefined;
    let removeAbortListener: (()=>void)|undefined;
    let lastLegacyProgress=-1;
    try {
      // Main validates and owns this snapshot; metadata cannot be forged by export:start.
      resultValue(await window.desktop.snapshot(serializeProject(snapshot)));
      if (abort.signal.aborted) throw new Error('Export cancelled');
      const outputName = exportFilename(stem,format);
      const profile=extendedExportProfile(snapshot);
      type Completion={id:string;status:'saved'|'cancelled'|'failed';error?:string};
      const early=new Map<string,Completion>();
      let complete!:(result:Completion)=>void;
      const completion=new Promise<Completion>(resolve=>{complete=resolve;});
      unsubscribe=channel.onComplete(result=>{
        if(result.id===sessionId)complete(result);
        else if(!sessionId&&early.size<16)early.set(result.id,result);
      });
      const onAbort=()=>{setGuardedCancelling(true);setGuardedProgressLabel('Cancelling — waiting for cleanup…');if(sessionId)void channel.cancel(sessionId).catch(()=>{});};
      abort.signal.addEventListener('abort',onAbort,{once:true});
      removeAbortListener=()=>abort.signal.removeEventListener('abort',onAbort);
      const started = await channel.start({projectId:snapshot.id,width:format==='webm'?snapshot.width:profile.outputWidth,height:format==='webm'?snapshot.height:profile.outputHeight,fps:snapshot.fps,outputName,format});
      sessionId = started.id;
      const prior=early.get(sessionId);if(prior)complete(prior);early.clear();
      if (abort.signal.aborted) await channel.cancel(sessionId);
      poll = setInterval(() => {
        if (!sessionId) return;
        void channel.progress(sessionId).then(value => {
          const progress = value as {progress?:number};
          if(exportAbort.current===abort&&!abort.signal.aborted&&typeof progress?.progress==='number'&&Number.isFinite(progress.progress)&&progress.progress>=0&&progress.progress<=1&&progress.progress>lastLegacyProgress){lastLegacyProgress=progress.progress;setExportProgress(progress.progress);setGuardedProgressLabel(progress.progress===1?'Finalizing or awaiting destination…':'Desktop export progress… '+Math.round(progress.progress*100)+'%');}
        }).catch(() => {});
      }, 250);
      const result = await completion;
      if (result.status !== 'saved') throw new Error(result.status === 'cancelled' ? 'Export cancelled' : (result.error || 'FFmpeg export failed'));
      report('FFmpeg '+format.toUpperCase()+' video exported.');
    } catch (error) {
      if (sessionId && abort.signal.aborted) await channel.cancel(sessionId).catch(() => {});
      report((error as Error).message);
    } finally {
      if (poll) clearInterval(poll);
      unsubscribe?.();
      removeAbortListener?.();
      isolatedFrameCacheRef.current?.clear();
      isolatedFrameCacheRef.current = null;
      isolatedExportSnapshotRef.current = null;
      busyRef.current = false;
      exportAbort.current = null;
      setExportProgress(null);setGuardedProgressLabel(null);setGuardedCancelling(false);
    }
  };
  const exportGuarded = async (format:'mp4'|'mov',stem:string) => {
    const channel=window.desktop?.guardedExport;
    const current=latest.current;
    if(!guardedRoute||!channel||!current||busyRef.current||!capabilities[format]||!extendedExportProfile(current,true).eligible)return;
    setActiveExportFormat(format);setActiveExportRoute('guarded');setPlaying(false);busyRef.current=true;
    if(guardedRecovery.current){
      try{await channel.cancelPreparation(guardedRecovery.current);guardedRecovery.current=null;report('Export cleanup recovered. Select Export animatic again.');}
      catch{report('Export cleanup remains pending. Retry MP4/MOV export to recover.');}
      finally{busyRef.current=false;}
      return;
    }
    const abort=new AbortController();exportAbort.current=abort;setExportProgress(0);
    setGuardedProgressLabel('Choose export destination…');setGuardedCancelling(false);
    const cancelling=()=>{setGuardedCancelling(true);setGuardedProgressLabel('Cancelling — waiting for cleanup…');};
    abort.signal.addEventListener('abort',cancelling,{once:true});
    try{const saved=await guardedDialogExport(current,format,channel,abort.signal,({phase,fraction})=>{
      setGuardedProgressLabel(videoProgressLabel(phase,fraction));
      setExportProgress(phase==='frames'?fraction:0);
    },stem);report(saved?format.toUpperCase()+' video exported.':'Export cancelled');}
    catch(error){if(error instanceof PublishedCleanupPending||error instanceof ExportCleanupPending){guardedRecovery.current=error.sessionId;report(error.message+' Retry MP4/MOV export to recover.');}else report((error as Error).message);}
    finally{abort.signal.removeEventListener('abort',cancelling);setGuardedProgressLabel(null);setGuardedCancelling(false);busyRef.current=false;exportAbort.current=null;setExportProgress(null);}
  };
  const jumpPitch = (offset: number) => { if (!project || !panel) return; setPlaying(false); const panels = allPanels(project); const current = panels.findIndex(p => p.panel.id === panel.id); const index = Math.max(0, Math.min(panels.length - 1, current + offset)); select(panels[index].panel.id); setPlayFrame(panels.slice(0, index).reduce((n, p) => n + p.panel.duration, 0)); };

  return <div className="application"><StartupSplash/>
    <input ref={openInput} hidden type="file" accept=".issb,.innovent,application/json" onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { install(parseProject(await f.text()), f.name, true); report('Project opened.'); } catch (error) { report((error as Error).message); } }} />
    <input ref={audioInput} type="file" hidden multiple accept=".wav,.mp3,.m4a,.aac,.ogg,.flac,.webm,audio/*" onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';void importAudioFiles(files);}}/>
    <input ref={imageInput} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const targetPanel = panel?.id; try{const projectId=project?.id,epoch=projectInstallEpoch.current,source=await readEmbeddedImage(f);if(projectInstallEpoch.current!==epoch||!latest.current||latest.current.id!==projectId||!findPanel(latest.current,targetPanel!))throw new Error('Project changed during image import. Import again into the current panel.');const l=makeLayer(f.name.slice(0,200),'bitmap');l.image=source;editPanel(p=>p.layers.push(l),targetPanel);select(targetPanel!,l.id);}catch(error){report((error as Error).message);} }} />
    <header className="app-header"><div className="brand"><img className="brand-icon" src="./innovent-icon.png" alt="IInnovent Professional Storyboard application icon with drafting board, blue double i and rising orange arrow"/><div><strong>IINNOVENT</strong><small>PROFESSIONAL STORYBOARD</small></div></div><div className="project-heading">{project ? <><strong>{project.title}</strong><span>{dirty ? '● Unsaved changes' : fileName || 'Project'} </span><button className="project-settings-trigger" aria-label="Project Settings" title="Change project resolution and frame rate" disabled={busy||playing||importingAudio||exportProgress!==null||!!guardedRecovery.current} onClick={openProjectSettings}>{project.width} × {project.height} · {project.fps} fps · Settings</button></> : <><strong>Your next story starts here.</strong><span>Draw it. Arrange it. Bring it to life.</span></>}</div><div className="header-actions"><Button onClick={() => void beginNew()} disabled={busy||importingAudio}>New</Button><Button onClick={() => void open()} disabled={busy||importingAudio}>Open</Button>{project && <><Button onClick={()=>{setPlaying(false);setShowPdf(true);}} disabled={busy||importingAudio||exportProgress!==null}>Export PDF</Button><Button onClick={() => void save(true)} disabled={busy||importingAudio}>Save as</Button><Button className="primary" onClick={() => void save()} disabled={busy||importingAudio}>{busy ? 'Working…' : 'Save project'}</Button></>}<Button title="Help and About" onClick={()=>{setHelpCategory("All");setShowHelp(true);}}>?</Button><Button className="preferences-trigger" title="Preferences" onClick={() => setShowPreferences(true)}><span className="preferences-trigger-icon" aria-hidden="true">⚙</span><span>Preferences</span></Button></div></header>
    {!project ? <main className="launch"><div className="launch-main"><span className="eyebrow">{PRODUCT_NAME.toUpperCase()} · {BUILD_LABEL}</span><h1>From the first sketch<br/>to the final sequence.</h1><p>A focused space for your scenes, panels, and ideas.<br/>Create a storyboard and keep every workspace connected.</p><div className="launch-buttons"><Button className="primary large" onClick={() => void beginNew()}>+ Create storyboard</Button><Button className="large" onClick={() => void open()}>Open project</Button></div><div className="launch-capabilities"><span>Layered drawing</span><span>Panel organization</span><span>Portable projects</span></div><img className="company-logo" src="./innovent-logo.jpg" alt="IInnovent Solutions" /></div><aside className="launch-side"><div className="recent-heading"><h2>Continue your work</h2>{recent.length>0&&<Button className="clear-recent-button" onClick={()=>void clearRecent()} disabled={busy}>Clear recent projects</Button>}</div>{recovery && <div className="recovery-card"><span className="eyebrow">RECOVERY AVAILABLE</span><h3>{recovery}</h3><div className="recovery-actions"><Button className="primary" onClick={() => void recover()}>Restore recovery</Button><Button onClick={() => void discardRecovery()}>Discard recovery</Button></div></div>}{recent.length ? recent.map(r => <button className="recent-card" key={r.id} onClick={() => void open(r.id)}><span className="recent-icon">▤</span><span>{r.name}<small>Open storyboard →</small></span></button>) : <div className="empty-state"><span>▤</span><h3>A fresh canvas awaits</h3><p>Your saved projects will appear here.</p></div>}<div className="milestone-note"><strong>Version 1</strong><p>Drawing, camera motion, transitions, layered audio and animatic playback in one project. Branded PDF templates complete the presentation workflow.</p></div></aside></main> : <>
    <nav className="workspace-nav"><div className="workspace-tabs">{(['Drawing', 'Panel', 'Timeline', 'Pitch'] as Workspace[]).map((name, i) => <Button key={name} className={workspace === name ? 'active' : ''} onClick={() => { setPlaying(false); setDrawingPreview(false); setWorkspace(name); if (name === 'Pitch' && panel) { const ps = allPanels(project), index = ps.findIndex(p => p.panel.id === panel.id); setPlayFrame(ps.slice(0, index).reduce((n, p) => n + p.panel.duration, 0)); } }}><span aria-hidden="true">{['✎', '▦', '▥', '▷'][i]}</span>{name}</Button>)}</div><Button title="Help for this workspace" onClick={()=>{setHelpCategory(workspace==="Drawing"?"Drawing":workspace==="Panel"?"Start":"Playback");setShowHelp(true);}}>Help</Button><div className="workspace-panel-navigation" role="group" aria-label="Navigate storyboard panels"><Button title="First panel" disabled={allPanels(project)[0]?.panel.id===selectedId} onClick={()=>navigatePanel('first')}>|◀</Button><Button title="Previous panel" disabled={allPanels(project)[0]?.panel.id===selectedId} onClick={()=>navigatePanel('previous')}>◀</Button><Button title="Next panel" disabled={allPanels(project).at(-1)?.panel.id===selectedId} onClick={()=>navigatePanel('next')}>▶</Button><Button title="Last panel" disabled={allPanels(project).at(-1)?.panel.id===selectedId} onClick={()=>navigatePanel('last')}>▶|</Button></div><span className="workspace-summary">{project.scenes.length} scenes · {allPanels(project).length} panels · {timecode(projectFrames(project), project.fps)}</span><Button title="Undo (⌘/Ctrl Z)" disabled={!history?.past.length} onClick={() => historyAction('undo')}>↶</Button><Button title="Redo (⌘/Ctrl Shift Z)" disabled={!history?.future.length} onClick={() => historyAction('redo')}>↷</Button></nav>
    <div className="workspace-body"><aside className="tool-rail">{(['select','brush','pencil','contour','pencil-editor','text','eraser','bucket','shape','picker','hand','zoom','rotate-view','camera','select-color'] as Tool[]).map(t=><Button key={t} title={toolTitles[t]} className={tool===t?'active':''} onClick={()=>{const start=performance.now();setTool(t);setInspectorTab(t==='camera'?'Camera':'Tools');setAudioSelection(null);setDrawingPreview(false);setPlaying(false);setWorkspace('Drawing');recordPerformance('Tool activation: handler work',performance.now()-start);requestAnimationFrame(()=>requestAnimationFrame(()=>recordPerformance('Tool click to second frame: '+toolTitles[t],performance.now()-start)));}}><ToolIcon tool={t} style={preferences.iconStyle}/></Button>)}<div className="rail-divider"/><label className="color-button" title="Drawing color"><ToolIcon tool="palette" style={preferences.iconStyle}/><input aria-label="Drawing color" type="color" value={color} onChange={e => setColor(e.target.value)} /></label><Button title="Import image as layer" onClick={() => imageInput.current?.click()}><ToolIcon tool="import-image" style={preferences.iconStyle}/></Button><Button title="Export current panel as PNG" onClick={() => void exportPNG()}><ToolIcon tool="export-image" style={preferences.iconStyle}/></Button></aside>
    <main className={`workspace-main ${workspace.toLowerCase()}-workspace`}>
      <div className={`stage-toolbar ${workspace==='Drawing'?'playback-toolbar onion-toolbar':workspace==='Timeline'?'playback-toolbar':''}`}><div className="breadcrumbs"><strong>{scene?.name}</strong><span>/</span><span>{panel?.name}</span></div>{(workspace==='Drawing'||workspace==='Timeline')&&<PlaybackControls frame={playFrame} total={projectFrames(project)} fps={project.fps} playing={playing} label={`${workspace} playback controls`} onToggle={togglePlay} onSeek={n=>{seek(n);if(workspace==='Drawing')setDrawingPreview(true);}} onStop={stopPlayback}/>}{workspace==='Drawing'&&<div className="onion-controls" role="group" aria-label="Onion skin controls"><label><input type="checkbox" checked={onion.enabled} onChange={e=>setOnion(o=>({...o,enabled:e.target.checked}))}/> Onion skin</label>{(['backward','forward'] as const).map(direction=><label key={direction} className={direction}><span>{direction==='backward'?'Back':'Forward'}</span><select aria-label={`${direction} onion panels`} value={onion[direction]} onChange={e=>setOnion(o=>({...o,[direction]:Number(e.target.value)}))}>{[0,1,2,3,4,5].map(n=><option key={n} value={n}>{n}</option>)}</select></label>)}</div>}{workspace === 'Drawing' && <div className="view-controls"><Button onClick={() => setZoom(z => Math.max(0.25, z - 0.25))} title="Zoom out">−</Button><span>{Math.round(zoom * 100)}%</span><Button onClick={() => setZoom(z => Math.min(3, z + 0.25))} title="Zoom in">+</Button><Button onClick={() => { setZoom(1); setViewRotation(0); setCanvasReset(n => n + 1); }}>Fit</Button><label><input type="checkbox" checked={preferences.guides} onChange={e => setPreferences(p => ({ ...p, guides: e.target.checked }))} /> Safe area</label></div>}{workspace === 'Panel' && <span className="muted">Drag panels between scenes · orange markers show insertion points</span>}{workspace === 'Timeline' && <span className="muted">Playback & timing · Drag clip edges to resize</span>}{workspace === 'Pitch' && <span className="muted">Camera playback · Scene keyframes</span>}</div>
      {workspace === 'Drawing' && panel && !drawingPreview && <Profiler id="Drawing workspace" onRender={(_id,phase,actualDuration,baseDuration,startTime,commitTime)=>{if(diagnosticsEnabled()&&actualDuration>=16)recordPerformance(`React: Drawing workspace ${phase} render`,actualDuration);if(diagnosticsEnabled()&&commitTime-startTime>=50)recordPerformance('React: Drawing workspace render-to-commit elapsed',commitTime-startTime);}}><DrawingCanvas onion={onion} key={`${panel.id}-${canvasReset}`} panel={panel} project={project} layerId={layer!.id} tool={tool} color={color} size={size} zoom={zoom} onZoom={setZoom} guides={preferences.guides} cameraFrame={cameraFrame} maskOutsideCamera={maskOutsideCamera} cameraTarget={activeCameraTarget} onCameraSelect={(endpoint,frame)=>{setCameraTarget({panelId:panel.id,endpoint,frame});if(scene?.sequentialCamera)setPlayFrame(sceneStart(project,scene)+frame);}} onCameraChange={cameraDrag} onError={report} rotation={viewRotation} options={toolOptions} command={artCommand} clipboard={artClipboard} onClipboard={setArtClipboard} onRotation={setViewRotation} onOptions={patch=>setToolOptions(o=>({...o,...patch}))} onSelection={setArtSelection} onColor={setColor} onSize={setSize} onLayers={layers=>edit(()=>{},source=>editPanelLayers(source,panel.id,layers,false))} /></Profiler>}
      {workspace==='Drawing'&&panel&&drawingPreview&&<div className="stage-area drawing-playback-preview"><div className="stage-paper" style={{aspectRatio:`${project.width}/${project.height}`,'--aspect':project.width/project.height} as import('react').CSSProperties}><PlaybackPreview project={project} frame={playFrame}/></div><span className="stage-hint">{playing?'Project playback':'Playback paused'} · Stop returns to drawing</span></div>}
      {workspace === 'Panel' && <><div className="panel-move-toolbar">{transitionButtons}<span>{selectedPanels.length ? `${selectedPanels.length} selected` : 'Select panels using checkboxes, ⌘/Ctrl-click, or Shift-click'}</span><Button onClick={() => { if (!selectedPanels.length && panel) setSelectedPanels([panel.id]); setShowMove(true); }}>Move selected…</Button><Button title="Duplicate the currently active scene" onClick={()=>duplicateActiveScene()}>Duplicate scene</Button><Button title="Delete the currently active scene" disabled={project.scenes.length<=1||playing||busy||!!confirm} onClick={()=>void removeScene()}>Delete scene…</Button>{selectedPanels.length > 0 && <Button onClick={() => setSelectedPanels([])}>Clear selection</Button>}</div><PanelBoard transitionId={transitionId} onTransition={selectTransition} project={project} view="panel" activeId={panel!.id} selectedIds={selectedPanels} onSelect={select} onSelection={setSelectedPanels} renderLayers={layerMini} onMove={dropPanels} onMoveScene={reorderScene} onDuplicateScene={duplicateActiveScene} onMovePanelStep={reorderPanelStep} onMoveSceneStep={reorderSceneStep}/></>}
      {workspace === 'Timeline' && <><div className="timeline-transition-toolbar">{transitionButtons}<div className="audio-toolbar"><Button title={audioSelection?'Import audio at the playhead into the selected track.':'Import audio at the playhead, creating a separate track for each file.'} disabled={importingAudio||busy} onClick={()=>audioInput.current?.click()}>{importingAudio?'Importing…':'Import audio'}</Button><Button title="Add an empty audio track." disabled={project.audioTracks.length>=32} onClick={addAudioTrack}>+ Audio track</Button><Button title="Clear the selected track so each imported file creates a new track." onClick={()=>setAudioSelection(null)}>New-track imports</Button><Button title="Choose an available animatic video format and review export limits." disabled={exportProgress!==null} onClick={openExportFormats}>Export animatic</Button>{ffmpegAvailable && window.desktop?.isolatedExport && <Button title="Developer-only FFmpeg export; requires explicit opt-in and packaged resources." onClick={()=>void exportVideoFfmpeg()}>FFmpeg export (dev)</Button>}{audioEnd(project)>projectFrames(project)&&<span className="audio-tail-note">Audio extends beyond storyboard end</span>}</div></div><TimelineWorkspace seekRevision={timelineSeekRevision} audioSelection={audioSelection} onAudioSelect={selectAudio} onAudioEdit={audioEdit} transitionId={transitionId} onTransition={selectTransition} project={project} activeId={panel!.id} playFrame={playFrame} playing={playing} onTogglePlay={togglePlay} onStop={stopPlayback} onSeek={seek} onResize={resizeDuration}/></>}
      {workspace === 'Pitch' && panel && <div className="pitch-view"><div className="pitch-screen"><PlaybackPreview project={project} frame={playFrame}/></div>{preferences.pitchCaptions&&<div className="pitch-caption">{panel.dialogue || panel.action || 'No dialogue or action notes for this panel.'}</div>}<div className="pitch-controls"><Button title="Previous panel" onClick={() => jumpPitch(-1)}>‹</Button><Button className="primary" onClick={togglePlay}>{playing ? 'Pause' : 'Play'}</Button><Button title="Stop playback" onClick={stopPlayback}>■</Button><Button title="Next panel" onClick={() => jumpPitch(1)}>›</Button><span>{timecode(playFrame, project.fps)} / {timecode(projectFrames(project), project.fps)}</span><Button onClick={() => { if (document.fullscreenElement) void document.exitFullscreen().catch(e=>report(e.message)); else void document.querySelector('.pitch-view')?.requestFullscreen().catch(e=>report('Full screen could not start: '+e.message)); }}>Full screen</Button></div></div>}
      {workspace !== 'Panel' && workspace !== 'Timeline' && <section className="filmstrip"><div className="filmstrip-heading"><span>PANELS <small>Layers stay connected across workspaces</small></span><div><Button onClick={addPanel}>+ Panel</Button><Button onClick={addScene}>+ Scene</Button>{workspace==='Drawing'&&<>{transitionButtons}<Button title="Duplicate selected panel" onClick={duplicateActivePanel}>Duplicate</Button><Button title="Delete selected panel" onClick={()=>void removePanel()}>Delete</Button></>}</div></div>{workspace === 'Drawing' ? <PanelBoard transitionId={transitionId} onTransition={selectTransition} project={project} view="drawing" activeId={panel!.id} selectedIds={[]} onSelect={select} onSelection={() => {}} renderLayers={layerMini} onMove={dropPanels} onMoveScene={reorderScene} onDuplicateScene={duplicateActiveScene} onMovePanelStep={reorderPanelStep} onMoveSceneStep={reorderSceneStep}/> : <div className="filmstrip-scroll">{allPanels(project).map(({ scene: s, panel: p }) => <article key={p.id} className={`panel-card ${selectedId === p.id ? 'selected' : ''}`}><button className="panel-image-button" onClick={() => select(p.id)} aria-label={`Select ${s.name}, ${p.name}`}><div className="panel-card-meta"><span>{s.name} / {p.name}</span><span>{timecode(p.duration, project.fps)}</span></div><Thumbnail panel={p} project={project}/></button>{layerMini(p)}</article>)}</div>}</section>}
    </main>
    <aside className="inspector"><div className="inspector-heading"><h2>{audioSelection?'Audio details':transition?'Transition details':'Panel details'}</h2><span className="pill">{audioSelection?`${project.audioTracks.length} tracks`:`${panel?.layers.length} layers`}</span></div>{!audioSelection&&!transition&&<nav aria-label="Inspector sections" role="tablist" style={{display:'flex',flexWrap:'wrap',gap:4,padding:'8px 10px',borderBottom:'1px solid var(--border, #ccd4dd)'}}>{(['Panel','Tools','Layers','Camera'] as const).map(tab=><button key={tab} type="button" role="tab" aria-selected={inspectorTab===tab} onClick={()=>setInspectorTab(tab)} style={{padding:'6px 9px',borderRadius:6,border:inspectorTab===tab?'1px solid currentColor':'1px solid transparent',background:inspectorTab===tab?'#315c86':'transparent',color:inspectorTab===tab?'#ffffff':'inherit',fontWeight:inspectorTab===tab?700:400,cursor:'pointer'}}>{tab}</button>)}</nav>}<div className="inspector-scroll">{audioSelection?<AudioProperties project={project} selection={audioSelection} mode={preferences.durationMode} onEdit={audioEdit} onSelect={selectAudio} onClose={()=>setAudioSelection(null)} onSeek={seek} onError={report} onDeleteTrack={()=>void deleteAudioTrack()}/>:transition?<TransitionProperties transition={transition} project={project} mode={preferences.durationMode} onChange={patch=>edit(draft=>{const t=draft.transitions.find(t=>t.id===transition.id);if(t)Object.assign(t,patch);})} onDelete={deleteTransition} onClose={()=>setTransitionId('')} onPreview={()=>{seek(panelStart(project,transition.toId)-transition.duration);if(workspace==='Drawing')setDrawingPreview(true);}} onError={report}/>:<>{inspectorTab==='Tools'&&workspace==='Drawing'&&tool!=='camera'&&<ToolProperties tool={tool} size={size} setSize={setSize} color={color} setColor={setColor} options={toolOptions} onOptions={patch=>setToolOptions(o=>({...o,...patch}))} selectionCount={artSelection.length} command={op=>setArtCommand(c=>({seq:c.seq+1,op}))} rotation={viewRotation} setRotation={setViewRotation}/>}{inspectorTab==='Camera'&&<section><label className="field"><span><input type="checkbox" aria-label="Mask outside camera" checked={maskOutsideCamera} onChange={e=>setMaskOutsideCamera(e.target.checked)}/> Mask artwork outside camera</span></label><small>Display-only preview. Artwork and exports remain unchanged.</small><details className="camera-controls" open><summary>Camera controls · {scene!.camera.length} keys</summary><CameraInspector project={project} scene={scene!} panel={panel!} onSequentialIntermediateAdd={frame=>{try{if(!scene||!panel||!latest.current)return;const current=playFrame;installEdit(setSequentialIntermediateKey(latest.current,scene.id,panel.id,frame));setPlayFrame(current);}catch(error){report((error as Error).message);}}} onSequentialIntermediateDelete={frame=>{try{if(!scene||!panel||!latest.current)return;installEdit(deleteSequentialIntermediateKey(latest.current,scene.id,panel.id,frame));setCameraTarget(null);}catch(error){report((error as Error).message);}}} onSequentialIntermediateEdit={(frame,pose)=>{try{if(!scene||!panel||!latest.current)return;const current=playFrame;installEdit(setSequentialIntermediateKey(latest.current,scene.id,panel.id,frame,pose));setPlayFrame(current);}catch(error){report((error as Error).message);}}} onSequentialAnimate={()=>{try{if(!scene||!panel||!latest.current)return;installEdit(enableSequentialPanelAnimation(latest.current,scene.id,panel.id));}catch(error){report((error as Error).message);}}} onSequentialIn={pose=>{try{if(!scene?.sequentialCamera||!panel||!latest.current)return;installEdit(setSequentialFirstPanelIn(latest.current,scene.id,panel.id,pose));}catch(error){report((error as Error).message);}}} onSequentialOut={pose=>{try{if(!scene?.sequentialCamera||!panel||!latest.current)return;const frameBeforeEdit=playFrame;installEdit(setSequentialCameraOut(latest.current,scene.id,panel.id,pose));setPlayFrame(frameBeforeEdit);}catch(error){report((error as Error).message);}}} frame={cameraFrame} editFrame={cameraEditFrame} selectedEndpoint={activeCameraTarget?.endpoint ?? null} onSelectEndpoint={(endpoint,frame)=>{setCameraTarget({panelId:panel!.id,endpoint,frame});if(scene?.sequentialCamera)setPlayFrame(sceneStart(project,scene)+frame);}} onAddBoundary={edge=>edit(draft=>{const s=draft.scenes.find(s=>s.id===scene!.id)!;putCameraKey(s,draft,localPanelStart(s,panel!)+(edge==='end'?panel!.duration-1:0));})} onCopy={()=>{try{if(scene?.sequentialCamera)setSequentialCameraClipboard(copySequentialPanelCamera(project,scene.id,panel!.id));else setCameraClipboard(copyPanelCamera(scene!,panel!,project));}catch(error){report((error as Error).message);}}} onCopyOut={()=>setCameraOutClipboard(copyPanelCameraOut(scene!,panel!,project))} canPasteStart={!!cameraOutClipboard} onPasteStart={()=>{if(cameraOutClipboard)edit(draft=>pasteCameraOutAsStart(draft.scenes.find(s=>s.id===scene!.id)!,panel!,draft,cameraOutClipboard));}} canPaste={scene?.sequentialCamera?!!sequentialCameraClipboard:!!cameraClipboard} onPaste={()=>{try{if(scene?.sequentialCamera){if(sequentialCameraClipboard&&latest.current)installEdit(pasteSequentialPanelCamera(latest.current,scene.id,panel!.id,sequentialCameraClipboard));}else if(cameraClipboard)edit(draft=>pastePanelCamera(draft.scenes.find(s=>s.id===scene!.id)!,panel!,draft,cameraClipboard));}catch(error){report((error as Error).message);}}} onResetScope={async scope=>{try{
if(!scene||!panel||!latest.current)return;
if(scope==='scene'&&!(await ask('Reset the entire scene camera to the default framing? All scene camera animations will be cleared. You can undo this.')))return;
// Panel reset is immediately undoable; avoid interrupting existing camera workflows.
installEdit(resetCameraScope(latest.current,scene.id,panel.id,scope,activeCameraTarget?.endpoint??null,cameraEditFrame));
setCameraTarget(null);
}catch(error){report((error as Error).message);}}}
onDeleteSelected={async()=>{try{
if(!scene||!panel||!latest.current)return;
if(scene.sequentialCamera&&activeCameraTarget?.endpoint==='out'&&!(await ask('Delete this explicit OUT key? Downstream panels may inherit a different final pose. You can undo this.')))return;
installEdit(deleteCameraKeyframe(latest.current,scene.id,panel.id,activeCameraTarget?.endpoint??null,cameraEditFrame));
setCameraTarget(null);
}catch(error){report((error as Error).message);}}}
onSequentialStatic={pose=>{try{if(!scene||!panel||!latest.current)return;installEdit(setSequentialStaticCamera(latest.current,scene.id,panel.id,pose));}catch(error){report((error as Error).message);}}} onSeek={n=>{setCameraTarget(null);seek(sceneStart(project,scene!)+n);}} onEdit={editCamera} onKeyFrame={retimeKey} onDelete={()=>edit(draft=>{const s=draft.scenes.find(s=>s.id===scene!.id)!;s.camera=s.camera.filter(k=>k.frame!==cameraFrame);})} onSetup={()=>edit(draft=>{const s=draft.scenes.find(s=>s.id===scene!.id)!;putCameraKey(s,draft,0);putCameraKey(s,draft,sceneFrames(s)-1);})} onClear={async()=>{if(await ask('Clear all camera keys in this scene? You can undo this.'))edit(draft=>{draft.scenes.find(s=>s.id===scene!.id)!.camera=[];});}} onExport={mode=>void exportPNG(mode)}/></details></section>}{inspectorTab==='Camera'&&!scene?.sequentialCamera&&<section className="camera-sequential-activation"><p>Legacy camera mode. Sequential inheritance is not active in this scene.</p><Button onClick={activateSequentialScene}>Enable sequential camera for this scene</Button><small>Available only for scenes without legacy camera keys or independent static cameras. Existing animation is preserved.</small></section>}{inspectorTab==='Panel'&&<section><label className="field"><span>Scene name</span><input aria-label="Scene name" value={scene?.name || ''} maxLength={200} onChange={e => edit(draft => { draft.scenes.find(s => s.id === scene?.id)!.name = e.target.value; })}/></label><label className="field"><span>Panel name</span><input aria-label="Panel name" value={panel?.name || ''} maxLength={200} onChange={e => editPanel(p => { p.name = e.target.value; })}/></label><DurationInput frames={panel?.duration || 1} fps={project.fps} mode={preferences.durationMode} onChange={n => resizeDuration(panel!.id, n)} onError={report}/><div className="panel-actions"><Button onClick={duplicateActivePanel}>Duplicate</Button><Button onClick={() => void removePanel()}>Delete</Button><Button onClick={addPanel}>+ Panel</Button></div></section>}
      {inspectorTab==='Layers'&&<section><div className="section-heading"><h3>Layers</h3><Button title="Add layer" onClick={() => addLayer()}>+</Button></div><label className="field"><span>New layer type</span><select aria-label="New layer type" value={newLayerKind} onChange={e=>setNewLayerKind(e.target.value as 'vector'|'bitmap')}><option value="vector">Vector (default)</option><option value="bitmap">Bitmap</option></select></label><div className="layer-list">{panel && [...panel.layers].reverse().map((l, reverseIndex) => <div className={`layer-row ${layer?.id === l.id ? 'active' : ''}`} key={l.id}><Button title={`Select layer ${l.name}`} onClick={() => select(panel.id, l.id)}>{l.kind==='bitmap' ? '▧' : '✎'}</Button><input aria-label={`Layer name ${l.name}`} value={l.name} maxLength={200} onFocus={() => select(panel.id, l.id)} onChange={e => editLayer(l => { l.name = e.target.value; }, panel.id, l.id)}/><Button title={`Visibility ${l.name}`} onClick={() => editLayer(l => { l.visible = !l.visible; }, panel.id, l.id)}>{l.visible ? '◉' : '○'}</Button><Button title={`Lock ${l.name}`} onClick={() => editLayer(l => { l.locked = !l.locked; }, panel.id, l.id)}>{l.locked ? '▣' : '◇'}</Button><Button title={`Move ${l.name} up`} disabled={reverseIndex === 0} onClick={() => editPanel(p => { const index = p.layers.findIndex(x => x.id === l.id); [p.layers[index], p.layers[index + 1]] = [p.layers[index + 1], p.layers[index]]; })}>↑</Button></div>)}</div>{layer && <><small className="layer-kind">{layer.kind||'vector'} layer</small>{layer.kind!=='bitmap'&&<Button className="text-button" onClick={async()=>{if(layer.locked)return;try{const currentPanel=panel!.id,currentLayer=layer.id;const bitmap=await flattenLayer(layer,project);editPanel(p=>{const index=p.layers.findIndex(l=>l.id===currentLayer);if(index>=0&&!p.layers[index].locked)p.layers[index]=bitmap;},currentPanel);}catch(e){report((e as Error).message);}}}>Flatten to Bitmap (undoable)</Button>}<label className="range-field"><span>Layer opacity <b>{Math.round(layer.opacity * 100)}%</b></span><input aria-label="Layer opacity" type="range" min="0" max="100" value={layer.opacity * 100} onChange={e => editLayer(l => { l.opacity = Number(e.target.value) / 100; })}/></label><Button className="text-button" disabled={panel!.layers.length <= 1 || layer.locked} onClick={async () => { if (await ask(`Delete layer “${layer.name}”? You can undo this.`)) editPanel(p => { p.layers = p.layers.filter(l => l.id !== layer.id); }); }}>Delete selected layer</Button></>}</section>}

      {inspectorTab==='Panel'&&<section className="caption-fields">{(['dialogue', 'action', 'slugging', 'notes'] as const).map(key => <label className="field" key={key}><span>{key === 'action' ? 'Action notes' : key}</span><textarea aria-label={key} value={panel?.[key] || ''} maxLength={10000} placeholder={key === 'dialogue' ? 'What is said in this panel?' : `Add ${key}…`} onChange={e => editPanel(p => { p[key] = e.target.value; })}/></label>)}</section>}
      </>}</div></aside></div>
    <footer className="status-bar"><span>{dirty ? '●' : '✓'} {dirty ? 'Unsaved changes' : 'Saved'}{fileName && ` · ${fileName}`}</span><span>{window.desktop ? 'Desktop' : 'Browser preview'} · {BUILD_LABEL} · {history?.past.length || 0} undo steps</span></footer>
    </>}
    {message && <div className="toast" role="status">{message}<Button onClick={() => setMessage('')} title="Dismiss message">×</Button></div>}
    {pngNaming&&<Modal title="Export PNG" close={()=>setPngNaming(null)}><label className="field"><span>PNG filename (without extension)</span><input aria-label="PNG filename" value={pngStem} maxLength={90} onChange={e=>setPngStem(e.target.value)}/></label><p>Chromium controls the download destination. The extension is .png.</p>{exportFilenameError(pngStem,'png')&&<p role="alert">{exportFilenameError(pngStem,'png')}</p>}<div className="dialog-footer"><Button onClick={()=>setPngNaming(null)}>Cancel</Button><Button className="primary" disabled={!!exportFilenameError(pngStem,'png')} onClick={()=>{if(latest.current!==pngNaming.source||panel?.id!==pngNaming.panelId){report('Project changed. Reopen PNG export.');setPngNaming(null);return;}setPngNaming(null);void exportPNG(pngNaming.mode,pngStem);}}>Export PNG</Button></div></Modal>}
    {showExportFormats&&project&&<Modal title="Export animatic" close={()=>setShowExportFormats(false)}><p>Choose a supported video format. Availability depends on the encoding runtime and project export limits.</p><fieldset aria-label="Video format" className="format-capabilities">{exportFormats.map(f=><label key={f.extension} className="format-option"><input type="radio" name="animatic-format" value={f.extension} checked={selectedFormat===f.extension} disabled={!exportFormatStatus(f.extension,capabilities,project,guardedRoute).available} onChange={()=>setSelectedFormat(f.extension)}/><span className="format-option-copy"><span className="format-option-title"><strong>{f.name} (.{f.extension})</strong> — {exportFormatStatus(f.extension,capabilities,project,guardedRoute).label}</span><small>{f.extension!=='webm'&&capabilities[f.extension]?'H.264 video; AAC stereo audio when present':f.detail}</small></span></label>)}</fieldset><div className="export-name-field"><label className="field"><span>Export filename (without extension)</span><input aria-label="Export filename" value={exportStem} maxLength={90} onChange={e=>setExportStem(e.target.value)}/></label><small>.{selectedFormat} · {selectedFormat==='webm'?'Chromium download destination':'Choose destination in the native save dialog'}</small>{exportFilenameError(exportStem,selectedFormat)&&<p role="alert">{exportFilenameError(exportStem,selectedFormat)}</p>}</div><div className="export-preference"><Button onClick={rememberVideoFormat} disabled={selectedFormat===preferredFormat}>Save as preferred format</Button><small>Preferred: {preferredFormat.toUpperCase()}. {!exportFormatStatus(selectedFormat,capabilities,project,guardedRoute).available?'Select an available format to export.':'Output resolution and FPS follow the project.'}</small></div><p>Output: {(selectedFormat==='webm'?exportProfile(project):extendedExportProfile(project,guardedRoute)).outputWidth} × {(selectedFormat==='webm'?exportProfile(project):extendedExportProfile(project,guardedRoute)).outputHeight} · {project.fps} fps · {exportProfile(project).frames} frames ({exportProfile(project).seconds.toFixed(1)} seconds). Longest edge is limited to 1920 pixels. {selectedFormat==='webm'?'WebM recording runs in real time; keep the application visible.':'H.264/AAC export.'}</p><p>MP4/MOV project limits: {(guardedRoute?GUARDED_EXPORT_MAX_SECONDS:EXTENDED_EXPORT_MAX_SECONDS)/60} minutes and {(guardedRoute?GUARDED_EXPORT_MAX_FRAMES:EXTENDED_EXPORT_MAX_FRAMES).toLocaleString('en-US')} frames. {extendedExportProfile(project,guardedRoute).reason&&`Current project: ${extendedExportProfile(project,guardedRoute).reason}.`}</p><p>{selectedFormat==='webm'?'Browser WebM output size depends on available memory and recording support; there is no guaranteed fixed browser size ceiling.':''} {selectedFormat!=='webm'&&guardedRoute?`Guarded encoded output limit: ${GUARDED_ENCODED_OUTPUT_MAX_BYTES/1024**3} GiB.`:`Desktop encoded output limit: ${Math.round(DESKTOP_ENCODED_OUTPUT_MAX_BYTES/1048576)} MB (legacy desktop FFmpeg exports only).`}</p><div className="dialog-footer"><Button onClick={()=>setShowExportFormats(false)}>Cancel</Button><Button className="primary" disabled={!!exportFilenameError(exportStem,selectedFormat)||!unifiedExportRoute(selectedFormat,capabilities,project,guardedRoute,!!window.desktop?.guardedExport)} onClick={()=>{const route=unifiedExportRoute(selectedFormat,capabilities,project,guardedRoute,!!window.desktop?.guardedExport);if(!route||exportFilenameError(exportStem,selectedFormat))return;setShowExportFormats(false);if(route==='webm')void exportVideo(exportStem);else if(route==='guarded'&&selectedFormat!=='webm')void exportGuarded(selectedFormat,exportStem);else if(route==='legacy')void exportVideoFfmpeg(selectedFormat,exportStem);}}>Export {selectedFormat==='webm'?'WebM':selectedFormat.toUpperCase()}</Button></div></Modal>}
    {exportProgress!==null&&<Modal title="Exporting animatic" close={()=>exportAbort.current?.abort()}><p>Creating {activeExportFormat==='webm'?'WebM':activeExportFormat.toUpperCase()} video with audio, camera motion and transitions. {activeExportRoute==='browser'?'Export runs in real time; keep the application visible.':'Encoding and saving through the desktop exporter.'}</p><p>HD output · up to 1920 pixels on the longest edge · {project?.fps} fps</p>{guardedProgressLabel!==null?<><progress aria-label={activeExportRoute==='guarded'?'Guarded export phase progress':'Animatic export progress'} value={/^(Submitting video frames|Recording video|Desktop export progress)/.test(guardedProgressLabel)?exportProgress:undefined} max="1"/><p role="status">{guardedProgressLabel}</p></>:<><progress aria-label="Animatic export progress" value={exportProgress} max="1"/><p>{Math.round(exportProgress*100)}%</p></>}<div className="dialog-footer"><Button disabled={guardedCancelling} onClick={()=>exportAbort.current?.abort()}>{guardedCancelling?'Cancelling…':'Cancel export'}</Button></div></Modal>}
    {showNew && <Modal title="Create a storyboard" close={() => setShowNew(false)}><form onSubmit={e => { e.preventDefault(); void create(); }}><p className="dialog-intro">Set the stage for your story. Each workspace will use these project settings.</p><label className="field"><span>Project title</span><input autoFocus value={newTitle} maxLength={200} onChange={e => setNewTitle(e.target.value)}/></label><label className="field"><span>Subtitle · optional</span><input value={newSubtitle} maxLength={500} onChange={e => setNewSubtitle(e.target.value)}/></label><label className="field"><span>Resolution preset</span><select aria-label="Resolution preset" value={['1920x1080','1080x1920','2048x858','3840x2160'].includes(`${newWidth}x${newHeight}`) ? `${newWidth}x${newHeight}` : 'custom'} onChange={e => { const [w, h] = e.target.value.split('x').map(Number); if (w && h) { setNewWidth(w); setNewHeight(h); } }}><option value="1920x1080">HD · 1920 × 1080 · 16:9</option><option value="1080x1920">Vertical · 1080 × 1920 · 9:16</option><option value="2048x858">Cinema · 2048 × 858</option><option value="3840x2160">4K · 3840 × 2160 · 16:9</option><option value="custom">Custom dimensions</option></select></label><div className="form-row"><Numeric label="Width" value={newWidth} min={64} max={8192} onChange={setNewWidth}/><Numeric label="Height" value={newHeight} min={64} max={8192} onChange={setNewHeight}/><label className="field"><span>Frame rate</span><select aria-label="Frame rate" value={newFps} onChange={e => setNewFps(Number(e.target.value))}>{[...new Set([12,24,25,30,48,50,60,newFps])].sort((a,b)=>a-b).map(n => <option key={n} value={n}>{n} fps</option>)}</select></label></div><div className="dialog-footer"><Button onClick={() => setShowNew(false)}>Cancel</Button><button className="primary" type="submit">Create project →</button></div></form></Modal>}
    {showPerformance&&<Suspense fallback={null}><PerformanceDiagnostics close={()=>setShowPerformance(false)}/></Suspense>}
    {showPdf&&project&&<Suspense fallback={<div role="status">Loading PDF export…</div>}><PdfExportDialog project={project} currentPanelId={panel!.id} selectedPanelIds={selectedPanels} close={()=>setShowPdf(false)} onMessage={report}/></Suspense>}
    {showHelp&&<HelpAbout initialCategory={helpCategory} close={()=>setShowHelp(false)}/>}
    {settingsSource&&<ProjectSettingsDialog project={settingsSource} close={()=>setSettingsSource(null)} apply={applyProjectSettings}/>}
    {showPreferences&&<PreferencesDialog value={preferences} onChange={setPreferences} close={()=>setShowPreferences(false)}/>}
    {showMove && workspace === 'Panel' && project && <MovePanelsDialog project={project} ids={selectedPanels} onMove={applyMoves} onClose={() => setShowMove(false)}/>}
    {confirm && <Modal title="Confirm change" close={() => { confirm.resolve(false); setConfirm(null); }}><p className="dialog-intro">{confirm.message}</p><div className="dialog-footer"><Button onClick={() => { confirm.resolve(false); setConfirm(null); }}>Cancel</Button><Button className="primary" onClick={() => { confirm.resolve(true); setConfirm(null); }}>Discard / Delete</Button></div></Modal>}
  </div>;
}
