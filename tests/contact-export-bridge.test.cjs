'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs');
const path=require('node:path');
const {ContactExportBridge}=require('../src/contact-export-bridge.cjs');

function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
function harness({saveExport,verifyOwner,runTool,openBroadcast,registered=true}={}) {
  const ipcMain=new EventEmitter(),handlers=new Map(),saves=[],toolCalls=[],opens=[];ipcMain.handle=(name,callback)=>handlers.set(name,callback);
  const contents=new EventEmitter();contents.mainFrame={url:'https://web.whatsapp.com/'};let destroyed=false;contents.isDestroyed=()=>destroyed;
  const record={id:'window-a',view:{webContents:contents}},views=new Map([[record.id,record]]),event={sender:contents,senderFrame:contents.mainFrame};
  let platform='whatsapp',isOff=false,readOnly=false,selectedId=record.id,actualOwner='10001@c.us';
  const bridge=new ContactExportBridge({ipcMain,views,getAccount:()=>({platform,isOff}),isReadOnly:()=>readOnly,getSelectedId:()=>selectedId,verifyOwner:verifyOwner||(()=>actualOwner),runTool:runTool?async input=>{toolCalls.push(input);return runTool(input);}:undefined,openBroadcast:openBroadcast?async input=>{opens.push(input);return openBroadcast(input);}:undefined,saveExport:async input=>{saves.push(input);return saveExport?saveExport(input):{saved:true};}});
  if(registered)bridge.register(record);
  const base={pageToken:'export-page-token',revision:1,ownerId:'10001@c.us'};
  const emit=(name,payload,sender=event)=>ipcMain.emit('free:contact-export:'+name,sender,payload);
  const context=change=>emit('context',{...base,...change});
  const ready=()=>{emit('ready',{pageToken:base.pageToken});context();};ready();
  const invoke=(payload,sender=event)=>handlers.get('free:contact-export:invoke')(sender,{...base,...payload});
  const candidates=[{id:'20001@c.us',kind:'contact'},{id:'30001@g.us',kind:'group'}];
  const begin=(input=candidates,extra={})=>invoke({action:'begin',candidates:input,...extra});
  const save=(intentId,extra={})=>invoke({action:'save',intentId,selectedIds:['20001@c.us'],rows:[{sourceId:'20001@c.us',formattedName:'测试名字',formattedPhone:'+12345'}],...extra});
  return{bridge,record,contents,event,views,base,candidates,saves,toolCalls,opens,emit,context,ready,invoke,begin,save,setPlatform:value=>platform=value,setIsOff:value=>isOff=value,setReadOnly:value=>readOnly=value,select:value=>selectedId=value,setOwner:value=>actualOwner=value,destroy:()=>{destroyed=true;contents.emit('destroyed');}};
}
function folder(t) {
  const root=path.resolve(__dirname,'../output');fs.mkdirSync(root,{recursive:true});const target=fs.mkdtempSync(path.join(root,'contact-export-bridge-unit-'));
  t.after(()=>{if(path.dirname(target)!==root)throw new Error('导出单测清理路径无效');fs.rmSync(target,{recursive:true,force:true});});return target;
}

test('仅已注册的普通WhatsApp当前账号主frame可建立导出能力',async()=>{
  const h=harness();
  for(const mutate of [()=>h.setReadOnly(true),()=>h.setPlatform('whatsapp-pure'),()=>h.select('another-window')]) {
    mutate();await assert.rejects(h.begin());h.setReadOnly(false);h.setPlatform('whatsapp');h.select(h.record.id);
  }
  await assert.rejects(h.begin(undefined,{pageToken:'old-token'}));
  await assert.rejects(h.begin(undefined,{revision:0}));
  await assert.rejects(h.begin(undefined,{ownerId:'10002@c.us'}));
  await assert.rejects(h.invoke({action:'begin',candidates:h.candidates},{...h.event,senderFrame:{url:'https://web.whatsapp.com/'}}));
  for(const url of ['https://web.whatsapp.com.evil.test/','http://web.whatsapp.com/','https://web.whatsapp.com:8443/']){h.contents.mainFrame.url=url;await assert.rejects(h.begin());}
  h.contents.mainFrame.url='https://web.whatsapp.com/';h.views.clear();await assert.rejects(h.begin());
  await assert.rejects(harness({registered:false}).begin());assert.equal(h.saves.length,0);
});

test('新revision中未知owner关闭能力；旧context不可恢复旧owner，ready坏token撤销旧能力',async()=>{
  const h=harness(),first=await h.begin();
  h.context({revision:2,ownerId:''});await assert.rejects(h.save(first.intentId,{revision:2}));
  h.context();await assert.rejects(h.begin());
  h.context({revision:3});const next=await h.begin(undefined,{revision:3});assert.ok(next.intentId);
  h.emit('ready',{pageToken:'bad'});await assert.rejects(h.begin(undefined,{revision:3}));assert.equal(h.saves.length,0);
});

test('两个可信账号可在后台ready/context；切回使用最新owner，后台仍不能操作',async()=>{
  const h=harness(),contents=new EventEmitter();contents.mainFrame={url:'https://web.whatsapp.com/'};contents.isDestroyed=()=>false;
  const record={id:'window-b',view:{webContents:contents}},event={sender:contents,senderFrame:contents.mainFrame};h.views.set(record.id,record);h.bridge.register(record);
  const base={pageToken:'background-page-token',revision:1,ownerId:'10002@c.us'};
  h.emit('ready',{pageToken:base.pageToken},event);h.emit('context',base,event);
  await assert.rejects(h.invoke({...base,action:'begin',candidates:h.candidates},event));
  h.select(record.id);h.setOwner(base.ownerId);const second=await h.invoke({...base,action:'begin',candidates:h.candidates},event);assert.ok(second.intentId);
  h.context({revision:2,ownerId:'10003@c.us'});
  h.select(h.record.id);h.setOwner('10003@c.us');const first=await h.begin(undefined,{revision:2,ownerId:'10003@c.us'});
  assert.deepEqual(await h.save(first.intentId,{revision:2,ownerId:'10003@c.us'}),{saved:true,rowCount:1});
  h.emit('context',{...base,revision:2,ownerId:'10004@c.us'},event);
  h.select(record.id);h.setOwner('10004@c.us');const latest=await h.invoke({...base,revision:2,ownerId:'10004@c.us',action:'begin',candidates:h.candidates},event);
  assert.ok(latest.intentId);await assert.rejects(h.invoke({...base,action:'cancel',intentId:second.intentId},event));
});

test('一个活动intent绑定候选完整顺序，支持非联系人server但不接受额外路径或代码',async()=>{
  const h=harness(),first=await h.begin([{id:'status@broadcast',kind:'contact'},{id:'123@newsletter',kind:'contact'}]);
  const next=await h.begin();assert.notEqual(first.intentId,next.intentId);await assert.rejects(h.save(first.intentId));
  await assert.rejects(h.begin(undefined,{path:'C:\\forbidden.csv'}));
  await assert.rejects(h.invoke({action:'execute',code:'anything'}));
  const invalidCandidates=[[{id:'bad\n@c.us',kind:'contact'}],[{id:'same@broadcast',kind:'contact'},{id:'same@broadcast',kind:'group'}],[{id:'same@broadcast',kind:'contact'},{id:'same@broadcast',kind:'contact'}],[{id:'3@g.us',kind:'group'},{id:'2@c.us',kind:'contact'}]];
  for(const candidates of invalidCandidates)await assert.rejects(h.begin(candidates));assert.equal(h.saves.length,0);
});

test('save只接受候选内非空选择、原选择顺序及相同顺序来源行',async()=>{
  const h=harness(),{intentId}=await h.begin();
  const bad=[{selectedIds:[]},{selectedIds:['999@c.us']},{selectedIds:['30001@g.us','20001@c.us']},{rows:[{sourceId:'30001@g.us',formattedName:'越界',user:'30001'}]},{selectedIds:['20001@c.us','30001@g.us'],rows:[{sourceId:'30001@g.us',formattedName:'后组',user:'3'},{sourceId:'20001@c.us',formattedName:'前人',user:'2'}]},{rows:[{sourceId:'20001@c.us',formattedName:'名字',user:'2',filePath:'C:\\forbidden.csv'}]}];
  for(const extra of bad)await assert.rejects(h.save(intentId,extra));assert.equal(h.saves.length,0);
  assert.deepEqual(await h.save(intentId),{saved:true,rowCount:1});
});

test('异步owner复核不匹配或无法识别时不进入保存框，也不复用旧intent',async()=>{
  for(const owner of ['10002@c.us','','wrong']) {
    const h=harness(),{intentId}=await h.begin();h.setOwner(owner);await assert.rejects(h.save(intentId));assert.equal(h.saves.length,0);
    h.setOwner('10001@c.us');await assert.rejects(h.save(intentId));
  }
});

test('owner读取await期间页面或选择变化会阻止保存',async()=>{
  const read=deferred(),h=harness({verifyOwner:()=>read.promise}),{intentId}=await h.begin(),saving=h.save(intentId);
  h.select('another-window');read.resolve('10001@c.us');await assert.rejects(saving);assert.equal(h.saves.length,0);
});

test('原生保存取消和失败可重试，成功才失效nonce，返回不暴露路径',async()=>{
  let attempt=0;const h=harness({saveExport:async()=>{attempt++;if(attempt===1)return{cancelled:true};if(attempt===2)throw new Error('fixture disk unavailable');return{saved:true,path:'private-path'};}}),{intentId}=await h.begin();
  assert.deepEqual(await h.save(intentId),{cancelled:true});await assert.rejects(h.save(intentId),/fixture disk unavailable/);
  assert.deepEqual(await h.save(intentId),{saved:true,rowCount:1});await assert.rejects(h.save(intentId));assert.equal(h.saves.length,3);
});

test('并发保存被拒绝；显式取消使迟到保存失效且不写盘',async()=>{
  const dialog=deferred();let writes=0;const h=harness({saveExport:async({validate})=>{await dialog.promise;await validate();writes++;return{saved:true};}}),{intentId}=await h.begin();
  const saving=h.save(intentId);await Promise.resolve();await Promise.resolve();await assert.rejects(h.save(intentId),/正在保存/);
  assert.deepEqual(await h.invoke({action:'cancel',intentId}),{cancelled:true});dialog.resolve();await assert.rejects(saving);assert.equal(writes,0);
  const next=await h.begin();assert.notEqual(next.intentId,intentId);
});

test('保存框关闭后重新验证selected、frame、导航、revision和真实owner，迟到结果不写盘',async()=>{
  for(const mutate of [h=>h.select('another-window'),h=>h.contents.mainFrame={url:'https://web.whatsapp.com/'},h=>h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false}),h=>h.context({revision:2}),h=>h.setOwner('10002@c.us'),h=>h.setReadOnly(true),h=>h.destroy()]) {
    let writes=0,h;h=harness({saveExport:async({validate})=>{mutate(h);await validate();writes++;return{saved:true};}});
    const {intentId}=await h.begin();await assert.rejects(h.save(intentId));assert.equal(writes,0);
  }
});

test('已确认提交后scope变化仍返回真实保存成功，未确认保存结果不能伪报成功',async t=>{
  const output=folder(t);let reads=0,h;h=harness({verifyOwner:async()=>{reads++;return reads<=2?'10001@c.us':'10002@c.us';},saveExport:async({bytes,suggestedName,validate,isCurrent})=>{
    await validate();assert.equal(isCurrent(),true);fs.writeFileSync(path.join(output,suggestedName),bytes);
    h.select('another-window');h.setOwner('10002@c.us');return{saved:true};
  }});
  const {intentId}=await h.begin();assert.deepEqual(await h.save(intentId),{saved:true,rowCount:1});assert.equal(reads,2);assert.equal(fs.existsSync(path.join(output,'10001.csv')),true);
  const unknown=harness({saveExport:async()=>({})}),other=await unknown.begin();await assert.rejects(unknown.save(other.intentId),/尚未成功保存/);
});

test('最终提交检查isCurrent是同步boolean，异步owner验证后再变更scope立即返回false',async()=>{
  let checks=0,h;h=harness({saveExport:async({validate,isCurrent})=>{
    await validate();assert.equal(isCurrent(),true);assert.equal(typeof isCurrent(),'boolean');
    h.context({revision:2});assert.equal(isCurrent(),false);checks++;throw new Error('fixture stale commit refused');
  }});
  const {intentId}=await h.begin();await assert.rejects(h.save(intentId),/stale commit refused/);assert.equal(checks,1);
});

test('同文档导航保留intent，重导航和destroy失效，不依赖联系人备注桥',async()=>{
  const h=harness(),{intentId}=await h.begin();h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:true});assert.deepEqual(await h.save(intentId),{saved:true,rowCount:1});
  const next=await h.begin();h.contents.emit('did-start-navigation',{},'https://web.whatsapp.com/',false,true);await assert.rejects(h.save(next.intentId));
  h.ready();const last=await h.begin();h.destroy();await assert.rejects(h.save(last.intentId));
});

test('取消主导航后旧scope仍失效；fresh ready/context仅恢复新intent，不能复活旧保存',async()=>{
  const h=harness({openBroadcast:async()=>({requested:true})}),old=await h.begin();
  h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});h.contents.emit('did-fail-load',{},-3,'ERR_ABORTED','https://web.whatsapp.com/public-aborted',true);h.contents.emit('did-stop-loading');
  await assert.rejects(h.save(old.intentId));await assert.rejects(h.invoke({action:'open-broadcast'}));assert.equal(h.saves.length,0);assert.equal(h.opens.length,0);
  h.emit('ready',{pageToken:h.base.pageToken});h.context({revision:2});
  await assert.rejects(h.save(old.intentId,{revision:2}));await assert.rejects(h.invoke({action:'cancel',intentId:old.intentId,revision:2}));await assert.rejects(h.invoke({action:'open-broadcast'}));
  assert.deepEqual(await h.invoke({action:'open-broadcast',revision:2}),{ok:true,requested:true});const fresh=await h.begin(undefined,{revision:2});assert.notEqual(fresh.intentId,old.intentId);assert.deepEqual(await h.save(fresh.intentId,{revision:2}),{saved:true,rowCount:1});assert.equal(h.saves.length,1);
});

test('新同文档握手撤销仍在owner await中的旧工具任务，不让旧任务借新scope继续',async()=>{
  const hold=deferred();let blocked=true;const h=harness({verifyOwner:()=>blocked?hold.promise:'10001@c.us',openBroadcast:async()=>({requested:true})});
  const old=h.invoke({action:'open-broadcast'});await Promise.resolve();h.emit('ready',{pageToken:h.base.pageToken});h.context({revision:2});blocked=false;hold.resolve(h.base.ownerId);
  assert.equal((await old).ok,false);assert.equal(h.opens.length,0);assert.equal(h.bridge.toolTask,null);
  assert.deepEqual(await h.invoke({action:'open-broadcast',revision:2}),{ok:true,requested:true});assert.equal(h.opens.length,1);
});

test('fresh握手不能从错frame恢复能力，真实owner复核和当前选中限制始终保留',async()=>{
  const h=harness({openBroadcast:async()=>({requested:true})}),wrong={sender:h.contents,senderFrame:{url:'https://web.whatsapp.com/'}};
  h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});h.emit('ready',{pageToken:h.base.pageToken},wrong);h.emit('context',{...h.base,revision:2},wrong);await assert.rejects(h.invoke({action:'open-broadcast',revision:2},wrong));await assert.rejects(h.invoke({action:'open-broadcast',revision:2}));
  h.emit('ready',{pageToken:h.base.pageToken});h.context({revision:3});h.select('other-public-window');await assert.rejects(h.invoke({action:'open-broadcast',revision:3}));h.select(h.record.id);h.setOwner('10002@c.us');assert.equal((await h.invoke({action:'open-broadcast',revision:3})).ok,false);assert.equal(h.opens.length,0);
});

test('传给本机保存器的是BOM CSV和owner文件名，重复行去重，隔离目录完成真实写入',async t=>{
  const output=folder(t),h=harness({saveExport:async({bytes,suggestedName,validate})=>{
    assert.equal(suggestedName,'10001.csv');assert.ok(Buffer.isBuffer(bytes));await validate();fs.writeFileSync(path.join(output,suggestedName),bytes);return{saved:true};
  }}),{intentId}=await h.begin();
  const row={sourceId:'30001@g.us',formattedName:'成员,名字',formattedPhone:'+12345',isGroup:true,cName:'群"名字'};
  assert.deepEqual(await h.save(intentId,{selectedIds:['30001@g.us'],rows:[row,{...row}]}),{saved:true,rowCount:1});
  const text=fs.readFileSync(path.join(output,'10001.csv'),'utf8');assert.equal(text.charCodeAt(0),0xfeff);assert.match(text,/昵称,手机号,所在群组\r\n/);assert.match(text,/"成员,名字","12345","群""名字"/);
});

test('快速对话只接受有限数字号码，继承普通当前frame/owner校验，不影响导出intent',async()=>{
  const h=harness({runTool:async input=>{assert.equal(input.command,'quick-chat');assert.equal(input.phone,'12345');assert.equal(input.ownerId,'10001@c.us');await input.validate();assert.equal(input.isCurrent(),true);return{ok:true,requested:true,processed:1,path:'must-not-return'};}}),{intentId}=await h.begin();
  for(const phone of ['@user','1 234','+12345','123\n45',{},'1'.repeat(65)])await assert.rejects(h.invoke({action:'quick-chat',phone}));
  await assert.rejects(h.invoke({action:'quick-chat',phone:'12345',command:'arbitrary',code:'anything'}));assert.equal(h.toolCalls.length,0);
  assert.deepEqual(await h.invoke({action:'quick-chat',phone:'12345'}),{ok:true,requested:true,processed:1});assert.equal(h.toolCalls.length,1);assert.deepEqual(await h.save(intentId),{saved:true,rowCount:1});
  h.setReadOnly(true);await assert.rejects(h.invoke({action:'quick-chat',phone:'12345'}));h.setReadOnly(false);h.select('other');await assert.rejects(h.invoke({action:'mark-all-read'}));
});

test('群发工具只请求打开宿主编辑器，不接收号码/任务/代码，也不调用原生发送或导出',async()=>{
  const h=harness({openBroadcast:async input=>{assert.equal(input.record,h.record);assert.equal(input.ownerId,h.base.ownerId);await input.validate();assert.equal(input.isCurrent(),true);return{requested:true,private:'not-returned'};}});
  for(const extra of [{phone:'12345'},{targets:['12345']},{task:{enabled:true}},{action:'send'},{code:'anything'}])await assert.rejects(h.invoke({action:'open-broadcast',...extra}));
  assert.equal(h.opens.length,0);assert.deepEqual(await h.invoke({action:'open-broadcast'}),{ok:true,requested:true});
  assert.equal(h.opens.length,1);assert.equal(h.toolCalls.length,0);assert.equal(h.saves.length,0);
  await assert.rejects(harness().invoke({action:'open-broadcast'}),/尚未接入/);
});

test('群发入口继承当前普通WA主frame/token/revision/owner及已开启账号边界',async()=>{
  const h=harness({openBroadcast:async()=>({requested:true})});
  for(const mutate of [()=>h.setReadOnly(true),()=>h.setPlatform('whatsapp-pure'),()=>h.select('another-window'),()=>h.setIsOff(true)]){
    mutate();await assert.rejects(h.invoke({action:'open-broadcast'}));h.setReadOnly(false);h.setPlatform('whatsapp');h.select(h.record.id);h.setIsOff(false);
  }
  for(const extra of [{pageToken:'old-page-token'},{revision:0},{ownerId:'20002@c.us'}])await assert.rejects(h.invoke({action:'open-broadcast',...extra}));
  await assert.rejects(h.invoke({action:'open-broadcast'},{...h.event,senderFrame:{url:'https://web.whatsapp.com/'}}));
  for(const url of ['https://web.whatsapp.com.evil.test/','http://web.whatsapp.com/','https://web.whatsapp.com:8443/']){h.contents.mainFrame.url=url;await assert.rejects(h.invoke({action:'open-broadcast'}));}
  assert.equal(h.opens.length,0);
});

test('群发开窗前异步owner复核防止后台、关闭、导航和换号；失败不伪装开窗请求已投递',async()=>{
  for(const mutate of [h=>h.select('another-window'),h=>h.setIsOff(true),h=>h.context({revision:2}),h=>h.emit('ready',{pageToken:'new-page-token'}),h=>h.destroy()]){
    const pending=deferred(),h=harness({verifyOwner:()=>pending.promise,openBroadcast:async()=>({requested:true})});
    const opening=h.invoke({action:'open-broadcast'});await Promise.resolve();mutate(h);pending.resolve(h.base.ownerId);
    assert.equal((await opening).ok,false);assert.equal(h.opens.length,0);
  }
  const changed=harness({openBroadcast:async()=>({requested:true})});changed.setOwner('20002@c.us');assert.equal((await changed.invoke({action:'open-broadcast'})).ok,false);assert.equal(changed.opens.length,0);
  const failed=harness({openBroadcast:async()=>({requested:false})});assert.deepEqual(await failed.invoke({action:'open-broadcast'}),{ok:false,code:'open-failed'});assert.equal(failed.opens.length,1);
});

test('群发开窗回调中的目标变化被校验捕获，且同一工具操作不并发',async()=>{
  const hold=deferred(),h=harness({openBroadcast:async input=>{await hold.promise;await input.validate();return{requested:true};}});
  const opening=h.invoke({action:'open-broadcast'});await Promise.resolve();await Promise.resolve();await assert.rejects(h.invoke({action:'open-broadcast'}),/正在执行/);
  h.select('another-window');hold.resolve();assert.equal((await opening).ok,false);assert.equal(h.opens.length,1);assert.equal(h.toolCalls.length,0);
});

test('全部已读使用固定snapshot逐个重验，每项只处理一次且不把target IDs返回网页',async()=>{
  const targets=['1@c.us','2@g.us','status@broadcast'];const h=harness({runTool:async input=>{await input.validate();assert.equal(input.isCurrent(),true);if(input.command==='mark-read-plan')return{ok:true,targets};assert.equal(input.command,'mark-read-one');return{ok:true,processed:input.targetId==='2@g.us'?0:1};}});
  const result=await h.invoke({action:'mark-all-read'});assert.deepEqual(result,{ok:true,processed:2,skipped:1,total:3});assert.deepEqual(h.toolCalls.map(x=>x.command),['mark-read-plan','mark-read-one','mark-read-one','mark-read-one']);assert.deepEqual(h.toolCalls.slice(1).map(x=>x.targetId),targets);assert.equal(JSON.stringify(result).includes('@'),false);
});

test('全部已读处理中选中账号/owner变化立即停在已提交数量，不自动重试',async()=>{
  for(const mutation of [h=>h.select('other'),h=>h.setOwner('10002@c.us'),h=>h.context({revision:2}),h=>h.destroy()]){
    let h;h=harness({runTool:async input=>{if(input.command==='mark-read-plan')return{ok:true,targets:['1@c.us','2@c.us']};mutation(h);return{ok:true,processed:1};}});
    const result=await h.invoke({action:'mark-all-read'});assert.equal(result.ok,false);assert.equal(result.processed,1);assert.equal(result.total,2);assert.equal(h.toolCalls.length,2);
  }
});

test('工具锁独立于导出，拒绝并发；坏计划和原生失败不假成功、不重试',async()=>{
  const pending=deferred(),h=harness({runTool:async()=>pending.promise});const tool=h.invoke({action:'mark-all-read'});await Promise.resolve();await Promise.resolve();await assert.rejects(h.invoke({action:'quick-chat',phone:'12345'}),/正在执行/);const exported=await h.begin();assert.ok(exported.intentId);pending.resolve({ok:true,targets:[]});assert.deepEqual(await tool,{ok:true,processed:0,skipped:0,total:0});
  for(const plan of [{ok:false},{ok:true,targets:['1@c.us','1@c.us']},{ok:true,targets:['bad']},{ok:true,targets:Array(10001).fill('1@c.us')}]){const invalid=harness({runTool:async()=>plan});const result=await invalid.invoke({action:'mark-all-read'});assert.equal(result.ok,false);assert.equal(result.processed,0);assert.equal(invalid.toolCalls.length,1);}
  const failed=harness({runTool:async input=>input.command==='mark-read-plan'?{ok:true,targets:['1@c.us','2@c.us']}:{ok:false,processed:0}});const result=await failed.invoke({action:'mark-all-read'});assert.equal(result.ok,false);assert.equal(result.processed,0);assert.equal(failed.toolCalls.length,2);
});
