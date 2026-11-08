'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {Store}=require('../src/core.cjs');
const renderer=fs.readFileSync(path.join(__dirname,'../src/renderer/app.js'),'utf8');
const save=renderer.slice(renderer.indexOf('async function saveQuickField(id) {'),renderer.indexOf('\nfunction platformIcon('));
function fixture(t,{shared=true}={}){
  const root=path.resolve(__dirname,'../output/tests/quick-style');fs.mkdirSync(root,{recursive:true});const directory=fs.mkdtempSync(path.join(root,'public-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const store=new Store(path.join(directory,'state.json'));store.saveAccount({platform:'whatsapp',name:'Public A',translation:{fontSize:17,fontColor:'#123456'}});store.saveAccount({platform:'whatsapp',name:'Public B'});store.saveAccount({platform:'telegram-k',name:'Public TG'});
  const [a,b,c]=store.state.accounts;if(shared)store.saveSharedStyle({platform:'whatsapp',fontSize:16,fontColor:'#18a058'});store.saveSharedStyle({platform:'telegram-k',fontSize:21,fontColor:'#456789'});
  const drafts=new Map(),inputs=new Map(),target={key:'public-target',accountId:a.id,platform:a.platform,scope:'account'},writes=[];
  const context=vm.createContext({state:store.public(),quickEdits:drafts,quickFields:{'quick-font-size':'fontSize','quick-font-color':'fontColor'},quickEditTarget:()=>target,$:selector=>inputs.get(selector.slice(1)),document:{activeElement:null},renderSelectedAccount(){},errorMessage:e=>e.message,mutate:async(action,payload)=>{writes.push(structuredClone(payload));await Promise.resolve();const result=store.mutate(action,payload);context.state=store.public();return result;}});vm.runInContext(save,context);
  return{store,a,b,c,drafts,writes,edit(id,value){drafts.set(id,{target,value,dirty:true,saving:false,revision:1});inputs.set(id,{setAttribute(){},removeAttribute(){}});},save:id=>vm.runInContext(`saveQuickField('${id}')`,context)};
}
for(const shared of [true,false])test('快速保存字号和颜色各保留修改，同平台共享且不影响其他平台；已有样式='+shared,async t=>{
  const g=fixture(t,{shared}),accounts=structuredClone(g.store.state.accounts);g.edit('quick-font-size','20');g.edit('quick-font-color','#ff0000');await Promise.all([g.save('quick-font-size'),g.save('quick-font-color')]);
  assert.deepEqual(g.store.state.sharedStyles.whatsapp,{fontSize:20,fontColor:'#ff0000'});assert.equal(g.store.effectiveTranslation(g.b.id).fontSize,20);assert.equal(g.store.effectiveTranslation(g.b.id).fontColor,'#ff0000');assert.deepEqual(g.store.state.sharedStyles['telegram-k'],{fontSize:21,fontColor:'#456789'});assert.deepEqual(g.store.state.accounts,accounts);
});
for(const [id,value,expected]of [['quick-font-size','20',{fontSize:20,fontColor:'#123456'}],['quick-font-color','#ff0000',{fontSize:17,fontColor:'#ff0000'}]])test('首次共享样式只改单字段时保留当前账号的另一个旧自定义值：'+id,async t=>{
  const g=fixture(t,{shared:false});g.edit(id,value);await g.save(id);assert.deepEqual(g.store.state.sharedStyles.whatsapp,expected);
});
test('样式保存失败保留旧样式和输入dirty，不把另一个合法字段一起回滚',async t=>{
  const g=fixture(t);g.edit('quick-font-size','999');await assert.rejects(g.save('quick-font-size'),/字号|字体/);assert.equal(g.drafts.get('quick-font-size').dirty,true);assert.deepEqual(g.store.state.sharedStyles.whatsapp,{fontSize:16,fontColor:'#18a058'});
  g.edit('quick-font-color','#ff0000');await g.save('quick-font-color');assert.deepEqual(g.store.state.sharedStyles.whatsapp,{fontSize:16,fontColor:'#ff0000'});
});
