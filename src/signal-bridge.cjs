'use strict';
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const { WebSocketServer, WebSocket } = require('ws');
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
const id = v => typeof v === 'string' && v.length > 0 && v.length <= 160 && !!v.trim() && !/[\x00-\x1f\x7f]/.test(v) && !['__proto__', 'constructor', 'prototype'].includes(v.trim());
const context = value => exact(value, ['type', 'conversationId', 'conversationTitle', 'conversationType']) && value.type === 'context' &&
  typeof value.conversationTitle === 'string' && value.conversationTitle.length <= 500 && !/[\x00-\x1f\x7f]/.test(value.conversationTitle) &&
  (value.conversationId === '' ? value.conversationType === 'unknown' && value.conversationTitle === '' : id(value.conversationId) && ['private', 'group'].includes(value.conversationType));
const policyErrors = new Set(['原文含汉字，已阻止发送','译文仍含汉字，已阻止发送','请先选中该 Signal 账号','Signal 翻译配置已变化','Signal 译文缓存正在清除','Signal 翻译请求已取消','Signal 翻译连接已关闭','Signal 翻译请求已存在','Signal 当前聊天已变化']);
const events = {
  configuration: p => exact(p,['revision']) && Number.isSafeInteger(p.revision) && p.revision > 0,
  'clear-translations': p => exact(p,['revision']) && Number.isSafeInteger(p.revision) && p.revision > 0,
  focus: p => exact(p,['focused']) && typeof p.focused === 'boolean',
  shutdown: p => p === undefined
};
function rejectPresentation(reg, error) {
  reg.presentedActive=false;
  const pending=reg.presentationPending;
  if(!pending)return;
  reg.presentationPending=null;pending.reject(error);
}
function stopTranslationWaits(reg) {
  for (const stop of reg.translationWaits) stop();
}
async function translateWithWaitNotice(reg, ws, params) {
  let timer;
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
    reg.translationWaits.delete(stop);
  };
  function onGoogleWait() {
    if (reg.socket !== ws || reg.closed || reg.quiesced || ws.readyState !== WebSocket.OPEN) return;
    const frame = JSON.stringify({ type: 'translation-wait', id: params.requestId });
    function notify() {
      if (ws.readyState === WebSocket.OPEN) ws.send(frame);
    }
    notify();
    // Refresh this request's 60 s watchdog only while it waits for Google.
    timer = setInterval(notify, 20000);
    timer.unref();
    reg.translationWaits.add(stop);
    return stop;
  }
  try {
    return await reg.session.request(params, onGoogleWait);
  } finally {
    stop();
  }
}
class SignalLocalBridge {
  constructor({onState=()=>{},onReady=()=>{},onDisconnect=()=>{},onContext=()=>{},onPointerFocus=()=>{}}={}) {
    this.onState=onState; this.onReady=onReady; this.onDisconnect=onDisconnect; this.onContext=onContext; this.onPointerFocus=onPointerFocus;
    this.registrations=new Map(); this.tokens=new Map(); this.server=null; this.wss=null; this.url=null; this.closeTask=null;
  }
  async start() {
    if (this.server || this.closeTask) throw Error('Signal 桥已启动或关闭');
    const server=this.server=http.createServer((req,res)=>{res.writeHead(404);res.end();});
    this.wss=new WebSocketServer({noServer:true,maxPayload:256*1024,perMessageDeflate:false});
    server.on('upgrade',(req,socket,head)=>this.upgrade(req,socket,head));
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>{server.removeListener('error',reject);resolve();});});
    this.url=`ws://127.0.0.1:${server.address().port}/signal`; return this.url;
  }
  upgrade(req,socket,head) {
    const reject=()=>{socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');};
    const token=req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const acceptsTranslationWait=req.headers['x-flyme-translation-wait']==='1';
    const reg=this.tokens.get(token);
    if(this.closeTask || req.url !== '/signal' || req.headers.host !== `127.0.0.1:${this.server.address().port}` || req.headers.origin !== undefined || !reg || reg.socket || reg.closed) return reject();
    this.wss.handleUpgrade(req,socket,head,ws=>{
      reg.socket=ws; let ready=false, ended=false, version;
      // CreateProcess may still be returning in the worker when the new child
      // connects. Read its hello only after the owned PID is available.
      if(!reg.pid)ws.pause();
      const timer=setTimeout(()=>ws.terminate(),10000); timer.unref();
      const end=()=>{if(ended)return;ended=true;clearTimeout(timer);stopTranslationWaits(reg);rejectPresentation(reg,new Error('Signal 显示确认连接已断开'));if(reg.socket===ws){reg.socket=null;reg.ready=false;}if(ready){if(!reg.quiesced)reg.session.configure();this.onDisconnect(reg.accountId,new Error('Signal 连接已断开'));}};
      reg.end=end; ws.on('error',()=>{}); ws.on('close',end);
      ws.on('message',(data,binary)=>{
        if(reg.quiesced)return;
        if(binary) return ws.close(1003,'协议错误');
        let msg;try{msg=JSON.parse(data.toString());}catch{return ws.close(1007,'协议错误');}
        if(!ready){
          if(!exact(msg,['type','version','pid','handle']) || msg.type!=='hello' || ![2,3].includes(msg.version) || !reg.pid || msg.pid!==reg.pid || typeof msg.handle!=='string' || !/^[1-9][0-9]{0,19}$/.test(msg.handle) || BigInt(msg.handle)>18446744073709551615n) return ws.close(1008,'握手失败');
          version=msg.version;ready=true;reg.ready=true;clearTimeout(timer);ws.send(JSON.stringify({type:'hello',version}));this.onReady(reg.accountId,{pid:msg.pid,handle:msg.handle});return;
        }
        if(msg?.type==='pointer-focus') {
          if(version!==3 || !exact(msg,['type'])) return ws.close(1008,'协议错误');
          // A click can cross an in-flight hide. Ignore it once presentation
          // authorization is revoked; no client-provided identity is accepted.
          if(!ended&&!reg.closed&&reg.ready&&reg.socket===ws&&reg.presentedActive&&!reg.presentationPending) this.onPointerFocus(reg.accountId);
          return;
        }
        if(msg?.type==='presented') {
          const pending=reg.presentationPending;
          const valid=exact(msg,['type','id','active','ok']) && Number.isSafeInteger(msg.id) && msg.id>0 && typeof msg.active==='boolean' && typeof msg.ok==='boolean';
          // Windows contains the old view before the host switches accounts. Its
          // late reply is obsolete, even if the child reports that the show failed.
          if(valid && msg.id<reg.presentationSequence)return;
          if(!valid || !pending || msg.id!==pending.id || msg.active!==pending.active) {
            rejectPresentation(reg,new Error('Signal 显示确认不匹配'));return ws.close(1008,'协议错误');
          }
          if(!msg.ok){rejectPresentation(reg,new Error('Signal 子客户端显示操作失败'));return;}
          reg.presentedActive=msg.active;reg.presentationPending=null;pending.resolve(true);return;
        }
        if(exact(msg,['type','linked','unread']) && msg.type==='state' && typeof msg.linked==='boolean' && (msg.unread===null || Number.isSafeInteger(msg.unread) && msg.unread>=0 && msg.unread<=1e9)) {this.onState(reg.accountId,{linked:msg.linked,unread:msg.unread});return;}
        if(context(msg)) {const {conversationId,conversationTitle,conversationType}=msg;this.onContext(reg.accountId,{conversationId,conversationTitle,conversationType});return;}
        if(!exact(msg,['type','id','method','params']) || msg.type!=='request' || !id(msg.id)) return ws.close(1008,'协议错误');
        const p=msg.params;
        if(!(msg.method==='configuration' && exact(p,['conversationId']) && id(p.conversationId) || msg.method==='cancel' && exact(p,['requestId']) && id(p.requestId) || msg.method==='translate' && p && typeof p==='object' && !Array.isArray(p) && p.requestId===msg.id)) return ws.close(1008,'协议错误');
        Promise.resolve().then(()=>{
          if(msg.method==='configuration')return reg.session.configuration(p.conversationId);
          if(msg.method==='cancel')return reg.session.cancel(p.requestId);
          if(version===3 && acceptsTranslationWait)return translateWithWaitNotice(reg,ws,p);
          return reg.session.request(p);
        }).then(result=>{
          if(ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({type:'response',id:msg.id,result}));
        },error=>{if(ws.readyState===WebSocket.OPEN){const safe=policyErrors.has(error?.message);ws.send(JSON.stringify({type:'response',id:msg.id,error:{code:safe?'POLICY_REJECTED':'REQUEST_FAILED',message:safe?error.message:'请求失败，请检查翻译配置或重试'}}));}});
      });
    });
  }
  register(accountId,session) {
    if(!this.url || this.closeTask) throw Error('Signal 桥未运行');
    if(!id(accountId) || this.registrations.has(accountId)) throw Error('Signal 账号注册无效或已存在');
    const token=randomBytes(32).toString('hex');const reg={accountId,session,token,pid:null,socket:null,closed:false,presentationSequence:0,presentationPending:null,presentedActive:false,translationWaits:new Set()};
    this.registrations.set(accountId,reg);this.tokens.set(token,reg);
    return {url:this.url,token,
      get ready(){return reg.ready===true&&!reg.quiesced&&!reg.closed;},
      bindProcess:pid=>{
        if(reg.closed || reg.pid || !Number.isSafeInteger(pid) || pid<=0) throw Error('Signal 进程绑定无效');
        reg.pid=pid;
        if(reg.socket?.isPaused&&!reg.quiesced)reg.socket.resume();
      },
      quiesce:()=>{if(!reg.closed&&!reg.quiesced){reg.quiesced=true;this.tokens.delete(reg.token);stopTranslationWaits(reg);rejectPresentation(reg,new Error('Signal 显示连接已关闭'));reg.session.configure();}},
      present:active=>{
        if(typeof active!=='boolean')return Promise.reject(new Error('Signal 显示状态无效'));
        if(reg.closed||reg.quiesced||!reg.ready||reg.socket?.readyState!==WebSocket.OPEN)return Promise.reject(new Error('Signal 显示连接已关闭'));
        const previous=reg.presentationPending;
        if(previous?.active===active)return previous.promise;
        if(previous)previous.resolve(false);
        reg.presentedActive=false;
        const id=++reg.presentationSequence,socket=reg.socket;
        const pending={id,active,...Promise.withResolvers()};
        reg.presentationPending=pending;
        socket.send(JSON.stringify({type:'presentation',id,active}),error=>{
          if(error&&reg.socket===socket&&reg.presentationPending===pending){
            rejectPresentation(reg,new Error('Signal 显示请求发送失败'));socket.terminate();
          }
        });
        return pending.promise;
      },
      notify:(name,payload)=>{if(!Object.hasOwn(events,name) || !events[name](payload))throw Error('Signal 事件无效');if(reg.closed || reg.quiesced&&name!=='shutdown' || !reg.ready || !reg.socket || reg.socket.readyState!==WebSocket.OPEN)throw Error('Signal 未连接');reg.socket.send(JSON.stringify({type:'event',name,...(payload===undefined?{}:{payload})}));},
      close:()=>this.unregister(reg)
    };
  }
  unregister(reg) {
    if(reg.closeTask)return reg.closeTask;
    reg.closed=true;this.tokens.delete(reg.token);rejectPresentation(reg,new Error('Signal 显示连接已关闭'));
    const ws=reg.socket;
    if(!ws){this.registrations.delete(reg.accountId);return reg.closeTask=Promise.resolve();}
    reg.end();
    reg.closeTask=new Promise(resolve=>ws.once('close',()=>{this.registrations.delete(reg.accountId);resolve();}));ws.terminate();return reg.closeTask;
  }
  close() {
    if(!this.closeTask)this.closeTask=(async()=>{await Promise.all([...this.registrations.values()].map(reg=>this.unregister(reg)));if(this.wss)await new Promise(resolve=>this.wss.close(resolve));if(this.server?.listening)await new Promise((resolve,reject)=>this.server.close(error=>error?reject(error):resolve()));})();
    return this.closeTask;
  }
}
module.exports={SignalLocalBridge};



