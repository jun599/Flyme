'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {MediaLocalSync}=require('../src/media-local-sync.cjs');
const {findMediaSyncMembers,mediaSyncReceipts}=require('../src/media-sync-scope.cjs');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function harness(){
  const job={id:'job',accountId:'account',platform:'telegram-k',ownerId:'10001',membersRecord:[],members:[{uid:'menu_2',attemptId:'public-operation',status:'complete',mediaResults:[{index:0,assetId:'public-asset',status:'submitted',messageId:'42',localUpdateId:'public-operation:0',localUpdateState:'pending'}]}]};
  const record={navigationRevision:1,view:{webContents:{isDestroyed:()=>false}}},views=new Map([['account',record]]),account={id:'account',platform:'telegram-k',isOff:false},timers=new Map(),writes=[],queries=[];let timerId=0,snapshotReads=0,errors=0;
  const options={views,getAccount:()=>account,getSnapshot:()=>{snapshotReads++;return{jobs:[structuredClone(job)]};},getJob:id=>id===job.id?job:null,binding:async()=>({ready:true,ownerId:'10001'}),query:async(_record,input)=>{queries.push(input);return{ready:true,updates:[{id:'public-operation:0',index:0,state:'applied'}]};},update:input=>{
    assert.deepEqual(Object.keys(input).sort(),['accountId','assetId','attemptId','index','jobId','localUpdateId','ownerId','state','uid']);writes.push(input);for(const receipt of mediaSyncReceipts(findMediaSyncMembers(job,input.uid,input.attemptId),input.index).pending)receipt.localUpdateState=input.state;
  },onError:()=>errors++,setTimer:(fn,delay)=>{assert.ok([1000,10000].includes(delay));const timer={id:++timerId,unref(){}};timers.set(timer.id,{fn,timer,delay});return timer;},clearTimer:timer=>timers.delete(timer.id)};
  const sync=new MediaLocalSync(options);
  return{sync,options,job,record,account,views,timers,writes,queries,get snapshotReads(){return snapshotReads;},get errors(){return errors;},fire:async(delay=1000)=>{const next=[...timers.values()].find(timer=>timer.delay===delay);assert.ok(next,'Expected scheduled probe/deadline '+delay);timers.delete(next.timer.id);next.fn();await flush();}};
}

for(const stage of ['binding','query'])test(stage+'只读超时释放槽位；同attempt重读后旧结果也不得写入',async()=>{
  const h=harness();let release;const original=h.sync[stage];h.sync[stage]=()=>new Promise(resolve=>release=resolve);h.sync.start();await h.fire();await h.fire(10000);
  assert.equal(h.sync.entries.size,0);assert.equal(h.timers.size,0);assert.equal(h.errors,1);assert.equal(h.writes.length,0);assert.equal(h.job.members[0].status,'complete');
  h.sync[stage]=original;h.sync.start();release(stage==='binding'?{ready:true,ownerId:'10001'}:{ready:true,updates:[{id:'public-operation:0',index:0,state:'failed'}]});await flush();assert.equal(h.writes.length,0);
  await h.fire();assert.equal(h.writes.length,1);assert.equal(h.writes[0].state,'applied');assert.equal(h.sync.entries.size,0);
});
for(const action of ['drop','close'])test(action+'立即清理挂起只读计时器且迟到拒绝不报错',async()=>{
  const h=harness();let reject;h.sync.query=()=>new Promise((_,fail)=>reject=fail);h.sync.start();await h.fire();h.sync[action]('account');assert.equal(h.sync.entries.size,0);assert.equal(h.timers.size,0);reject(Error('public late read'));await flush();assert.equal(h.errors,0);assert.equal(h.writes.length,0);
});
for(const invalidateQueued of [false,true])test('32个永久挂起观察超时后第33个可执行且重扫不插队，排队owner失效='+invalidateQueued,async()=>{
  const h=harness(),jobs=Array.from({length:33},(_,index)=>({...structuredClone(h.job),id:'job-'+index}));h.sync.getSnapshot=()=>({jobs});h.sync.getJob=id=>jobs.find(job=>job.id===id);
  // Each job has a unique read identity, while all share one account.
  jobs.forEach((job,index)=>{const member=job.members[0];member.attemptId='operation-'+index;member.mediaResults[0].localUpdateId=member.attemptId+':0';});
  const reads=[];h.sync.query=async(_record,input)=>{reads.push(input.operationId);if(input.operationId!=='operation-32')return new Promise(()=>{});return{ready:true,updates:[{id:'operation-32:0',index:0,state:'applied'}]};};
  h.sync.update=input=>{h.writes.push(input);jobs[32].members[0].mediaResults[0].localUpdateState=input.state;};
  h.sync.start();assert.equal(h.sync.entries.size,32);for(let n=0;n<32;n++)await h.fire();assert.equal(reads.length,32);
  if(invalidateQueued)jobs[32].ownerId='another-owner';
  await h.fire(10000);h.sync.start();assert.ok(h.sync.entries.size<=32);await h.fire();
  if(invalidateQueued){assert.equal(reads.includes('operation-32'),false);assert.equal(h.writes.length,0);}else{assert.equal(reads.at(-1),'operation-32');assert.equal(h.writes.length,1);assert.equal(h.writes[0].jobId,'job-32');assert.equal(h.writes[0].state,'applied');}
  h.sync.close();assert.equal(h.timers.size,0);assert.equal(h.sync.waiting.size,0);
});
test('已知ACK的本地同步终态只更新九字段，不改提交/任务结果且不反复复制整个任务库',async()=>{
  const h=harness();h.sync.start();h.sync.start();assert.equal(h.sync.entries.size,1);assert.equal(h.timers.size,1);await h.fire();
  assert.equal(h.writes.length,1);assert.equal(h.job.members[0].mediaResults[0].localUpdateState,'applied');assert.equal(h.job.members[0].mediaResults[0].messageId,'42');assert.equal(h.job.members[0].status,'complete');assert.equal(h.sync.entries.size,0);assert.equal(h.snapshotReads,2);assert.equal(h.errors,0);
});
test('原生pending只有限重读；完成后失败状态不被误当提交失败或自动重发',async()=>{
  const h=harness();let state='pending';h.sync.query=async()=>({ready:true,updates:[{id:'public-operation:0',index:0,state}]});h.sync.start();await h.fire();assert.equal(h.writes.length,0);assert.equal(h.timers.size,1);state='failed';await h.fire();assert.equal(h.writes[0].state,'failed');assert.equal(h.job.members[0].status,'complete');assert.equal(h.timers.size,0);
  const bounded=harness();bounded.sync.query=async()=>({ready:true,updates:[{id:'public-operation:0',index:0,state:'pending'}]});bounded.sync.start();for(let n=0;n<30;n++)await bounded.fire();assert.equal(bounded.sync.entries.size,0);assert.equal(bounded.timers.size,0);assert.equal(bounded.writes.length,0);
});
test('换owner/页面/任务attempt、关闭或移除后晚到读结果不得写新状态',async()=>{
  for(const change of [h=>h.record.navigationRevision++,h=>h.views.clear(),h=>h.account.isOff=true,h=>h.job.members[0].attemptId='other-operation',h=>h.sync.drop('account'),h=>h.sync.close()]){
    const h=harness();let release;h.sync.query=()=>new Promise(resolve=>release=resolve);h.sync.start();await h.fire();assert.equal(typeof release,'function');change(h);release({ready:true,updates:[{id:'public-operation:0',index:0,state:'applied'}]});await flush();assert.equal(h.writes.length,0);assert.equal(h.sync.entries.size,0);
  }
  const h=harness();h.sync.binding=async()=>({ready:true,ownerId:'another-owner'});h.sync.start();await h.fire();assert.equal(h.queries.length,0);assert.equal(h.writes.length,0);
});
test('错误/额外目标回执不更新；持久失败只报告且halt后停止探测',async()=>{
  for(const updates of [[{id:'wrong-operation:0',index:0,state:'applied'}],[{id:'public-operation:0',index:0,state:'unknown'}],[{id:'public-operation:0',index:0,state:'applied'},{id:'public-operation:0',index:0,state:'applied'}]]){
    const h=harness();h.sync.query=async()=>({ready:true,updates});h.sync.start();await h.fire();assert.equal(h.writes.length,0);assert.equal(h.sync.entries.size,0);
  }
  const h=harness();let halted=false;h.sync.isClosed=()=>halted;h.sync.update=()=>{halted=true;throw Error('Public persistence failure');};h.sync.start();await h.fire();assert.equal(h.errors,1);assert.equal(h.sync.entries.size,0);assert.equal(h.job.members[0].mediaResults[0].localUpdateState,'pending');
});

test('每日滚动后同一attempt从current进入归档，原探测仍精确完成旧周期',async()=>{
  const h=harness(),old=structuredClone(h.job.members[0]);h.sync.start();
  h.job.membersRecord.push({execTime:1,members:[old]});h.job.members=[{...structuredClone(old),attemptId:'new-cycle-attempt',mediaResults:[{...old.mediaResults[0],localUpdateId:'new-cycle-attempt:0',localUpdateState:'pending',messageId:'43'}]}];
  await h.fire();assert.equal(h.writes.length,1);assert.equal(old.mediaResults[0].localUpdateState,'applied');assert.equal(h.job.members[0].mediaResults[0].localUpdateState,'pending');assert.equal(h.sync.entries.size,0);
});

test('启动扫描归档pending，同attempt镜像只查询一次并一致更新；已有终态可补齐旧pending副本',async()=>{
  const h=harness(),old=structuredClone(h.job.members[0]);h.job.membersRecord.push({execTime:1,members:[old]});h.job.members[0].attemptId='new-cycle';h.job.members[0].mediaResults=[];h.sync.start();await h.fire();assert.equal(h.queries.length,1);assert.equal(old.mediaResults[0].localUpdateState,'applied');
  const mirror=harness();mirror.job.membersRecord.push({execTime:1,members:[structuredClone(mirror.job.members[0])]});mirror.sync.start();assert.equal(mirror.sync.entries.size,1);await mirror.fire();assert.equal(mirror.queries.length,1);assert.equal(mirror.job.membersRecord[0].members[0].mediaResults[0].localUpdateState,'applied');assert.equal(mirror.job.members[0].mediaResults[0].localUpdateState,'applied');
  const settled=harness(),copy=structuredClone(settled.job.members[0]);settled.job.membersRecord.push({execTime:1,members:[copy]});settled.job.members[0].mediaResults[0].localUpdateState='applied';settled.sync.start();await settled.fire();assert.equal(settled.queries.length,0);assert.equal(copy.mediaResults[0].localUpdateState,'applied');
});

test('归档同attempt副本回执不一致或终态矛盾时拒绝观察写入，换新attempt不影响旧记录',async()=>{
  for(const change of [receipt=>receipt.assetId='other-asset',receipt=>receipt.messageId='999',receipt=>receipt.localUpdateId='wrong-attempt:0',receipt=>receipt.status='uncertain']){
    const h=harness(),copy=structuredClone(h.job.members[0]);h.job.membersRecord.push({execTime:1,members:[copy]});change(copy.mediaResults[0]);h.sync.start();await h.fire();assert.equal(h.writes.length,0);assert.equal(h.job.members[0].mediaResults[0].localUpdateState,'pending');
  }
  const members=[{uid:'same',attemptId:'same-attempt',status:'complete',mediaResults:[{index:0,assetId:'asset',messageId:'42',localUpdateId:'same-attempt:0',status:'submitted',localUpdateState:'applied'}]},{uid:'same',attemptId:'same-attempt',status:'complete',mediaResults:[{index:0,assetId:'asset',messageId:'42',localUpdateId:'same-attempt:0',status:'submitted',localUpdateState:'failed'}]}];assert.equal(mediaSyncReceipts(members,0),null);
});

test('归档探测在途期间owner、页面、attempt或附件回执身份变化时不接纳迟到结果',async()=>{
 for(const change of [h=>h.job.ownerId='another-owner',h=>h.record.navigationRevision++,h=>h.job.membersRecord[0].members[0].attemptId='new-attempt',h=>h.job.membersRecord[0].members[0].mediaResults[0].assetId='other-asset',h=>h.job.membersRecord[0].members[0].mediaResults[0].messageId='43']){
  const h=harness(),old=structuredClone(h.job.members[0]);h.job.membersRecord.push({execTime:1,members:[old]});h.job.members=[];let release;h.sync.query=()=>new Promise(resolve=>release=resolve);h.sync.start();await h.fire();assert.equal(typeof release,'function');change(h);release({ready:true,updates:[{id:'public-operation:0',index:0,state:'applied'}]});await flush();assert.equal(h.writes.length,0);assert.equal(old.mediaResults[0].localUpdateState,'pending');assert.equal(h.sync.entries.size,0);
 }
});

test('部分附件续发后的新回执不被同attempt旧快照缺项或明确未提交阻挡',async()=>{
 for(const status of ['waiting','fail','complete'])for(const previous of ['absent','not-submitted']){
  const h=harness(),current=h.job.members[0],old=structuredClone(current);
  current.status=status;old.status='fail';old.mediaResults=previous==='absent'?[]:[{index:0,assetId:'public-asset',status:'not-submitted'}];
  h.job.membersRecord.push({execTime:1,members:[old]});h.sync.start();await h.fire();
  assert.equal(h.writes.length,1);assert.equal(current.mediaResults[0].localUpdateState,'applied');assert.equal(old.mediaResults.some(value=>value.localUpdateState),false);assert.equal(current.status,status);
 }
 const h=harness(),old=structuredClone(h.job.members[0]);old.mediaResults=[];
 assert.equal(mediaSyncReceipts([old],0),null);
});
