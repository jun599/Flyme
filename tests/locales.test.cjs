'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const data=require('../src/renderer/locales.js'),{createI18n}=require('../src/renderer/i18n.js');

test('原发送确认改为静态两步说明后，英文沿已有authored查表翻译且不动原206键或输入状态',()=>{
  const label='发送翻译二次确认',description='WhatsApp / Telegram 原生输入框含中文时，第一次发送只翻译并显示回输入框，可编辑译文，第二次发送才提交；非中文直接发送，不弹确认窗。';
  const messages=Object.fromEntries(['zh-CN','en-US'].map(locale=>[locale,{...data.messages[locale],...data.authoredMessages[locale]}])),i18n=createI18n(messages,'en-US');
  const result=i18n.html('<span>'+label+'</span><p>'+description+'</p><input id="setting-confirm-send" hidden disabled>');
  assert.ok(result.includes('<span>Two-step translation confirmation</span>'));assert.ok(result.includes('first send translates Chinese text'));assert.ok(result.includes('No confirmation dialog appears.'));assert.doesNotMatch(result,/第一次发送|二次确认/);assert.ok(result.endsWith('<input id="setting-confirm-send" hidden disabled>'));assert.equal(Object.keys(data.messages['zh-CN']).length,206);
});
test('原语言字典以纯数据提取，三语206键逐项一致',()=>{
  const keys=Object.keys(data.messages['zh-CN']);assert.equal(keys.length,206);
  for(const locale of ['zh-CN','en-US','vi']){
    assert.deepEqual(Object.keys(data.messages[locale]).sort(),[...keys].sort());
    const i18n=createI18n(data.messages,locale);
    for(const key of keys)assert.equal(i18n.t(key),data.messages[locale][key]);
  }
});
test('语言限定三种；缺失翻译回退中文，未知自有文案原样保留',()=>{
  const i18n=createI18n({'zh-CN':{known:'中文'},'en-US':{},vi:{}},'en-US');
  assert.equal(i18n.t('known'),'中文');assert.equal(i18n.t('本地独有提示'),'本地独有提示');
  assert.throws(()=>i18n.setLocale('vi-VN'),/Unsupported/);assert.equal(i18n.locale,'en-US');
  assert.equal(createI18n(data.messages,'bad').locale,'zh-CN');
});
test('原占位符支持空格与多次出现，不执行替换内容或读取继承属性',()=>{
  const i18n=createI18n({'zh-CN':{'value':'{ text }/{text}/{missing}'},'en-US':{},vi:{}});
  assert.equal(i18n.t('value',{text:'$&<script>'}),'$&<script>/$&<script>/{missing}');
  assert.equal(i18n.t('value',Object.create({text:'not-own'})),'{ text }/{text}/{missing}');
});
test('仅翻译静态HTML文本和有限属性，实体及标识值原样保留',()=>{
  const i18n=createI18n(data.messages,'en-US');
  const result=i18n.html('<button data-action="保存" title="保存"> 保存 </button><span>A &amp; B</span><input value="保存" placeholder="请输入窗口名称">');
  assert.ok(result.includes('data-action="保存"'));assert.ok(result.includes('title="'+data.messages['en-US']['保存']+'"'));
  assert.ok(result.includes('> '+data.messages['en-US']['保存']+' </button>'));assert.ok(result.includes('A &amp; B'));
  assert.ok(result.includes('value="保存"'));assert.ok(result.includes('placeholder="'+data.messages['en-US']['请输入窗口名称']+'"'));
  assert.equal(i18n.html('<label>历史消息：</label>'),'<label>'+data.messages['en-US']['历史消息']+'：</label>');
});
test('模板动态值不进入语言字典，联系人/回复/AI结果与UI同名仍保持原文',()=>{
  const i18n=createI18n(data.messages,'vi'),ui=i18n.ui,name='保存',content='取消';
  assert.equal(ui`<button>保存</button><h2>${name}</h2><p>${content}</p>`,`<button>${data.messages.vi['保存']}</button><h2>保存</h2><p>取消</p>`);
});
test('一次性静态DOM翻译不改输入值、草稿、脚本和数据属性',()=>{
  const i18n=createI18n(data.messages,'en-US');
  const text=value=>({nodeType:3,nodeValue:value});
  const element=(tag,children=[],attrs={})=>({nodeType:1,tagName:tag,childNodes:children,attrs,value:'保存',hasAttribute(name){return Object.hasOwn(this.attrs,name);},getAttribute(name){return this.attrs[name];},setAttribute(name,value){this.attrs[name]=value;}});
  const label=text('保存'),draft=text('取消'),script=text('保存');
  const input=element('INPUT',[],{placeholder:'请输入窗口名称','data-name':'保存'}),textarea=element('TEXTAREA',[draft],{placeholder:'请输入窗口名称'}),root=element('DIV',[label,input,textarea,element('SCRIPT',[script])]);
  i18n.translateStatic(root);assert.equal(label.nodeValue,data.messages['en-US']['保存']);assert.equal(input.value,'保存');assert.equal(input.attrs['data-name'],'保存');assert.equal(input.attrs.placeholder,data.messages['en-US']['请输入窗口名称']);assert.equal(draft.nodeValue,'取消');assert.equal(script.nodeValue,'保存');
});
