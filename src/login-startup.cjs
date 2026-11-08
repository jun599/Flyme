'use strict';
const path=require('node:path'),{createHash}=require('node:crypto');
const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);

// Electron 44.4.3 removed openAsHidden. The saved startMinimized setting is
// consumed by the normal window startup path, not by a fabricated native field.
// Official contracts/source:
// https://github.com/electron/electron/blob/v44.4.3/docs/api/app.md
// https://github.com/electron/electron/blob/v44.4.3/shell/browser/browser_win.cc
function normalizedExecutable(value){
  if(typeof value!=='string'||!path.win32.isAbsolute(value)||/[\x00-\x1f"<>|?*]/.test(value)||!value.toLowerCase().endsWith('.exe'))throw Error('登录自启需要当前应用的绝对exe路径');
  return path.win32.normalize(value).toLowerCase();
}
function identity(execPath){
  const normalized=normalizedExecutable(execPath);
  return{path:execPath,args:[],name:'FreeRebuildLocal-'+createHash('sha256').update(normalized).digest('hex').slice(0,24),normalized};
}
function readSnapshot(app,id){
  if(typeof app?.getLoginItemSettings!=='function')throw Error('登录自启读取接口不可用');
  const value=app.getLoginItemSettings({path:id.path,args:[]});
  if(!object(value)||!Array.isArray(value.launchItems))throw Error('登录自启读取结果无效');
  const matching=value.launchItems.filter(item=>typeof item?.name==='string'&&item.name.toLowerCase()===id.name.toLowerCase());
  const owned=matching.filter(item=>{
    try{return item.scope==='user'&&normalizedExecutable(item.path)===id.normalized&&Array.isArray(item.args)&&item.args.length===0&&typeof item.enabled==='boolean';}
    catch{return false;}
  });
  const conflict=matching.length!==owned.length||owned.length>1;
  const item=!conflict&&owned.length===1?{name:owned[0].name,path:owned[0].path,args:[...owned[0].args],enabled:owned[0].enabled,scope:'user'}:null;
  // Windows getLoginItemSettings only enumerates this executable's entries.
  // A custom name cannot use the legacy top-level openAtLogin return value.
  return{item,conflict,otherLoginItems:value.launchItems.length-owned.length};
}
function publicStatus(snapshot,id,changed=false){
  return{available:true,name:id.name,registered:!!snapshot.item,enabled:!!snapshot.item?.enabled,conflict:snapshot.conflict,otherLoginItems:snapshot.otherLoginItems,changed,openAsHiddenSupported:false};
}
function readLoginStartupStatus({app,execPath}={}){
  const id=identity(execPath);
  try{return publicStatus(readSnapshot(app,id),id);}
  catch{return{available:false,name:id.name,registered:null,enabled:null,conflict:false,otherLoginItems:null,changed:false,openAsHiddenSupported:false,error:'无法读取Windows登录自启状态'};}
}
function fail(message,code,cause){const error=new Error(message,{cause});error.code=code;return error;}
function unchanged(left,right){return !!left.item===!!right.item&&(!left.item||left.item.enabled===right.item.enabled&&left.item.name===right.item.name&&left.item.path===right.item.path&&JSON.stringify(left.item.args)===JSON.stringify(right.item.args))&&!right.conflict;}
function restoreSnapshot(app,id,before){
  const current=readSnapshot(app,id);
  if(current.conflict)throw Error('自启项归属已变化');
  if(unchanged(before,current))return current;
  if(before.item){
    app.setLoginItemSettings({name:before.item.name,path:before.item.path,args:[...before.item.args],openAtLogin:true,enabled:before.item.enabled});
  }else if(current.item){
    // Never remove a name based solely on absence or an unrelated path/scope.
    app.setLoginItemSettings({name:current.item.name,path:current.item.path,args:[...current.item.args],openAtLogin:false});
  }
  const restored=readSnapshot(app,id);
  if(!unchanged(before,restored))throw Error('自启项恢复未确认');
  return restored;
}

function updateLoginStartup({app,execPath,previous={},next={},input={},persist}={}){
  const id=identity(execPath);
  if(!object(previous)||!object(next)||!object(input)||typeof persist!=='function')throw Error('登录自启事务参数无效');
  const oldValue=previous.autoLaunch??false,newValue=next.autoLaunch??false;
  if(typeof oldValue!=='boolean'||typeof newValue!=='boolean'||own(input,'autoLaunch')&&typeof input.autoLaunch!=='boolean')throw Error('自动启动必须是布尔值');
  const explicit=own(input,'autoLaunch');
  if(explicit&&input.autoLaunch!==newValue||!explicit&&oldValue!==newValue)throw Error('自动启动变更需要显式且一致的autoLaunch字段');
  const requested=explicit&&oldValue!==newValue;
  if(!requested){
    const status=readLoginStartupStatus({app,execPath});
    const result=persist();if(result&&typeof result.then==='function')throw Error('登录自启事务只支持同步保存');
    return status;
  }
  if(typeof app?.setLoginItemSettings!=='function')throw fail('Windows登录自启设置接口不可用，未保存偏好','LOGIN_STARTUP_UNAVAILABLE');
  let before;
  try{before=readSnapshot(app,id);}catch(error){throw fail('无法读取Windows登录自启原状态，未保存偏好','LOGIN_STARTUP_UNAVAILABLE',error);}
  if(before.conflict)throw fail('登录自启项名称、路径或归属冲突，未修改系统或偏好','LOGIN_STARTUP_CONFLICT');
  let attempted=false;
  try{
    if(newValue){
      attempted=true;app.setLoginItemSettings({name:before.item?.name||id.name,path:before.item?.path||id.path,args:[...(before.item?.args||[])],openAtLogin:true,enabled:true});
    }else if(before.item){
      attempted=true;app.setLoginItemSettings({name:before.item.name,path:before.item.path,args:[...before.item.args],openAtLogin:false});
    }
    const applied=readSnapshot(app,id);
    if(applied.conflict||!!applied.item!==newValue||newValue&&!applied.item.enabled)throw Error('系统未确认登录自启设置生效');
    const result=persist();if(result&&typeof result.then==='function')throw Error('登录自启事务只支持同步保存');
    return publicStatus(applied,id,attempted);
  }catch(error){
    if(attempted){
      try{restoreSnapshot(app,id,before);}
      catch(rollback){throw fail('设置未保存，且Windows登录自启恢复失败；请检查系统启动设置','LOGIN_STARTUP_ROLLBACK_FAILED',rollback);}
      throw fail('设置未保存，Windows登录自启已恢复原状态','LOGIN_STARTUP_NOT_SAVED',error);
    }
    throw error;
  }
}

module.exports={readLoginStartupStatus,updateLoginStartup};
