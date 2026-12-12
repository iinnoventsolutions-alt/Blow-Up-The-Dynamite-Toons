/** D8-D3-B2 isolated renderer dispatcher; no preload or production registration. */
import type {createExtendedRendererAudioSession} from './extended-renderer-audio-session.ts';
type Session=ReturnType<typeof createExtendedRendererAudioSession>;
type Request={token:string;sessionId:string;kind:string;totalFrames?:number;startFrame?:number};
type Reply={token:string;sessionId:string;kind:string;data?:unknown;error?:string};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function createExtendedStereoDispatcher(createSession:()=>Session,reply:(message:Reply)=>void){
 let closed=false,active:{id:string;session:Session;busy:boolean}|null=null;
 function end(entry:NonNullable<typeof active>){if(active===entry)active=null;entry.session.close();}
 async function handle(message:unknown){
  if(closed||!message||typeof message!=='object'||Array.isArray(message))return;
  const m=message as Request;
  if(typeof m.token!=='string'||!uuid.test(m.token)||typeof m.sessionId!=='string'||!uuid.test(m.sessionId)||!['stereo-begin','stereo-chunk','stereo-cancel'].includes(m.kind))return;
  const envelope={token:m.token,sessionId:m.sessionId,kind:m.kind};
  if(m.kind==='stereo-cancel'){if(active?.id===m.sessionId)end(active);return;}
  let entry=active;
  try{
   if(m.kind==='stereo-begin'){
    if(entry||!Number.isSafeInteger(m.totalFrames)||m.totalFrames!<1||m.totalFrames!>345600000)throw new Error('Invalid extended session');
    entry={id:m.sessionId,session:createSession(),busy:false};active=entry;
    const data=entry.session.begin(m.totalFrames!);
    reply({...envelope,data});return;
   }
   if(!entry||entry.id!==m.sessionId||entry.busy||!Number.isSafeInteger(m.startFrame)||m.startFrame!<0)throw new Error('Invalid extended chunk request');
   entry.busy=true;
   const data=await entry.session.read(m.startFrame!);
   if(active===entry&&!closed)reply({...envelope,data});
  }catch{
   if(entry&&entry.id===m.sessionId&&active===entry)end(entry);
   if(!closed)reply({...envelope,error:'Extended audio request failed'});
  }finally{if(entry)entry.busy=false;}
 }
 return Object.freeze({handle,close(){closed=true;if(active)end(active);},stats(){return Object.freeze({closed,active:!!active});}});
}
