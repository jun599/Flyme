'use strict';
// Bind each grant to the requesting origin and individual media capability.
function permissionScope(contents,permission,details={}) {
  if (!contents||contents.isDestroyed()||!['media','notifications'].includes(permission)||details.isMainFrame===false) return null;
  try {
    const topURL=contents.getURL(),top=new URL(topURL),request=new URL(details.requestingUrl??topURL);
    if (!['http:','https:'].includes(top.protocol)||request.origin!==top.origin) return null;
    if (['securityOrigin','requestingOrigin','embeddingOrigin'].some(key=>details[key]&&new URL(details[key]).origin!==top.origin)) return null;
    const types=permission==='media'?details.mediaTypes??(details.mediaType?[details.mediaType]:[]):[];
    if(permission==='media'&&(!types.length||types.some(type=>!['audio','video'].includes(type))))return null;
    return {origin:request.origin,topURL,keys:permission==='media'?[...new Set(types)].map(type=>`${request.origin}:media:${type}`):[`${request.origin}:notifications`]};
  }catch{return null;}
}
function webOrigin(url) {
  try {const parsed=new URL(url);return ['http:','https:'].includes(parsed.protocol)?parsed.origin:null;}catch{return null;}
}
function platformOrigin(platform) {
  return ['whatsapp','whatsapp-pure'].includes(platform)?'https://web.whatsapp.com':['telegram-k','telegram-z'].includes(platform)?'https://web.telegram.org':null;
}
// Official account microphone access is a default capability. Explicit grants
// for other capabilities/sites and a temporary audio disable belong to this view.
class ViewPermissions {
  constructor(contents,isCurrent,platform) {this.contents=contents;this.isCurrent=isCurrent;this.grants=new Set();this.revision=0;this.closed=false;this.microphoneOrigin=platformOrigin(platform);this.microphoneBlocked=false;}
  scope(contents,permission,details) {
    if(this.closed||contents!==this.contents||!this.isCurrent())return null;
    return permissionScope(contents,permission,details);
  }
  allows(scope) {return !!scope&&scope.keys.every(key=>this.grants.has(key)||key===`${this.microphoneOrigin}:media:audio`&&!this.microphoneBlocked);}
  grant(scope) {
    if(!scope||this.closed||this.contents.isDestroyed()||!this.isCurrent()||webOrigin(this.contents.getURL())!==scope.origin)throw new Error('账号网页已变化，请重新确认权限');
    if(!this.allows(scope)){scope.keys.forEach(key=>{if(key===`${this.microphoneOrigin}:media:audio`)this.microphoneBlocked=false;else this.grants.add(key);});this.revision++;}
  }
  revokeMicrophone() {
    const origin=webOrigin(this.contents.getURL());let changed=this.grants.delete(`${origin}:media:audio`);
    if(origin===this.microphoneOrigin&&!this.microphoneBlocked){this.microphoneBlocked=true;changed=true;}
    if(changed)this.revision++;
  }
  navigate(url) {if(webOrigin(url)!==webOrigin(this.contents.getURL()))this.clear();}
  clear() {if(this.grants.size){this.grants.clear();this.revision++;}}
  close() {this.clear();this.closed=true;}
  microphone() {
    const scope=this.scope(this.contents,'media',{mediaTypes:['audio']});
    return {origin:scope?.origin||'',available:!!scope,allowed:this.allows(scope),automatic:!!scope&&scope.origin===this.microphoneOrigin,revision:this.revision};
  }
}
function microphoneSystemMessage(status) {
  if(status==='denied'||status==='restricted')return 'Windows 已阻止麦克风访问。请在 Windows 设置 → 隐私和安全性 → 麦克风中，开启麦克风访问及允许桌面应用访问，然后重新检查。';
  if(status==='unknown'||status==='not-determined')return '尚未确认系统麦克风权限；允许网页申请不代表设备可用。若录音失败，请检查系统权限、麦克风连接和设备占用。';
  if(status==='granted')return '系统未报告权限阻止；尚未检测麦克风设备或开始录音。';
  throw new Error('无法识别系统麦克风权限状态');
}
function clipboardWriteScope(contents,platform,details={}) {
  if(!contents||contents.isDestroyed()||details.isMainFrame!==true)return null;
  const origin=platformOrigin(platform);
  if(!origin)return null;
  try {
    if(new URL(contents.getURL()).origin!==origin||new URL(details.requestingUrl).origin!==origin)return null;
    return origin;
  }catch{return null;}
}
module.exports={permissionScope,clipboardWriteScope,ViewPermissions,microphoneSystemMessage};
