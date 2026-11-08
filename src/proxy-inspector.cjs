'use strict';
const {randomUUID}=require('node:crypto');
const {isIP}=require('node:net');
const {SessionProxyRouter}=require('./session-proxy.cjs');
const {getProxyCredentials}=require('./proxy-auth.cjs');

const IP_ENDPOINT='https://api.myip.com/';
// The probe has its own memory-only session: it never alters a live account's
// connections, cookies or proxy. The endpoint is fixed here, not supplied by IPC.
class ProxyInspector {
  constructor({session,net,decode,endpoint=IP_ENDPOINT,timeoutMs=15000,makeRouter=options=>new SessionProxyRouter(options),onCleanupError=()=>{}}) {
    Object.assign(this,{session,net,decode,endpoint,timeoutMs,makeRouter,onCleanupError});
    this.running=null;this.closed=false;this.unreleased=new Set();this.cleanupTasks=new Set();this.idleSessions=[];
  }
  async inspect(proxy,{requestId=randomUUID()}={}) {
    if(this.closed)throw Error('程序正在退出，代理检测已停止');
    if(this.running)throw Error('代理检测正在进行，请等待当前检测完成');
    if(!proxy?.enabled)throw Error('请先启用独立代理');
    if(typeof requestId!=='string'||!/^[-\w]{8,100}$/.test(requestId))throw Error('代理检测标识无效');
    if(this.unreleased.size>=4)throw Error('系统仍在释放之前的检测连接，请稍后重试');
    // A timed-out native configuration can settle arbitrarily late. Never
    // reuse that Session for a newer probe, even after the UI has returned.
    const ses=this.idleSessions.pop()||this.session.fromPartition('free-proxy-inspection-'+randomUUID(),{cache:false});
    const router=this.makeRouter({decode:this.decode});
    let rejectCancellation;
    const cancellation=new Promise((_,reject)=>{rejectCancellation=reject;});
    const operation={requestId,cancelled:false,reason:'',request:null,cancel:reason=>{
      if(operation.cancelled)return;operation.cancelled=true;operation.reason=reason;
      rejectCancellation(Error(reason));operation.request?.abort();
    }};this.running=operation;this.unreleased.add(operation);
    const started=performance.now();
    let timer;
    try {
      const work=(async()=>{
        const configured=await router.configure(ses,{proxy});
        if(operation.cancelled)throw Error('代理检测已取消');
        const text=await new Promise((resolve,reject)=>{
          const request=this.net.request({url:this.endpoint,session:ses,method:'GET',redirect:'error',useSessionCookies:false});
          operation.request=request;let settled=false,received=0;const chunks=[];
          const fail=()=>{if(settled)return;settled=true;reject(Error('代理检测失败，请检查代理、认证或网络后重试'));};
          request.on('error',fail);request.on('abort',fail);
          request.on('login',(authInfo,callback)=>{
            let replied=false;
            try{
              if(operation.cancelled||settled){replied=true;callback();return;}
              const args={session:ses,proxy,configuredProxy:configured,authInfo,isCurrent:router.isCurrent(ses,configured)};
              const credentials=router.credentials(args)||getProxyCredentials(args,this.decode);
              replied=true;if(credentials)callback(credentials.username,credentials.password);else callback();
            }catch{
              // Credential errors happen in a native event callback, outside
              // the awaiting work Promise. Reject it before cancelling auth.
              fail();
              // A cancelled request may have disposed its native challenge.
              // The failure already owns the result; never acknowledge twice.
              if(!replied)try{callback();}catch{}
              request.abort();
            }
          });
          request.on('response',response=>{
            if(response.statusCode!==200){request.abort();fail();return;}
            response.on('error',fail);response.on('aborted',fail);
            response.on('data',chunk=>{
              received+=chunk.length;
              if(received>8192){request.abort();fail();return;}
              chunks.push(Buffer.from(chunk));
            });
            response.on('end',()=>{if(!settled){settled=true;resolve(Buffer.concat(chunks).toString('utf8'));}});
          });
          request.setHeader('Accept','application/json');request.setHeader('Cache-Control','no-store');request.end();
        });
        if(operation.cancelled)throw Error('代理检测已取消');
        let result;try{result=JSON.parse(text);}catch{throw Error('IP检测服务返回格式无效');}
        if(!result||!isIP(result.ip)||typeof result.country!=='string'||result.country.length<1||result.country.length>100||/[\u0000-\u001f\u007f]/.test(result.country)||typeof result.cc!=='string'||!/^[A-Z]{2}$/.test(result.cc))throw Error('IP检测服务未返回有效IP和国家');
        return {ok:true,ip:result.ip,country:result.country,countryCode:result.cc,latencyMs:Math.round(performance.now()-started),provider:'myip.com',checkedAt:new Date().toISOString()};
      })();
      timer=setTimeout(()=>operation.cancel('代理检测超时，请重试或取消保存'),this.timeoutMs);
      return await Promise.race([work,cancellation]);
    } catch(error) {
      // Chromium/bridge errors may contain proxy URLs or credentials. Only our
      // fixed messages leave this boundary; never log raw network exceptions.
      const safe=['代理检测已取消','代理检测超时，请重试或取消保存','IP检测服务返回格式无效','IP检测服务未返回有效IP和国家'];
      const message=operation.reason||error?.message;
      throw Error(safe.includes(message)?message:'代理检测失败，请检查代理、认证或网络后重试');
    } finally {
      clearTimeout(timer);operation.cancelled=true;operation.request?.abort();
      // closeAll marks the router closing immediately, so a late configure can
      // only unwind its own bridge. Cleanup must never hold a cancelled UI open.
      const cleanup=Promise.resolve().then(()=>router.closeAll()).then(()=>{
        this.unreleased.delete(operation);
        if(!this.closed&&this.idleSessions.length<1)this.idleSessions.push(ses);
      },()=>{this.onCleanupError();}).finally(()=>this.cleanupTasks.delete(cleanup));
      this.cleanupTasks.add(cleanup);
      if(this.running===operation)this.running=null;
    }
  }
  cancel(requestId){if(this.running&&this.running.requestId===requestId)this.running.cancel('代理检测已取消');}
  close(){this.closed=true;this.idleSessions.length=0;this.running?.cancel('代理检测已取消');}
  drain(){return Promise.allSettled([...this.cleanupTasks]);}
}
module.exports={ProxyInspector,IP_ENDPOINT};
