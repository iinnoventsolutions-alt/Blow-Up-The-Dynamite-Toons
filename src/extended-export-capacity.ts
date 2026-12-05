import {planStereoFrames,stereoBytes} from './stereo-capacity.ts';
type PlanInput={width:number;height:number;fps:number;frameCount:number;hasAudio:boolean};
// D8-D3-A: isolated planning contract; not operational export eligibility.
const exportCapacity=Object.freeze({
 MAX_SECONDS:7200, MAX_VIDEO_FRAMES:432000, MAX_ENCODED_BYTES:12*1024**3,
 MAX_RAW_AUDIO_BYTES:3*1024**3, RESERVE_BYTES:1024**3,
 HEADROOM_PERCENT:30, MAX_EDGE:1920, MAX_FRAME_BYTES:64*1024**2,
 MAX_ENCODE_ELAPSED_MS:14400000, ENCODE_IDLE_MS:120000
});
function planExtendedExport({width,height,fps,frameCount,hasAudio}:PlanInput){
 const c=exportCapacity;
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<2||height<2||width%2||height%2||Math.max(width,height)>c.MAX_EDGE||width*height*4>c.MAX_FRAME_BYTES)throw new RangeError('Invalid output dimensions');
 if(!Number.isFinite(fps)||fps<=0||fps>240||!Number.isSafeInteger(frameCount)||frameCount<1||frameCount>c.MAX_VIDEO_FRAMES)throw new RangeError('Invalid video frame plan');
 const seconds=frameCount/fps;
 if(seconds>c.MAX_SECONDS||typeof hasAudio!=='boolean')throw new RangeError('Invalid duration or audio availability');
 const audioFrames=planStereoFrames(seconds);
 const rawAudioBytes=hasAudio?stereoBytes(audioFrames):0;
 const pixels=width*height;
 const videoBitrate=pixels<=854*480?2500000:pixels<=1280*720?5000000:10000000;
 const audioBitrate=hasAudio?320000:0;
 const encodedBytes=Math.min(c.MAX_ENCODED_BYTES,Math.ceil((videoBitrate+audioBitrate)*seconds*(100+c.HEADROOM_PERCENT)/800));
 const requiredBytes=rawAudioBytes+encodedBytes+c.RESERVE_BYTES;
 return Object.freeze({seconds,audioFrames,rawAudioBytes,videoBitrate,audioBitrate,encodedBytes,reserveBytes:c.RESERVE_BYTES,requiredBytes});
}
function validateExtendedEncodedBytes(bytes:number){
 if(!Number.isSafeInteger(bytes)||bytes<1||bytes>exportCapacity.MAX_ENCODED_BYTES)throw new RangeError('Invalid extended encoded output size');
 return bytes;
}
export {exportCapacity,planExtendedExport,validateExtendedEncodedBytes};
