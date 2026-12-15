const phases=['audio','frames','finalizing','transferring','staging','publishing','cleanup'] as const;
export type GuardedPhase=typeof phases[number];
export type GuardedProgress={phase:GuardedPhase;fraction:number};
export function createGuardedProgress(id:string,notify:(progress:GuardedProgress)=>void){
 let last=-1,fraction=0;
 return (raw:unknown)=>{
  if(!raw||typeof raw!=='object')return;
  const update=raw as {id?:unknown;phase?:unknown;fraction?:unknown};
  const index=phases.indexOf(update.phase as GuardedPhase);
  const value=update.fraction;
  if(update.id!==id||index<0||index<last||typeof value!=='number'||!Number.isFinite(value)||value<0||value>1||(index===last&&value<=fraction))return;
  last=index;fraction=value;
  notify({phase:phases[index],fraction:value});
 };
}
