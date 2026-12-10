/** Intercept orderly quit only when guarded export ownership may exist. */
function createGuardedQuit({app,recovery,enabled,hasWindow,requestClose,onFailure}){
 let pending=false,allowed=false;
 function beforeQuit(event){
  if(allowed||!enabled())return;
  event.preventDefault();
  if(pending)return;
  // Existing window close handling owns save/discard/cancel decisions.
  if(hasWindow()){requestClose();return;}
  pending=true;
  void Promise.resolve().then(()=>recovery.recover()).then(()=>{
   if(recovery.stats().pending!==0||hasWindow())throw Error('Guarded cleanup incomplete');
   allowed=true;
   app.quit();
  }).catch(error=>{allowed=false;onFailure(error);}).finally(()=>{pending=false;});
 }
 app.on('before-quit',beforeQuit);
 return Object.freeze({pending:()=>pending});
}
module.exports={createGuardedQuit};
