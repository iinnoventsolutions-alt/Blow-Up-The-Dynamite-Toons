function registerGuardedPreparationIpc({ipcMain,authenticate,getBinding}){
 for(const [channel,method] of [['guarded-export:prepare','prepare'],['guarded-export:start','start'],['guarded-export:cancel-preparation','cancel']]){
  ipcMain.handle(channel,async(event,...args)=>{
   authenticate(event);
   const binding=getBinding();
   if(!binding)throw Error('Guarded export unavailable');
   const preparation=await binding;
   authenticate(event);
   if(!preparation||binding!==getBinding())throw Error('Guarded export unavailable');
   return preparation[method](event,...args);
  });
 }
}
module.exports={registerGuardedPreparationIpc};
