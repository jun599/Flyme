'use strict';
const STATES=new Set(['waiting','applying','ready','restoring','off','manual','unavailable','error']);
const LANGUAGE=/^[a-zA-Z][a-zA-Z0-9_-]{0,99}$/;
const REASONS={
  'native-not-ready':'正在等待 Telegram 初始化语言接口。',
  'waiting-for-native':'正在核对 Telegram 原生语言状态。',
  'waiting-for-native-settle':'正在等待先前的原生语言操作结束。',
  'native-language-pending':'Telegram 自身正在切换语言，暂未接管。',
  'applying-language':'正在应用 Telegram 官方简体语言包。',
  'restoring-baseline':'正在恢复开启汉化前的语言。',
  'native-unavailable':'当前 Telegram 网页的语言接口尚未就绪。',
  'module-unavailable':'当前 Telegram 网页的语言接口尚未就绪。',
  'unsupported-contract':'当前 Telegram 版本的语言接口不匹配，未执行切换。',
  'native-contract-unavailable':'当前 Telegram 版本的语言接口不匹配，未执行切换。',
  'marker-missing':'缺少本分区的原语言记录，未猜测恢复语言；请关闭再开启汉化以重新接管。',
  'marker-invalid':'本分区语言记录无法确认，未改写原记录或猜测恢复语言。',
  'marker-storage-failed':'本分区的语言接管记录无法保存，未确认完成。',
  'marker-unavailable':'本分区的语言接管记录无法读写，未确认完成。',
  'external-language-change':'Telegram 自身的语言选择或更新已接管；已保留平台选择。',
  'manual-language-preserved':'已保留 Telegram 自身的语言选择。',
  'platform-takeover':'已保留 Telegram 自身的语言选择或更新；关闭再开启可重新接管。',
  'ownership-unconfirmed':'先前语言切换的归属无法确认，未自动恢复；请在 Telegram 中核对语言。',
  'native-pending':'先前的语言请求尚未结束；不会重复发起或假称取消。',
  'native-timeout':'语言请求未在预期时间内结束；原请求仍受保护，请稍后核对。',
  'native-request-pending':'先前的原生语言请求尚未结束，不会重复发起或假称取消。',
  'native-request-failed':'Telegram 语言请求失败；恢复网络后可关闭再开启汉化重试。',
  'persistence-unconfirmed':'尚未确认本地语言缓存保存，请核对后重试。',
  'storage-write-unconfirmed':'尚未确认本地语言缓存保存，请核对后重试。',
  'storage-write-failed':'Telegram 本地语言缓存保存失败，尚未确认完成。',
  'storage-read-failed':'无法核对 Telegram 本地语言缓存，尚未确认完成。',
  'storage-schema-unconfirmed':'当前 Telegram 本地语言缓存格式不匹配，尚未确认完成。',
  'storage-unavailable':'当前 Telegram 本地语言缓存不可用，未确认完成。',
  'native-language-unconfirmed':'Telegram 当前语言与本次请求不一致，未确认完成。',
  'native-pack-unattributed':'检测到无法确认归属的语言包，未覆盖现有语言，请刷新目标窗口后核对。',
  'baseline-changed':'Telegram 的语言状态已变化，未猜测恢复目标。',
  'page-changed':'目标网页已变化，旧语言操作已失效，请刷新该窗口重新核对。',
  'prior-operation-unconfirmed':'上次语言切换被中断，原归属无法确认，未猜测恢复。'
};
function telegramURL(value){try{const url=new URL(value);return url.origin==='https://web.telegram.org'&&/^\/k(?:\/|$)/.test(url.pathname);}catch{return false;}}
function statusOf(value,input){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('invalid-native-language-status');
  const data={};for(const key of Reflect.ownKeys(value)){const descriptor=Object.getOwnPropertyDescriptor(value,key);if(typeof key!=='string'||!['accountId','intentId','revision','state','code','appliedLanguage','baselineLanguage','persisted','markerEstablished'].includes(key)||!Object.hasOwn(descriptor,'value'))throw Error('invalid-native-language-status');data[key]=descriptor.value;}value=data;
  if(value.accountId!==input.accountId||value.intentId!==input.intentId||value.revision!==input.revision||!STATES.has(value.state))throw Error('invalid-native-language-status');
  const output={state:value.state};
  for(const field of ['appliedLanguage','baselineLanguage'])if(value[field]!==undefined){if(typeof value[field]!=='string'||!LANGUAGE.test(value[field]))throw Error('invalid-native-language-status');output[field]=value[field];}
  if(value.persisted!==undefined){if(typeof value.persisted!=='boolean')throw Error('invalid-native-language-status');output.persisted=value.persisted;}
  if(value.markerEstablished!==undefined&&typeof value.markerEstablished!=='boolean')throw Error('invalid-native-language-status');
  if(value.state==='ready'&&value.appliedLanguage!=='zh-hans')throw Error('invalid-native-language-status');
  if(value.code){if(typeof value.code!=='string'||!/^[a-z0-9-]{1,100}$/.test(value.code))throw Error('invalid-native-language-status');if(!['applied-and-stored','already-target-language','baseline-restored','off-no-ownership'].includes(value.code))output.reason=REASONS[value.code]||'网页语言状态尚未确认，请核对 Telegram 语言设置。';}
  return output;
}

// Fixed host-to-main-frame calls only. The guest receives no desktop bridge,
// credentials, file paths, arbitrary RPC names or configurable JavaScript.
class TelegramLocalizationBridge {
  constructor({views,getAccount,getEnabled,getIntent,claimAccount,run,onState=()=>{},isReadOnly=()=>false,setTimer=setTimeout,clearTimer=clearTimeout}){
    Object.assign(this,{views,getAccount,getEnabled,getIntent,claimAccount,run,onState,isReadOnly,setTimer,clearTimer});
    this.entries=new Map();this.closed=false;
  }
  register(record){
    if(this.entries.has(record.id))this.drop(this.entries.get(record.id).record);
    if(this.getAccount(record.id)?.platform!=='telegram-k')return;
    const entry={record,epoch:0,timer:null,pending:null,claimed:false,bootstrap:false,signature:'',wake:false,navigating:false};this.entries.set(record.id,entry);record.telegramLocalization=null;
    const contents=record.view.webContents;let readyFrame=null,recovery=null;
    contents.on('did-start-navigation',(details,_url,inPlace,mainFrame)=>{
      if(!(details?.isMainFrame??mainFrame))return;
      if(details?.isSameDocument??inPlace){this.reset(entry);this.schedule(entry,0);return;}
      recovery??=readyFrame===contents.mainFrame?{frame:readyFrame,url:readyFrame.url}:null;
      entry.navigating=true;this.reset(entry);
    });
    contents.on('did-navigate',()=>{readyFrame=null;recovery=null;});
    contents.on('dom-ready',()=>{readyFrame=contents.mainFrame;recovery=null;entry.navigating=false;this.reset(entry);this.schedule(entry,0);});
    contents.on('did-stop-loading',()=>{
      if(!recovery||contents.isDestroyed()||contents.isLoadingMainFrame())return;
      const prior=recovery;recovery=null;
      if(contents.mainFrame!==prior.frame||contents.mainFrame.url!==prior.url)return;
      entry.navigating=false;
      // reset at navigation start already retired old async results. Restart
      // observation once; native language ownership/operation guards stay intact.
      this.schedule(entry,0);
    });
    contents.once('destroyed',()=>{readyFrame=null;recovery=null;this.drop(record);});
  }
  reset(entry){entry.epoch++;if(entry.timer!==null)this.clearTimer(entry.timer);if(entry.pending?.watchdog!==undefined)this.clearTimer(entry.pending.watchdog);entry.timer=null;entry.pending=null;entry.claimed=false;entry.bootstrap=false;entry.signature='';entry.record.telegramLocalization=null;}
  current(entry,epoch=entry.epoch){
    if(this.closed||this.isReadOnly()||entry.navigating||this.entries.get(entry.record.id)!==entry||entry.epoch!==epoch||this.views.get(entry.record.id)!==entry.record||entry.record.view.webContents.isDestroyed())return false;
    try{const account=this.getAccount(entry.record.id),contents=entry.record.view.webContents;return account?.platform==='telegram-k'&&!account.isOff&&telegramURL(contents.mainFrame?.url||contents.getURL());}catch{return false;}
  }
  report(entry,status){if(this.entries.get(entry.record.id)!==entry)return;if(JSON.stringify(entry.record.telegramLocalization)===JSON.stringify(status))return;entry.record.telegramLocalization=status;this.onState(entry.record,status);}
  schedule(entry,delay){if(!this.current(entry)||entry.timer!==null)return;entry.timer=this.setTimer(()=>{entry.timer=null;this.tick(entry);},delay);entry.timer?.unref?.();}
  update(){for(const entry of this.entries.values()){entry.wake=true;if(entry.timer!==null)this.clearTimer(entry.timer);entry.timer=null;if(entry.pending&&!entry.pending.currentIntent()&&this.current(entry))this.report(entry,{state:this.getEnabled()?'waiting':'restoring',reason:'正在等待先前的网页语言检查结束。'});if(!entry.pending)this.schedule(entry,0);}}
  async tick(entry){
    if(!this.current(entry)||entry.pending)return;
    entry.wake=false;
    const epoch=entry.epoch,record=entry.record,revision=record.navigationRevision??0,frame=record.view.webContents.mainFrame;
    const current=()=>this.current(entry,epoch)&&(record.navigationRevision??0)===revision&&record.view.webContents.mainFrame===frame;
    let input;
    try{
      const enabled=this.getEnabled()===true;let intent;
      if(enabled&&!entry.claimed){intent=this.claimAccount(record.id);entry.claimed=true;entry.bootstrap=intent?.bootstrap===true;}
      else intent=this.getIntent();
      if(!current())return;
      if(!intent){this.report(entry,{state:'off'});return;}
      if(typeof intent.id!=='string'||!/^[0-9a-f-]{36}$/.test(intent.id)||!Number.isSafeInteger(intent.revision)||intent.revision<1)throw Error('language-intent-unavailable');
      input={action:'configure',accountId:record.id,intentId:intent.id,revision:intent.revision,enabled,bootstrap:entry.bootstrap};
    }catch{if(current())this.report(entry,{state:'error',reason:'本地汉化设置或接管记录未能保存，尚未应用；请重新保存设置重试。'});return;}
    const signature=JSON.stringify([input.intentId,input.revision,input.enabled]);
    if(entry.signature!==signature){entry.signature=signature;this.report(entry,{state:input.enabled?'waiting':'restoring'});}
    const currentIntent=()=>{if(!current())return false;try{const latest=this.getIntent();return !!latest&&latest.id===input.intentId&&latest.revision===input.revision&&this.getEnabled()===input.enabled;}catch{return false;}};
    const scope={currentIntent};entry.pending=scope;
    scope.watchdog=this.setTimer(()=>{if(currentIntent()&&entry.pending===scope)this.report(entry,{state:'error',reason:'当前网页的语言检查尚未响应；未重复发起请求，可刷新目标窗口后重试。'});},10000);scope.watchdog?.unref?.();
    try{
      const result=await this.run(record,input);
      // A save invalidates old successes, failures and timeout feedback alike.
      if(!currentIntent())return;
      const status=statusOf(result,input);
      if(result.markerEstablished===true)entry.bootstrap=false;
      this.report(entry,status);
    }catch{if(currentIntent())this.report(entry,{state:'error',reason:'当前网页未确认汉化状态，请检查网络或刷新目标窗口后重试。'});}
    finally{
      this.clearTimer(scope.watchdog);
      if(entry.pending===scope)entry.pending=null;
      if(current()){
        const status=record.telegramLocalization;
        if(entry.wake||this.getEnabled()||status?.state!=='off')this.schedule(entry,entry.wake?0:['waiting','applying','restoring'].includes(status?.state)?500:2000);
      }
    }
  }
  drop(record){const entry=this.entries.get(record.id);if(!entry||entry.record!==record)return;this.reset(entry);this.entries.delete(record.id);}
  close(){this.closed=true;for(const entry of this.entries.values())this.reset(entry);this.entries.clear();}
}
module.exports={TelegramLocalizationBridge,statusOf,telegramURL};
