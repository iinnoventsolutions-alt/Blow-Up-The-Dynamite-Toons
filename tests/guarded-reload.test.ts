import test from 'node:test';
import assert from 'node:assert/strict';
import reload from '../desktop/guarded-reload.cjs';
import {readFileSync} from 'node:fs';
function fixture(){
 const app={isPackaged:false},env:Record<string,string>={RFDR_ENABLE_PRODUCTION_EXPORT:'1',V1124_ENABLE_MP4_MOV:'1',V1124_ENABLE_GUARDED_EXPORT:'1'};
 const pageURL='file:///trusted/index.html';let calls=0,allowed=true,destroyed=false,contentsDestroyed=false,url=pageURL;
 const window={isDestroyed:()=>destroyed,webContents:{isDestroyed:()=>contentsDestroyed,getURL:()=>url,reload(){calls++;}}};
 let current:typeof window|null=window;
 const options={app,platform:'darwin',env,getWindow:()=>current,canReload:()=>allowed,pageURL};
 return {options,app,env,menu:()=>reload.createGuardedReloadMenu(options),calls:()=>calls,block:()=>{allowed=false;},destroy:()=>{destroyed=true;},destroyContents:()=>{contentsDestroyed=true;},remove:()=>{current=null;},navigate:()=>{url='file:///other.html';}};
}
test('guarded reload menu requires unpackaged macOS and every explicit opt-in',()=>{
 const f=fixture();assert.equal(f.menu().length,1);
 f.app.isPackaged=true;assert.deepEqual(f.menu(),[]);f.app.isPackaged=false;
 f.options.platform='win32';assert.deepEqual(f.menu(),[]);f.options.platform='darwin';
 for(const key of Object.keys(f.env)){f.env[key]='0';assert.deepEqual(f.menu(),[]);f.env[key]='1';}
});
test('guarded reload invokes native reload on the trusted live window',()=>{
 const f=fixture(),[item]=f.menu();assert.equal(item.label,'Reload Renderer (Development Only)');assert.equal(item.accelerator,'Cmd+Shift+R');item.click();assert.equal(f.calls(),1);
});
test('guarded reload rechecks activation at invocation',()=>{
 const f=fixture(),[item]=f.menu();f.env.V1124_ENABLE_GUARDED_EXPORT='0';item.click();assert.equal(f.calls(),0);
 f.env.V1124_ENABLE_GUARDED_EXPORT='1';f.app.isPackaged=true;item.click();assert.equal(f.calls(),0);
});
test('guarded reload refuses unsafe window and close or dirty states',()=>{
 for(const key of ['block','destroy','destroyContents','remove','navigate'] as const){const f=fixture(),[item]=f.menu();f[key]();item.click();assert.equal(f.calls(),0,key);}
});
test('guarded reload main menu preserves navigation guards and blocks dirty or quitting state',()=>{
 const source=readFileSync(new URL('../desktop/main.cjs',import.meta.url),'utf8');
 assert.ok(source.includes('canReload:()=>!dirty&&!closePrompt&&!quitRequested&&!guardedQuit.pending()'));
 assert.ok(source.includes('...reloadMenu'));
 assert.ok(source.includes("win.webContents.on('will-navigate', (event) => event.preventDefault())"));
 assert.ok(source.includes("win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))"));
});
