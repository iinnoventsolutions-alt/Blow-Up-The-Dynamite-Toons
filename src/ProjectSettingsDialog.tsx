import { useEffect, useRef, useState } from 'react';
import type { Project } from './model';
import { PROJECT_FRAME_RATES, sameSettings, validateSettings, type ProjectSettings } from './project-settings';

export default function ProjectSettingsDialog({ project, close, apply }: {
  project: Project;
  close: () => void;
  apply: (settings: ProjectSettings) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [width, setWidth] = useState(String(project.width));
  const [height, setHeight] = useState(String(project.height));
  const [fps, setFps] = useState(project.fps);
  const [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); return () => dialog.current?.close(); }, []);
  const settings = { width: Number(width), height: Number(height), fps };
  let invalid = '';
  try { validateSettings(project, settings); } catch (e) { invalid = (e as Error).message; }
  const changed = !sameSettings(project, settings);
  return <dialog ref={dialog} aria-labelledby="project-settings-title"
    onCancel={e => { e.preventDefault(); close(); }}>
    <div className="dialog-head"><h2 id="project-settings-title">Project Settings</h2>
      <button onClick={close} title="Close dialog">×</button></div>
    <form onSubmit={e => {
      e.preventDefault();
      if (invalid || !changed) return;
      try { apply(settings); } catch (e) { setError((e as Error).message); }
    }}>
      <p className="dialog-intro">Current: {project.width} × {project.height} · {project.fps} fps</p>
      <label className="field"><span>Resolution width (px)</span>
        <input autoFocus type="number" min={64} max={8192} step={1} value={width}
          onChange={e => { setWidth(e.target.value); setError(''); }} /></label>
      <label className="field"><span>Resolution height (px)</span>
        <input type="number" min={64} max={8192} step={1} value={height}
          onChange={e => { setHeight(e.target.value); setError(''); }} /></label>
      <p className="dialog-intro">Keep the original aspect ratio. Artwork and camera geometry will scale together; embedded bitmap data is unchanged.</p>
      <label className="field"><span>Project frame rate</span>
        <select value={fps} onChange={e => { setFps(Number(e.target.value)); setError(''); }}>
          {PROJECT_FRAME_RATES.map(rate => <option key={rate} value={rate}>{rate} fps</option>)}
        </select></label>
      <p className="dialog-intro">Timing is preserved to the nearest representable frame, with camera endpoints retained. Changes that cannot preserve valid project content are rejected. Applying creates one undo step.</p>
      {(invalid || error) && <p role="alert">{invalid || error}</p>}
      <div className="dialog-footer"><button type="button" onClick={close}>Cancel</button>
        <button className="primary" type="submit" disabled={!!invalid || !changed}>Apply Changes</button></div>
    </form>
  </dialog>;
}
