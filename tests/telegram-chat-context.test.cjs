'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8');
const begin=source.indexOf('const TELEGRAM_CONTEXT_REASONS='),end=source.indexOf('\nfunction conversationKey()',begin);
assert.ok(begin>0&&end>begin);
function fixture(platform='telegram-k'){
  let snapshot={state:'matched',id:'-2001',type:'channel'},candidate='-2001';
  const root={closest:()=>root,getAttribute:name=>name==='data-peer-id'?candidate:null};
  const window={[Symbol.for('flyme.telegram.context.v1')]:{read:(which,id)=>{assert.equal(which,platform);assert.equal(id,candidate);return snapshot;}}};
  const context=vm.createContext({window,telegramMessageMetadata:new Map(),adapterName:platform,adapter:{active:'active',readRoot:'read-root'},config:{},location:{hash:''},inspectionOnly:()=>false,refreshWhatsAppStarred(){},composer:()=>null,find:selector=>selector==='read-root'?root:null,contextBridge:{executeInMainWorld:({func,args=[]})=>func(...args)}});
  vm.runInContext(source.slice(begin,end),context);
  const read=()=>JSON.parse(JSON.stringify(vm.runInContext('detectContext()',context)));
  return {read,context,snapshot:value=>{snapshot=value;},candidate:value=>{candidate=value;}};
}
for(const platform of ['telegram-k','telegram-z']){
  test(platform+'只读context直接采用native真实私聊/群/频道，不依赖composer或ID符号猜类型',()=>{
    const h=fixture(platform);
    for(const [id,type]of [['1001','private'],['-2001','group'],['-2002','channel']]){h.candidate(id);h.snapshot({state:'matched',id,type});assert.deepEqual(h.read(),{conversationId:id,conversationKey:platform+':'+id,conversationType:type,reason:''});}
  });
  test(platform+'缺接口/加载中/加载失败各有固定原因，外部错误字符串和URL不会透传',()=>{
    const h=fixture(platform);
    for(const [reason,pattern]of [['native-module-loading',/正在加载/],['native-module-not-declared',/^当前 Telegram 页面尚未提供会话模块，自动翻译等待页面就绪$/],['native-module-load-failed',/加载失败/],['native-contract-unavailable',/尚未适配/],['native-peer-conflict',/正在切换/]]){
      h.snapshot({state:reason==='native-peer-conflict'?'conflict':'unavailable',reason});const value=h.read();assert.equal(value.conversationKey,'');assert.match(value.reason,pattern);
    }
    h.snapshot({state:'unavailable',reason:'Error https://private.invalid/secret'});assert.doesNotMatch(h.read().reason,/private|secret|https/);
  });
  test(platform+'原生unknown不猜私聊，用户明确手动kind标记生效时清除旧暂停原因',()=>{
    const h=fixture(platform);h.snapshot({state:'matched',id:'-2001',type:'unknown',reason:'native-type-unknown'});
    assert.equal(h.read().conversationType,'unknown');assert.match(h.read().reason,/尚未识别/);
    h.context.config.conversationTypes={'-2001':{kind:'group'}};assert.equal(h.read().conversationType,'group');assert.equal(h.read().reason,'');
    h.snapshot({state:'unavailable',reason:'native-module-loading'});assert.equal(h.read().conversationKey,'');assert.match(h.read().reason,/正在加载/,'manual kind cannot manufacture a native peer id');
  });
}

test('Telegram arrival reader缺失只在complete后15秒确认不可用，安装即用且不重置宽限',()=>{
  const start=source.indexOf('function readTelegramArrivalsInMainWorld('),finish=source.indexOf('\nfunction publishTelegramArrivals()',start);
  assert.ok(start>=0&&finish>start);
  let now=100000,domComplete=1000;
  const window={},document={readyState:'loading'},context=vm.createContext({window,document,performance:{now:()=>now,getEntriesByType:type=>{assert.equal(type,'navigation');return[{domComplete}];}}});
  vm.runInContext(source.slice(start,finish),context);
  const read=()=>JSON.parse(JSON.stringify(vm.runInContext("readTelegramArrivalsInMainWorld('telegram-k',true)",context)));
  assert.deepEqual(read(),{state:'waiting',reason:'reader-loading',sequence:0,audibleSequence:0});
  document.readyState='complete';now=15999;assert.equal(read().state,'waiting');
  now=16000;assert.deepEqual(read(),{state:'unavailable',reason:'reader-unavailable',sequence:0,audibleSequence:0});assert.equal(read().reason,'reader-unavailable');
  now=1001;Object.defineProperty(window,Symbol.for('flyme.telegram.context.v1'),{value:{arrivals(platform,enabled){assert.equal(platform,'telegram-k');assert.equal(enabled,true);return{state:'ready',sequence:7,audibleSequence:3};}}});
  assert.deepEqual(read(),{state:'ready',sequence:7,audibleSequence:3},'a reader installed inside the grace interval is used immediately');
});
