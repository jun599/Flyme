'use strict';
const {app,BrowserWindow,session,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path');
const {TelegramModuleService,registerTelegramModuleIPC}=require('../../src/telegram-module-service.cjs');
const moduleService=new TelegramModuleService(),records=new Map();
registerTelegramModuleIPC({ipcMain,service:moduleService,recordFor:event=>event.senderFrame===event.sender.mainFrame?records.get(event.sender.id):null,getPlatform:record=>record.platform,isClosing:()=>false});
const {deployment,nativeModule}=require('./telegram-deployment-fixture.cjs')();
const root=path.resolve(__dirname,'../..'),profile=process.env.FREE_TELEGRAM_CONTEXT_PROFILE;
if(!profile||!path.resolve(profile).startsWith(path.join(root,'output')+path.sep))throw Error('Isolated context fixture profile required');
app.setPath('userData',path.join(profile,'browser'));app.setPath('sessionData',path.join(profile,'browser'));global.contextRequests=[];global.contextWindows=[];
global.contextBoot={mainFile:__filename,appPath:app.getAppPath(),dataDir:profile,exe:process.execPath,deployment};
app.whenReady().then(async()=>{
  const html=fs.readFileSync(path.join(__dirname,'telegram-context.html'),'utf8').replaceAll('/a/assets/index-NeLJdjHU.js',deployment.entry).replaceAll('/a/assets/InputText-uDC29-rO.js',deployment.module);
  for(const platform of ['telegram-k','telegram-z']){
    const ses=session.fromPartition('context-'+platform);
    ses.registerPreloadScript({type:'frame',id:'flyme-telegram-native',filePath:path.join(root,'src/telegram-native-preload.cjs')});
    ses.registerPreloadScript({type:'frame',id:'flyme-telegram-context',filePath:path.join(root,'src/telegram-context-preload.cjs')});
    ses.protocol.handle('https',request=>{const url=new URL(request.url);global.contextRequests.push({origin:url.origin,path:url.pathname});if(url.origin!=='https://web.telegram.org')return new Response('Blocked',{status:403});if(url.pathname==='/k/'||url.pathname==='/a/')return new Response(html,{headers:{'content-type':'text/html;charset=utf-8'}});if(url.pathname===deployment.entry)return new Response('export{};',{headers:{'content-type':'application/javascript'}});if(url.pathname===deployment.module)return new Response(nativeModule,{headers:{'content-type':'application/javascript'}});return new Response('Not found',{status:404});});
    const win=new BrowserWindow({show:false,width:900,height:600,webPreferences:{session:ses,nodeIntegration:false,contextIsolation:true,sandbox:true}});
    records.set(win.webContents.id,{id:platform,platform,view:{webContents:win.webContents},navigationRevision:0});
    global.contextWindows.push(win);
    await win.loadURL('https://web.telegram.org/'+(platform==='telegram-k'?'k':'a')+'/');
  }
});
app.on('window-all-closed',()=>app.quit());
app.on('will-quit',()=>moduleService.close());
