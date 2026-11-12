'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {Store,PLATFORMS,assertAccountPlatformAvailable,validateMessages,translate}=require('../src/core.cjs');
const testRoot=path.resolve(__dirname,'../output/tests');
fs.mkdirSync(testRoot,{recursive:true});
function isolated(run) {
  const dir=fs.mkdtempSync(path.join(testRoot,'core-workflows-'));
  try {return run(new Store(path.join(dir,'state.json'),s=>'fixture-encrypted:'+s),dir);}
  finally {fs.rmSync(dir,{recursive:true,force:true});}
}
function add(store,platform,name,extra={}) {
  store.saveAccount({platform,name,...extra});
  return store.state.selectedId;
}

test('version1磁盘数据补齐本地模型，单向翻译升级双开并备份原件',()=>isolated((store,dir)=>{
  const file=path.join(dir,'legacy-fixture.json');
  const legacy={version:1,accounts:[{id:'legacy-account',platform:'demo',name:'旧账号',url:'free-demo://chat',groupId:'sales',translation:{incoming:true,outgoing:false},proxy:{enabled:false,server:'',username:'',passwordEncrypted:'fixture-password'}}],groups:[{id:'default',name:'默认分组'},{id:'sales',name:'销售'}],quickReplies:[],settings:{theme:'dark',locale:'en-US',translation:{provider:'google',endpoint:'',model:''},ai:{endpoint:'',model:''}},selectedId:'legacy-account',aiHistory:[{role:'user',content:'旧问题'},{role:'assistant',content:'旧答案'}]};
  const original=JSON.stringify(legacy);fs.writeFileSync(file,original);
  const restored=new Store(file);
  assert.equal(fs.readFileSync(file+'.bak','utf8'),original);
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8'))._translationDirectionsVersion,1);
  assert.equal(restored.state.groups[1].platform,null);
  assert.equal(restored.state.accounts[0].isOff,false);
  assert.deepEqual(restored.state.accounts[0].chatSettings,{});
  assert.equal(restored.state.accounts[0].translation.incoming,true);
  assert.equal(restored.state.accounts[0].translation.outgoing,true);
  assert.equal(restored.state.currentByPlatform.demo,'legacy-account');
  assert.equal(restored.state.settings.locale,'en-US');
  assert.equal(restored.state.aiHistory.length,2);
  assert.equal(restored.state.accounts[0].proxy.passwordEncrypted,'fixture-password');
  assert.deepEqual(restored.state.horizontalOrder.demo,['legacy-account']);
  assert.deepEqual(restored.state.verticalOrder.demo,['legacy-account']);
  assert.deepEqual(restored.state.groupOrder.demo,['default','sales']);
  assert.equal(typeof restored.import,'undefined');assert.equal(typeof restored.normalizeImport,'undefined');
}));

test('平台账号记忆、关闭占位与显式重开保持同一ID并跨重启恢复',()=>isolated(store=>{
  const a=add(store,'demo','A'),b=add(store,'demo','B'),web=add(store,'custom','网页',{url:'https://example.test/chat'});
  assert.equal(store.state.accounts[0].translation.incoming,true);
  assert.equal(store.state.accounts[0].translation.outgoing,true);
  store.mutate('selectAccount',{id:a});store.mutate('selectPlatform',{platform:'custom'});
  assert.equal(store.state.selectedId,web);
  store.mutate('selectPlatform',{platform:'demo'});assert.equal(store.state.selectedId,a);
  store.mutate('suspendAccount',{id:a});
  assert.equal(store.state.selectedId,a);assert.equal(store.state.accounts.find(x=>x.id===a).isOff,true);
  let restored=new Store(store.file);assert.equal(restored.state.accounts.find(x=>x.id===a).isOff,true);
  restored.mutate('selectAccount',{id:a});assert.equal(restored.state.accounts.find(x=>x.id===a).isOff,true);
  restored.mutate('resumeAccount',{id:a});assert.equal(restored.state.accounts.find(x=>x.id===a).isOff,false);
  restored.mutate('deleteAccount',{id:a});assert.equal(restored.state.selectedId,b);
  restored.mutate('deleteAccount',{id:b});assert.equal(restored.state.selectedId,web);
  assert.deepEqual(restored.state.platformOrder,['custom']);assert.equal(restored.state.currentByPlatform.demo,undefined);
}));

test('网页缩放按账号持久化，关闭重开保留，越界及非法值不改状态',()=>isolated(store=>{
  const a=add(store,'demo','A'),b=add(store,'demo','B');
  assert.equal(store.state.accounts[0].zoomLevel,100);
  store.mutate('setAccountZoom',{id:a,zoomLevel:120});
  assert.equal(store.state.selectedId,b);
  store.mutate('suspendAccount',{id:a});store.mutate('resumeAccount',{id:a});
  let saved=new Store(store.file);assert.equal(saved.state.accounts.find(item=>item.id===a).zoomLevel,120);assert.equal(saved.state.accounts.find(item=>item.id===b).zoomLevel,100);
  for(const value of [9,201,NaN,Infinity,120.5,'120']) {
    const before=fs.readFileSync(store.file,'utf8');assert.throws(()=>store.mutate('setAccountZoom',{id:a,zoomLevel:value}),/缩放/);assert.equal(fs.readFileSync(store.file,'utf8'),before);
  }
  for(const value of [10,200,100])store.mutate('setAccountZoom',{id:a,zoomLevel:value});
  saved=new Store(store.file);assert.equal(saved.state.accounts.find(item=>item.id===a).zoomLevel,100);
}));

test('已授权窗口集合原子关闭，不改变未确认记录或部分写入',()=>isolated(store=>{
  const a=add(store,'demo','A'),b=add(store,'demo','B'),web=add(store,'custom','网页',{url:'https://example.test'});
  store.mutate('selectAccount',{id:a});
  const before=fs.readFileSync(store.file,'utf8');
  assert.throws(()=>store.mutate('deleteAccounts',{ids:[a,'not-found']}),/不存在/);assert.equal(fs.readFileSync(store.file,'utf8'),before);
  for(const ids of [[],[a,a]])assert.throws(()=>store.mutate('deleteAccounts',{ids}),/有效/);
  store.mutate('deleteAccounts',{ids:[a,b]});
  assert.deepEqual(store.state.accounts.map(account=>account.id),[web]);assert.equal(store.state.selectedId,web);assert.equal(store.state.currentByPlatform.demo,undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(store.file+'.bak','utf8')).accounts.map(account=>account.id),[a,b,web]);
  store.mutate('deleteAccounts',{ids:[web]});assert.equal(store.state.selectedId,null);assert.equal(store.state.currentPlatform,null);assert.deepEqual(new Store(store.file).state.accounts,[]);
}));

test('批量关闭后台窗口保留当前账号与其他本地资料',()=>isolated(store=>{
  const a=add(store,'demo','A'),b=add(store,'demo','B'),web=add(store,'custom','网页',{url:'https://example.test'});
  store.mutate('saveGroup',{name:'保留分组',platform:'demo'});
  store.saveSharedStyle({platform:'demo',fontSize:22,fontColor:'#123456'});
  store.mutate('saveQuickReply',{title:'保留话术',text:'Public fixture',group:'常用'});
  const before=structuredClone(store.state);
  store.mutate('deleteAccounts',{ids:[a,b]});
  assert.equal(store.state.selectedId,web);assert.deepEqual(store.state.accounts,[before.accounts.find(account=>account.id===web)]);
  for(const key of ['groups','sharedStyles','quickReplies','settings','aiHistory'])assert.deepEqual(store.state[key],before[key]);
}));

test('分组按平台验证、重名隔离、删除迁回与保留默认组',()=>isolated(store=>{
  store.mutate('saveGroup',{name:'销售',platform:'demo'});const demo=store.state.groups.at(-1);
  store.mutate('saveGroup',{name:'销售',platform:'custom'});const web=store.state.groups.at(-1);
  assert.throws(()=>store.mutate('saveGroup',{name:'销售',platform:'demo'}),/同名/);
  store.mutate('saveGroup',{name:'旧版共享组'});
  assert.throws(()=>store.mutate('saveGroup',{name:'旧版共享组',platform:'demo'}),/同名/);
  store.mutate('saveGroup',{name:'可改作用域',platform:'demo'});const scoped=store.state.groups.at(-1).id;
  store.mutate('saveGroup',{id:scoped,name:'可改作用域',platform:null});
  assert.equal(store.state.groups.find(g=>g.id===scoped).platform,null);
  assert.throws(()=>add(store,'demo','错误分组',{groupId:web.id}),/其他平台/);
  const a=add(store,'demo','演示',{groupId:demo.id}),b=add(store,'custom','网页',{url:'https://example.test',groupId:web.id});
  assert.throws(()=>store.mutate('saveGroup',{id:demo.id,name:'改平台',platform:'custom'}),/不能更换平台/);
  store.mutate('deleteGroup',{id:demo.id});
  assert.equal(store.state.accounts.find(x=>x.id===a).groupId,'default');
  assert.equal(store.state.accounts.find(x=>x.id===b).groupId,web.id);
  assert.throws(()=>store.mutate('saveGroup',{id:'default',name:'新默认'}),/不能修改/);
  assert.throws(()=>store.mutate('deleteGroup',{id:'default'}),/不能删除/);
}));

test('排序与多选跨组移动持久化且拒绝跨平台目标和不完整排序',()=>isolated(store=>{
  const a=add(store,'demo','A'),web=add(store,'custom','网页',{url:'https://example.test'}),b=add(store,'demo','B'),c=add(store,'demo','C');
  store.mutate('moveAccount',{id:c,direction:'up'});
  assert.deepEqual(store.state.horizontalOrder.demo,[a,c,b]);
  assert.deepEqual(store.state.verticalOrder.demo,[c,b,a]);
  store.mutate('saveGroup',{name:'目标组',platform:'demo'});const group=store.state.groups.at(-1).id;
  store.mutate('moveAccounts',{ids:[a,c],groupId:group});
  assert.deepEqual(store.state.verticalOrder.demo.filter(id=>store.state.accounts.find(account=>account.id===id).groupId===group),[c,a]);
  assert.deepEqual(store.state.horizontalOrder.demo,[a,c,b]);
  const snapshot=JSON.stringify(store.state);
  assert.throws(()=>store.mutate('moveAccounts',{ids:[a,web],groupId:group}),/跨平台/);
  assert.throws(()=>store.mutate('moveAccounts',{ids:[b],groupId:group,beforeId:web}),/不属于/);
  assert.throws(()=>store.mutate('reorderAccounts',{platform:'demo',ids:[a]}),/目标集合/);
  assert.equal(JSON.stringify(store.state),snapshot);
  store.mutate('reorderAccounts',{platform:'demo',ids:[c,b,a]});
  store.mutate('reorderPlatforms',{ids:['custom','demo']});
  const restored=new Store(store.file);
  assert.deepEqual(restored.state.platformOrder,['custom','demo']);
  assert.deepEqual(restored.state.horizontalOrder.demo,[c,b,a]);
  assert.deepEqual(restored.state.verticalOrder.demo,[b,c,a]);
  assert.deepEqual(restored.state.accounts.map(account=>account.id),[a,web,b,c]);
}));

test('分组排序只更新所属平台，平台上下移动顺序稳定',()=>isolated(store=>{
  add(store,'demo','A');add(store,'custom','网页',{url:'https://example.test'});
  store.mutate('saveGroup',{name:'甲',platform:'demo'});const a=store.state.groups.at(-1).id;
  store.mutate('saveGroup',{name:'外部',platform:'custom'});const other=store.state.groups.at(-1).id;
  store.mutate('saveGroup',{name:'乙',platform:'demo'});const b=store.state.groups.at(-1).id;
  store.mutate('moveGroup',{id:b,direction:'up',platform:'demo'});
  assert.deepEqual(store.state.groupOrder.demo,[b,a,'default']);
  assert.equal(store.state.groups.findIndex(g=>g.id===other),2);
  store.mutate('reorderGroups',{platform:'demo',ids:[a,'default',b]});
  store.mutate('movePlatform',{platform:'custom',direction:'up'});
  const restored=new Store(store.file);
  assert.deepEqual(restored.state.platformOrder,['custom','demo']);
  assert.deepEqual(restored.state.groupOrder.demo,[a,'default',b]);
  assert.deepEqual(restored.state.groupOrder.custom,[other,'default']);
  assert.deepEqual(restored.state.groups.filter(g=>g.platform==='demo').map(g=>g.id),[a,b]);
}));

test('横竖顺序独立，组内排序和多选迁组不改变横版，增删维护两份引用',()=>isolated(store=>{
  store.mutate('saveGroup',{name:'销售',platform:'demo'});const group=store.state.groups.at(-1).id;
  const a=add(store,'demo','A'),b=add(store,'demo','B'),c=add(store,'demo','C',{groupId:group}),web=add(store,'custom','网页',{url:'https://example.test'});
  const entities=store.state.accounts.map(account=>account.id),platforms=[...store.state.platformOrder];
  store.mutate('reorderAccounts',{platform:'demo',layout:'horizontal',ids:[c,a,b]});
  store.mutate('moveAccount',{id:b,direction:'up',layout:'vertical'});
  assert.deepEqual(store.state.horizontalOrder.demo,[c,a,b]);assert.deepEqual(store.state.verticalOrder.demo,[b,a,c]);
  store.mutate('moveAccounts',{ids:[a,b],groupId:group,beforeId:c});
  assert.deepEqual(store.state.verticalOrder.demo,[b,a,c]);assert.deepEqual(store.state.horizontalOrder.demo,[c,a,b]);
  store.mutate('reorderAccounts',{platform:'demo',layout:'vertical',groupId:group,ids:[a,c,b]});
  assert.deepEqual(store.state.verticalOrder.demo,[a,c,b]);assert.deepEqual(store.state.horizontalOrder.demo,[c,a,b]);
  assert.deepEqual(store.state.accounts.map(account=>account.id),entities);assert.deepEqual(store.state.platformOrder,platforms);
  assert.deepEqual(store.state.horizontalOrder.custom,[web]);assert.deepEqual(store.state.verticalOrder.custom,[web]);
  const d=add(store,'demo','D');assert.deepEqual(store.state.horizontalOrder.demo,[c,a,b,d]);assert.deepEqual(store.state.verticalOrder.demo,[a,c,b,d]);
  store.mutate('deleteAccounts',{ids:[a,c]});
  assert.deepEqual(store.state.horizontalOrder.demo,[b,d]);assert.deepEqual(store.state.verticalOrder.demo,[b,d]);
  store.mutate('deleteGroup',{id:group});assert.deepEqual(store.state.groupOrder.demo,['default']);
  assert.equal(store.state.accounts.find(account=>account.id===b).groupId,'default');
  const restored=new Store(store.file);for(const field of ['horizontalOrder','verticalOrder','groupOrder'])assert.deepEqual(restored.state[field],store.state[field]);
}));

test('原顺序规则：新组置前，新账号横尾竖组头，删组成员追加默认组尾',()=>isolated(store=>{
  const a=add(store,'demo','默认A'),b=add(store,'demo','默认B');
  store.mutate('saveGroup',{name:'先建组',platform:'demo'});const first=store.state.groups.at(-1).id;
  store.mutate('saveGroup',{name:'后建组',platform:'demo'});const second=store.state.groups.at(-1).id;
  assert.deepEqual(store.state.groupOrder.demo,[second,first,'default']);
  assert.deepEqual(store.state.groups.map(group=>group.id),['default',first,second]);
  const c=add(store,'demo','组C',{groupId:first}),d=add(store,'demo','组D',{groupId:first});
  assert.deepEqual(store.state.horizontalOrder.demo,[a,b,c,d]);
  assert.deepEqual(store.state.verticalOrder.demo,[b,a,d,c]);
  store.mutate('reorderAccounts',{platform:'demo',layout:'vertical',ids:[d,c,b,a]});
  store.mutate('deleteGroup',{id:first});
  assert.deepEqual(store.state.verticalOrder.demo,[b,a,d,c]);
  assert.deepEqual(store.state.horizontalOrder.demo,[a,b,c,d]);
  assert.ok(store.state.accounts.every(account=>account.groupId==='default'));
  assert.deepEqual(store.state.groupOrder.demo,[second,'default']);
  const restored=new Store(store.file);assert.deepEqual(restored.state.verticalOrder.demo,[b,a,d,c]);assert.deepEqual(restored.state.horizontalOrder.demo,[a,b,c,d]);
}));

test('旧version1布局按原顺序只读初始化，不丢账号，首次保存后分开持久化',()=>isolated((store,dir)=>{
  store.mutate('saveGroup',{name:'旧组',platform:'demo'});const group=store.state.groups.at(-1).id;
  const a=add(store,'demo','A',{groupId:group}),web=add(store,'custom','网页',{url:'https://example.test'}),b=add(store,'demo','B');
  const legacy=structuredClone(store.state);legacy.accounts=[legacy.accounts[2],legacy.accounts[1],legacy.accounts[0]];legacy.groups.reverse();
  for(const field of ['horizontalOrder','verticalOrder','groupOrder'])delete legacy[field];
  const file=path.join(dir,'legacy-order.json'),original=JSON.stringify(legacy);fs.writeFileSync(file,original);
  const restored=new Store(file);assert.equal(fs.readFileSync(file,'utf8'),original);assert.equal(fs.existsSync(file+'.bak'),false);
  assert.deepEqual(restored.state.accounts.map(account=>account.id),[b,web,a]);assert.deepEqual(restored.state.horizontalOrder.demo,[b,a]);assert.deepEqual(restored.state.verticalOrder.demo,[b,a]);assert.deepEqual(restored.state.groupOrder.demo,[group,'default']);
  restored.mutate('reorderAccounts',{platform:'demo',layout:'horizontal',ids:[a,b]});
  const again=new Store(file);assert.deepEqual(again.state.horizontalOrder.demo,[a,b]);assert.deepEqual(again.state.verticalOrder.demo,[b,a]);assert.deepEqual(again.state.accounts.map(account=>account.id),[b,web,a]);
  assert.equal(fs.readFileSync(file+'.bak','utf8'),original);
}));

test('旧60字符组名读取保留，不改名可保存，改名与新增都受10字符限制',()=>isolated((store,dir)=>{
  const legacy=structuredClone(store.state),longName='旧'.repeat(60);legacy.groups.push({id:'long-group',platform:'demo',name:longName});
  const file=path.join(dir,'legacy-long-group.json'),original=JSON.stringify(legacy);fs.writeFileSync(file,original);const restored=new Store(file);
  assert.equal(fs.readFileSync(file,'utf8'),original);assert.equal(restored.state.groups.at(-1).name,longName);
  restored.mutate('saveGroup',{id:'long-group',platform:'demo',name:longName});const before=fs.readFileSync(file,'utf8');
  assert.throws(()=>restored.mutate('saveGroup',{id:'long-group',name:'新'.repeat(11)}),/分组名称/);assert.equal(fs.readFileSync(file,'utf8'),before);
  assert.throws(()=>restored.mutate('saveGroup',{name:'新'.repeat(11),platform:'demo'}),/分组名称/);
  restored.mutate('saveGroup',{id:'long-group',name:'新'.repeat(10)});assert.equal(new Store(file).state.groups.at(-1).name,'新'.repeat(10));
  restored.mutate('saveGroup',{name:'  原空格  ',platform:'demo'});assert.equal(new Store(file).state.groups.at(-1).name,'  原空格  ');
  assert.throws(()=>restored.mutate('saveGroup',{name:' default ',platform:'demo'}),/保留名称/);
  assert.throws(()=>restored.mutate('saveGroup',{name:'   ',platform:'demo'}),/分组名称/);
}));

test('布局磁盘排序拒绝重复、悬空及跨平台引用，保留文件且不部分迁移',()=>isolated((store,dir)=>{
  const a=add(store,'demo','A'),web=add(store,'custom','网页',{url:'https://example.test'});
  for(const patch of [{horizontalOrder:{demo:[a,a]}},{verticalOrder:{demo:[web]}},{groupOrder:{demo:['not-found']}}]) {
    const bad={...structuredClone(store.state),...patch},file=path.join(dir,'bad-order.json'),original=JSON.stringify(bad);fs.writeFileSync(file,original);
    assert.throws(()=>new Store(file),/布局排序/);assert.equal(fs.readFileSync(file,'utf8'),original);assert.equal(fs.existsSync(file+'.bak'),false);
  }
}));

test('单平台新建100上限与旧版已有超过100账号的磁盘兼容不冲突',()=>isolated((store,dir)=>{
  const id=add(store,'demo','模板');const template=store.state.accounts[0];
  store.state.accounts=Array.from({length:100},(_,i)=>({...structuredClone(template),id:i===0?id:'old-'+i,name:'旧账号'+i}));
  assert.throws(()=>add(store,'demo','第101个'),/100/);
  store.state.accounts.push({...structuredClone(template),id:'old-101',name:'旧版101'});
  const file=path.join(dir,'legacy-many-fixture.json');fs.writeFileSync(file,JSON.stringify(store.state));
  const restored=new Store(file);assert.equal(restored.state.accounts.length,101);
  restored.saveAccount({id:'old-101',name:'可编辑旧账号'});
  assert.equal(restored.state.accounts.at(-1).name,'可编辑旧账号');
}));

test('账号基准、对象差异、同平台共享字体依次覆盖并隔离其他账号对象',()=>isolated(store=>{
  store.saveSettings({translation:{provider:'openai',endpoint:'https://api.example.test/v1',model:'global-model',apiKey:'fixture-key'}});
  const a=add(store,'demo','A',{translation:{provider:'openai',model:'account-model',incoming:true,fontSize:15}}),b=add(store,'demo','B'),other=add(store,'custom','网页',{url:'https://example.test'});
  store.saveConversationTranslation({accountId:a,conversationId:'stable:person-a',kind:'private',translation:{from:'ja',to:'en',model:'person-model',incoming:false}});
  store.saveConversationTranslation({accountId:a,conversationId:'stable:group',kind:'group',translation:{group:true}});
  store.saveSharedStyle({platform:'demo',fontSize:23,fontColor:'#123456'});
  const effective=store.effectiveTranslation(a,'stable:person-a');
  assert.equal(effective.from,'ja');assert.equal(effective.to,'en');assert.equal(effective.incoming,false);
  assert.equal(effective.fontSize,23);assert.equal(effective.fontColor,'#123456');
  assert.equal(store.translationService(a,'stable:person-a').model,'person-model');
  assert.equal(store.translationService(a).model,'account-model');
  assert.equal(store.translationService(b).model,'global-model');
  assert.equal(store.effectiveTranslation(b,'stable:person-a').from,'auto');
  assert.equal(store.effectiveTranslation(b).fontSize,23);assert.equal(store.effectiveTranslation(other).fontSize,16);
  store.clearConversationTranslation({id:a,conversationId:'stable:person-a'});
  assert.equal(store.effectiveTranslation(a,'stable:person-a').to,'zh');
  assert.equal(new Store(store.file).effectiveTranslation(a).fontColor,'#123456');
  assert.equal(store.state.accounts.find(x=>x.id===a).chatSettings['stable:group'].kind,'group');
  assert.throws(()=>store.saveConversationTranslation({id:a,conversationId:'__proto__',translation:{}}),/标识无效/);
}));

test('账号收发方向是总闸门：对象开启不能越过账号关闭，对象关闭仍独立生效且其他继承不变',()=>isolated(store=>{
  const pairs=[[false,false],[false,true],[true,false],[true,true]];
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){
    const id=add(store,platform,'Public master gate',{translation:{from:'en',to:'zh',outgoingTo:'en',provider:'default',model:'account-model',prohibitChinese:false,group:true}});
    store.saveSharedStyle({platform,fontSize:22,fontColor:'#123456'});
    for(const [incoming,outgoing]of pairs)for(const [peerIncoming,peerOutgoing]of pairs){
      store.saveAccount({id,translation:{incoming,outgoing}});
      store.saveConversationTranslation({accountId:id,conversationId:'public-peer',kind:'private',translation:{incoming:peerIncoming,outgoing:peerOutgoing,from:'fr',to:'es',outgoingTo:'ja',provider:'google',model:'peer-model',prohibitChinese:true,group:true}});
      const before=fs.readFileSync(store.file,'utf8'),effective=store.effectiveTranslation(id,'public-peer');
      assert.equal(effective.incoming,incoming&&peerIncoming);assert.equal(effective.outgoing,outgoing&&peerOutgoing);
      assert.deepEqual({from:effective.from,to:effective.to,outgoingTo:effective.outgoingTo,provider:effective.provider,model:effective.model,prohibitChinese:effective.prohibitChinese,group:effective.group,fontSize:effective.fontSize,fontColor:effective.fontColor},{from:'fr',to:'es',outgoingTo:'ja',provider:'google',model:'peer-model',prohibitChinese:true,group:true,fontSize:22,fontColor:'#123456'});
      assert.deepEqual([store.effectiveTranslation(id).incoming,store.effectiveTranslation(id).outgoing],[incoming,outgoing]);
      assert.equal(fs.readFileSync(store.file,'utf8'),before,'读取有效配置不迁移或写盘');
    }
  }
}));

test('账号群频道是总闸：对象不能越过账号关闭，私聊方向不受group影响且重开保留偏好',()=>isolated(store=>{
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){
    const id=add(store,platform,'Public group gate');
    for(const enabled of [false,true])for(const group of [false,true])for(const override of [undefined,false,true]){
      const peer='public-group-'+enabled+'-'+group+'-'+override;
      store.saveAccount({id,translation:{incoming:enabled,outgoing:enabled,group}});
      store.saveConversationTranslation({id,conversationId:peer,kind:'group',translation:{incoming:true,outgoing:true,...(override===undefined?{}:{group:override})}});
      store.saveConversationTranslation({id,conversationId:'public-private',kind:'private',translation:{incoming:true,outgoing:true,group:true}});
      const before=fs.readFileSync(store.file,'utf8'),preferences=structuredClone(store.state.accounts.find(account=>account.id===id).chatSettings),effective=store.effectiveTranslation(id,peer);
      assert.equal(effective.group,group&&(override??group));assert.equal(effective.incoming,enabled);assert.equal(effective.outgoing,enabled);
      assert.equal(store.effectiveTranslation(id,'public-private').incoming,enabled,'群开关不能关闭私聊方向');
      assert.equal(store.effectiveTranslation(id).group,group);assert.equal(fs.readFileSync(store.file,'utf8'),before);
      const restored=new Store(store.file);assert.deepEqual(restored.state.accounts.find(account=>account.id===id).chatSettings,preferences);assert.equal(restored.effectiveTranslation(id,peer).group,effective.group);
    }
  }
}));

test('账号总开关关闭/重开/重启保留对象偏好和磁盘版本，不清缓存或永久改写对象开关',()=>isolated((store,dir)=>{
  const id=add(store,'whatsapp','Public account');
  store.saveConversationTranslation({id,conversationId:'public-on',translation:{incoming:true,outgoing:true,provider:'google'}});
  store.saveConversationTranslation({id,conversationId:'public-off',translation:{incoming:false,outgoing:false,to:'en'}});
  const expected=structuredClone(store.state.accounts[0].chatSettings),cache=path.join(dir,'translation-cache.json'),cached='{"en->zh":{"Have you eaten?":"公开缓存译文"}}';fs.writeFileSync(cache,cached);
  store.saveAccount({id,translation:{incoming:false,outgoing:false}});
  const closed=new Store(store.file);assert.deepEqual([closed.effectiveTranslation(id,'public-on').incoming,closed.effectiveTranslation(id,'public-on').outgoing],[false,false]);assert.deepEqual(closed.state.accounts[0].chatSettings,expected);
  closed.saveAccount({id,translation:{incoming:true,outgoing:true}});
  const reopened=new Store(store.file);assert.deepEqual([reopened.effectiveTranslation(id,'public-on').incoming,reopened.effectiveTranslation(id,'public-on').outgoing],[true,true]);assert.deepEqual([reopened.effectiveTranslation(id,'public-off').incoming,reopened.effectiveTranslation(id,'public-off').outgoing],[false,false]);assert.deepEqual(reopened.state.accounts[0].chatSettings,expected);
  assert.equal(JSON.parse(fs.readFileSync(store.file,'utf8'))._translationDirectionsVersion,1);assert.equal(fs.readFileSync(cache,'utf8'),cached);
}));

test('真实Store有效总闸门接入ChatBridge：当前/原生异来源/星标/历史不能用对象开启或旧缓存越过账号关闭',async t=>{
  const {ChatBridge}=require('../src/chat-bridge.cjs'),{EventEmitter}=require('node:events');
  const directory=fs.mkdtempSync(path.join(testRoot,'account-master-')),store=new Store(path.join(directory,'state.json')),guest=[],calls=[];let bridge;
  t.after(async()=>{bridge?.close();if(bridge)await bridge.closeCaches();fs.rmSync(directory,{recursive:true,force:true});});
  const id=add(store,'whatsapp','Public account',{translation:{incoming:false,outgoing:false,from:'en',to:'zh',outgoingTo:'en',provider:'google'}}),current='15550000001@lid',source='15550000002@lid';
  for(const peer of [current,source])store.saveConversationTranslation({id,conversationId:peer,translation:{incoming:true,outgoing:true}});
  const webContents={isDestroyed:()=>false,send:(channel,payload)=>guest.push({channel,payload})},record={id,chatRevision:1,pageToken:'public-master-gate-page',historyBoundary:Date.now(),view:{webContents},context:{conversationId:current,conversationKey:'whatsapp:'+current,conversationType:'private'}};
  bridge=new ChatBridge({ipcMain:Object.assign(new EventEmitter(),{handle(){}}),views:new Map([[id,record]]),getAccount:accountId=>store.state.accounts.find(account=>account.id===accountId),getTranslation:(accountId,peer)=>store.effectiveTranslation(accountId,peer),getService:(accountId,peer)=>store.translationService(accountId,peer),getSelectedId:()=>id,getSettings:()=>({historyTranslation:store.state.settings.historyTranslation,pauseTransFromSelf:true}),translate:async input=>{calls.push(input);return{text:'公开API译文'};},send(){},report(){}});
  bridge.translationCache.set('en','zh','Have you eaten?','公开旧译文');bridge.configure(record);
  assert.deepEqual([guest.at(-1).payload.translation.incoming,guest.at(-1).payload.translation.outgoing],[false,false]);
  const base={text:'Have you eaten?',direction:'incoming',pageToken:record.pageToken,conversationId:current,conversationKey:record.context.conversationKey,isOld:true,timestamp:1,star:false},origin={sourceConversationId:source,sourceConversationKey:'whatsapp:'+source,sourceConversationType:'private'},sources=[base,{...base,...origin,sourceKind:'native-message'},{...base,...origin,star:true}],payloads=sources.flatMap(payload=>[payload,{...payload,direction:'self'}]);
  for(const historyTranslation of [false,true]){
    store.saveSettings({historyTranslation});
    for(const payload of payloads)for(const text of [base.text,'Uncached old public message'])assert.deepEqual(await bridge.incoming(record,{...payload,text}),{code:-777,manual:'received',text:''});
    assert.equal(store.state.settings.historyTranslation,historyTranslation,'总闸门不修改已保存历史偏好');
  }
  await assert.rejects(bridge.prepare(record,{pageToken:record.pageToken,text:'公开草稿',draftId:'public-draft',conversationId:current,conversationKey:record.context.conversationKey}),/关闭/);
  assert.equal(calls.length,0);assert.equal(bridge.translationCache.get('en','zh',base.text),'公开旧译文');
  store.saveAccount({id,translation:{incoming:true,outgoing:true}});store.saveSettings({historyTranslation:false});bridge.configure(record);
  for(const payload of payloads)assert.equal((await bridge.incoming(record,payload)).text,'公开旧译文');
  assert.equal(calls.length,0,'重新开启只复用旧缓存，不发API');assert.equal(store.state.accounts[0].chatSettings[source].translation.incoming,true);
  const oldSources=payloads.filter(payload=>!payload.star);
  for(const [index,payload]of oldSources.entries())assert.equal((await bridge.incoming(record,{...payload,text:'Uncached old '+index})).manual,'old');
  assert.equal(calls.length,0,'重开后历史手动仍不请求未缓存旧消息');
  store.saveSettings({historyTranslation:true});
  for(const [index,payload]of oldSources.entries())assert.equal((await bridge.incoming(record,{...payload,text:'Uncached old '+index})).text,'公开API译文');
  assert.equal(calls.length,oldSources.length,'历史自动才请求各条未缓存旧消息');assert.equal(store.state.settings.historyTranslation,true);
});

test('Google选择保留自购API配置，实际服务不带密钥，换地址清除旧凭据',()=>isolated(store=>{
  store.saveSettings({translation:{provider:'openai',endpoint:'https://api.example.test/v1',model:'my-model',apiKey:'fixture-key'}});
  const a=add(store,'demo','A');
  store.saveSettings({translation:{provider:'google'}});
  const config=store.state.settings.translation;
  assert.equal(config.endpoint,'https://api.example.test/v1');assert.equal(config.model,'my-model');
  assert.equal(config.apiKeyEncrypted,'fixture-encrypted:fixture-key');
  assert.deepEqual(store.translationService(a),{provider:'google',endpoint:'',model:''});
  store.saveConversationTranslation({id:a,conversationId:'custom-provider',translation:{provider:'openai',model:'override-model'}});
  assert.equal(store.translationService(a,'custom-provider').apiKeyEncrypted,'fixture-encrypted:fixture-key');
  assert.equal(store.translationService(a,'custom-provider').model,'override-model');
  const restored=new Store(store.file);assert.equal(restored.state.settings.translation.apiKeyEncrypted,config.apiKeyEncrypted);
  store.saveSettings({translation:{provider:'openai'}});assert.equal(store.state.settings.translation.model,'my-model');
  const publicText=JSON.stringify(store.public()),exportText=JSON.stringify(store.export());
  assert.ok(!publicText.includes('fixture-key'));assert.ok(!exportText.includes('fixture-key'));
  assert.equal(store.public().settings.translation.hasApiKey,true);
  store.saveSettings({translation:{endpoint:'https://other.example.test/v1'}});assert.equal(store.state.settings.translation.apiKeyEncrypted,'');
}));

test('明确本地设置字段完整持久化、无效值不会部分保存',()=>isolated(store=>{
  assert.equal(store.state.settings.ai.endpoint,'https://api.openai.com/v1');assert.equal(store.state.settings.ai.model,'');
  const input={locale:'vi',layout:'vertical',historyTranslation:true,doubleInput:true,confirmSend:false,removeEndpoint:true,startMinimized:true,hardwareAcceleration:false,messageSound:false,messageNotice:'off',helperStyle:'page',closeToTray:true,spellcheck:true,pauseTransFromSelf:false,tgChinese:true,wsArchive:false};
  store.saveSettings(input);const restored=new Store(store.file);
  for (const [key,value] of Object.entries(input)) assert.equal(restored.state.settings[key],value,key);
  const snapshot=JSON.stringify(store.state);
  assert.throws(()=>store.saveSettings({theme:'dark',layout:'grid'}),/无效/);
  assert.throws(()=>store.saveSettings({messageSound:'false'}),/开关/);
  assert.equal(JSON.stringify(store.state),snapshot);
}));

test('文本库20000字符、分类60字符和新分组10字符在写入与重读保持一致',()=>isolated(store=>{
  store.mutate('saveQuickReply',{title:'边界',text:'字'.repeat(20000),group:'类'.repeat(60)});
  store.mutate('saveGroup',{name:'组'.repeat(10),platform:'demo'});
  const snapshot=JSON.stringify(store.state);
  assert.throws(()=>store.mutate('saveQuickReply',{title:'过长',text:'x'.repeat(20001),group:'常用'}),/内容/);
  assert.throws(()=>store.mutate('saveQuickReply',{title:'过长',text:'x',group:'类'.repeat(61)}),/分类/);
  assert.throws(()=>store.mutate('saveGroup',{name:'组'.repeat(11),platform:'demo'}),/分组名称/);
  assert.equal(JSON.stringify(store.state),snapshot);
  assert.equal(new Store(store.file).state.quickReplies[0].text.length,20000);
}));

test('AI历史按100个问答项保留，单条删除删除对应整项，清空可重启确认',()=>isolated(store=>{
  const messages=Array.from({length:100},(_,index)=>[{role:'user',content:'问题'+index},{role:'assistant',content:'回答'+index}]).flat();
  assert.equal(validateMessages(messages).length,200);
  assert.throws(()=>validateMessages([...messages,{role:'user',content:'第101问'}]),/100 个问答/);
  store.mutate('saveAIHistory',{messages});assert.equal(new Store(store.file).state.aiHistory.length,200);
  store.deleteAIHistory({index:99});
  assert.equal(store.state.aiHistory.length,198);assert.ok(!store.state.aiHistory.some(m=>m.content==='问题49'||m.content==='回答49'));
  assert.equal(store.state.aiHistory[98].content,'问题50');
  store.mutate('clearAIHistory');assert.deepEqual(new Store(store.file).state.aiHistory,[]);
}));

test('原生/扩展目录项明确不可用，不制造URL或可加载账号',()=>isolated(store=>{
  for (const id of ['signal','line']) {
    const platform=PLATFORMS.find(p=>p.id===id);
    assert.equal(platform.available,false);assert.equal(platform.url,'');assert.ok(platform.reason);
    const unavailable=error=>error.code==='PLATFORM_UNAVAILABLE'&&error.message.includes(platform.name)&&error.message.includes(platform.reason);
    assert.throws(()=>assertAccountPlatformAvailable({platform:id}),unavailable);
    assert.throws(()=>store.saveAccount({platform:id}),unavailable);
  }
  for(const platform of PLATFORMS.filter(item=>item.available!==false))assert.equal(assertAccountPlatformAvailable({platform:platform.id}),platform);
  for(const account of [undefined,{}, {platform:'unknown'}])assert.throws(()=>assertAccountPlatformAvailable(account),error=>error.message==='请选择有效平台'&&error.code===undefined);
  assert.throws(()=>store.saveAccount({platform:'unknown'}),/请选择有效平台/);
  assert.equal(PLATFORMS.filter(p=>p.id!=='demo').length,22);
}));

test('旧Signal/LINE记录保留，open/resume原子拒绝且仍可选择、关闭和移除配置',()=>isolated((store,dir)=>{
  const selectedId=add(store,'demo','保留的选择'),legacy=JSON.parse(fs.readFileSync(store.file,'utf8'));
  const template=legacy.accounts[0],markers=new Map();
  for(const platform of ['signal','line'])for(const isOff of [false,true]) {
    const id=`legacy-${platform}-${isOff?'closed':'open'}`;
    legacy.accounts.push({...template,id,platform,name:`旧${platform}`,url:`legacy-${platform}://old-session`,isOff});
    const marker=path.join(dir,'Partitions','free-rebuild-'+id,'session-marker');
    fs.mkdirSync(path.dirname(marker),{recursive:true});fs.writeFileSync(marker,'isolated existing session '+id);
    markers.set(marker,fs.readFileSync(marker));
  }
  const original=Buffer.from(JSON.stringify(legacy));fs.writeFileSync(store.file,original);
  const restored=new Store(store.file),beforeState=restored.state,before=structuredClone(beforeState),files=fs.readdirSync(dir,{recursive:true}).sort();
  assert.equal(restored.state.accounts.length,5);assert.equal(restored.state.selectedId,selectedId);
  assert.deepEqual(restored.state.accounts.slice(1).map(account=>({id:account.id,platform:account.platform,isOff:account.isOff,url:account.url})),legacy.accounts.slice(1).map(account=>({id:account.id,platform:account.platform,isOff:account.isOff,url:''})));
  assert.deepEqual(fs.readFileSync(store.file),original);
  let commits=0;const commit=restored.commit;
  restored.commit=function(next){commits++;return commit.call(this,next);};
  for(const account of restored.state.accounts.slice(1))for(const action of ['openAccount','resumeAccount']) {
    const platform=PLATFORMS.find(item=>item.id===account.platform);
    assert.throws(()=>restored.mutate(action,{id:account.id}),error=>error.code==='PLATFORM_UNAVAILABLE'&&error.message.includes(platform.name)&&error.message.includes(platform.reason));
    assert.equal(commits,0);assert.equal(restored.state,beforeState);assert.deepEqual(restored.state,before);
    assert.deepEqual(fs.readFileSync(store.file),original);assert.deepEqual(fs.readdirSync(dir,{recursive:true}).sort(),files);
    for(const [marker,bytes]of markers)assert.deepEqual(fs.readFileSync(marker),bytes);
  }
  for(const account of restored.state.accounts.slice(1)) {
    restored.mutate('selectAccount',{id:account.id});assert.equal(restored.state.selectedId,account.id);
    restored.mutate('suspendAccount',{id:account.id});assert.equal(restored.state.accounts.find(item=>item.id===account.id).isOff,true);
    restored.mutate('deleteAccount',{id:account.id});assert.ok(!restored.state.accounts.some(item=>item.id===account.id));
    for(const [marker,bytes]of markers)assert.deepEqual(fs.readFileSync(marker),bytes);
  }
  assert.deepEqual(new Store(store.file).state.accounts.map(account=>account.id),[selectedId]);
}));

test('可用平台、自定义网站及演示的显式open/resume仍恢复同一账号并清除isOff',()=>isolated(store=>{
  const anchor=add(store,'demo','切换参照');
  for(const platform of PLATFORMS.filter(item=>item.available!==false)) {
    const id=add(store,platform.id,platform.name,{isOff:true,...(platform.id==='custom'?{url:'https://example.test/chat'}:{})});
    assert.equal(store.state.accounts.find(account=>account.id===id).isOff,true);
    for(const action of ['openAccount','resumeAccount']) {
      store.mutate('selectAccount',{id:anchor});store.mutate(action,{id});
      assert.equal(store.state.selectedId,id);assert.equal(store.state.accounts.find(account=>account.id===id).isOff,false);
      store.mutate('suspendAccount',{id});assert.equal(store.state.accounts.find(account=>account.id===id).isOff,true);
    }
  }
}));

test('Google即使收到保留的自购endpoint/model/key也只调用固定Google端点',async()=>{
  const calls=[];
  const result=await translate({provider:'google',endpoint:'https://api.example.test/v1',model:'secret-model',apiKeyEncrypted:'secret-key'},{text:'fixture',to:'en'},()=>{throw new Error('不得解密');},async(url,options)=>{calls.push({url,options});return Response.json([[['translated']]]);});
  assert.equal(result.text,'translated');assert.equal(new URL(calls[0].url).origin,'https://translate.googleapis.com');
  assert.ok(!JSON.stringify(calls).includes('secret'));assert.equal(calls[0].options.headers.Authorization,undefined);
});
