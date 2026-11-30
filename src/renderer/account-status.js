'use strict';
(function(root){
  // Callers bind signals to the current view/page before using this model.
  // A loaded document or working DOM selector alone is not a server connection.
  const pageSources=new Set(['application-ui','chat-adapter','local-demo']);
  const connectionSources=new Set(['platform-native','platform-ui','browser-network']);
  function result(state,label,reasonCode,{running=false,connected=null,source='host',normal=false}={}){
    return Object.freeze({state,label,tone:normal?'normal':'neutral',running,connected,source,reasonCode});
  }
  function resolveAccountStatus(input={}){
    if(!input||typeof input!=='object'||Array.isArray(input))throw new TypeError('账号状态输入必须为对象');
    const exists=input.viewExists===true;
    if(input.isOff===true)return result('closed','会话已关闭','session-closed',{connected:false});
    if(input.error===true||typeof input.error==='string'&&input.error.length>0)return result('error','网页异常',input.networkLoadFailure===true?'network-load-failed':'view-error',{connected:false});
    if(!exists)return result('dormant','网页未打开','view-not-created');
    const page=input.connection;
    const native=input.nativeConnection?.source==='platform-native'?input.nativeConnection:null;
    const pairing=page?.source==='platform-ui'&&['pairing-observed','login-required'].includes(page.state);
    let c=native??page;
    if(page?.state==='offline')c=page;
    if(pairing&&native?.state!=='login-required'&&native?.state!=='offline'){
      if(page.state==='pairing-observed'||native?.state==='connected'||input.loading===true){
        return result('confirming-login','正在确认登录状态','pairing-unconfirmed',{running:true,source:'platform-ui'});
      }
      c=page;
    }
    const state=c&&typeof c==='object'&&!Array.isArray(c)&&connectionSources.has(c.source)?c.state:'unknown';
    const source=state!=='unknown'?c.source:'host';
    // Explicit loss of connectivity/login supersedes a previously ready UI.
    if(state==='offline')return result('offline','未连接','connection-offline',{running:true,connected:false,source});
    if(state==='login-required'&&source!=='browser-network')return result('login-required','等待登录或扫码','authentication-required',{running:true,connected:false,source});
    if(input.loading===true)return result('loading','网页加载中','document-loading',{running:true});
    if(state==='connected'&&source==='platform-native')return result('connected','已连接','native-connected',{running:true,connected:true,source,normal:true});
    if(c?.source==='platform-native'&&state==='unknown')return result('unknown','平台连接状态未知','native-state-unconfirmed',{running:true,source:'platform-native'});
    if(input.pageReady===true&&pageSources.has(input.pageReadySource))return result('running','网页就绪，平台连接未验证','application-ready',{running:true,source:input.pageReadySource,normal:true});
    return result('unknown','网页状态待确认','page-unconfirmed',{running:true});
  }
  function presentAccountStatus(status,selected=false,keepReady=false){
    if(!status||typeof status!=='object'||!['normal','neutral'].includes(status.tone))throw new TypeError('账号状态结果无效');
    const current=selected===true;
    return Object.freeze({
      className:status.tone==='normal'||keepReady?(current?'account-running-current':'account-running'):'account-not-running',
      state:status.state,
      label:(current?'当前窗口 · ':status.running||keepReady?'后台 · ':'')+(keepReady?'会话已打开':status.label),
      source:status.source
    });
  }
  const api=Object.freeze({resolveAccountStatus,presentAccountStatus});
  if(typeof module==='object'&&module.exports)module.exports=api;else root.FreeAccountStatus=api;
})(globalThis);
