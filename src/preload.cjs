'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const subscribe=(channel,callback)=>{
  if (typeof callback!=='function') throw new TypeError('callback must be a function');
  const listener=(_event,data)=>callback(data);
  ipcRenderer.on(channel,listener);
  return ()=>ipcRenderer.removeListener(channel,listener);
};
contextBridge.exposeInMainWorld('free',Object.freeze({
  invoke:(action,payload)=>ipcRenderer.invoke('free:invoke',action,payload),
  addDroppedTaskMedia:(draftId,file)=>{
    const filePath=webUtils.getPathForFile(file);
    if(!filePath)throw new Error('请从文件管理器拖入本地图片或视频');
    return ipcRenderer.invoke('free:task-media-drop',{draftId,filePath});
  },
  onState:callback=>subscribe('free:state',callback),
  onAppUpdate:callback=>subscribe('free:app-update',callback),
  onSignalUpdate:callback=>subscribe('free:signal-update',callback),
  onView:callback=>subscribe('free:view',callback),
  onChat:callback=>subscribe('free:chat',callback),
  onAI:callback=>subscribe('free:ai',callback),
  onSmartReplyResult:callback=>subscribe('free:smart-reply-result',callback),
  onMessageJobs:callback=>subscribe('free:message-jobs',callback),
  onNotice:callback=>subscribe('free:notice',callback)
}));
