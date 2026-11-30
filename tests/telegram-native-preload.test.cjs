'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/telegram-native-preload.cjs'),'utf8').split('(function startTelegramNativeReader(){')[0].replace('await import(url)','await importFixture(url)');
function fixture(){
  const state={nodes:[],discoveries:0,imports:0,error:null,url:'https://web.telegram.org/a/assets/InputText-Renamed_37.js',
    contract:{ok:true,exports:{getGlobal:'renamed',getCurrentList:'list',addActionHandler:'observe',clock:'now'},capabilities:{context:true,arrivals:true,voice:false},unavailable:{voice:'Voice unavailable'}},
    namespace:{renamed:()=>({publicFixture:true}),list:()=>({chatId:'1001'}),observe:()=>{},now:()=>1000}};
  const window={__flymeTelegramModules:{discover:async href=>{state.discoveries++;assert.equal(href,state.url);return state.error||state.contract;}}};
  const context=vm.createContext({window,location:{origin:'https://web.telegram.org',pathname:'/a/',href:'https://web.telegram.org/a/'},URL,document:{querySelectorAll:()=>state.nodes},importFixture:async href=>{state.imports++;assert.equal(href,state.url);return state.namespace;}});
  vm.runInContext(source+';installTelegramNativeReader()',context);
  return {state,context,reader:window[Symbol.for('flyme.telegram.native.v1')],declare:()=>{const url=state.url;state.nodes.push({getAttribute:name=>name==='href'?url:null});}};
}

test('jobs are an independent runtime capability and a missing job export keeps existing readers',async()=>{
  const names=['getActions','addActionHandler','callApi','subscribe','unsubscribe'];
  for(const missing of [null,'getActions']){
    const f=fixture();f.state.contract.capabilities.jobs=true;
    for(const name of names){f.state.contract.exports[name]=name;f.state.namespace[name]=()=>name;}
    if(missing)delete f.state.namespace[missing];f.declare();const api=await f.reader.load();
    assert.equal(api.capabilities.jobs,!missing);assert.equal(api.capabilities.context,true);assert.equal(api.capabilities.arrivals,true);
    if(missing)assert.match(api.unavailable.jobs,/getActions is missing/);else for(const name of names)assert.equal(api[name](),name);
  }
});
test('late module declaration recovers and consumers share one namespace load',async()=>{
  const f=fixture();await assert.rejects(f.reader.load(),{code:'native-module-not-declared'});assert.equal(f.state.discoveries,0);
  f.declare();const [a,b]=await Promise.all([f.reader.load(),f.reader.load()]);assert.equal(a,b);assert.deepEqual(a.getGlobal(),{publicFixture:true});assert.equal(f.state.discoveries,1);assert.equal(f.state.imports,1);assert.equal(await f.reader.load(),a);
});
test('unrecognized contract never imports or probes unknown exported functions',async()=>{
  const f=fixture();f.declare();f.state.error={ok:false,code:'native-contract-unavailable',reason:'Ambiguous native getter'};
  await assert.rejects(f.reader.load(),{code:'native-contract-unavailable'});assert.equal(f.state.imports,0);assert.equal(f.reader.status().reason,'native-contract-unavailable');
});
test('ambiguous declarations do not choose the first module',async()=>{
  const f=fixture();f.declare();f.state.nodes.push({getAttribute:name=>name==='href'?'https://web.telegram.org/a/assets/InputText-Another.js':null});
  await assert.rejects(f.reader.load(),{code:'native-module-not-declared'});assert.equal(f.state.discoveries,0);
});
test('module declaration changed during resolution prevents namespace import',async()=>{
  const f=fixture();f.declare();const promise=f.reader.load();f.state.nodes=[];await assert.rejects(promise,{code:'native-module-not-declared'});assert.equal(f.state.imports,0);
});

test('missing runtime arrival export preserves context and identifies the failed capability',async()=>{
  for(const alias of ['observe']){
    const f=fixture();delete f.state.namespace[alias];f.declare();const api=await f.reader.load();
    assert.equal(api.capabilities.context,true);assert.equal(api.capabilities.arrivals,false);
    assert.deepEqual(api.getCurrentList(),{chatId:'1001'});
    assert.equal(api.addActionHandler,undefined);assert.equal(api.clock,undefined);
    assert.match(api.unavailable.arrivals,/native export (?:addActionHandler|clock) is missing/);
    assert.equal(f.reader.status().state,'ready');assert.equal(f.state.imports,1);
  }
});

test('missing runtime current list preserves arrivals but disables dependent voice',async()=>{
  const f=fixture();delete f.state.namespace.list;f.state.contract.capabilities.voice=true;f.declare();
  const api=await f.reader.load();
  assert.equal(api.capabilities.context,false);assert.equal(api.capabilities.arrivals,true);assert.equal(api.capabilities.voice,false);
  assert.equal(api.clock,undefined);assert.equal(typeof api.addActionHandler,'function');assert.equal(api.getCurrentList,undefined);
  assert.match(api.unavailable.context,/getCurrentList is missing/);assert.match(api.unavailable.voice,/context is unavailable/);
});

test('unavailable capability is never bound even when a matching export exists',async()=>{
  const f=fixture();f.state.contract.capabilities.arrivals=false;f.state.contract.unavailable.arrivals='Observer ambiguous';
  Object.defineProperty(f.state.namespace,'observe',{get(){throw Error('Disabled observer must not be accessed');}});
  f.declare();const api=await f.reader.load();assert.equal(api.capabilities.context,true);assert.equal(api.capabilities.arrivals,false);
  assert.equal(api.addActionHandler,undefined);assert.equal(api.unavailable.arrivals,'Observer ambiguous');
});

test('missing shared store rejects all capabilities without publishing a ready reader',async()=>{
  const f=fixture();delete f.state.namespace.renamed;f.declare();
  await assert.rejects(f.reader.load(),{code:'native-contract-unavailable',message:/getGlobal is missing/});
  assert.equal(f.reader.status().state,'unavailable');
});

test('partial capability result is shared without repeat import and a new module can recover',async()=>{
  const f=fixture();delete f.state.namespace.observe;f.declare();const first=await f.reader.load();
  for(let i=0;i<3;i++)assert.equal(await f.reader.load(),first);
  assert.equal(f.state.discoveries,1);assert.equal(f.state.imports,1);assert.equal(first.capabilities.arrivals,false);
  f.state.url='https://web.telegram.org/a/assets/InputText-Renamed_38.js';f.state.namespace.observe=()=>1001;
  f.state.nodes=[];f.declare();const recovered=await f.reader.load();
  assert.notEqual(recovered,first);assert.equal(recovered.capabilities.arrivals,true);assert.equal(recovered.addActionHandler(),1001);
  assert.equal(f.state.discoveries,2);assert.equal(f.state.imports,2);assert.equal(first.capabilities.arrivals,false);
});

test('voice exports are bound as one optional group and do not change other capabilities',async()=>{
  const f=fixture();const names=['getMessage','getVoice','getAudio','getMediaHash','callApi','cancelProgress','subscribe','unsubscribe'];
  f.state.contract.capabilities.voice=true;delete f.state.contract.unavailable.voice;
  for(const name of names){f.state.contract.exports[name]=name;f.state.namespace[name]=()=>name;}
  f.declare();const api=await f.reader.load();
  assert.equal(api.capabilities.voice,true);for(const name of names)assert.equal(api[name](),name);
  const partial=fixture();partial.state.contract.capabilities.voice=true;partial.declare();const missing=await partial.reader.load();
  assert.equal(missing.capabilities.voice,false);assert.match(missing.unavailable.voice,/getMessage is missing/);
  assert.equal(missing.capabilities.context,true);assert.equal(missing.capabilities.arrivals,true);assert.equal(missing.getMessage,undefined);
});

test('unused clock does not prevent unread events from binding',async()=>{const f=fixture();delete f.state.namespace.now;f.declare();const api=await f.reader.load();assert.equal(api.capabilities.arrivals,true);assert.equal(typeof api.addActionHandler,'function');assert.equal(api.clock,undefined);});
test('folder counters use the HTML preload when Telegram adds a second Checkbox asset on opening the chat list',async()=>{
  const f=fixture();f.state.url='https://web.telegram.org/a/assets/Checkbox-Counters.js';
  f.state.contract={ok:true,exports:{getUnreadCounters:'folderCounts'}};
  f.state.namespace={folderCounts:()=>({0:{chatsCount:4}})};f.declare();
  f.state.nodes.push({getAttribute:name=>({href:'https://web.telegram.org/a/assets/Checkbox-FormWidget.js',as:'script'})[name]});
  const getCounters=await f.reader.loadUnread();
  assert.equal(getCounters()[0].chatsCount,4);assert.equal(f.state.imports,1);
});

test('Web A split layout selects the store and dedicated folder counters even with the Checkbox widget declared first',async()=>{
  const f=fixture(),asset=name=>'https://web.telegram.org/a/assets/'+name+'-Build.js';
  f.state.nodes=['Checkbox','animatedAssets','folderManager'].map(name=>({getAttribute:key=>key==='href'?asset(name):null}));
  f.state.url=asset('animatedAssets');
  assert.equal((await f.reader.load()).capabilities.arrivals,true);
  f.state.url=asset('folderManager');
  f.state.contract={ok:true,exports:{getUnreadCounters:'totals'}};
  f.state.namespace={totals:()=>({0:{chatsCount:7}})};
  assert.equal((await f.reader.loadUnread())()[0].chatsCount,7);
});
