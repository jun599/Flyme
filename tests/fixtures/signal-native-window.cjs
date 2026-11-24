'use strict';
const {app,BrowserWindow}=require('electron');
const path=require('node:path');
if(!process.env.SIGNAL_WINDOW_FIXTURE_PROFILE)throw Error('Isolated profile required');
app.setPath('userData',path.resolve(process.env.SIGNAL_WINDOW_FIXTURE_PROFILE));
async function openWindow(){
  const win=new BrowserWindow({width:640,height:480,frame:false,show:true,title:'Signal native window fixture',webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  await win.loadURL('data:text/html,'+encodeURIComponent('<!doctype html><html><body style="margin:0;background:#dbeafe"><label>Isolated window fixture <input id="draft" autofocus></label></body></html>'));
  return win;
}
globalThis.replaceSignalFixtureWindow=async()=>{
  const previous=BrowserWindow.getAllWindows()[0];
  await openWindow();
  previous.destroy();
};
app.whenReady().then(openWindow);
app.on('window-all-closed',()=>app.quit());
