'use strict';

const readyScript='document.readyState';
const resetWorkersScript='(async()=>{if(!navigator.serviceWorker)throw new Error("当前网页不支持重新注册服务组件");const registrations=await navigator.serviceWorker.getRegistrations();await Promise.all(registrations.map(registration=>registration.unregister()));return registrations.length;})()';

function refreshError(code,message){return Object.assign(new Error(message),{code});}

// Each stage owns its listeners. A crash or destruction must release it even
// when Chromium never settles the outstanding JavaScript or load promise.
function webRefreshStep(contents,start,timeoutMs,{reload=false,schedule=setTimeout,cancel=clearTimeout}={}){
  const cleanups=[];
  let timer;
  return new Promise((resolve,reject)=>{
    const listen=(name,fn)=>{contents.on(name,fn);cleanups.push(()=>contents.removeListener(name,fn));};
    listen('destroyed',()=>reject(refreshError('VIEW_CLOSED','窗口已关闭，刷新操作已取消')));
    listen('render-process-gone',()=>reject(refreshError('RENDERER_GONE','网页进程已退出')));
    timer=schedule(()=>reject(refreshError('REFRESH_TIMEOUT','等待网页响应超时')),timeoutMs);
    if(!reload){Promise.resolve(start()).then(resolve,reject);return;}
    let navigationStarted=false;
    listen('did-start-navigation',(event,_url,inPlace,mainFrame)=>{
      if(!(event.isMainFrame??mainFrame))return;
      if(navigationStarted||event.isSameDocument||inPlace)reject(refreshError('VIEW_CHANGED','网页已变化，旧刷新操作已取消'));
      navigationStarted=true;
    });
    listen('did-fail-load',(_event,code,description,_url,mainFrame)=>{
      if(mainFrame)reject(refreshError('REFRESH_LOAD_FAILED',`页面加载失败：${description}（${code}）`));
    });
    listen('did-finish-load',()=>{if(navigationStarted)resolve();});
    start();
  }).finally(()=>{cancel(timer);for(const cleanup of cleanups)cleanup();});
}

module.exports={readyScript,resetWorkersScript,webRefreshStep};
