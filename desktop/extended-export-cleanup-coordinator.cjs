// Internal extended-export cleanup coordinator; no production registration.
const {createExtendedExportResourceOwner}=require('./extended-export-resource-owner.cjs');
const {createExtendedExportProcessLifecycle}=require('./extended-export-process-lifecycle.cjs');
// Callbacks must dispose only resources owned by this export and support retry.
// Register resources in acquisition order: workspace, staged audio, transport, encoder.
function createExtendedExportCleanupCoordinator({removeWorkspace}={}){
 if(typeof removeWorkspace!=='function')throw new TypeError('Workspace cleanup required');
 const owner=createExtendedExportResourceOwner();
 const workspace=owner.register('workspace',removeWorkspace);
 let phase=0,encoder=null,workspaceTransferred=false;
 function registerStagedAudio(dispose){
  if(phase!==0)throw new Error('Invalid staged audio registration order');
  owner.register('staged audio',dispose);
  phase=1;
 }
 function registerTransport(close){
  if(phase>1)throw new Error('Invalid transport registration order');
  owner.register('transport',close);
  phase=2;
 }
 // Attach synchronously immediately after spawn, before yielding to the event loop.
 function registerEncoder(child,options){
  if(phase>2||owner.stats().sealed||workspaceTransferred)throw new Error('Invalid encoder registration state');
  const lifecycle=createExtendedExportProcessLifecycle(child,options);
  owner.register('encoder',()=>lifecycle.terminate());
  encoder=lifecycle;
  phase=3;
 }
 // Successful output handoff is allowed only after confirmed encoder closure.
 // The caller assumes workspace ownership and must arrange its own disposal.
 function transferWorkspace(){
  if(!encoder?.stats().closed)throw new Error('Encoder closure required before workspace transfer');
  owner.transfer(workspace);
  workspaceTransferred=true;
 }
 function stats(){return Object.freeze({...owner.stats(),encoderClosed:encoder?.stats().closed??null,workspaceTransferred})}
 return Object.freeze({registerStagedAudio,registerTransport,registerEncoder,transferWorkspace,dispose:owner.dispose,fail:owner.fail,stats});
}
module.exports={createExtendedExportCleanupCoordinator};
