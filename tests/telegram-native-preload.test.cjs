'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/telegram-native-preload.cjs'),'utf8').split('(function startTelegramNativeReader(){')[0].replace('await import(url)','await importFixture(url)');
function fixture(){
  const state={nodes:[],discoveries:0,imports:0,error:null},url='https://web.telegram.org/a/assets/InputText-Renamed_37.js';
  const window={__flymeTelegramModules:{discover:async href=>{state.discoveries++;assert.equal(href,url);return state.error||{ok:true,exports:{getGlobal:'renamed'},capabilities:{context:true,arrivals:true,voice:false}};}}};
  const context=vm.createContext({window,location:{origin:'https://web.telegram.org',pathname:'/a/',href:'https://web.telegram.org/a/'},URL,document:{querySelectorAll:()=>state.nodes},importFixture:async href=>{state.imports++;assert.equal(href,url);return {renamed:()=>({publicFixture:true})};}});
  vm.runInContext(source+';installTelegramNativeReader()',context);
  return {state,context,reader:window[Symbol.for('flyme.telegram.native.v1')],declare:()=>state.nodes.push({getAttribute:name=>name==='href'?url:null})};
}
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
