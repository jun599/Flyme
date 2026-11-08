'use strict';
const {randomBytes}=require('node:crypto');
const FIELDS=['enabled','server','username','passwordEncrypted'];
const same=(left,right)=>!!left&&FIELDS.every(key=>left[key]===right[key]);

// Chromium cannot authenticate to SOCKS. Only the main process knows the
// upstream credential; each Session receives its own authenticated loopback hop.
class SessionProxyRouter {
  constructor({decode,makeServer=async options=>{const {Server}=await import('proxy-chain');return new Server(options);}}={}) {
    this.decode=decode;this.makeServer=makeServer;this.configurations=new Map();this.bridges=new Set();this.closing=false;
  }
  configuration(ses){
    let value=this.configurations.get(ses);
    if(!value){value={current:null,bridge:null,pending:Promise.resolve()};this.configurations.set(ses,value);}
    return value;
  }
  isCurrent(ses,snapshot){return !!snapshot&&!this.closing&&this.configurations.get(ses)?.current===snapshot;}
  async openBridge(proxy){
    const upstream=new URL(proxy.server),password=proxy.passwordEncrypted?this.decode(proxy.passwordEncrypted):'';
    if(Buffer.byteLength(proxy.username,'utf8')>255||Buffer.byteLength(password,'utf8')>255)throw new Error('SOCKS5用户名和密码各不能超过255字节');
    // Original SocksClient sent the destination host to the SOCKS server. Keep
    // remote DNS for both HTTP forwarding and CONNECT, including unknown hosts.
    upstream.protocol='socks5h:';upstream.username=encodeURIComponent(proxy.username);upstream.password=encodeURIComponent(password);
    const local={username:'free-local',password:randomBytes(32).toString('hex')};
    let disposed=false;
    const server=await this.makeServer({host:'127.0.0.1',port:0,verbose:false,prepareRequestFunction:({username,password:provided})=>({
      requestAuthentication:disposed||username!==local.username||provided!==local.password,
      upstreamProxyUrl:upstream.href,failMsg:'本地代理认证失败'
    })});
    // No upstream URL, request, credential or target is written to diagnostics.
    server.on('requestFailed',()=>{});
    try{await server.listen();}
    catch{await server.close(true).catch(()=>{});throw new Error('认证SOCKS5本地桥接启动失败');}
    const bridge={server,local,url:`http://127.0.0.1:${server.port}`,close:async()=>{disposed=true;await server.close(true);this.bridges.delete(bridge);}};
    this.bridges.add(bridge);return bridge;
  }
  configure(ses,account){
    if(this.closing)return Promise.reject(new Error('程序正在退出，代理已停止'));
    const configuration=this.configuration(ses),proxy={...account.proxy};
    const operation=configuration.pending.catch(()=>{}).then(async()=>{
      if(this.closing)throw new Error('程序正在退出，代理已停止');
      if(same(configuration.current,proxy))return configuration.current;
      const previousBridge=configuration.bridge;configuration.current=null;
      let candidate=null;
      try{
        await ses.clearAuthCache();
        const authenticatedSocks=proxy.enabled&&new URL(proxy.server).protocol==='socks5:'&&(proxy.username||proxy.passwordEncrypted);
        if(authenticatedSocks)candidate=await this.openBridge(proxy);
        if(this.closing)throw new Error('程序正在退出，代理已停止');
        await ses.setProxy(proxy.enabled?{mode:'fixed_servers',proxyRules:candidate?.url||proxy.server,proxyBypassRules:'<-loopback>'}:{mode:'system'});
        await ses.closeAllConnections();
        if(this.closing)throw new Error('程序正在退出，代理已停止');
      }catch{
        if(candidate)await candidate.close().catch(()=>{});
        // Do not switch to direct/system as a fallback when the requested route fails.
        throw new Error('账号代理配置失败，请检查代理设置后重试');
      }
      configuration.bridge=candidate;configuration.current=proxy;
      if(previousBridge)try{await previousBridge.close();}catch{throw new Error('旧代理连接释放失败，请关闭该窗口后重试');}
      return proxy;
    });
    configuration.pending=operation;return operation;
  }
  credentials({session,proxy,configuredProxy,authInfo,isCurrent}){
    const configuration=this.configurations.get(session),bridge=configuration?.bridge;
    if(isCurrent!==true||!bridge||!this.isCurrent(session,configuredProxy)||!same(proxy,configuredProxy)||authInfo?.isProxy!==true||authInfo.host!=='127.0.0.1'||!Number.isInteger(authInfo.port)||authInfo.port!==bridge.server.port)return null;
    return {...bridge.local};
  }
  release(ses){
    const configuration=this.configurations.get(ses);if(!configuration)return Promise.resolve();
    const operation=configuration.pending.catch(()=>{}).then(async()=>{
      configuration.current=null;
      const bridge=configuration.bridge;configuration.bridge=null;
      try{await ses.closeAllConnections();}finally{if(bridge)await bridge.close();}
    });
    configuration.pending=operation;return operation;
  }
  async closeAll(){
    this.closing=true;
    const released=await Promise.allSettled([...this.configurations.keys()].map(ses=>this.release(ses)));
    const results=await Promise.allSettled([...this.bridges].map(bridge=>bridge.close()));
    if([...released,...results].some(result=>result.status==='rejected'))throw new Error('本地代理连接释放未完成');
    this.configurations.clear();
  }
}
module.exports={SessionProxyRouter};
