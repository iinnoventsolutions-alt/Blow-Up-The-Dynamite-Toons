import type { Project, Point, Stroke, StaticCameraPose } from './model.ts';
import { serializeProject } from './project-format.js';
import { applyCameraOffset, defaultCamera } from './sequential-camera.ts';

export const PROJECT_FRAME_RATES = [12, 24, 25, 30, 48, 50, 60] as const;
export type ProjectSettings = Pick<Project, 'width' | 'height' | 'fps'>;
export const sameSettings = (a: ProjectSettings, b: ProjectSettings) =>
  a.width === b.width && a.height === b.height && a.fps === b.fps;

function reject(message: string): never {
  throw new Error(message);
}

export function validateSettings(source: ProjectSettings, target: ProjectSettings) {
  if (![target.width, target.height].every(n => Number.isInteger(n) && n >= 64 && n <= 8192))
    reject('Resolution must use whole dimensions from 64 to 8192 pixels.');
  if (source.width * target.height !== source.height * target.width)
    reject('Keep the original aspect ratio. Cropping and aspect-ratio changes are not supported.');
  if (!PROJECT_FRAME_RATES.some(fps => fps === target.fps))
    reject('Choose a supported project frame rate.');
}

export function retimeFrame(frame: number, oldFps: number, newFps: number): number {
  // Existing frame bounds keep the integer product within Number's exact range.
  return Math.round(frame * newFps / oldFps);
}

function scaleStroke(stroke: Stroke, scale: number) {
  // The accepted texture renderer has a minimum pattern scale of 0.1.
  if (stroke.texture && stroke.texture !== 'solid' &&
      Math.abs(Math.max(.1, stroke.size * scale / 32) -
        Math.max(.1, stroke.size / 32) * scale) > 1e-10)
    reject('A textured stroke is too small to resize without changing its appearance.');
  const point = ([x, y, pressure]: Point): Point => [x * scale, y * scale, pressure];
  stroke.points = stroke.points.map(point);
  if (stroke.contours) stroke.contours = stroke.contours.map(path => path.map(point));
  if (stroke.outline) stroke.outline = stroke.outline.map(point);
  stroke.size *= scale;
  // Both the artwork and the mask's original path scale in project space.
  // Conjugating its affine transform by uniform scale changes only translation.
  if(stroke.eraseTransforms)for(const target of stroke.eraseTransforms){
    target.matrix[4]*=scale;target.matrix[5]*=scale;
  }
  if (stroke.tool === 'text') {
    if (stroke.fontSize !== undefined) stroke.fontSize *= scale;
    if (stroke.tracking !== undefined) stroke.tracking *= scale;
    if (stroke.indent !== undefined) stroke.indent *= scale;
  }
}

function scaleGeometry(project: Project, target: ProjectSettings) {
  const scale = target.width / project.width;
  const pose = (p: StaticCameraPose) => { p.x *= scale; p.y *= scale; };
  for (const scene of project.scenes) {
    for (const panel of scene.panels) {
      for (const layer of panel.layers) {
        // Embedded bitmap pixels are fitted to the project by paintLayer.
        // Do not re-encode or resample their persisted data.
        if ((layer.kind === 'bitmap' || layer.image) &&
            target.width * target.height > 16777216 &&
            target.width * target.height > project.width * project.height)
          reject('The new resolution exceeds the existing 16 megapixel bitmap editing limit.');
        for (const stroke of layer.strokes) scaleStroke(stroke, scale);
      }
      if (panel.staticCamera) pose(panel.staticCamera);
    }
    for (const key of scene.camera) pose(key);
    const config = scene.sequentialCamera;
    if (!config) continue;
    if (config.baseline) pose(config.baseline);
    for (const state of Object.values(config.panels)) {
      if (state.mode === 'static' || state.mode === 'break') pose(state.pose);
      if (state.mode === 'animated') {
        if (state.inPose) pose(state.inPose);
        for (const key of state.keys) pose(key); // relative x/y offsets
      }
    }
  }
  project.width = target.width;
  project.height = target.height;
}

type Boundary = { start: number; end: number; nextStart: number; nextEnd: number };
function retimeProject(project: Project, fps: number) {
  const map = (frame: number) => retimeFrame(frame, project.fps, fps);
  const boundaries = new Map<string, Boundary>();
  let cursor = 0;
  for (const scene of project.scenes) {
    const sceneStart = cursor;
    const newSceneStart = map(sceneStart);
    const sceneBoundaries: Boundary[] = [];
    for (const panel of scene.panels) {
      const start = cursor;
      cursor += panel.duration;
      const b = { start, end: cursor, nextStart: map(start), nextEnd: map(cursor) };
      const duration = b.nextEnd - b.nextStart;
      if (duration < 1 || duration > 360000)
        reject('Panel "' + panel.name + '" would exceed the supported duration range.');
      boundaries.set(panel.id, b);
      sceneBoundaries.push(b);
      const state = scene.sequentialCamera?.panels[panel.id];
      if (state?.mode === 'animated') {
        // Frame zero is inherited IN. An explicit OUT remains the last frame.
        // An intermediate key cannot become an endpoint, or collide with another key.
        const frames = new Set<number>();
        for (const key of state.keys) {
          const out = key.frame === panel.duration - 1;
          const frame = out ? duration - 1 : map(start + key.frame) - b.nextStart;
          if (frame < 1 || frame >= duration || (!out && frame === duration - 1) || frames.has(frame))
            reject('Camera keys in panel "' + panel.name + '" cannot be represented at this frame rate.');
          frames.add(frame);
          key.frame = frame;
        }
      }
      panel.duration = duration;
    }
    const frames = new Set<number>();
    for (const key of scene.camera) {
      const absolute = sceneStart + key.frame;
      const b = sceneBoundaries.find(p => absolute >= p.start && absolute < p.end);
      if (!b) reject('A legacy camera key is outside its panel.');
      // Preserve panel starts and explicit last-frame poses; do not move
      // an intermediate key across a panel boundary when rounding.
      const last = absolute === b.end - 1 && b.end - b.start > 1;
      const first = absolute === b.start;
      const moved = last ? b.nextEnd - 1 : first ? b.nextStart : map(absolute);
      if (moved < b.nextStart || moved >= b.nextEnd ||
          (!first && !last && (moved === b.nextStart || moved === b.nextEnd - 1)) ||
          frames.has(moved))
        reject('Legacy camera keys in scene "' + scene.name + '" cannot be represented at this frame rate.');
      frames.add(moved);
      key.frame = moved - newSceneStart;
    }
  }
  for (const transition of project.transitions) {
    const b = boundaries.get(transition.fromId);
    if (!b) reject('A transition has no outgoing panel.');
    const duration = b.nextEnd - map(b.end - transition.duration);
    if (duration < 2 || duration > b.nextEnd - b.nextStart)
      reject('A transition would become shorter than two frames or exceed its panel.');
    transition.duration = duration;
  }
  const assets = new Map(project.audioAssets.map(asset => [asset.id, asset]));
  for (const track of project.audioTracks) {
    for (const clip of track.clips) {
      const start = map(clip.start);
      const duration = map(clip.start + clip.duration) - start;
      const offset = map(clip.offset);
      const asset = assets.get(clip.assetId);
      // Preserve the absolute timeline interval; the source trim endpoint
      // can differ by at most one destination frame due to independent rounding.
      if (!asset || duration < 1 || offset + duration > Math.floor(asset.duration * fps) ||
          Math.abs(offset + duration - map(clip.offset + clip.duration)) > 1)
        reject('Audio clip "' + clip.name + '" cannot be represented without changing its trimmed range.');
      clip.start = start;
      clip.offset = offset;
      clip.duration = duration;
    }
  }
  project.fps = fps;
}

function validateResolvedCameras(project: Project) {
  const check = (p: StaticCameraPose) => {
    if (![p.x, p.y, p.zoom, p.rotation].every(Number.isFinite) ||
        p.x < -8192 || p.x > 16384 || p.y < -8192 || p.y > 16384 ||
        p.zoom < .01 || p.zoom > 100 || Math.abs(p.rotation) > 36000)
      reject('A resolved sequential camera pose exceeds the existing camera limits.');
  };
  for (const scene of project.scenes) {
    const config = scene.sequentialCamera;
    if (!config) continue;
    let inherited = config.baseline ?? defaultCamera(project);
    check(inherited);
    for (const panel of scene.panels) {
      const state = config.panels[panel.id];
      if (!state || state.mode === 'inherit') continue;
      if (state.mode === 'static' || state.mode === 'break') {
        check(state.pose);
        inherited = state.pose;
      } else if (state.mode === 'animated') {
        const start = state.inPose ?? inherited;
        check(start);
        inherited = start;
        for (const key of [...state.keys].sort((a, b) => a.frame - b.frame)) {
          const absolute = applyCameraOffset(start, key);
          check(absolute);
          inherited = absolute;
        }
      }
    }
  }
}

/** A detached, fully validated candidate, or the original reference for a no-op.
 * Never change project data or history on rejection. */
export function convertProjectSettings(source: Project, target: ProjectSettings): Project {
  validateSettings(source, target);
  if (sameSettings(source, target)) return source;
  const next = structuredClone(source);
  if (target.width !== source.width || target.height !== source.height) scaleGeometry(next, target);
  if (target.fps !== source.fps) retimeProject(next, target.fps);
  validateResolvedCameras(next);
  try { serializeProject(next); }
  catch (error) {
    reject('The conversion exceeds existing project limits: ' + (error instanceof Error ? error.message : String(error)));
  }
  return next;
}
