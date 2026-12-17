export function parseTimelineTimecode(value: string, fps: number): number | null {
  const match = /^(\d+):([0-5]\d):(\d{2})$/.exec(value.trim());
  if (!match || !Number.isInteger(fps) || fps <= 0) return null;
  const [, minutes, seconds, frames] = match;
  if (Number(frames) >= fps) return null;
  const frame = (Number(minutes) * 60 + Number(seconds)) * fps + Number(frames);
  return Number.isSafeInteger(frame) ? frame : null;
}
