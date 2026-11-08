'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {BackgroundViews}=require('../src/background-views.cjs');
const account=(id,platform='wa',extra={})=>({id,platform,url:'https://public-fixture.invalid/'+id,userAgent:'fixture',proxy:{enabled:false},isOff:false,...extra});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function harness(accounts,create,options={}){
  const records=new Map(),calls=[],errors=[],flags={quitting:false};
  const h={accounts,platforms:[...new Set(accounts.map(a=>a.platform))],records,calls,errors,flags};
  h.queue=new BackgroundViews({getPlatforms:()=>h.platforms,getOrderedAccounts:platform=>h.accounts.filter(a=>a.platform===platform),getExisting:id=>records.get(id),isQuitting:()=>flags.quitting,onError:(error,context)=>errors.push({error,context}),getView:(id,scope)=>{calls.push({id,scope});return create?create(id,scope,h):(records.set(id,{id}),records.get(id));},...options});
  return h;
}

test('访问平台优先，再依平台目录预热未访问平台，保持账号次序并跳过关闭/已有view',async()=>{
  const h=harness([account('b'),account('closed','wa',{isOff:true}),account('existing'),account('a'),account('pure','wa-pure'),account('other','tg')]);
  h.platforms=['tg','wa-pure','wa'];
  h.records.set('existing',{id:'existing'});h.queue.visit('wa');await h.queue.idle();
  assert.deepEqual(h.calls.map(c=>c.id),['b','a','other','pure']);h.queue.visit('wa');await h.queue.idle();assert.equal(h.calls.length,4);
  h.queue.visit('wa-pure');await h.queue.idle();assert.equal(h.calls.length,4);assert.equal(h.records.has('closed'),false);
  h.queue.close();
});

test('一次只准备一个后台view，必须等首次加载settled；显式前台调用不等后台队尾',async()=>{
  const pending=deferred(),h=harness([account('a'),account('b'),account('front')],(id,scope,h)=>{const record={id};h.records.set(id,record);return id==='a'?pending.promise:record;});
  h.queue.visit('wa');await tick();assert.deepEqual(h.calls.map(c=>c.id),['a']);
  const foreground={id:'front'};h.records.set('front',foreground); // Owner's direct foreground path.
  assert.equal(h.calls.length,1);await tick();assert.equal(h.calls.length,1);
  pending.resolve({id:'a'});await h.queue.idle();assert.deepEqual(h.calls.map(c=>c.id),['a','b']);assert.equal(h.records.get('front'),foreground);h.queue.close();
});

test('新访问平台拿下一空闲槽，同平台内部排序不被打乱',async()=>{
  const pending=deferred(),h=harness([account('a1'),account('a2'),account('b1','tg'),account('b2','tg')],id=>id==='a1'?pending.promise:{id});
  h.queue.visit('wa');await tick();h.queue.visit('tg');assert.deepEqual(h.calls.map(c=>c.id),['a1']);pending.resolve({id:'a1'});await h.queue.idle();
  assert.deepEqual(h.calls.map(c=>c.id),['a1','b1','b2','a2']);h.queue.close();
});

test('待执行候选关闭/删除不创建；配置变化只读取新配置，不使用旧快照动作',async()=>{
  const pending=deferred(),seen=[],h=harness([account('a'),account('b'),account('c'),account('d')],(id,scope,h)=>{seen.push({id,url:h.accounts.find(a=>a.id===id).url,current:scope.isCurrent()});return id==='a'?pending.promise:{id};});
  h.queue.visit('wa');await tick();h.accounts.find(a=>a.id==='b').isOff=true;h.accounts=h.accounts.filter(a=>a.id!=='c');h.accounts.find(a=>a.id==='d').url='https://public-fixture.invalid/new-d';pending.resolve({id:'a'});await h.queue.idle();
  assert.deepEqual(seen.map(s=>s.id),['a','d']);assert.equal(seen[1].url,'https://public-fixture.invalid/new-d');assert.ok(seen.every(s=>s.current));h.queue.close();
});

test('在途旧配置立刻失效，reset让其他账号继续；旧任务settle前不重叠重试同一账号',async()=>{
  const pending=deferred(),h=harness([account('a'),account('b')],id=>id==='a'&&h.calls.length===1?pending.promise:{id});
  h.queue.visit('wa');await tick();const old=h.calls[0].scope;
  h.accounts[0].url='https://public-fixture.invalid/new-a';assert.equal(old.isCurrent(),false);
  h.queue.reset('a');assert.equal(old.signal.aborted,true);assert.equal(old.isCurrent(),false);await h.queue.idle();assert.deepEqual(h.calls.map(c=>c.id),['a','b']);
  h.queue.reset('a');h.queue.visit('wa');await h.queue.idle();assert.equal(h.calls.length,2);
  pending.reject(Error('old task rejected after edit'));await tick();await h.queue.idle();assert.deepEqual(h.calls.map(c=>c.id),['a','b','a']);assert.deepEqual(h.errors,[]);assert.equal(h.calls[2].scope.isCurrent(),true);h.queue.close();
});

test('失败仅报告一次，不因visit循环重试；显式reset后才重试，错误record也不假成功',async()=>{
  let failed=true;const h=harness([account('a'),account('b')],id=>{if(id==='a'&&failed)throw Error('fixed public load failure');return id==='b'?{id,error:'fixed public error'}:{id};});
  h.queue.visit('wa');await h.queue.idle();assert.deepEqual(h.calls.map(c=>c.id),['a','b']);assert.equal(h.errors.length,2);assert.equal(h.errors[0].context.id,'a');assert.equal(h.errors[1].error.code,'BACKGROUND_VIEW_LOAD_FAILED');
  h.queue.visit('wa');await h.queue.idle();assert.equal(h.calls.length,2);assert.equal(h.errors.length,2);
  failed=false;h.queue.reset('a');await h.queue.idle();assert.deepEqual(h.calls.map(c=>c.id),['a','b','a']);assert.equal(h.errors.length,2);h.queue.close();
});

test('内部创建失败清理record后仍保留已尝试状态，仅显式重开或配置更改允许下一次尝试',async()=>{
  let failed=true;const h=harness([account('a')],(id,scope,h)=>{
    h.records.set(id,{id});
    if(failed){h.records.delete(id);throw Error('public proxy creation failure');}
    return h.records.get(id);
  });
  h.queue.visit('wa');await h.queue.idle();assert.equal(h.calls.length,1);assert.equal(h.errors.length,1);assert.equal(h.queue.attempted.has('a'),true);assert.equal(h.calls[0].scope.signal.aborted,false);
  for(let i=0;i<3;i++){h.queue.visit('wa');await h.queue.idle();}assert.equal(h.calls.length,1);assert.equal(h.errors.length,1);
  // Reopening explicitly resets eligibility, but a repeat failure still stops.
  h.queue.reset('a');await h.queue.idle();assert.equal(h.calls.length,2);assert.equal(h.errors.length,2);h.queue.visit('wa');await h.queue.idle();assert.equal(h.calls.length,2);
  // A saved creation-related configuration change resets the failed candidate.
  h.accounts[0].proxy={enabled:false};failed=false;h.queue.reset('a');await h.queue.idle();assert.equal(h.calls.length,3);assert.equal(h.errors.length,2);assert.equal(h.records.has('a'),true);h.queue.visit('wa');await h.queue.idle();assert.equal(h.calls.length,3);h.queue.close();
});

test('纯名称/翻译偏好变化不改变创建作用域，URL/UA/代理/关闭状态变化会失效',async()=>{
  const pending=deferred(),h=harness([account('a')],()=>pending.promise);h.queue.visit('wa');await tick();const scope=h.calls[0].scope;
  Object.assign(h.accounts[0],{name:'new local label',translation:{incoming:false}});assert.equal(scope.isCurrent(),true);
  for(const [key,value]of [['url','https://new.invalid'],['userAgent','new-agent'],['proxy',{enabled:true,server:'http://public.invalid:8080'}],['isOff',true]]){const old=h.accounts[0][key];h.accounts[0][key]=value;assert.equal(scope.isCurrent(),false,key);h.accounts[0][key]=old;}
  h.queue.close();await h.queue.idle();pending.resolve({id:'a'});await tick();assert.deepEqual(h.errors,[]);
});

test('退出前取消未执行任务；在途任务不由队列销毁，晚到拒绝不再启动或报告',async()=>{
  const first=harness([account('a')]);first.queue.visit('wa');first.queue.close();await first.queue.idle();assert.deepEqual(first.calls,[]);
  const pending=deferred(),h=harness([account('a'),account('b')],(id,scope,h)=>{h.records.set(id,{id,owner:'foreground may share'});return pending.promise;});h.queue.visit('wa');await tick();const record=h.records.get('a');h.queue.close();await h.queue.idle();assert.equal(h.calls[0].scope.signal.aborted,true);assert.equal(h.records.get('a'),record);pending.reject(Error('late close failure'));await tick();assert.equal(h.calls.length,1);assert.deepEqual(h.errors,[]);h.queue.visit('wa');h.queue.reset('a');await h.queue.idle();assert.equal(h.calls.length,1);
  const quitting=harness([account('a')]);quitting.queue.visit('wa');quitting.flags.quitting=true;await quitting.queue.idle();assert.deepEqual(quitting.calls,[]);quitting.queue.close();
});

test('错误列表与错误报告器不伪造成功；构造参数必须完整',async()=>{
  assert.throws(()=>new BackgroundViews(),/getPlatforms/);
  const errors=[];const q=new BackgroundViews({getPlatforms:()=>['wa'],getOrderedAccounts:()=>null,getExisting:()=>null,getView:()=>assert.fail('invalid list must not create'),onError:(error,context)=>errors.push({error,context})});q.visit('wa');await q.idle();assert.equal(errors.length,1);assert.equal(errors[0].context.platform,'wa');q.close();
  const broken=new BackgroundViews({getPlatforms:()=>['wa'],getOrderedAccounts:()=>[account('a')],getExisting:()=>null,getView:()=>Promise.reject(Error('load failed')),onError:()=>{throw Error('reporter failed');}});broken.visit('wa');await assert.rejects(broken.idle(),/reporter failed/);broken.close();
});

test('挂起准备超时后仍推进跨平台；重复访问或reset不叠加同账号未settle任务',async()=>{
  const pending=deferred(),h=harness([account('hang'),account('failed','tg'),account('later','web')],(id,scope,h)=>{
    if(id==='hang')return pending.promise;
    if(id==='failed')return Promise.reject(Error('public failed fixture'));
    const record={id};h.records.set(id,record);return record;
  },{timeoutMs:20});
  h.queue.visit('wa');await h.queue.idle();
  assert.deepEqual(h.calls.map(c=>c.id),['hang','failed','later']);assert.equal(h.errors.length,2);assert.equal(h.errors[0].error.code,'BACKGROUND_VIEW_TIMEOUT');assert.equal(h.errors[1].context.id,'failed');
  assert.equal(h.calls[0].scope.signal.aborted,true);assert.equal(h.calls[0].scope.isCurrent(),false);assert.equal(h.queue.pending.size,1);
  for(let i=0;i<5;i++){h.queue.reset('hang');h.queue.visit('wa');await h.queue.idle();}
  assert.equal(h.calls.length,3);assert.equal(h.queue.pending.size,1);assert.equal(h.errors.length,2);
  h.queue.close();pending.reject(Error('late rejected fixture'));await tick();assert.equal(h.errors.length,2);assert.equal(h.calls.length,3);
});

test('后台超时不销毁前台接管的view；前台选择不等待、晚到旧任务不得重建',async()=>{
  const pending=deferred(),record={id:'slow',destroy:()=>assert.fail('scheduler must never destroy shared view')};
  const h=harness([account('slow'),account('next','tg')],(id,scope,h)=>{if(id==='slow'){h.records.set(id,record);return pending.promise;}return {id};},{timeoutMs:20});
  h.queue.visit('wa');await tick();assert.equal(h.records.get('slow'),record); // Owner's direct foreground getView returns this immediately.
  await h.queue.idle();assert.deepEqual(h.calls.map(c=>c.id),['slow','next']);assert.equal(h.records.get('slow'),record);
  h.queue.reset('slow');h.queue.visit('wa');await h.queue.idle();assert.equal(h.calls.length,2);
  pending.resolve(record);await tick();await h.queue.idle();assert.equal(h.calls.length,2);assert.equal(h.records.get('slow'),record);assert.equal(h.queue.pending.size,0);h.queue.close();
});

test('所有者在异步准备后复核scope，reset后的旧版本不能执行创建副作用',async()=>{
  const pending=deferred(),effects=[],h=harness([account('a'),account('b','tg')],async(id,scope,h)=>{
    if(id==='a'&&h.calls.length===1)await pending.promise;
    if(scope.signal.aborted||!scope.isCurrent())return null;
    const record={id,url:h.accounts.find(a=>a.id===id).url};effects.push(record);h.records.set(id,record);return record;
  });
  h.queue.visit('wa');await tick();h.accounts[0].url='https://public-fixture.invalid/new-a';h.queue.reset('a');await h.queue.idle();assert.deepEqual(effects.map(r=>r.id),['b']);
  pending.resolve();await tick();await h.queue.idle();assert.deepEqual(effects.map(r=>r.id),['b','a']);assert.equal(effects[1].url,'https://public-fixture.invalid/new-a');assert.equal(h.calls.length,3);h.queue.close();
});

test('reset允许目录新增未访问平台，目录变化不改写关闭状态或账号配置',async()=>{
  const h=harness([account('a')]);h.queue.visit('wa');await h.queue.idle();
  h.accounts.push(account('closed','tg',{isOff:true}),account('new','tg'));h.platforms=['tg','wa'];const snapshot=structuredClone(h.accounts);
  h.queue.reset('new');await h.queue.idle();assert.deepEqual(h.calls.map(c=>c.id),['a','new']);assert.deepEqual(h.accounts,snapshot);assert.equal(h.records.has('closed'),false);h.queue.close();
});

test('平台目录和单平台读取失败仅报告一次，其他有效平台仍推进',async()=>{
  const h=harness([account('a'),account('b','tg')],null,{getPlatforms:()=>['bad','wa','tg','wa'],getOrderedAccounts:platform=>{if(platform==='bad')throw Error('public list failure');return h.accounts.filter(a=>a.platform===platform);}});
  h.queue.visit('wa');await h.queue.idle();assert.deepEqual(h.calls.map(c=>c.id),['a','b']);assert.equal(h.errors.length,1);assert.equal(h.errors[0].context.platform,'bad');h.queue.visit('wa');await h.queue.idle();assert.equal(h.errors.length,1);h.queue.close();
  const invalid=harness([account('a')],null,{getPlatforms:()=>null});invalid.queue.visit('wa');await invalid.queue.idle();assert.deepEqual(invalid.calls.map(c=>c.id),['a']);assert.equal(invalid.errors.length,1);assert.equal(invalid.errors[0].context.platform,null);invalid.queue.close();
  for(const timeoutMs of [0,-1,1.5,Infinity,2147483648])assert.throws(()=>harness([],null,{timeoutMs}),/时限/);
});

test('连续不协作挂起受既有200账号上限约束，旧任务settle后才放出新的后台槽',async()=>{
  const pending=deferred(),h=harness(Array.from({length:201},(_,i)=>account('held-'+i)),id=>id==='held-0'?pending.promise:new Promise(()=>{}),{timeoutMs:1});
  h.queue.visit('wa');await h.queue.idle();assert.equal(h.calls.length,200);assert.equal(h.queue.pending.size,200);
  h.queue.visit('wa');h.queue.reset('held-0');await h.queue.idle();assert.equal(h.calls.length,200);
  // Keep the first account closed so settling its obsolete task frees a slot for the next account.
  h.accounts[0].isOff=true;pending.resolve({id:'held-0'});await tick();await h.queue.idle();assert.equal(h.calls.length,201);assert.equal(h.calls.at(-1).id,'held-200');assert.equal(h.queue.pending.size,200);h.queue.close();
});
