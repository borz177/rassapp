import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),root=path.resolve('.');

function preload(platform){
  const exposed={};
  vm.runInNewContext(fs.readFileSync('preload.js','utf8'),{process:{platform},require:()=>({contextBridge:{exposeInMainWorld:(name,value)=>{exposed[name]=value;}},ipcRenderer:{send(){},invoke(){}}})});
  return exposed;
}
async function desktop(platform,dark=false){
  let window;const themeHandlers={},storage=[],ipc={};
  const nativeTheme={shouldUseDarkColors:dark,on:(name,fn)=>{themeHandlers[name]=fn;}};
  const electron={
    app:{whenReady:()=>Promise.resolve(),on(){},quit(){}},
    BrowserWindow:class{
      constructor(options){window=this;this.options=options;this.webContents={on(){},setWindowOpenHandler(){}};}
      setMenu(){}on(){}loadURL(url){this.url=url;}isDestroyed(){return false;}
      setBackgroundColor(color){this.background=color;}setContentProtection(){}
    },
    Menu:{buildFromTemplate:()=>({}),setApplicationMenu(){}},shell:{},protocol:{handle(){}},net:{},
    session:{defaultSession:{clearStorageData:async opts=>{storage.push(opts);}}},
    ipcMain:{on:(name,fn)=>{ipc[name]=fn;},handle:(name,fn)=>{ipc[name]=fn;}},nativeTheme,
  };
  vm.runInNewContext(fs.readFileSync('electron.cjs','utf8'),{
    require:name=>name==='electron'?electron:name==='fs'?{...fs,existsSync:()=>true}:require(name),
    __dirname:root,process:{platform,env:{}},console,URL,Response,
  });
  await new Promise(resolve=>setImmediate(resolve));
  return {window,nativeTheme,themeHandlers,storage,ipc};
}
test('Windows использует веб-оформление и стандартную рамку с переключением темы',async()=>{
  assert.equal(preload('win32').finuchetShell.floating,false);
  assert.equal(preload('win32').finuchetShell.platform,'win32');
  const w=await desktop('win32');
  for(const name of ['titleBarStyle','titleBarOverlay','backgroundMaterial','vibrancy'])assert.equal(w.window.options[name],undefined);
  assert.equal(w.window.options.backgroundColor,'#f8fafc');
  w.nativeTheme.shouldUseDarkColors=true;w.themeHandlers.updated();assert.equal(w.window.background,'#0f172a');
  w.nativeTheme.shouldUseDarkColors=false;w.themeHandlers.updated();assert.equal(w.window.background,'#f8fafc');
  assert(w.window.options.minWidth>=960);
});
test('Mac сохраняет парящие панели и системные кнопки внутри боковой панели',async()=>{
  assert.equal(preload('darwin').finuchetShell.floating,true);
  const m=await desktop('darwin');assert.equal(m.window.options.titleBarStyle,'hiddenInset');assert.equal(m.window.options.vibrancy,'under-window');
  assert.equal(m.window.options.trafficLightPosition.x,28);
});
test('обновление сохраняет адрес приложения, данные входа и защищённый просмотр',async()=>{
  const w=await desktop('win32');assert.equal(w.window.url,'https://rassrochka.pro/app');
  assert.deepEqual(Array.from(w.storage[0].storages),['serviceworkers','cachestorage']);
  assert.equal(typeof preload('win32').finuchetShell.setWatchlistProtection,'function');
  assert.equal(typeof w.ipc['watchlist-content-protection'],'function');
});
