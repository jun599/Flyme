'use strict';
const {randomUUID}=require('node:crypto');
const {normalizeOwner}=require('./contact-store.cjs');
const {normalizeSourceId,normalizeCandidates,createContactExport}=require('./contact-export.cjs');
const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const invalid=()=>new Error('导出页面、登录账号或选择已变化，请重新选择');

// This capability is separate from contact notes. The website receives no IPC,
// filesystem path, code execution or general desktop capability.
class ContactExportBridge {
  constructor({ipcMain,views,getAccount,isReadOnly,getSelectedId,saveExport,verifyOwner,runTool,openBroadcast}) {
    if(typeof saveExport!=='function'||verifyOwner!==undefined&&typeof verifyOwner!=='function'||runTool!==undefined&&typeof runTool!=='function'||openBroadcast!==undefined&&typeof openBroadcast!=='function')throw new TypeError('联系人导出保存接口无效');
    Object.assign(this,{views,getAccount,isReadOnly,getSelectedId,saveExport,verifyOwner,runTool,openBroadcast});
    this.registrations=new WeakMap();this.intent=null;this.toolTask=null;
    ipcMain.on('free:contact-export:ready',(event,payload)=>{
      const record=this.record(event,false);if(!record)return;
      this.reset(record);
      if(!object(payload)||Object.keys(payload).some(key=>key!=='pageToken')||typeof payload.pageToken!=='string'||!/^[-\w]{8,100}$/.test(payload.pageToken))return;
      this.registrations.set(record,{pageToken:payload.pageToken,revision:0,ownerId:'',frame:event.senderFrame});
    });
    ipcMain.on('free:contact-export:context',(event,payload)=>{
      const record=this.record(event,false),state=record&&this.registrations.get(record);
      if(!state||!object(payload)||payload.pageToken!==state.pageToken||!Number.isSafeInteger(payload.revision)||payload.revision<=state.revision)return;
      state.revision=payload.revision;state.ownerId='';this.invalidate(record);
      if(Object.keys(payload).some(key=>!['pageToken','revision','ownerId'].includes(key)))return;
      try{state.ownerId=normalizeOwner(payload.ownerId);}catch{}
    });
    ipcMain.handle('free:contact-export:invoke',(event,payload)=>this.invoke(event,payload));
  }
  invalidate(record) {if(this.intent?.record===record)this.intent=null;if(this.toolTask?.record===record)this.toolTask=null;}
  reset(record) {this.invalidate(record);this.registrations.set(record,{pageToken:'',revision:0,ownerId:'',frame:null});}
  register(record) {
    if(this.registrations.has(record))return;
    this.reset(record);
    record.view.webContents.on('did-start-navigation',(details,_url,isInPlace,isMainFrame)=>{
      if((details?.isMainFrame??isMainFrame)&&!(details?.isSameDocument??isInPlace))this.reset(record);
    });
    record.view.webContents.once('destroyed',()=>{this.invalidate(record);this.registrations.delete(record);});
  }
  record(event,requireSelected=true) {
    if(this.isReadOnly())return null;
    for(const record of this.views.values()) {
      const contents=record.view.webContents;
      if(!this.registrations.has(record)||this.views.get(record.id)!==record||contents.isDestroyed()||contents!==event.sender||event.senderFrame!==contents.mainFrame||requireSelected&&this.getSelectedId()!==record.id)continue;
      try {
        const url=new URL(event.senderFrame.url);
        const account=this.getAccount(record.id);
        if(url.protocol==='https:'&&url.hostname==='web.whatsapp.com'&&!url.port&&account?.platform==='whatsapp'&&!account.isOff)return record;
      }catch{}
    }
    return null;
  }
  current(event,payload) {
    const record=this.record(event),state=record&&this.registrations.get(record);
    if(!state?.ownerId||!state.pageToken||state.frame!==event.senderFrame||!object(payload)||payload.pageToken!==state.pageToken||payload.revision!==state.revision||payload.ownerId!==state.ownerId)throw invalid();
    return{record,state};
  }
  assertScope(intent) {
    const state=this.registrations.get(intent.record);
    if(this.record({sender:intent.contents,senderFrame:intent.frame})!==intent.record||state!==intent.state||state.frame!==intent.frame||state.pageToken!==intent.pageToken||state.revision!==intent.revision||state.ownerId!==intent.ownerId)throw invalid();
  }
  assertIntent(intent) {if(this.intent!==intent)throw invalid();this.assertScope(intent);}
  async validate(intent) {
    this.assertIntent(intent);
    if(this.verifyOwner) {
      const currentOwner=await this.verifyOwner(intent.record);
      this.assertIntent(intent);
      let ownerId;try{ownerId=normalizeOwner(currentOwner);}catch{}
      if(ownerId!==intent.ownerId){this.invalidate(intent.record);throw invalid();}
    }
    this.assertIntent(intent);return true;
  }
  async executeTool(record,state,event,payload) {
    const opening=payload.action==='open-broadcast';
    if(opening?!this.openBroadcast:!this.runTool)throw new Error('当前网页工具尚未接入');
    if(this.toolTask)throw new Error('网页工具正在执行，请勿重复操作');
    if(payload.action==='quick-chat'&&(typeof payload.phone!=='string'||!/^\d{1,64}$/.test(payload.phone)))throw new Error('当前 WhatsApp 快速对话仅确认支持含国家代码的数字号码，未执行');
    const task={record,state,contents:event.sender,frame:event.senderFrame,pageToken:state.pageToken,revision:state.revision,ownerId:state.ownerId};this.toolTask=task;
    let processed=0,skipped=0,total=0;
    const assertCurrent=()=>{if(this.toolTask!==task)throw invalid();this.assertScope(task);};
    const isCurrent=()=>{try{assertCurrent();return true;}catch{return false;}};
    const validate=async()=>{assertCurrent();if(this.verifyOwner){const actual=await this.verifyOwner(record);assertCurrent();if(normalizeOwner(actual)!==task.ownerId){this.invalidate(record);throw invalid();}}assertCurrent();return true;};
    const run=async(command,extra={})=>{await validate();return this.runTool({record,command,ownerId:task.ownerId,...extra,validate,isCurrent});};
    try {
      if(opening){
        await validate();
        const result=await this.openBroadcast({record,ownerId:task.ownerId,validate,isCurrent});
        await validate();
        return result?.requested===true?{ok:true,requested:true}:{ok:false,code:'open-failed'};
      }
      if(payload.action==='quick-chat'){
        const result=await run('quick-chat',{phone:payload.phone});
        if(result?.ok!==true||result.requested!==true||result.processed!==1)return{ok:false,code:'native-action-failed',processed:0,total:1,uncertain:result?.uncertain===true};
        return{ok:true,requested:true,processed:1};
      }
      const plan=await run('mark-read-plan');await validate();
      if(plan?.ok!==true||!Array.isArray(plan.targets)||plan.targets.length>10000)return{ok:false,code:'plan-unavailable',processed:0,total:0};
      const targets=plan.targets.map(normalizeSourceId);if(new Set(targets).size!==targets.length)return{ok:false,code:'plan-unavailable',processed:0,total:0};total=targets.length;
      for(const targetId of targets){
        const result=await run('mark-read-one',{targetId});
        if(result?.ok!==true||![0,1].includes(result.processed))return{ok:false,code:'native-action-failed',processed,skipped,total,uncertain:result?.uncertain===true};
        processed+=result.processed;if(result.processed===0)skipped++;await validate();
      }
      return{ok:true,processed,skipped,total};
    }catch{return{ok:false,code:'scope-or-action-failed',processed,skipped,total};}
    finally{if(this.toolTask===task)this.toolTask=null;}
  }
  async invoke(event,payload) {
    const {record,state}=this.current(event,payload),action=payload.action;
    const fields={begin:['candidates'],cancel:['intentId'],save:['intentId','selectedIds','rows'],'quick-chat':['phone'],'mark-all-read':[],'open-broadcast':[]};
    if(!Object.hasOwn(fields,action)||Object.keys(payload).some(key=>!['pageToken','revision','ownerId','action',...fields[action]].includes(key)))throw new Error('不支持此联系人导出操作');
    if(action==='quick-chat'||action==='mark-all-read'||action==='open-broadcast')return this.executeTool(record,state,event,payload);
    if(action==='begin') {
      const candidates=normalizeCandidates(payload.candidates);
      const intent={id:randomUUID(),record,state,contents:event.sender,frame:event.senderFrame,pageToken:state.pageToken,revision:state.revision,ownerId:state.ownerId,candidates,busy:false};
      this.intent=intent;return{intentId:intent.id};
    }
    const intent=this.intent;
    if(!intent||intent.record!==record||payload.intentId!==intent.id)throw invalid();
    this.assertIntent(intent);
    if(action==='cancel'){this.intent=null;return{cancelled:true};}
    if(intent.busy)throw new Error('此联系人导出正在保存，请勿重复操作');
    const exported=createContactExport({ownerId:intent.ownerId,candidates:intent.candidates,selectedIds:payload.selectedIds,rows:payload.rows});
    intent.busy=true;
    try {
      const validate=()=>this.validate(intent);
      const isCurrent=()=>{try{this.assertIntent(intent);return true;}catch{return false;}};
      await validate();
      // The injected local saver must call validate after dialog selection and
      // after temporary writes, then isCurrent synchronously before the rename.
      const result=await this.saveExport({bytes:exported.bytes,suggestedName:exported.filename,validate,isCurrent});
      // saved is the local saver's final, synchronously checked commit boundary.
      // A later page change cannot undo that file or turn it into a failed save.
      if(result?.saved===true){if(this.intent===intent)this.intent=null;return{saved:true,rowCount:exported.rowCount};}
      if(result?.cancelled===true){await validate();return{cancelled:true};}
      throw new Error('联系人导出文件尚未成功保存');
    } finally {intent.busy=false;}
  }
}
module.exports={ContactExportBridge};
