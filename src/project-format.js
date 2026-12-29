export const SCHEMA_VERSION = 6;
// Schemas 4 and 5 remain supported without implicit camera or eraser conversion.
export const MAX_PROJECT_BYTES = 128 * 1024 * 1024;
const fail = (message) => { throw new Error(message); };
const record = (v) => v && typeof v === 'object' && !Array.isArray(v);
// Shared main-process and renderer validation. No browser decode or filesystem access.
export const MAX_AUDIO_INPUT_BYTES = 25 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 16777216;
export function embeddedAudioPayload(source) {
  if (typeof source !== 'string' || source.length > 36 * 1024 * 1024 ||
      !/^data:audio\/(wav|mpeg|mp4|ogg|flac|aac|webm);base64,/.test(source)) fail('Invalid embedded audio.');
  const payload = source.slice(source.indexOf(',') + 1);
  if (base64Bytes(payload, 'audio') > MAX_AUDIO_INPUT_BYTES) fail('Invalid embedded audio: exceeds 25 MB per file.');
  return payload;
}
function base64Bytes(payload, kind) {
  if (!payload.length || payload.length % 4 !== 0) fail('Invalid embedded ' + kind + ' encoding.');
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  const end = payload.length - padding;
  if (/[^A-Za-z0-9+/]/.test(payload.slice(0, end))) fail('Invalid embedded ' + kind + ' encoding.');
  const last = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.indexOf(payload[end-1]);
  if ((padding === 2 && (last & 15)) || (padding === 1 && (last & 3))) fail('Invalid embedded ' + kind + ' encoding.');
  return payload.length / 4 * 3 - padding;
}
export function inspectEmbeddedImage(source) {
  const invalid = () => fail('Invalid embedded image.');
  if (typeof source !== 'string' || source.length > 12 * 1024 * 1024 ||
      !/^data:image\/(png|jpeg|webp);base64,/.test(source)) invalid();
  const comma = source.indexOf(','), mime = source.slice(5, comma - 7), payload = source.slice(comma+1);
  base64Bytes(payload, 'image');
  const b = atob(payload);
  const n = b.length, u = i => b.charCodeAt(i), be16 = i => u(i)*256+u(i+1);
  const be32 = i => u(i)*16777216+u(i+1)*65536+u(i+2)*256+u(i+3);
  const le24 = i => u(i)+u(i+1)*256+u(i+2)*65536;
  const le32 = i => le24(i)+u(i+3)*16777216;
  let width, height;
  if (mime === 'image/png') {
    if (n < 33 || b.slice(0,8) !== '\x89PNG\r\n\x1a\n' || be32(8)!==13 || b.slice(12,16)!=='IHDR') invalid();
    width=be32(16); height=be32(20);
    let i=8, data=false, end=false;
    while (i+12<=n) {
      const len=be32(i), type=b.slice(i+4,i+8);
      if (len>n-i-12) invalid();
      if(type==='IDAT') data=true;
      if(type==='IEND'){if(len!==0) invalid();end=true;break;}
      i+=12+len;
    }
    if(!data||!end) invalid();
  } else if (mime === 'image/jpeg') {
    if(n<4||u(0)!==255||u(1)!==216) invalid();
    let i=2;
    while(i<n) {
      if(u(i++)!==255) invalid();
      while(i<n&&u(i)===255)i++;
      const marker=u(i++);
      if(marker===0xda||marker===0xd9) break;
      if(i+2>n) invalid();
      const len=be16(i);
      if(len<2||len>n-i) invalid();
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)){
        if(len<8) invalid();
        height=be16(i+3);width=be16(i+5);break;
      }
      i+=len;
    }
  } else {
    if(n<20||b.slice(0,4)!=='RIFF'||b.slice(8,12)!=='WEBP'||le32(4)+8!==n) invalid();
    for(let i=12;i+8<=n;){
      const kind=b.slice(i,i+4),len=le32(i+4),j=i+8;
      if(len>n-j||len+(len%2)>n-j) invalid();
      if(kind==='VP8X'){
        if(len!==10) invalid();
        width=1+le24(j+4);height=1+le24(j+7);break;
      }
      if(kind==='VP8 '){
        if(len<10||b.slice(j+3,j+6)!=='\x9d\x01\x2a') invalid();
        width=(u(j+6)+u(j+7)*256)&16383;height=(u(j+8)+u(j+9)*256)&16383;break;
      }
      if(kind==='VP8L'){
        if(len<5||u(j)!==47) invalid();
        const bits=le32(j+1);width=1+(bits&16383);height=1+((bits>>>14)&16383);break;
      }
      i=j+len+(len%2);
    }
  }
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width*height>MAX_IMAGE_PIXELS) invalid();
  return {width,height};
}
export function validateProject(value) {
  if (!record(value) || value.format !== 'innovent-storyboard') fail('This is not an IInnovent Professional Storyboard project.');
  if (value.schemaVersion === 1) { value.schemaVersion = 2; for (const scene of value.scenes || []) for (const panel of scene.panels || []) for (const layer of panel.layers || []) layer.kind ||= layer.image ? 'bitmap' : 'vector'; }
  if (value.schemaVersion === 2) { value.schemaVersion = 3; value.transitions ||= []; }
  if (value.schemaVersion === 3) { value.schemaVersion = 4; value.audioAssets ||= []; value.audioTracks ||= []; }
  if (value.schemaVersion !== 4 && value.schemaVersion !== 5 && value.schemaVersion !== SCHEMA_VERSION) fail('Unsupported project version. Your file has not been changed.');
  const ids = new Set();
  const checkedImages = new Set();
  const image = source => { if (!checkedImages.has(source)) { inspectEmbeddedImage(source); checkedImages.add(source); } };
  const id = (v) => { if (typeof v !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(v) || ids.has(v)) fail('Invalid or duplicate object ID.'); ids.add(v); };
  const str = (v, max = 10000) => { if (typeof v !== 'string' || v.length > max) fail('Invalid project text.'); };
  const num = (v, min, max, integer = false) => { if (!Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) fail('Invalid project number.'); };
  const arr = (v, min, max) => { if (!Array.isArray(v) || v.length < min || v.length > max) fail('Invalid project collection.'); };
  const color = (v) => { if (typeof v !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(v)) fail('Invalid drawing color.'); };
  id(value.id); str(value.title, 200); str(value.subtitle, 500);
  num(value.width, 64, 8192, true); num(value.height, 64, 8192, true);
  if (![12, 24, 25, 30, 48, 50, 60].includes(value.fps)) fail('Unsupported frame rate.');
  arr(value.scenes, 1, 500); let panels = 0, points = 0;
  for (const scene of value.scenes) {
    if (!record(scene)) fail('Invalid scene.'); id(scene.id); str(scene.name, 200); arr(scene.panels, 0, 1000);
    panels += scene.panels.length; if (panels > 2000) fail('Too many panels for this developer build.');
    for (const panel of scene.panels) {
      if (!record(panel)) fail('Invalid panel.'); id(panel.id); str(panel.name, 200); num(panel.duration, 1, 360000, true);
      if (panel.staticCamera !== undefined) {
        if (!record(panel.staticCamera)) fail('Invalid static camera.');
        num(panel.staticCamera.x, -8192, 16384); num(panel.staticCamera.y, -8192, 16384);
        num(panel.staticCamera.zoom, 0.01, 100); num(panel.staticCamera.rotation, -36000, 36000);
      }
      for (const key of ['dialogue', 'action', 'slugging', 'notes']) str(panel[key]);
      arr(panel.layers, 1, 50);
      for (const layer of panel.layers) {
        if (!record(layer)) fail('Invalid layer.'); id(layer.id); str(layer.name, 200);
        if (typeof layer.visible !== 'boolean' || typeof layer.locked !== 'boolean') fail('Invalid layer state.');
        if (layer.kind !== undefined && !['vector','bitmap'].includes(layer.kind)) fail('Invalid layer type.');
        num(layer.opacity, 0, 1); arr(layer.strokes, 0, 20000);
        if (layer.image !== undefined) image(layer.image);
        const priorArtwork = new Set();
        for (const stroke of layer.strokes) {
          if (!record(stroke) || !['brush', 'pencil', 'eraser', 'shape', 'text', 'fill', 'image'].includes(stroke.tool)) fail('Invalid stroke.'); id(stroke.id); color(stroke.color); num(stroke.size, 0.1, 1000);
          arr(stroke.points, 1, 100000); points += stroke.points.length;
          if (points > 1000000) fail('Drawing exceeds this developer build’s point limit.');
          for (const p of stroke.points) { if (!Array.isArray(p) || p.length !== 3) fail('Invalid stroke point.'); num(p[0], -8192, 16384); num(p[1], -8192, 16384); num(p[2], 0, 1); }
          if (stroke.opacity !== undefined) num(stroke.opacity,0,1);
          if (stroke.texture !== undefined && !['solid','graphite','chalk'].includes(stroke.texture)) fail('Invalid stroke texture.');
          if (stroke.cap !== undefined && !['round','butt','square'].includes(stroke.cap)) fail('Invalid line cap.');
          for(const cap of [stroke.capStart,stroke.capEnd])if(cap!==undefined&&!['round','butt','square'].includes(cap))fail('Invalid line cap.');
          if (stroke.join !== undefined && !['round','bevel','miter'].includes(stroke.join)) fail('Invalid line join.');
          if (stroke.fill !== undefined) color(stroke.fill);
          if(stroke.contours!==undefined)arr(stroke.contours,1,20000);
          for (const path of [...(stroke.contours || []), ...(stroke.outline ? [stroke.outline] : [])]) { arr(path,3,100000); points+=path.length; if(points>1000000)fail('Drawing exceeds this developer build’s point limit.'); for(const p of path){arr(p,3,3);num(p[0],-8192,16384);num(p[1],-8192,16384);num(p[2],0,1);} }
          if(stroke.contours!==undefined)arr(stroke.contours,1,20000);
          if(stroke.tool==='shape'){if(!['rectangle','ellipse','line'].includes(stroke.shape)||stroke.points.length!==2)fail('Invalid shape.');}
          if(stroke.tool==='text'){str(stroke.text,10000);str(stroke.font,100);num(stroke.fontSize,1,1000);if(!['left','center','right'].includes(stroke.align))fail('Invalid text alignment.');num(stroke.tracking,-100,100);num(stroke.lineSpacing,.5,5);if(typeof stroke.bold!=='boolean'||typeof stroke.italic!=='boolean')fail('Invalid text style.');}
          if(stroke.textScaleX!==undefined)num(stroke.textScaleX,.001,1000);
          if(stroke.indent!==undefined)num(stroke.indent,0,1000);
          if(stroke.autoKern!==undefined&&typeof stroke.autoKern!=='boolean')fail('Invalid kerning option.');
          if(stroke.tool==='text'||stroke.tool==='image')arr(stroke.points,2,2);
          if(stroke.tool==='fill'&&!stroke.contours)fail('Fill needs contour geometry.');
          if(stroke.rotation!==undefined)num(stroke.rotation,-36000,36000);
          if(stroke.eraseTargets!==undefined||stroke.eraseTransforms!==undefined){
            if(value.schemaVersion!==6||stroke.tool!=='eraser'||layer.kind==='bitmap')fail('Scoped vector erasure requires project schema 6.');
            const allowed=new Set();
            if(stroke.eraseTargets!==undefined){
              arr(stroke.eraseTargets,1,20000);
              for(const target of stroke.eraseTargets){
                if(typeof target!=='string'||!priorArtwork.has(target)||allowed.has(target))fail('Invalid eraser target.');
                allowed.add(target);
              }
            }
            if(stroke.eraseTransforms!==undefined){
              arr(stroke.eraseTransforms,0,20000);
              const seen=new Set();
              for(const target of stroke.eraseTransforms){
                if(!record(target)||typeof target.id!=='string'||seen.has(target.id)||!priorArtwork.has(target.id)||(stroke.eraseTargets&&!allowed.has(target.id)))fail('Invalid eraser transform target.');
                seen.add(target.id);
                arr(target.matrix,6,6);
                // Finite, bounded affine coordinates; the original geometry still
                // counts against the existing point, stroke and project limits.
                for(const n of target.matrix)num(n,-1000000,1000000);
                const [a,b,c,d]=target.matrix;
                if(!Number.isFinite(a*d-b*c)||a*d-b*c<=0)fail('Invalid eraser transform.');
              }
            }
          }
          if(stroke.tool!=='eraser')priorArtwork.add(stroke.id);
          if(stroke.tool==='image') image(stroke.source);

        }
      }
    }
    if (scene.sequentialCamera !== undefined) {
      if (value.schemaVersion < 5) fail('Sequential camera requires project schema 5 or later.');
      const config = scene.sequentialCamera;
      if (!record(config) || config.version !== 1 || !record(config.panels)) fail('Invalid sequential camera configuration.');
      const pose = (p, relative = false) => {
        if (!record(p)) fail('Invalid sequential camera pose.');
        num(p.x, relative ? -32768 : -8192, relative ? 32768 : 16384);
        num(p.y, relative ? -32768 : -8192, relative ? 32768 : 16384);
        num(p.zoom, relative ? 0.000001 : 0.01, relative ? 10000 : 100);
        num(p.rotation, relative ? -72000 : -36000, relative ? 72000 : 36000);
      };
      if (config.baseline !== undefined) pose(config.baseline);
      const entries = Object.entries(config.panels);
      if (entries.length > scene.panels.length) fail('Too many sequential camera panel entries.');
      const panelMap = new Map(scene.panels.map(p => [p.id,p]));
      for (const [panelId,state] of entries) {
        const panel = panelMap.get(panelId);
        if (!panel || !record(state)) fail('Invalid sequential camera panel reference.');
        if (state.mode === 'inherit') {
          if (Object.keys(state).some(k=>k!=='mode')) fail('Invalid inherited camera state.');
        } else if (state.mode === 'static' || state.mode === 'break') {
          pose(state.pose);
        } else if (state.mode === 'animated') {
          if (state.inPose !== undefined) pose(state.inPose);
          arr(state.keys, 0, Math.min(10000,panel.duration-1));
          const times = new Set();
          for (const key of state.keys) {
            if (!record(key)) fail('Invalid sequential camera key.');
            num(key.frame, 1, panel.duration-1, true);
            if (times.has(key.frame)) fail('Duplicate sequential camera keyframe.');
            times.add(key.frame);
            pose(key, true);
            if (!['linear','hold','ease'].includes(key.interpolation)) fail('Invalid sequential camera interpolation.');
          }
        } else fail('Invalid sequential camera mode.');
      }
      // Resolve all absolute endpoints in storyboard order, not object-key order.
      let inherited = config.baseline ?? {x:value.width/2,y:value.height/2,zoom:1,rotation:0};
      for (const panel of scene.panels) {
        const state = Object.hasOwn(config.panels,panel.id) ? config.panels[panel.id] : undefined;
        if (!state || state.mode==='inherit') continue;
        if (state.mode==='static'||state.mode==='break') { inherited=state.pose; continue; }
        const start=state.inPose ?? inherited;
        pose(start);
        inherited=start;
        for (const key of [...state.keys].sort((a,b)=>a.frame-b.frame)) {
          const absolute={x:start.x+key.x,y:start.y+key.y,zoom:start.zoom*key.zoom,rotation:start.rotation+key.rotation};
          pose(absolute);
          inherited=absolute;
        }
      }
    }
    arr(scene.camera, 0, 10000); const times = new Set(); const duration = scene.panels.reduce((a, p) => a + p.duration, 0);
    for (const key of scene.camera) {
      if (!record(key)) fail('Invalid camera key.'); id(key.id); num(key.frame, 0, duration - 1, true);
      if (times.has(key.frame)) fail('Camera keys must have distinct frame times.'); times.add(key.frame);
      num(key.x, -8192, 16384); num(key.y, -8192, 16384); num(key.zoom, 0.01, 100); num(key.rotation, -36000, 36000);
      if (!['linear', 'hold', 'ease'].includes(key.interpolation)) fail('Invalid camera interpolation.');
    }
  }
  if (panels < 1) fail('A storyboard must contain at least one panel.');
  arr(value.transitions,0,1999); const ordered=value.scenes.flatMap(s=>s.panels),boundaries=new Set();
  for(const t of value.transitions){if(!record(t))fail('Invalid transition.');id(t.id);const i=ordered.findIndex(p=>p.id===t.fromId);if(i<0||ordered[i+1]?.id!==t.toId||boundaries.has(t.fromId))fail('Transitions require unique adjacent panel boundaries.');boundaries.add(t.fromId);if(!['dissolve','edge-wipe','clock-wipe','slide'].includes(t.type))fail('Invalid transition type.');if(!['left','right','up','down'].includes(t.direction))fail('Invalid transition direction.');num(t.duration,2,ordered[i].duration,true);}
  arr(value.audioAssets,0,200); const assets=new Map();
  for(const asset of value.audioAssets){if(!record(asset))fail('Invalid audio asset.');id(asset.id);str(asset.name,200);num(asset.duration,1/60,1800);num(asset.sampleRate,8000,192000,true);num(asset.channels,1,8,true);arr(asset.peaks,1,2048);for(const peak of asset.peaks)num(peak,0,1);embeddedAudioPayload(asset.source);assets.set(asset.id,asset);}
  arr(value.audioTracks,0,32);let clips=0;
  for(const track of value.audioTracks){if(!record(track))fail('Invalid audio track.');id(track.id);str(track.name,200);num(track.gain,0,2);if(typeof track.mute!=='boolean'||typeof track.solo!=='boolean')fail('Invalid audio track state.');arr(track.clips,0,2000);clips+=track.clips.length;if(clips>2000)fail('Too many audio clips.');for(const clip of track.clips){if(!record(clip))fail('Invalid audio clip.');id(clip.id);str(clip.name,200);const asset=assets.get(clip.assetId);if(!asset)fail('Audio clip references missing media.');num(clip.start,0,10800000000,true);num(clip.offset,0,Math.floor(asset.duration*value.fps)-1,true);num(clip.duration,1,Math.floor(asset.duration*value.fps)-clip.offset,true);num(clip.gain,0,2);}}
  return value;
}
export function parseProject(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > MAX_PROJECT_BYTES) fail('Project must be smaller than 128 MB in this developer build.');
  let value; try { value = JSON.parse(text); } catch { fail('The project file is not valid JSON.'); }
  return validateProject(value);
}
export function serializeProject(project) {
  validateProject(project); const text = JSON.stringify(project); parseProject(text); return text;
}

/**
 * Artwork-commit serializer for current schema projects. Validate the full
 * in-memory project once, encode once and enforce the exact UTF-8 file limit.
 * Unlike serializeProject, do not parse and validate the same JSON a second
 * time on the renderer's input path. Imports still use parseProject.
 */
export function serializeArtworkProject(project, onPhase) {
  const started = onPhase ? performance.now() : 0;
  validateProject(project);
  const validatedAt = onPhase ? performance.now() : 0;
  const text = JSON.stringify(project);
  const stringifiedAt = onPhase ? performance.now() : 0;
  if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > MAX_PROJECT_BYTES) {
    fail('Project must be smaller than 128 MB in this developer build.');
  }
  if (onPhase) {
    const measuredAt = performance.now();
    onPhase('Artwork serialize: project validation', validatedAt - started);
    onPhase('Artwork serialize: JSON stringify', stringifiedAt - validatedAt);
    onPhase('Artwork serialize: UTF-8 size check', measuredAt - stringifiedAt);
  }
  return text;
}
