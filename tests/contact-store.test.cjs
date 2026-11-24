'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {ContactStore,normalizeOwner,normalizePeer}=require('../src/contact-store.cjs');
function setup(t) {const root=path.resolve(__dirname,'../output');fs.mkdirSync(root,{recursive:true});const folder=fs.mkdtempSync(path.join(root,'contact-store-unit-'));t.after(()=>{if(path.dirname(folder)!==root)throw new Error('单测清理路径无效');fs.rmSync(folder,{recursive:true,force:true});});let time=1000;const file=path.join(folder,'contacts.json'),store=new ContactStore(file,{now:()=>++time});return{file,store,scope:{app:'whatsapp',ownerId:'10001@c.us',peerId:'20001@lid'}};}

test('按真实登录 owner 和 peer 隔离；空读取和标签不产生文件',t=>{
  const {file,store,scope}=setup(t);assert.equal(store.read(scope).info.remarks,'');assert.deepEqual(store.tags(scope),['一般','重要','核心']);assert.equal(fs.existsSync(file),false);
  store.saveField(scope,'remarks','第一位联系人的备注');
  assert.equal(store.read({...scope,ownerId:'10002@c.us'}).info.remarks,'');assert.equal(store.read({...scope,peerId:'20002@lid'}).info.remarks,'');
  assert.equal(store.read({...scope,ownerId:'10001@s.whatsapp.net'}).info.remarks,'第一位联系人的备注');
  assert.equal(new ContactStore(file).read(scope).info.remarks,'第一位联系人的备注');
});
test('明确的 LID/phone 别名取最新资料；跟进拼接排序只影响视图，双方原记录保留',t=>{
  const {file,store,scope}=setup(t),phone={...scope,peerId:'30001@c.us'},joined={...scope,aliases:[scope.peerId,phone.peerId]};
  store.saveField(scope,'remarks','旧LID备注');store.addFollow(scope,'LID跟进');
  store.saveField(phone,'remarks','较新的号码备注');store.addFollow(phone,'号码跟进');
  const before=fs.readFileSync(file,'utf8'),result=store.read(joined);assert.equal(result.info.remarks,'较新的号码备注');assert.deepEqual(result.records.map(row=>row.followText),['号码跟进','LID跟进']);assert.equal(fs.readFileSync(file,'utf8'),before);
  store.saveField(joined,'national','中国');assert.equal(Object.keys(store.state.owners[scope.ownerId].contacts).length,2);
  assert.equal(store.read(scope).info.remarks,'较新的号码备注');assert.equal(store.read(phone).info.national,'中国');assert.deepEqual(store.read(scope).records.map(row=>row.followText),['号码跟进','LID跟进']);
  const account=store.state.owners[scope.ownerId];assert.deepEqual(account.contacts[scope.peerId].records.map(row=>row.followText),['LID跟进']);assert.deepEqual(account.contacts[phone.peerId].records.map(row=>row.followText),['号码跟进']);
  const oldId=account.contacts[scope.peerId].records[0].id;store.editFollow(joined,oldId,'修改原LID跟进');assert.equal(store.state.owners[scope.ownerId].contacts[scope.peerId].records[0].followText,'修改原LID跟进');
  store.addFollow(joined,'新建使用号码');assert.equal(store.state.owners[scope.ownerId].contacts[phone.peerId].records[0].followText,'新建使用号码');assert.equal(store.state.owners[scope.ownerId].contacts[scope.peerId].records.length,1);
  assert.deepEqual(new ContactStore(file).read(scope).records.map(row=>row.followText),['新建使用号码','号码跟进','修改原LID跟进']);
});
test('字段、清空、性别和标签保留，拒绝越界且失败不写盘',t=>{
  const {file,store,scope}=setup(t);
  for(const [field,value]of Object.entries({nickName:'新的昵称',remarks:' <备注> ',sex:2,national:'中国',mail:'name@example.test',label:'重要'}))assert.equal(store.saveField(scope,field,value).info[field],value);
  assert.deepEqual(store.tags(scope),['重要','一般','核心']);store.saveField(scope,'remarks','');assert.equal(store.read(scope).info.remarks,'');
  const before=fs.readFileSync(file,'utf8');
  for(const [field,value]of [['remarks','a'.repeat(201)],['nickName','a'.repeat(101)],['national','a'.repeat(21)],['sex','1'],['phone','123'],['__proto__','x']])assert.throws(()=>store.saveField(scope,field,value));
  assert.equal(fs.readFileSync(file,'utf8'),before);assert.ok(fs.existsSync(file+'.bak'));
});
test('跟进新增在前，编辑保持创建时间，删除只改指定记录',t=>{
  const {file,store,scope}=setup(t);const first=store.addFollow(scope,'第一条').records[0];const result=store.addFollow(scope,'  第二条\n正文  '),second=result.records[0];
  assert.equal(result.records[1].id,first.id);assert.equal(second.followText,'  第二条\n正文  ');
  const edited=store.editFollow(scope,first.id,'修改后的正文').records.find(row=>row.id===first.id);assert.equal(edited.createTime,first.createTime);assert.ok(edited.updateTime>first.updateTime);
  store.deleteFollow(scope,second.id);assert.deepEqual(new ContactStore(file).read(scope).records.map(row=>row.followText),['修改后的正文']);
  const before=fs.readFileSync(file,'utf8');for(const action of [()=>store.addFollow(scope,'  '),()=>store.addFollow(scope,'x'.repeat(201)),()=>store.editFollow(scope,'absent','text'),()=>store.deleteFollow(scope,'absent')])assert.throws(action);
  assert.equal(fs.readFileSync(file,'utf8'),before);
});
test('未知 owner、纯净版和未经证实的别名组合被拒绝',t=>{
  const {file,store,scope}=setup(t);assert.equal(normalizePeer('123@s.whatsapp.net'),'123@c.us');assert.equal(normalizeOwner('123@lid'),'123@lid');
  for(const input of [{...scope,app:'whatsapp-pure'},{...scope,ownerId:'window-uuid'},{...scope,ownerId:'10001@g.us'},{...scope,peerId:'nickname'},{...scope,aliases:['30001@c.us','40001@c.us']},{...scope,peerId:'20001@c.us',aliases:['30001@c.us']}])assert.throws(()=>store.saveField(input,'remarks','不应保存'));
  assert.equal(fs.existsSync(file),false);assert.throws(()=>store.list(scope,Array(301).fill('123@c.us')));
});
test('损坏文件保留原件并报错，读取不会空配置覆盖',t=>{
  const {file}=setup(t);const text='{"version":1,"owners":{"broken":{}}}';fs.writeFileSync(file,text,'utf8');assert.throws(()=>new ContactStore(file),/保留原件/);assert.equal(fs.readFileSync(file,'utf8'),text);
});

test('可见摘要保留PN/LID最新资料规则但不读取跟进records，完整read仍保留原排序',t=>{
  const {file,store,scope}=setup(t),phone={...scope,peerId:'30001@c.us'},aliases=[scope.peerId,phone.peerId];
  store.saveField(scope,'remarks','较早LID备注');store.addFollow(scope,'LID跟进');
  store.saveField(phone,'nickName','号码昵称');store.saveField(phone,'remarks','较新号码备注');store.addFollow(phone,'号码跟进');
  const full=store.read({...scope,aliases}),before=fs.readFileSync(file,'utf8'),entries=Object.values(store.state.owners[scope.ownerId].contacts),records=entries.map(entry=>entry.records);
  for(const entry of entries)Object.defineProperty(entry,'records',{configurable:true,get(){assert.fail('摘要不应构造、排序或克隆跟进records');}});
  try{assert.deepEqual(store.list(scope,[scope.peerId],{[scope.peerId]:aliases}),{[scope.peerId]:{nickName:full.info.nickName,remarks:full.info.remarks}});}
  finally{entries.forEach((entry,index)=>Object.defineProperty(entry,'records',{configurable:true,writable:true,value:records[index]}));}
  assert.deepEqual(store.read({...scope,aliases}).records,full.records);assert.deepEqual(full.records.map(row=>row.followText),['号码跟进','LID跟进']);assert.equal(fs.readFileSync(file,'utf8'),before);
});

test('300行可见摘要每批至多枚举一次owner别名，读取不写盘',t=>{
  const {file,store,scope}=setup(t),contacts={},aliases={},ids=[];
  for(let index=0;index<1000;index++){
    const id=String(50000+index)+'@c.us';ids.push(id);
    contacts[id]={info:{nickName:'联系人'+index,remarks:'备注'+index},records:[],createTime:1,updateTime:1};aliases[id]=id;
  }
  let enumerations=0;
  store.state.owners[scope.ownerId]={contacts,aliases:new Proxy(aliases,{ownKeys(target){enumerations++;return Reflect.ownKeys(target);}}),tags:[]};
  const selected=ids.slice(0,300),result=store.list(scope,selected);
  assert.deepEqual(Object.keys(result),selected);assert.equal(result[selected[299]].remarks,'备注299');
  assert.ok(enumerations<=1,'一次可见列表读取不应为每一行重复枚举整个owner的别名：实际'+enumerations+'次');
  enumerations=0;assert.deepEqual(store.list(scope,[]),{});assert.equal(enumerations,0,'空列表不应遍历已有联系人资料');
  assert.equal(fs.existsSync(file),false);
});

test('批量别名合并保持单遍链顺序、同时间戳优先级、owner隔离及保存后最新值',t=>{
  const {file,scope}=setup(t),ownerId=scope.ownerId;
  const [a,b,c,d,phone,lid]=['100@c.us','101@c.us','102@c.us','103@c.us','104@c.us','105@lid'];
  const entry=(remarks,time)=>({info:{nickName:remarks,remarks,sex:0,national:'',mail:'',label:''},records:[],createTime:1,updateTime:time});
  for(const reverseOrder of [true,false]){
    const contacts={[a]:entry('A',10),[b]:entry('B',20),[c]:entry('C',30),[d]:entry('D',40),[phone]:entry('phone-tie',50),[lid]:entry('lid-tie',50)};
    const aliases=Object.fromEntries([...(reverseOrder?[[d,c],[c,b]]:[[c,b],[d,c]]),[a,b],[b,b],[lid,phone],[phone,phone]]);
    fs.writeFileSync(file,JSON.stringify({version:1,owners:{[ownerId]:{contacts,aliases,tags:[]},'10002@c.us':{contacts:{[a]:entry('other-owner',90)},aliases:{[a]:a},tags:[]}}}));
    const store=new ContactStore(file,{now:()=>100}),peerIds=[a,b,c,d,phone,lid,'999@c.us'],visibleAliases={[lid]:[lid,phone]};
    const before=fs.readFileSync(file,'utf8'),result=store.list(scope,peerIds,visibleAliases);
    assert.deepEqual(Object.fromEntries(Object.entries(result).map(([id,value])=>[id,value.remarks])),{
      [a]:reverseOrder?'C':'D',[b]:reverseOrder?'C':'D',[c]:'D',[d]:'D',[phone]:'phone-tie',[lid]:'lid-tie','999@c.us':''
    });
    for(const peerId of peerIds){const full=store.read({...scope,peerId,aliases:visibleAliases[peerId]});assert.deepEqual(result[peerId],{nickName:full.info.nickName,remarks:full.info.remarks});}
    assert.equal(store.list({...scope,ownerId:'10002@c.us'},[a])[a].remarks,'other-owner');
    assert.equal(store.list({...scope,ownerId:'10003@c.us'},[a])[a].remarks,'');
    assert.equal(fs.readFileSync(file,'utf8'),before);
    store.saveField({...scope,peerId:lid,aliases:[lid,phone]},'remarks','saved-latest');
    assert.equal(store.list(scope,[phone,lid])[phone].remarks,'saved-latest');
    assert.equal(store.list(scope,[phone,lid])[lid].remarks,'saved-latest');
    assert.equal(new ContactStore(file).list(scope,[phone,lid])[lid].remarks,'saved-latest');
  }
});
