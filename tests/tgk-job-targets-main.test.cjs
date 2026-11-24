'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {normalizeMessageTargets}=require('../src/message-platform.cjs');
const {distributeTargets}=require('../src/message-jobs.cjs');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
const resolver=source.slice(source.indexOf('async function resolveJobTargets('),source.indexOf('function diagnosticErrorCode('));
const actions=source.slice(source.indexOf('  saveMessageJob:async '),source.indexOf('  messageJobAction:async '));
const clone=value=>JSON.parse(JSON.stringify(value));
function harness({platform='telegram-k'}={}){
  const accounts=[{id:'a',platform,isOff:false},{id:'b',platform,isOff:false}],views=new Map(accounts.map(account=>[account.id,{navigationRevision:1,view:{webContents:{isDestroyed:()=>false}}}]));
  const bindings=new Map(accounts.map((account,index)=>[account.id,{ready:true,ownerId:String(123+index),sessionId:account.id+':0:3'}]));
  const writes=[],requests=[],jobs=[],phones=new Map([['15550101','menu_456'],['15550102','menu_789']]);let intercept;
  const scope={quitting:false,views,normalizeMessageTargets,distributeTargets,require,prepareTaskMediaInput:input=>input,taskMediaBridge:null,
    accountById:id=>{const account=accounts.find(value=>value.id===id);if(!account)throw Error('Unknown public account');return account;},orderedBackgroundAccounts:id=>accounts.filter(account=>account.platform===id),
    messageJobs:{snapshot:()=>({jobs:clone(jobs)}),create:value=>{writes.push({action:'create',value:clone(value)});return value;},update:(id,value)=>{writes.push({action:'update',id,value:clone(value)});return value;},createMany:value=>{writes.push({action:'createMany',value:clone(value)});return value;}},
    messagePlatform:async(id,action,input={})=>{
      requests.push({id,action,input:clone(input)});const binding=clone(bindings.get(id));let value;
      if(action==='binding')value=binding;
      else if(action==='resolve-targets'){
        const targets=[],references={};
        for(const raw of input.targets){
          if(platform==='whatsapp'){
            const phone=raw.match(/^(\d+)@c\.us$/)?.[1],uid=phone?phone+'@lid':raw;
            if(!targets.includes(uid))targets.push(uid);if(phone)references[uid]=phone;else if(input.references?.[uid])references[uid]=input.references[uid];continue;
          }
          const uid=raw.startsWith('menu_')?raw:phones.get(raw.replace(/\D/g,''));if(!uid){value={ready:false,resolved:false,submitted:false,code:'invalid-target'};break;}if(!targets.includes(uid))targets.push(uid);if(raw.startsWith('menu_')){if(input.references?.[uid])references[uid]=input.references[uid];}else references[uid]=raw.replace(/\D/g,'');
        }
        value??={...binding,resolved:true,targets,references};
      }else throw Error('Save must never submit a message');
      return intercept?await intercept({id,action,input,value}):value;
    }};
  vm.runInNewContext(resolver+'\nthis.actions={'+actions+'};this.resolve=resolveJobTargets;',scope);
  return {scope,accounts,views,bindings,writes,requests,jobs,setIntercept:fn=>intercept=fn};
}
const form=()=>({accountId:'a',kind:'broadcast',targets:['menu_456','+1 (555) 0101','15550102'],messageList:['Public pending text'],mediaList:[],stepMin:0,stepMax:0});
const oldJob=()=>({id:'public-job',accountId:'a',platform:'telegram-k',ownerId:'123',kind:'broadcast',members:[{uid:'menu_456',status:'waiting'}],targetReferences:{menu_456:'15550101'},messageList:['Public text'],mediaList:[],stepMin:0,stepMax:0,sendType:'immediately',dailySend:'once',execTime:1,outTime:10000});

test('TG保存先按原生身份去重并保留用户号码来源，只写一次暂停意图，不调用sender',async()=>{
  const h=harness();await h.scope.actions.saveMessageJob(form());assert.equal(h.writes.length,1);
  assert.deepEqual(h.writes[0].value.targets,['menu_456','menu_789']);assert.deepEqual(h.writes[0].value.targetReferences,{menu_456:'15550101',menu_789:'15550102'});assert.equal(h.writes[0].value.ownerId,'123');
  assert.deepEqual(h.requests.map(value=>value.action),['binding','resolve-targets','binding']);
});

test('TG任一解析失败或部分/重复回执均整体拒绝，不写半个任务',async t=>{
  for(const failure of ['partial','duplicate','owner','epoch'])await t.test(failure,async()=>{
    const h=harness();h.setIntercept(({action,value})=>action!=='resolve-targets'?value:failure==='partial'?{...value,resolved:false}:failure==='duplicate'?{...value,targets:['menu_456','menu_456']}:failure==='owner'?{...value,ownerId:'999'}:{...value,sessionId:'a:1:3'});
    await assert.rejects(h.scope.actions.saveMessageJob(form()),/未保存|未全部|变化/);assert.deepEqual(h.writes,[]);
  });
});

test('TG解析后的同owner ABA与网页换代在落盘前再次核对',async t=>{
  for(const change of ['session','navigation','closed'])await t.test(change,async()=>{
    const h=harness();h.setIntercept(({action,value})=>{if(action==='resolve-targets'){if(change==='session')h.bindings.get('a').sessionId='a:2:3';else if(change==='navigation')h.views.get('a').navigationRevision++;else h.views.delete('a');}return value;});
    await assert.rejects(h.scope.actions.saveMessageJob(form()),/未保存|变化/);assert.deepEqual(h.writes,[]);
  });
});

test('TG只保存用户输入或旧任务已有的正用户号码引用，不采集额外号码或accessor',async t=>{
  for(const bad of ['new-phone','group','accessor'])await t.test(bad,async()=>{
    const h=harness();let getters=0;h.setIntercept(({action,value})=>{if(action!=='resolve-targets')return value;if(bad==='new-phone')value.references.menu_456='999999';if(bad==='group'){value.targets=['menu_-50'];value.references={'menu_-50':'15550101'};}if(bad==='accessor')Object.defineProperty(value.references,'menu_456',{get(){getters++;throw Error('Must not invoke this getter');},enumerable:true});return value;});
    await assert.rejects(h.scope.actions.saveMessageJob(form()),/来源|输入|未保存/);assert.deepEqual(h.writes,[]);assert.equal(getters,0);
  });
});

test('TG编辑和复制均从原任务保留号码引用并重核身份，未把引用交给UI伪造',async()=>{
  const h=harness();h.jobs.push(oldJob());await h.scope.actions.updateMessageJob({id:'public-job',...form(),targets:['menu_456']});assert.deepEqual(h.writes.at(-1).value.targetReferences,{menu_456:'15550101'});
  await h.scope.actions.copyMessageJob({id:'public-job'});assert.deepEqual(h.writes.at(-1).value.targetReferences,{menu_456:'15550101'});assert.deepEqual(h.requests.filter(value=>value.action==='resolve-targets').map(value=>value.input.references),[{menu_456:'15550101'},{menu_456:'15550101'}]);
  const before=h.requests.length;await assert.rejects(h.scope.actions.saveMessageJob({...form(),targetReferences:{menu_456:'15550101'}}),/任务表单/);assert.equal(h.requests.length,before);
});

test('TG多实例分配前先全局去重，refs按每份目标筛选，全部只写一次createMany',async()=>{
  const h=harness();await h.scope.actions.saveDistributedMessageJobs({...form(),accountIds:['a','b']});assert.equal(h.writes.length,1);assert.equal(h.writes[0].action,'createMany');
  const portions=h.writes[0].value,targets=portions.flatMap(value=>value.targets);assert.equal(targets.length,2);assert.equal(new Set(targets).size,2);
  for(const portion of portions){assert.equal(portion.targets.length,1);assert.deepEqual(Object.keys(portion.targetReferences),portion.targets);}
});

test('TG任一所选实例换会话时不产生部分分配任务',async()=>{
  const h=harness();h.setIntercept(({action,value})=>{if(action==='resolve-targets')h.bindings.get('b').sessionId='b:1:3';return value;});await assert.rejects(h.scope.actions.saveDistributedMessageJobs({...form(),accountIds:['a','b']}),/未保存任何任务|会话/);assert.deepEqual(h.writes,[]);
});

test('批量保存最后一个实例异步检查期间，前一个实例移除、关闭或导航均不写入悬空任务',async t=>{
  for(const change of ['removed','closed','navigation','replaced','suspended','platform'])await t.test(change,async()=>{
    const h=harness();let bChecks=0;
    h.setIntercept(async({id,action,value})=>{
      if(id==='b'&&action==='binding'&&++bChecks===2){
        if(change==='removed')h.accounts.splice(0,1);
        else if(change==='closed')h.views.delete('a');
        else if(change==='navigation')h.views.get('a').navigationRevision++;
        else if(change==='replaced')h.views.set('a',{navigationRevision:1,view:{webContents:{isDestroyed:()=>false}}});
        else if(change==='suspended')h.accounts[0].isOff=true;
        else h.accounts[0].platform='whatsapp';
        await Promise.resolve();
      }
      return value;
    });
    await assert.rejects(h.scope.actions.saveDistributedMessageJobs({...form(),accountIds:['a','b']}),/未保存任何任务|Unknown public account/);
    assert.deepEqual(h.writes,[]);
  });
});

test('WA手输PN与已选LID经原生解析去重，保存来源以供新页面恢复，不提交消息',async()=>{
  const h=harness({platform:'whatsapp'});await h.scope.actions.saveMessageJob({...form(),targets:['menu_456@c.us','+456','456@lid']});assert.deepEqual(h.writes[0].value.targets,['456@lid']);assert.deepEqual(h.writes[0].value.targetReferences,{'456@lid':'456'});assert.deepEqual(h.requests.map(value=>value.action),['binding','resolve-targets','binding']);
});
test('WA原生回执的错owner、会话代次、未知号码及群号码来源均拒绝且不写盘',async t=>{
  for(const bad of ['owner','session','phone','group'])await t.test(bad,async()=>{
    const h=harness({platform:'whatsapp'});h.setIntercept(({action,value})=>{if(action==='resolve-targets'){if(bad==='owner')value.ownerId='other-owner';if(bad==='session')value.sessionId='a:changed';if(bad==='phone')value.references['456@lid']='9999';if(bad==='group'){value.targets=['7-8@g.us'];value.references={'7-8@g.us':'456'};}}return value;});
    await assert.rejects(h.scope.actions.saveMessageJob({...form(),targets:['456']}),/未保存|来源|输入/);assert.deepEqual(h.writes,[]);
  });
});
test('WA复制继承原号码引用且二次绑定确认；同owner离开再恢复不能保存旧解析',async()=>{
  const h=harness({platform:'whatsapp'});h.jobs.push({...oldJob(),platform:'whatsapp',members:[{uid:'456@lid',status:'waiting'}],targetReferences:{'456@lid':'456'}});
  await h.scope.actions.copyMessageJob({id:'public-job'});assert.deepEqual(h.writes[0].value.targetReferences,{'456@lid':'456'});
  const changed=harness({platform:'whatsapp'});changed.setIntercept(({action,value})=>{if(action==='resolve-targets')changed.bindings.get('a').sessionId='a:new-epoch';return value;});
  await assert.rejects(changed.scope.actions.saveMessageJob({...form(),targets:['456']}),/会话已变化/);assert.deepEqual(changed.writes,[]);
});

test('已选群保留稳定ID且来源字段不落盘，源账号A可明确分配给执行账号B',async()=>{
  for(const platform of ['whatsapp','telegram-k','telegram-z']){
    const h=harness({platform}),groups=platform==='whatsapp'?['789@g.us','790@g.us']:['menu_-789','menu_-790'];
    await h.scope.actions.saveMessageJob({...form(),accountId:'b',targets:groups,targetSource:{accountId:'a',ownerId:'123'}});
    assert.equal(h.writes.length,1);const saved=h.writes[0].value;
    assert.equal(saved.accountId,'b');assert.equal(saved.ownerId,'124');assert.deepEqual(saved.targets,groups);assert.equal(Object.hasOwn(saved,'targetSource'),false);
    assert.deepEqual(h.requests.filter(value=>value.action==='resolve-targets').map(value=>({id:value.id,targets:value.input.targets})),[{id:'b',targets:groups}]);
    assert.ok(h.requests.filter(value=>value.id==='a'&&value.action==='binding').length>=2);
  }
});

test('列表来源身份错误或跨平台在保存前拒绝，不把旧群列表归到新登录账号',async t=>{
  for(const failure of ['owner','platform','source-shape'])await t.test(failure,async()=>{
    const h=harness(),targetSource={accountId:'a',ownerId:'123'};
    if(failure==='owner')targetSource.ownerId='old-public-owner';
    if(failure==='platform')h.accounts[0].platform='whatsapp';
    if(failure==='source-shape')targetSource.extra=true;
    await assert.rejects(h.scope.actions.saveMessageJob({...form(),accountId:'b',targets:['menu_-789'],targetSource}),/对象列表来源/);
    assert.deepEqual(h.writes,[]);assert.equal(h.requests.some(value=>value.action==='resolve-targets'),false);
  });
});

test('执行账号解析期间源账号换身份、换会话或换窗口，都拒绝旧列表保存',async t=>{
  for(const change of ['owner','session','navigation','replaced','closed'])await t.test(change,async()=>{
    const h=harness();h.setIntercept(({id,action,value})=>{
      if(id==='b'&&action==='resolve-targets'){
        if(change==='owner')h.bindings.get('a').ownerId='999';
        if(change==='session')h.bindings.get('a').sessionId='a:new-session';
        if(change==='navigation')h.views.get('a').navigationRevision++;
        if(change==='replaced')h.views.set('a',{navigationRevision:1,view:{webContents:{isDestroyed:()=>false}}});
        if(change==='closed')h.views.delete('a');
      }
      return value;
    });
    await assert.rejects(h.scope.actions.saveMessageJob({...form(),accountId:'b',targets:['menu_-789'],targetSource:{accountId:'a',ownerId:'123'}}),/对象列表来源/);
    assert.deepEqual(h.writes,[]);
  });
});

test('来源末次检查期间执行窗口变化仍拒绝保存，不因增加来源校验削弱执行账号边界',async()=>{
  const h=harness();let sourceChecks=0;
  h.setIntercept(({id,action,value})=>{if(id==='a'&&action==='binding'&&++sourceChecks===2)h.views.get('b').navigationRevision++;return value;});
  await assert.rejects(h.scope.actions.saveMessageJob({...form(),accountId:'b',targets:['menu_-789'],targetSource:{accountId:'a',ownerId:'123'}}),/会话已变化/);
  assert.deepEqual(h.writes,[]);
});

test('编辑与分配保存都核来源，列表来源不变时仍保留原执行账号',async()=>{
  const edit=harness();edit.jobs.push(oldJob());
  await edit.scope.actions.updateMessageJob({id:'public-job',...form(),targets:['menu_-789'],targetSource:{accountId:'a',ownerId:'123'}});
  assert.equal(edit.writes[0].action,'update');assert.equal(edit.writes[0].value.accountId,'a');assert.equal(Object.hasOwn(edit.writes[0].value,'targetSource'),false);
  const distribution=harness();await distribution.scope.actions.saveDistributedMessageJobs({...form(),accountIds:['b'],targets:['menu_-789'],targetSource:{accountId:'a',ownerId:'123'}});
  assert.equal(distribution.writes.length,1);assert.equal(distribution.writes[0].value[0].accountId,'b');assert.deepEqual(distribution.writes[0].value[0].targets,['menu_-789']);assert.equal(Object.hasOwn(distribution.writes[0].value[0],'targetSource'),false);
  for(const action of ['updateMessageJob','saveDistributedMessageJobs']){
    const h=harness();h.jobs.push(oldJob());await assert.rejects(h.scope.actions[action]({...form(),...(action==='updateMessageJob'?{id:'public-job'}:{accountIds:['a','b']}),targets:['menu_-789'],targetSource:{accountId:'a',ownerId:'old-owner'}}),/对象列表来源/);assert.deepEqual(h.writes,[]);
  }
});

test('多实例最后检查期间源账号变化不得写入其他账号任务',async()=>{
  const h=harness();let checks=0;
  h.setIntercept(({id,action,value})=>{if(id==='b'&&action==='binding'&&++checks===2)h.bindings.get('a').ownerId='new-owner';return value;});
  await assert.rejects(h.scope.actions.saveDistributedMessageJobs({...form(),accountIds:['b'],targets:['menu_-789'],targetSource:{accountId:'a',ownerId:'123'}}),/对象列表来源/);
  assert.deepEqual(h.writes,[]);
});

test('群回执必须保留所选群ID，合法格式的别群或漏群也不能保存',async t=>{
  for(const platform of ['whatsapp','telegram-k','telegram-z'])for(const failure of ['replacement','missing','extra-group'])await t.test(platform+' '+failure,async()=>{
    const h=harness({platform}),groups=platform==='whatsapp'?['789@g.us','790@g.us','791@g.us']:['menu_-789','menu_-790','menu_-791'],person=platform==='whatsapp'?'456@lid':'menu_456';
    h.setIntercept(({action,value})=>action!=='resolve-targets'?value:{...value,targets:failure==='replacement'?[groups[0],groups[2]]:failure==='missing'?[groups[0]]:[groups[0],groups[1],groups[2]],references:{}});
    await assert.rejects(h.scope.actions.saveMessageJob({...form(),targets:[groups[0],groups[1],person]}),/群对象回执/);assert.deepEqual(h.writes,[]);
  });
});

test('Telegram A 长目标ID经过保存与多实例分配不丢精度，禁止解析替换已选群',async()=>{
  const h=harness({platform:'telegram-z'}),group='menu_-10012345678901234567',user='menu_12345678901234567890';
  await h.scope.actions.saveDistributedMessageJobs({...form(),accountIds:['a','b'],targets:[group,user],targetSource:{accountId:'a',ownerId:'123'}});
  assert.deepEqual(h.writes[0].value.flatMap(value=>value.targets).sort(),[group,user].sort());
  assert.ok(h.writes[0].value.every(value=>value.platform==='telegram-z'));
  const bad=harness({platform:'telegram-z'});bad.setIntercept(({action,value})=>action==='resolve-targets'?{...value,targets:['menu_-10012345678901234568']}:value);
  await assert.rejects(bad.scope.actions.saveMessageJob({...form(),targets:[group]}),/群对象回执/);assert.deepEqual(bad.writes,[]);
});

test('Telegram A 解析期间账号会话或页面变化拒绝保存',async t=>{
  for(const change of ['session','owner','navigation'])await t.test(change,async()=>{
    const h=harness({platform:'telegram-z'});h.setIntercept(({action,value})=>{if(action==='resolve-targets'){if(change==='navigation')h.views.get('a').navigationRevision++;else h.bindings.get('a')[change==='owner'?'ownerId':'sessionId']='changed';}return value;});
    await assert.rejects(h.scope.actions.saveMessageJob({...form(),targets:['menu_-10012345678901234567']}),/变化|未保存/);assert.deepEqual(h.writes,[]);
  });
});
