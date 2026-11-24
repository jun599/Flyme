'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const fixtureDirectory=process.env.CALIBRATION_FIXTURE_DIR?path.resolve(process.env.CALIBRATION_FIXTURE_DIR):path.join(root,'tests/fixtures');
function observerHarness(count=300){
  const source=fs.readFileSync(path.join(fixtureDirectory,'switch-message-performance.cjs'),'utf8'),start=source.includes('  const translationObservations=')?source.indexOf('  const translationObservations='):source.indexOf('  const seen=new Set()'),end=source.indexOf('  const pendingInput=',start);assert.ok(start>=0&&end>start);
  const rows=[],log={translations:[]};let callback,reads=0;
  const messages={contains:row=>rows.includes(row)&&row.isConnected,closest:()=>null,querySelectorAll:()=>rows,nodeType:1};
  function row(token){const value={nodeType:1,isConnected:true,translationCount:1,dataset:{smpToken:token},closest:()=>value,querySelector:()=>{reads++;return {nextElementSibling:value.translation};},querySelectorAll:()=>Array.from({length:value.translationCount},()=>({}))};rows.push(value);return value;}
  for(let i=0;i<count;i++)row('token-'+i);
  const document={querySelector:()=>messages,querySelectorAll:()=>rows.filter(row=>row.isConnected)};
  vm.runInNewContext(source.slice(start,end),{document,log,wa:true,account:{platform:'whatsapp'},now:()=>123,MutationObserver:class{constructor(fn){callback=fn;}observe(){}},Set});
  const translate=value=>{value.translation={hasAttribute:name=>name==='data-free-translation',textContent:'Translated '+value.dataset.smpToken};};
  return{rows,messages,log,row,translate,notify:records=>callback(records),reads:()=>reads};
}
test('translation observer reads only changed rows with 300 mounted messages',()=>{
  const h=observerHarness();h.translate(h.rows[299]);h.notify([{type:'characterData',target:{nodeType:3,parentElement:h.rows[299]},addedNodes:[]}]);
  assert.equal(h.log.translations.length,1);assert.equal(h.reads(),1,'unrelated mounted rows must not be scanned');
});
test('translation observer retains nested text, subtree insertion, duplicate and disconnected checks',()=>{
  const h=observerHarness(0),first=h.row('first'),second=h.row('second');h.translate(first);h.translate(second);
  const subtree={nodeType:1,closest:()=>null,querySelectorAll:()=>[first,second]};
  h.notify([{type:'childList',target:h.messages,addedNodes:[subtree]},{type:'characterData',target:{nodeType:3,parentElement:first},addedNodes:[]}]);
  assert.deepEqual(h.log.translations.map(v=>v.token),['first','second']);
  h.notify([{type:'characterData',target:{nodeType:3,parentElement:first},addedNodes:[]}]);assert.equal(h.log.translations.length,2);
  const third=h.row('third');h.translate(third);third.isConnected=false;
  h.notify([{type:'childList',target:h.messages,addedNodes:[],removedNodes:[third]}]);assert.equal(h.log.translations.length,2);
});
test('translation observer detects a later duplicate translation and keeps remount count singular',()=>{
  const h=observerHarness(1),first=h.rows[0];h.translate(first);h.notify([{target:first,addedNodes:[]}]);first.translationCount=2;h.notify([{target:first,addedNodes:[]}]);assert.equal(h.log.translations[0].count,2,'late duplicate must remain visible to acceptance assertions');
  first.isConnected=false;const remount=h.row('token-0');h.translate(remount);h.notify([{target:h.messages,addedNodes:[remount]}]);assert.equal(h.log.translations.length,1);assert.equal(h.log.translations[0].count,2,'remount must not erase previously observed duplicate evidence');
});
function nativeHarness(){
  const source=require(path.join(fixtureDirectory,'switch-message-performance.cjs'))({platform:'whatsapp',slot:0}),lines=source.split(/\r?\n/),methods=lines.filter(line=>/^  (append|clear|reuse|removeModel)\(/.test(line)).join('\n');
  const start=source.indexOf('const indexedMessageIds='),end=start<0?-1:source.indexOf('function fiberChain',start),indexCode=start<0?'':source.slice(start,end);
  const models=[],chat={__x_id:{_serialized:'90001@lid'},msgs:{_models:models}},children=[];let sequence=1;
  const element=()=>({dataset:{},children:[],setAttribute(){},append(child){this.children.push(child);},querySelector(){return{remove(){}};}});
  const messages={children,append:value=>children.push(value),prepend:value=>children.unshift(value),replaceChildren:()=>{children.length=0;}};
  const context=vm.createContext({headerChat:chat,sequence,midnight:1000,document:{createElement:element,querySelector:selector=>selector==='#messages'?messages:selector==='#main'?{classList:{toggle(){}}}:children[0]?.children[0]},messageModel:(id,own,remoteUser,remoteServer,timestamp)=>({__x_id:{id,fromMe:own,remote:{_serialized:remoteUser+'@'+remoteServer},_serialized:id},__x_t:timestamp}),setRowModel:(row,model)=>{row.nativeModel=model;},WeakMap,Set});
  vm.runInContext(indexCode+';globalThis.fixture={'+methods+'};',context);
  return{chat,children,run:code=>vm.runInContext(code,context),append:(id,options={})=>{context.input={id,...options};return vm.runInContext("fixture.append('Public calibration',input)",context);}};
}
test('fixture append membership does not repeatedly traverse accumulated native models',()=>{
  const h=nativeHarness();let reads=0;for(let i=0;i<720;i++){const key={id:'prior-'+i};h.chat.msgs._models.push({get __x_id(){reads++;return key;}});}
  h.append('warm-index');reads=0;h.append('next');assert.ok(reads<5,'membership reads must not grow with the 720 retained native models: '+reads);assert.equal(h.chat.msgs._models.length,722);
});
test('fixture append preserves duplicate, prepend, remount, clear, public fields and peer semantics',()=>{
  const h=nativeHarness();h.append('same');h.append('same');assert.equal(h.chat.msgs._models.length,1);
  h.append('before',{prepend:true});assert.equal(h.chat.msgs._models[0].__x_id.id,'before');
  const original=h.chat.msgs._models[1];h.append('same',{existingModel:true});assert.equal(h.children.at(-1).children[0].nativeModel,original);
  h.append('foreign',{remoteUser:'99999'});assert.equal(h.chat.msgs._models.length,2);
  h.run('fixture.removeModel("same")');h.append('same');assert.equal(h.chat.msgs._models.filter(v=>v.__x_id?.id==='same').length,1);
  h.append('public',{publicFields:true});h.append('public');assert.equal(h.chat.msgs._models.length,4,'original __x_id membership excludes public-field-only models');
  h.run('fixture.clear()');h.append('same');assert.equal(h.chat.msgs._models.length,1);
  h.run('fixture.reuse("reused","Public replaced row")');h.append('reused');assert.equal(h.chat.msgs._models.length,2);h.append('after-reuse');assert.equal(h.chat.msgs._models.length,3);
});
