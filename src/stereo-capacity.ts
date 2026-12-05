// D8-C2-B1: planning capacity is not operational export eligibility.
const SAMPLE_RATE = 48000;
const CHANNELS = 2;
const BYTES_PER_SAMPLE = 4;
const BYTES_PER_FRAME = CHANNELS * BYTES_PER_SAMPLE;
const CHUNK_FRAMES = SAMPLE_RATE;
const LEGACY_SECONDS = 600;
const PRIMARY_SECONDS = 3600;
const STRETCH_SECONDS = 7200;
const LEGACY_MAX_FRAMES = LEGACY_SECONDS * SAMPLE_RATE;
const MAX_RAW_AUDIO_BYTES = 3 * 1024 ** 3;
const LEGACY_BUFFER_BYTES = 128 * 1024 ** 2;
const LEGACY_RAW_DEFAULT_BYTES = 512 * 1024 ** 2;
const LEGACY_RAW_MAX_BYTES = 2 * 1024 ** 3;
const capacity = Object.freeze({SAMPLE_RATE, CHANNELS, BYTES_PER_SAMPLE, BYTES_PER_FRAME, CHUNK_FRAMES, LEGACY_SECONDS, PRIMARY_SECONDS, STRETCH_SECONDS, LEGACY_MAX_FRAMES, MAX_RAW_AUDIO_BYTES, LEGACY_BUFFER_BYTES, LEGACY_RAW_DEFAULT_BYTES, LEGACY_RAW_MAX_BYTES});
function planStereoFrames(seconds: number, sampleRate: number = SAMPLE_RATE, channels: number = CHANNELS) {
 if (!Number.isFinite(seconds) || seconds <= 0 || seconds > STRETCH_SECONDS || sampleRate !== SAMPLE_RATE || channels !== CHANNELS) throw new RangeError('Invalid stereo planning duration or format');
 const frames = Math.round(seconds * SAMPLE_RATE);
 if (!Number.isSafeInteger(frames) || frames < 1) throw new RangeError('Invalid stereo frame count');
 return frames;
}
function stereoBytes(frames: number) {
 if (!Number.isSafeInteger(frames) || frames < 1 || frames > STRETCH_SECONDS * SAMPLE_RATE) throw new RangeError('Invalid stereo frame count');
 const bytes = frames * BYTES_PER_FRAME;
 if (!Number.isSafeInteger(bytes) || bytes > MAX_RAW_AUDIO_BYTES) throw new RangeError('Stereo storage ceiling exceeded');
 return bytes;
}
function stereoChunkFrames(total: number, offset: number) {
 stereoBytes(total);
 if (!Number.isSafeInteger(offset) || offset < 0 || offset >= total || offset % CHUNK_FRAMES !== 0) throw new RangeError('Invalid stereo chunk offset');
 return Math.min(CHUNK_FRAMES, total - offset);
}
export {capacity, planStereoFrames, stereoBytes, stereoChunkFrames};
