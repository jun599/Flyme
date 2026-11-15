'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {runWhatsAppTool}=require('../src/whatsapp-tools.cjs');
const plain=value=>JSON.parse(JSON.stringify(value));
function harness({models=[],open,mark}={}) {
  let owner='100@c.us';const calls=[],loads=[];
  class Storage{getItem(){return JSON.stringify(owner);}}
  const commands=Object.create({markChatUnread(chat,value){calls.push({command:'mark',chat,value,receiver:this});return mark?.(chat,value);}});
  const factory={createWid(id){calls.push({command:'wid',id});return{_serialized:id};}},action={handleOpenChat(...args){calls.push({command:'open',args,receiver:this});return open?.(...args);}},state={unproxy(value){calls.push({command:'unproxy',value});return value.$ProxyState$state??value;}};
  const modules={WAWebChatCollection:{ChatCollection:{_models:models}},WAWebCmd:{Cmd:commands},WAWebStateUtils:state,WAWebWidFactory:factory,WAWebPhoneNumberContactAction:action};
  const sandbox={Storage,localStorage:new Storage(),location:{origin:'https://web.whatsapp.com'},window:{require:name=>{loads.push(name);if(!Object.hasOwn(modules,name))throw Error('unknown');return modules[name];}}};
  vm.createContext(sandbox);vm.runInContext('this.run='+runWhatsAppTool.toString(),sandbox);
  const run=input=>sandbox.run({ownerId:owner,...input});return{run,calls,loads,models,commands,action,modules,sandbox,setOwner:value=>owner=value};
}
const chat=(id,count=0)=>({id:{user:id.split('@')[0],server:id.split('@')[1],_serialized:id},unreadCount:count});

test('全部已读跳过已确认占位，不让占位阻断真实未读计划',async()=>{
  const h=harness({models:[chat('1@c.us',2),chat('2@g.us',-1),chat('3@c.us',0)]});
  const placeholder={unreadCount:vm.runInContext('({sentinel:"public-placeholder"})',h.sandbox)};
  h.models.splice(1,0,placeholder);
  assert.deepEqual(plain(await h.run({command:'mark-read-plan'})),{ok:true,targets:['1@c.us','2@g.us']});
  assert.equal(h.calls.length,0);
  h.models.splice(0,h.models.length,placeholder);
  assert.deepEqual(plain(await h.run({command:'mark-read-plan'})),{ok:true,targets:[]});
  assert.equal(h.calls.length,0);
});

test('已读执行前目标变成占位时跳过，与角标读取使用相同字段优先级',async()=>{
  const target=chat('1@c.us',2),h=harness({models:[target]});
  assert.deepEqual(plain(await h.run({command:'mark-read-plan'})),{ok:true,targets:['1@c.us']});
  target.__x_unreadCount=vm.runInContext('({sentinel:"public-placeholder"})',h.sandbox);
  assert.deepEqual(plain(await h.run({command:'mark-read-one',targetId:'1@c.us'})),{ok:true,processed:0,skipped:true});
  assert.deepEqual(plain(await h.run({command:'mark-read-plan'})),{ok:true,targets:[]});
  assert.equal(h.calls.length,0);
  target.__x_unreadCount=3;target.unreadCount=0;
  assert.deepEqual(plain(await h.run({command:'mark-read-plan'})),{ok:true,targets:['1@c.us']});
});

test('占位只接受已有契约，未知计数不强制转换也不触发原生动作',async t=>{
  for(const expression of ['"1"','NaN','Infinity','0.5','10000001','({sentinel:1})','({sentinel:"x",extra:true})','Object.create({sentinel:"x"})','Object.assign(Object.create(null),{sentinel:"x"})','({get sentinel(){probeReads++;return "x";}})','({[Symbol.toPrimitive](){probeReads++;return 0;}})'])await t.test(expression,async()=>{
    const h=harness({models:[chat('1@c.us',2),chat('2@c.us',0)]});h.sandbox.probeReads=0;h.models[1].unreadCount=vm.runInContext(expression,h.sandbox);
    assert.deepEqual(plain(await h.run({command:'mark-read-plan'})),{ok:false,code:'native-action-failed',processed:0,uncertain:false});
    assert.deepEqual(plain(await h.run({command:'mark-read-one',targetId:'2@c.us'})),{ok:false,code:'native-action-failed',processed:0,uncertain:false});
    assert.equal(h.calls.length,0);
    assert.equal(h.sandbox.probeReads,0);
  });
});

test('混合占位计划中账号改变仍丢弃目标，不执行任何已读动作',async()=>{
  const h=harness({models:[chat('1@c.us',2)]}),value=vm.runInContext('({sentinel:"public-placeholder"})',h.sandbox);
  h.models.push({get unreadCount(){h.setOwner('101@c.us');return value;}});
  assert.deepEqual(plain(await h.run({command:'mark-read-plan'})),{ok:false,code:'scope-changed',processed:0});
  assert.equal(h.calls.length,0);
});
test('快速对话使用真实Wid构造及固定三参数，只发起打开请求，不传消息文本',async()=>{
  const h=harness(),result=await h.run({command:'quick-chat',phone:'12345'});assert.deepEqual(plain(result),{ok:true,requested:true,processed:1});
  assert.deepEqual(h.loads,['WAWebPhoneNumberContactAction','WAWebWidFactory']);assert.equal(h.calls.length,2);assert.deepEqual(h.calls[0],{command:'wid',id:'12345@c.us'});assert.deepEqual(h.calls[1].args,[null,{_serialized:'12345@c.us'},true]);assert.equal(h.calls[1].receiver,h.action);
});
test('不明用户名、错误owner/来源、任意命令字段和原生失败不得触发未授权动作',async()=>{
  const h=harness();for(const phone of ['@username','123@c.us','1 234','+123',''])assert.equal((await h.run({command:'quick-chat',phone})).ok,false);assert.equal(h.calls.length,0);
  assert.equal((await h.run({command:'quick-chat',phone:'123',ownerId:'101@c.us'})).code,'scope-changed');h.sandbox.location.origin='https://example.test';assert.equal((await h.run({command:'quick-chat',phone:'123'})).ok,false);assert.equal(h.calls.length,0);
  h.sandbox.location.origin='https://web.whatsapp.com';assert.equal((await h.run({command:'execute',code:'anything'})).ok,false);assert.equal(h.loads.length,0);
  const failed=harness({open(){throw Error('private detail');}}),result=await failed.run({command:'quick-chat',phone:'123'});assert.equal(result.ok,false);assert.equal(JSON.stringify(result).includes('private detail'),false);
});
test('全部已读计划仅冻结当前已加载非零未读ID，不发送命令且不取消息正文',async()=>{
  const h=harness({models:[chat('1@c.us',0),chat('2@c.us',3),chat('3@g.us',-1)]});const result=await h.run({command:'mark-read-plan'});assert.deepEqual(plain(result),{ok:true,targets:['2@c.us','3@g.us']});assert.deepEqual(h.loads,['WAWebChatCollection']);assert.equal(h.calls.length,0);
  h.models.push(chat('4@c.us',1));assert.deepEqual(plain(result.targets),['2@c.us','3@g.us']);
});
test('逐项已读精确调用Cmd原型方法(unproxy(chat),false)，不扩大到新增目标',async()=>{
  const raw=chat('2@c.us',3),proxy={...raw,$ProxyState$state:raw},h=harness({models:[chat('1@c.us'),proxy]});const result=await h.run({command:'mark-read-one',targetId:'2@c.us'});assert.deepEqual(plain(result),{ok:true,processed:1,skipped:false});assert.equal(h.calls.length,2);assert.equal(h.calls[0].command,'unproxy');assert.equal(h.calls[1].chat,raw);assert.equal(h.calls[1].value,false);assert.equal(h.calls[1].receiver,h.commands);
  h.models[1].unreadCount=0;assert.deepEqual(plain(await h.run({command:'mark-read-one',targetId:'2@c.us'})),{ok:true,processed:0,skipped:true});assert.equal(h.calls.length,2);
  assert.deepEqual(plain(await h.run({command:'mark-read-one',targetId:'missing@c.us'})),{ok:true,processed:0,skipped:true});assert.equal(h.calls.length,2);
});
test('owner在unproxy后改变则命令不发；坏计数/重复ID/移除模块都明确失败',async()=>{
  const h=harness({models:[chat('2@c.us',1)]});h.modules.WAWebStateUtils.unproxy=value=>{h.setOwner('101@c.us');return value;};assert.equal((await h.run({command:'mark-read-one',targetId:'2@c.us'})).code,'scope-changed');assert.equal(h.calls.length,0);
  const duplicate=harness({models:[chat('2@c.us',1),chat('2@c.us',2)]});assert.equal((await duplicate.run({command:'mark-read-plan'})).ok,false);assert.equal((await duplicate.run({command:'mark-read-one',targetId:'2@c.us'})).ok,false);assert.equal(duplicate.calls.length,0);
  const malformed=harness({models:[chat('2@c.us','1')]});assert.equal((await malformed.run({command:'mark-read-plan'})).ok,false);assert.equal(malformed.calls.length,0);
  const absent=harness({models:[chat('2@c.us',1)]});delete absent.modules.WAWebStateUtils;assert.equal((await absent.run({command:'mark-read-one',targetId:'2@c.us'})).ok,false);assert.equal(absent.calls.length,0);
});
