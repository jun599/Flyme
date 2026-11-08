'use strict';
const {app,BrowserWindow,session}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..'),profile=process.env.FREE_TELEGRAM_CONTEXT_PROFILE;
if(!profile||!path.resolve(profile).startsWith(path.join(root,'output')+path.sep))throw Error('Isolated context fixture profile required');
app.setPath('userData',path.join(profile,'browser'));app.setPath('sessionData',path.join(profile,'browser'));global.contextRequests=[];global.contextWindows=[];
global.contextBoot={mainFile:__filename,appPath:app.getAppPath(),dataDir:profile,exe:process.execPath};
app.whenReady().then(async()=>{
  const html=fs.readFileSync(path.join(__dirname,'telegram-context.html')),module=fs.readFileSync(path.join(__dirname,'telegram-context-native.mjs'));
  for(const platform of ['telegram-k','telegram-z']){
    const ses=session.fromPartition('context-'+platform);ses.registerPreloadScript({type:'frame',id:'flyme-telegram-context',filePath:path.join(root,'src/telegram-context-preload.cjs')});
    ses.protocol.handle('https',request=>{const url=new URL(request.url);global.contextRequests.push({origin:url.origin,path:url.pathname});if(url.origin!=='https://web.telegram.org')return new Response('Blocked',{status:403});if(url.pathname==='/k/'||url.pathname==='/a/')return new Response(html,{headers:{'content-type':'text/html;charset=utf-8'}});if(url.pathname==='/a/assets/index-NeLJdjHU.js')return new Response('export{};',{headers:{'content-type':'application/javascript'}});if(url.pathname==='/a/assets/InputText-uDC29-rO.js')return new Response(module,{headers:{'content-type':'application/javascript'}});return new Response('Not found',{status:404});});
    const win=new BrowserWindow({show:false,width:900,height:600,webPreferences:{session:ses,nodeIntegration:false,contextIsolation:true,sandbox:true}});
    global.contextWindows.push(win);
    await win.loadURL('https://web.telegram.org/'+(platform==='telegram-k'?'k':'a')+'/');
  }
});
app.on('window-all-closed',()=>app.quit());
