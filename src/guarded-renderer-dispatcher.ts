/** C4-B1: renderer-side guarded RPC dispatcher; explicit subscription only. */
import type {Project} from './model.ts';
import type {createGuardedRendererSession} from './guarded-renderer-session.ts';
type Session=ReturnType<typeof createGuardedRendererSession>;
type Identity={id:string;revision:string};
type Envelope=Identity&{token:string;kind:string;data?:unknown};
type Reply=Omit<Envelope,'data'>&{ok:boolean;data?:unknown};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function createGuardedRendererDispatcher(createSession:(project:Project,identity:Identity)=>Session,reply:(message:Reply)=>void){
 let disposed=false;
 let active:{identity:Identity;session:Session;pending:Promise<unknown>|null;closing:Promise<void>|null}|null=null;
 async function end(entry:NonNullable<typeof active>){
  if(!entry.closing)entry.closing=Promise.resolve().then(async()=>{
   entry.session.close();
   await entry.pending?.catch(()=>{});
   if(active===entry)active=null;
  }).catch(error=>{entry.closing=null;throw error;});
  await entry.closing;
 }
 async function handle(value:unknown){
  if(disposed||!value||typeof value!=='object'||Array.isArray(value))return;
  const m=value as Envelope;
  if(![m.token,m.id,m.revision].every(v=>typeof v==='string'&&uuid.test(v))||!['open','beginAudio','readAudio','frame','close'].includes(m.kind))return;
  const identity={id:m.id,revision:m.revision},envelope={...identity,token:m.token,kind:m.kind};
  const send=(ok:boolean,data?:unknown)=>{if(!disposed)reply({...envelope,ok,data});};
  const entry=active;
  try{
   if(m.kind==='open'){
    if(entry||!m.data||typeof m.data!=='object'||Array.isArray(m.data))throw Error('Invalid open');
    active={identity,session:createSession(structuredClone(m.data) as Project,identity),pending:null,closing:null};
    send(true);return;
   }
   if(!entry){if(m.kind==='close'){send(true);return;}throw Error('No session');}
   if(entry.identity.id!==m.id||entry.identity.revision!==m.revision)throw Error('Stale session');
   if(m.kind==='close'){await end(entry);send(true);return;}
   if(entry.pending||entry.closing)throw Error('Renderer busy');
   const key=m.kind==='frame'?'index':m.kind==='beginAudio'?'totalFrames':'startFrame';
   const data=m.data as Record<string,number>|null;
   if(!data||Object.keys(data).length!==1||!Number.isSafeInteger(data[key])||data[key]<(key==='totalFrames'?1:0))throw Error('Invalid request');
   const operation=Promise.resolve().then<unknown>(()=>m.kind==='frame'?entry.session.frame({...identity,index:data[key]}):m.kind==='beginAudio'?entry.session.beginAudio({...identity,totalFrames:data[key]}):entry.session.readAudio({...identity,startFrame:data[key]}));
   entry.pending=operation;
   try{const result=await operation;if(active===entry&&!entry.closing)send(true,result);}
   finally{entry.pending=null;}
  }catch{send(false);}
 }
 async function dispose(){disposed=true;if(active)await end(active);}
 return Object.freeze({handle,dispose,stats:()=>Object.freeze({disposed,active:!!active,busy:!!active?.pending})});
}
