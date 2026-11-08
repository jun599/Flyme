'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');
function section(start,end){const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a);return source.slice(a,b);}
function harness(){
  const select=value=>({value,options:['auto','zh','en','es','de','fr','ja'].map(value=>({value})),attributes:{},removeAttribute(name){delete this.attributes[name];},setAttribute(name,value){this.attributes[name]=value;}});
  const nodes={'#translate-from':select('auto'),'#translate-to':select('zh'),'#translate-error':{hidden:true,textContent:''}},requests=[];
  const accounts=[{id:'A',translation:{from:'en',to:'zh',outgoingTo:'en'}},{id:'B',translation:{from:'fr',to:'ja',outgoingTo:'fr'}}];
  const snapshot=(selectedId='A',translationTool={from:'auto',to:'zh'})=>({accounts:structuredClone(accounts),selectedId,settings:{translationTool:{...translationTool}}});
  const context={state:snapshot(),pageSerial:1,toolLanguageRevision:0,toolLanguagesDirty:false,toolLanguageWrite:Promise.resolve(),$:selector=>{assert.ok(nodes[selector],selector);return nodes[selector];},invoke:(action,payload)=>new Promise((resolve,reject)=>requests.push({action,payload,resolve,reject})),invalidateToolTranslation:()=>{nodes['#translate-error'].hidden=true;},languageOptions:()=>{throw Error('public fixture languages must already exist');},errorMessage:error=>error.message};
  context.updateState=value=>{context.state=value;context.renderToolLanguages();};
  vm.runInNewContext(section('async function mutate(','function run(')+section('function renderToolLanguages()','async function translateText('),context);
  return{context,nodes,requests,snapshot,flush:async()=>{await Promise.resolve();await Promise.resolve();}};
}

test('工具语言旧保存回执不得把已切换的账号B改回账号A',async()=>{
  const h=harness(),{context:c,nodes,requests}=h;
  nodes['#translate-from'].value='zh';nodes['#translate-to'].value='es';const pending=c.saveToolLanguages();await h.flush();
  c.updateState(h.snapshot('B'));c.pageSerial++;
  requests[0].resolve(h.snapshot('A',{from:'zh',to:'es'}));await pending;
  assert.equal(c.state.selectedId,'B');assert.deepEqual(c.state.accounts,h.snapshot('B').accounts);
  assert.deepEqual(c.state.settings.translationTool,{from:'zh',to:'es'});assert.equal(nodes['#translate-to'].value,'es');assert.equal(c.toolLanguagesDirty,false);
});

test('两个工具语言保存串行提交，旧回执和权威状态不覆盖后一次草稿',async()=>{
  const h=harness(),{context:c,nodes,requests}=h;
  nodes['#translate-from'].value='zh';nodes['#translate-to'].value='es';const first=c.saveToolLanguages();await h.flush();
  nodes['#translate-to'].value='de';const second=c.saveToolLanguages();await h.flush();assert.equal(requests.length,1);
  c.updateState(h.snapshot('B',{from:'zh',to:'es'}));assert.equal(nodes['#translate-to'].value,'de');
  requests[0].resolve(h.snapshot('A',{from:'zh',to:'es'}));await first;await h.flush();
  assert.equal(c.state.selectedId,'B');assert.equal(nodes['#translate-to'].value,'de');assert.equal(c.toolLanguagesDirty,true);assert.equal(requests.length,2);
  assert.deepEqual(JSON.parse(JSON.stringify(requests.map(r=>r.payload))),[{translationTool:{from:'zh',to:'es'}},{translationTool:{from:'zh',to:'de'}}]);
  requests[1].resolve(h.snapshot('A',{from:'zh',to:'de'}));await second;
  assert.equal(c.state.selectedId,'B');assert.deepEqual(c.state.settings.translationTool,{from:'zh',to:'de'});assert.equal(nodes['#translate-to'].value,'de');assert.equal(c.toolLanguagesDirty,false);
});

test('工具语言保存失败保留可见草稿和错误，下一次显式保存能恢复',async()=>{
  const h=harness(),{context:c,nodes,requests}=h;
  nodes['#translate-from'].value='zh';nodes['#translate-to'].value='es';const first=c.saveToolLanguages();await h.flush();
  requests[0].reject(Error('Public disk failure'));await assert.rejects(first,/Public disk failure/);
  assert.equal(c.toolLanguagesDirty,true);assert.equal(nodes['#translate-to'].value,'es');assert.equal(nodes['#translate-to'].attributes['aria-invalid'],'true');assert.equal(nodes['#translate-error'].hidden,false);assert.match(nodes['#translate-error'].textContent,/语言未保存/);
  assert.deepEqual(c.state.settings.translationTool,{from:'auto',to:'zh'});
  nodes['#translate-to'].value='de';const second=c.saveToolLanguages();await h.flush();assert.equal(requests.length,2);
  requests[1].resolve(h.snapshot('A',{from:'zh',to:'de'}));await second;
  assert.equal(c.toolLanguagesDirty,false);assert.deepEqual(c.state.settings.translationTool,{from:'zh',to:'de'});assert.equal(nodes['#translate-to'].attributes['aria-invalid'],undefined);assert.equal(nodes['#translate-error'].hidden,true);
});
