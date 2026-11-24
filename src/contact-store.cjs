'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {renameFileSync}=require('./atomic-file.cjs');
const MAX_BYTES=64*1024*1024;
const FIELDS={nickName:100,remarks:200,national:20,mail:100,label:100};
const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
function normalizePeer(value) {
  if(typeof value!=='string')throw new Error('联系人标识无效');
  const match=value.match(/^(\d{1,64}(?:-\d{1,64})?)@(c\.us|s\.whatsapp\.net|lid|g\.us|newsletter)$/);
  if(!match)throw new Error('联系人标识无效');
  return match[1]+'@'+(match[2]==='s.whatsapp.net'?'c.us':match[2]);
}
function normalizeOwner(value) {
  const id=normalizePeer(value);
  if(!/@(?:c\.us|lid)$/.test(id)||id.includes('-'))throw new Error('尚未识别当前登录账号');
  return id;
}
function scopeOf(value) {
  if(!object(value)||value.app!=='whatsapp')throw new Error('仅支持普通 WhatsApp 联系人资料');
  const ownerId=normalizeOwner(value.ownerId),peerId=normalizePeer(value.peerId);
  const aliases=[...new Set([peerId,...(Array.isArray(value.aliases)?value.aliases:[]).map(normalizePeer)])];
  if(aliases.length>2||aliases.length>1&&!(aliases.some(id=>id.endsWith('@lid'))&&aliases.some(id=>id.endsWith('@c.us'))))throw new Error('联系人别名关系无效');
  return{app:'whatsapp',ownerId,peerId,aliases};
}
function fieldValue(field,value) {
  if(field==='sex'){if(![0,1,2].includes(value))throw new Error('性别值无效');return value;}
  if(!Object.hasOwn(FIELDS,field)||typeof value!=='string'||value.length>FIELDS[field])throw new Error('联系人字段无效或超过原表单长度');
  return value;
}
const blankInfo=()=>({nickName:'',remarks:'',sex:0,national:'',mail:'',label:''});
const stamp=value=>Number.isFinite(value)&&value>=0?value:0;
function noteRecord(input) {
  if(!object(input)||typeof input.id!=='string'||!/^[\w-]{1,100}$/.test(input.id)||typeof input.followText!=='string'||input.followText.length>200)throw new Error('跟进记录格式无效');
  return{id:input.id,followText:input.followText,createTime:stamp(input.createTime),updateTime:stamp(input.updateTime)};
}
function normalizeState(input) {
  if(!object(input)||input.version!==1||!object(input.owners))throw new Error('联系人资料格式无效');
  const result={version:1,owners:{}};
  for(const [ownerKey,account]of Object.entries(input.owners)) {
    const ownerId=normalizeOwner(ownerKey);
    if(ownerId!==ownerKey||!object(account)||!object(account.contacts)||!object(account.aliases)||!Array.isArray(account.tags))throw new Error('联系人账号资料无效');
    const next={contacts:{},aliases:{},tags:account.tags.map(value=>fieldValue('label',value))};
    for(const [id,entry]of Object.entries(account.contacts)) {
      if(normalizePeer(id)!==id||!object(entry)||!object(entry.info)||!Array.isArray(entry.records))throw new Error('联系人记录无效');
      const info=blankInfo();for(const key of Object.keys(info))info[key]=fieldValue(key,entry.info[key]??info[key]);
      const records=entry.records.map(noteRecord);if(new Set(records.map(row=>row.id)).size!==records.length)throw new Error('跟进记录 ID 重复');
      next.contacts[id]={info,records,createTime:stamp(entry.createTime),updateTime:stamp(entry.updateTime)};
    }
    for(const [from,to]of Object.entries(account.aliases)) {
      if(normalizePeer(from)!==from||normalizePeer(to)!==to||!next.contacts[to])throw new Error('联系人别名记录无效');
      next.aliases[from]=to;
    }
    result.owners[ownerId]=next;
  }
  return result;
}
function contactKeys(account,scopes) {
  if(!scopes.length)return [];
  const groups=scopes.map(scope=>{
    const keys=new Set(scope.aliases);
    for(const id of scope.aliases)if(account?.aliases[id])keys.add(account.aliases[id]);
    return keys;
  });
  // Index only this read's scopes. One ordered pass preserves the original
  // alias-chain and insertion/tie order without scanning all aliases per row.
  const dependents=new Map();
  const track=(id,keys)=>{let affected=dependents.get(id);if(!affected){affected=new Set();dependents.set(id,affected);}affected.add(keys);};
  for(const keys of groups)for(const id of keys)track(id,keys);
  for(const [id,to]of Object.entries(account?.aliases??{})){
    const affected=dependents.get(to);if(!affected)continue;
    for(const keys of affected)if(!keys.has(id)){keys.add(id);track(id,keys);}
  }
  return groups;
}
class ContactStore {
  constructor(file,{now=Date.now}={}) {
    this.file=file;this.now=now;this.state={version:1,owners:{}};
    if(fs.existsSync(file))try{if(fs.statSync(file).size>MAX_BYTES)throw new Error('文件超过64 MiB');this.state=normalizeState(JSON.parse(fs.readFileSync(file,'utf8')));}catch(error){throw new Error('本地联系人资料无法读取，已保留原件：'+error.message);}
  }
  commit(next) {
    const data=JSON.stringify(next,null,2);if(Buffer.byteLength(data)>MAX_BYTES)throw new Error('本地联系人资料超过64 MiB');
    fs.mkdirSync(path.dirname(this.file),{recursive:true});fs.writeFileSync(this.file+'.tmp',data,'utf8');
    if(fs.existsSync(this.file))fs.copyFileSync(this.file,this.file+'.bak');
    renameFileSync(this.file+'.tmp',this.file);this.state=next;
  }
  merged(scope,state=this.state,includeRecords=true,keys=null) {
    const account=state.owners[scope.ownerId];
    keys??=contactKeys(account,[scope])[0];
    const entries=[...keys].map(id=>({id,entry:account?.contacts[id]})).filter(row=>row.entry);
    entries.sort((a,b)=>(b.entry.updateTime||b.entry.createTime)-(a.entry.updateTime||a.entry.createTime));
    const winner=entries[0]?.entry,summary={keys:[...keys],info:{...blankInfo(),...winner?.info},createTime:winner?.createTime??0,updateTime:winner?.updateTime??0};
    if(!includeRecords)return summary;
    const recordPeers=[...keys].sort((a,b)=>Number(b.endsWith('@c.us'))-Number(a.endsWith('@c.us')));
    // getFixLidRemark concatenates phone/LID follow-up lists and sorts the view.
    // It does not delete/migrate either source. Keep physical records separate.
    const records=recordPeers.flatMap(id=>account?.contacts[id]?.records??[]).sort((a,b)=>b.createTime-a.createTime);
    return{...summary,records};
  }
  read(input) {
    const scope=scopeOf(input),entry=this.merged(scope);
    return structuredClone({peerId:scope.peerId,info:entry.info,records:entry.records,createTime:entry.createTime,updateTime:entry.updateTime});
  }
  list(input,peerIds,visibleAliases={}) {
    const ownerId=normalizeOwner(input.ownerId);if(input.app!=='whatsapp'||!Array.isArray(peerIds)||peerIds.length>300)throw new Error('联系人读取范围无效');
    const scopes=peerIds.map(peerId=>scopeOf({app:'whatsapp',ownerId,peerId,aliases:visibleAliases[peerId]})),groups=contactKeys(this.state.owners[ownerId],scopes);
    return Object.fromEntries(scopes.map((scope,index)=>{const entry=this.merged(scope,this.state,false,groups[index]);return[scope.peerId,{nickName:entry.info.nickName,remarks:entry.info.remarks}];}));
  }
  tags(input) {if(input.app!=='whatsapp')throw new Error('联系人平台无效');return [...(this.state.owners[normalizeOwner(input.ownerId)]?.tags??['一般','重要','核心'])];}
  mutate(input,change,profileChange=false,recordId=null) {
    const scope=scopeOf(input),next=structuredClone(this.state),account=next.owners[scope.ownerId]??={contacts:{},aliases:{},tags:['一般','重要','核心']};
    const latest=this.merged(scope,next),aliases=new Set([...scope.aliases,...latest.keys]),canonical=[...aliases].find(id=>id.endsWith('@c.us'))||scope.peerId;
    const sources=recordId===null?[]:latest.keys.filter(id=>account.contacts[id]?.records.some(row=>row.id===recordId));
    if(recordId!==null&&sources.length!==1)throw new Error(sources.length?'跟进记录 ID 存在歧义，原记录未修改':'跟进记录不存在');
    const target=sources[0]||canonical,entry=account.contacts[target]??{info:blankInfo(),records:[],createTime:0,updateTime:0},now=this.now();
    if(profileChange){entry.info={...latest.info};entry.createTime=entry.createTime||now;entry.updateTime=now;}
    change(entry,account,now);account.contacts[target]=entry;
    for(const alias of aliases){account.contacts[alias]??={info:blankInfo(),records:[],createTime:0,updateTime:0};account.aliases[alias]=canonical;}
    this.commit(next);return this.read(scope);
  }
  saveField(input,field,value) {
    value=fieldValue(field,value);
    return this.mutate(input,(entry,account)=>{entry.info[field]=value;if(field==='label'&&value.trim())account.tags=[...new Set([value,...account.tags])];},true);
  }
  addFollow(input,text) {
    if(typeof text!=='string'||!text.trim()||text.length>200)throw new Error('跟进信息需为1–200字符');
    return this.mutate(input,(entry,_account,now)=>{entry.records.unshift({id:randomUUID(),followText:text,createTime:now,updateTime:now});});
  }
  editFollow(input,id,text) {
    if(typeof text!=='string'||!text.trim()||text.length>200)throw new Error('跟进信息需为1–200字符');
    return this.mutate(input,(entry,_account,now)=>{const row=entry.records.find(item=>item.id===id);row.followText=text;row.updateTime=now;},false,id);
  }
  deleteFollow(input,id) {
    return this.mutate(input,entry=>{const index=entry.records.findIndex(item=>item.id===id);entry.records.splice(index,1);},false,id);
  }
}
module.exports={ContactStore,normalizeOwner,normalizePeer};
