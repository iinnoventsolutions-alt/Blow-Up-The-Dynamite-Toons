// Internal extended-export lifecycle contract. No production registration.
function createExtendedExportResourceOwner(){
 const resources=new Map();
 let sealed=false,pending=null;
 function register(label,cleanup){
  if(sealed)throw new Error('Resource owner sealed');
  if(typeof label!=='string'||!label.trim()||typeof cleanup!=='function')throw new TypeError('Invalid resource registration');
  const token=Object.freeze({});
  resources.set(token,{label,cleanup});
  return token;
 }
 function transfer(token){
  if(sealed)throw new Error('Resource owner sealed');
  if(!resources.delete(token))throw new TypeError('Resource not owned');
 }
 function dispose(){
  sealed=true;
  if(pending)return pending;
  // Defer callbacks until the shared promise is installed.
  pending=Promise.resolve().then(async()=>{
   const failures=[];
   for(const [token,entry] of [...resources].reverse()){
    try{await entry.cleanup();resources.delete(token)}
    catch(error){
     failures.push(new Error('Resource cleanup failed: '+entry.label,{cause:error}));
     // Earlier registrations may be dependencies of this resource.
     // Keep them owned until the failed cleanup can be retried.
     break;
    }
   }
   if(failures.length)throw new AggregateError(failures,'Extended export cleanup failed');
  }).finally(()=>{pending=null});
  return pending;
 }
 async function fail(original){
  try{await dispose()}
  catch(cleanup){throw new AggregateError([original,...cleanup.errors],'Extended export failed and cleanup incomplete',{cause:original})}
  throw original;
 }
 function stats(){return Object.freeze({sealed,pending:pending!==null,owned:resources.size})}
 return Object.freeze({register,transfer,dispose,fail,stats});
}
module.exports={createExtendedExportResourceOwner};
