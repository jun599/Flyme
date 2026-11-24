'use strict';
const {normalizeOwner,normalizePeer}=require('./contact-store.cjs');
const {randomUUID}=require('node:crypto');
const COPY_FIELDS={followedMember:'账号',phone:'号码',nickName:'昵称',remarks:'备注',sex:'性别',national:'国家',mail:'邮箱',label:'标签'};
const cleanProfile=value=>({phone:typeof value?.phone==='string'&&/^\+?\d{1,64}(?:-\d{1,64})?$/.test(value.phone)?value.phone:'',nickName:typeof value?.nickName==='string'?value.nickName.slice(0,100):''});

// Each capability belongs to a registered ordinary-WA main frame, actual logged-in
// owner, and monotonic page context. No desktop API is exposed to the website.
class ContactBridge {
  constructor({ipcMain,views,getAccount,isReadOnly,getSelectedId,store}) {
    Object.assign(this,{views,getAccount,isReadOnly,getSelectedId,store});this.registrations=new WeakMap();this.navigationRecoveries=new WeakMap();
    ipcMain.on('free:contacts:ready',(event,payload)=>{
      const record=this.record(event);if(!record||typeof payload?.pageToken!=='string'||!/^[-\w]{8,100}$/.test(payload.pageToken))return;
      const recovery=this.navigationRecoveries.get(record);if(recovery&&payload.pageToken===recovery.pageToken)return;
      if(payload.resumeChallenge!==undefined){if(!recovery?.sent||recovery.accepted||recovery.frame!==event.senderFrame||payload.resumeChallenge!==recovery.challenge||payload.pageToken===recovery.pageToken)return;}
      if(recovery)recovery.accepted=true;
      this.registrations.set(record,{pageToken:payload.pageToken,revision:0,context:null});
    });
    ipcMain.on('free:contacts:context',(event,payload)=>{
      const record=this.record(event),state=record&&this.registrations.get(record);
      if(!state||payload?.pageToken!==state.pageToken||!Number.isSafeInteger(payload.revision)||payload.revision<=state.revision)return;
      state.revision=payload.revision;state.context=null;
      try {
        const ownerId=normalizeOwner(payload.ownerId),peerId=payload.peerId?normalizePeer(payload.peerId):'';
        if(!Array.isArray(payload.visiblePeerIds)||payload.visiblePeerIds.length>300) return;
        const visiblePeerIds=[...new Set(payload.visiblePeerIds.map(normalizePeer))];
        const visibleAliases={};
        if(payload.visibleAliases!==undefined) {
          if(!payload.visibleAliases||typeof payload.visibleAliases!=='object'||Array.isArray(payload.visibleAliases)||Object.keys(payload.visibleAliases).length>300)return;
          for(const [key,value]of Object.entries(payload.visibleAliases)) {
            if(!visiblePeerIds.includes(key)||!Array.isArray(value)||value.length>2)return;
            const pair=[...new Set([key,...value.map(normalizePeer)])];
            if(pair.length>2||pair.length===2&&!(pair.some(id=>id.endsWith('@lid'))&&pair.some(id=>id.endsWith('@c.us'))))return;
            visibleAliases[key]=pair;
          }
        }
        if(payload.aliases!==undefined&&(!Array.isArray(payload.aliases)||payload.aliases.length>2))return;
        const aliases=[...new Set([...(peerId?[peerId]:[]),...(payload.aliases??[]).map(normalizePeer)])];
        if(aliases.length>2||!peerId&&aliases.length||aliases.length===2&&!(aliases.some(id=>id.endsWith('@lid'))&&aliases.some(id=>id.endsWith('@c.us'))))return;
        state.context={ownerId,peerId,aliases,visiblePeerIds,visibleAliases,profile:cleanProfile(payload.profile)};
      }catch{}
    });
    ipcMain.handle('free:contacts:invoke',(event,payload)=>this.invoke(event,payload));
  }
  register(record) {
    if(this.registrations.has(record))return;
    this.registrations.set(record,{pageToken:'',revision:0,context:null});
    record.view.webContents.on('did-start-navigation',(details,_url,isInPlace,isMainFrame)=>{
      if((details?.isMainFrame??isMainFrame)&&!(details?.isSameDocument??isInPlace)){
        const frame=record.view.webContents.mainFrame,previous=this.navigationRecoveries.get(record),pageToken=this.registrations.get(record)?.pageToken||(previous?.frame===frame?previous.pageToken:'');
        if(pageToken)this.navigationRecoveries.set(record,{frame,pageToken,challenge:randomUUID(),sent:false});else this.navigationRecoveries.delete(record);
        this.registrations.set(record,{pageToken:'',revision:0,context:null});
      }
    });
    record.view.webContents.on('did-navigate',()=>this.navigationRecoveries.delete(record));
    record.view.webContents.on('did-stop-loading',()=>this.resumeNavigation(record));
    record.view.webContents.once('destroyed',()=>this.registrations.delete(record));
  }
  resumeNavigation(record) {
    const contents=record.view.webContents,recovery=this.navigationRecoveries.get(record);
    if(this.isReadOnly()||this.views.get(record.id)!==record||contents.isDestroyed()||contents.isLoading()||!recovery||recovery.sent||recovery.frame!==contents.mainFrame||this.registrations.get(record)?.pageToken)return;
    recovery.sent=true;contents.send('free:contacts:resume',{pageToken:recovery.pageToken,challenge:recovery.challenge});
  }
  record(event) {
    if(this.isReadOnly())return null;
    for(const record of this.views.values()) {
      const contents=record.view.webContents;
      if(!this.registrations.has(record)||contents.isDestroyed()||contents!==event.sender||event.senderFrame!==contents.mainFrame)continue;
      let url;try{url=new URL(event.senderFrame.url);}catch{return null;}
      if(url.protocol!=='https:'||url.hostname!=='web.whatsapp.com'||url.port||this.getAccount(record.id)?.platform!=='whatsapp')return null;
      return record;
    }
    return null;
  }
  invoke(event,payload) {
    const record=this.record(event),state=record&&this.registrations.get(record),context=state?.context;
    if(!context||!payload||typeof payload!=='object'||Array.isArray(payload)||payload.pageToken!==state.pageToken||payload.revision!==state.revision||payload.ownerId!==context.ownerId||payload.peerId!==context.peerId)throw new Error('联系人页面、登录账号或对象已变化，请重试');
    const scope={app:'whatsapp',ownerId:context.ownerId,peerId:context.peerId,aliases:context.aliases};
    if(payload.action==='read-visible')return this.store.list(scope,context.visiblePeerIds,context.visibleAliases);
    if(payload.action==='save-visible-remarks') {
      const targetPeerId=normalizePeer(payload.targetPeerId);
      if(this.getSelectedId()!==record.id||!context.visiblePeerIds.includes(targetPeerId))throw new Error('当前联系人列表已变化，备注未保存');
      const result=this.store.saveField({app:'whatsapp',ownerId:context.ownerId,peerId:targetPeerId,aliases:context.visibleAliases[targetPeerId]},'remarks',payload.value);
      return{nickName:result.info.nickName,remarks:result.info.remarks};
    }
    if(!context.peerId)throw new Error('尚未可靠识别当前联系人');
    if(payload.action==='read-current')return{...this.store.read(scope),profile:context.profile,tags:this.store.tags(scope)};
    if(this.getSelectedId()!==record.id)throw new Error('仅能操作当前打开账号的联系人资料');
    let result;
    switch(payload.action) {
      case 'save-field':result=this.store.saveField(scope,payload.field,payload.value);break;
      case 'follow-add':result=this.store.addFollow(scope,payload.text);break;
      case 'follow-edit':result=this.store.editFollow(scope,payload.id,payload.text);break;
      case 'follow-delete':result=this.store.deleteFollow(scope,payload.id);break;
      case 'copy': {
        if(payload.field!=='all'&&!Object.hasOwn(COPY_FIELDS,payload.field))throw new Error('复制字段无效');
        const {info}=this.store.read(scope),fields={...info,followedMember:(context.aliases.find(id=>id.endsWith('@c.us'))||context.peerId).split('@')[0],phone:context.profile.phone};
        fields.sex=['未知','男','女'][info.sex];
        const text=payload.field==='all'?['followedMember','nickName','remarks','sex','national','mail','label'].map(key=>COPY_FIELDS[key]+' '+fields[key]).join('\n'):String(fields[payload.field]);
        require('electron').clipboard.writeText(text);return{ok:true};
      }
      default:throw new Error('不支持此联系人操作');
    }
    return{...result,profile:context.profile,tags:this.store.tags(scope)};
  }
}
module.exports={ContactBridge};
