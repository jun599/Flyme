'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {icon,decorate}=require('../src/renderer/ui-icons.js');
const names=['home','workspace','replies','ai','settings','about','restart','more','close','plus'];
test('界面矢量仅固定枚举，24视口/currentColor/装饰语义，不含执行或外链',()=>{
  for(const name of names){const svg=icon(name);assert.match(svg,/viewBox="0 0 24 24"/);assert.match(svg,/stroke="currentColor"/);assert.match(svg,/aria-hidden="true" focusable="false"/);assert.match(svg,new RegExp('stroke-width="'+(name==='close'?'2':'1.8')+'"'));assert.doesNotMatch(svg,/<(?:script|foreignObject|image|use)\b|\son\w+=|\bhref=|url\(/i);assert.match(svg,new RegExp('data-free-ui-icon="'+name+'"'));}
  for(const value of ['constructor','__proto__','<script>','home" onload="x',undefined])assert.throws(()=>icon(value),/未知/);
});
function element({glyph='',label='原有文字',attributes={}}={}){
  const result={attributes:{...attributes},childNodes:[],html:'',querySelector(selector){return selector.includes('svg[')&&this.html.includes(selector.match(/="([^"]+)"/)?.[1])?{}:null;},insertAdjacentHTML(position,value){assert.equal(position,'afterbegin');this.html=value+this.html;}};
  Object.defineProperty(result,'innerHTML',{get(){return this.html;},set(value){this.html=value;}});
  const text={nodeType:3,textContent:glyph,remove(){result.childNodes=result.childNodes.filter(node=>node!==this);}},span={nodeType:1,textContent:label,identity:Symbol('existing-label')};
  result.childNodes=[text,span];return result;
}
test('装饰只触及指定图标节点；标签、属性、徽标、平台和用户内容保持原样，重复调用幂等',()=>{
  const map=new Map(),nav=[];
  for(const name of names.slice(0,6)){const node=element({glyph:'glyph',attributes:{title:name}});map.set(`.sidebar .nav-item[data-page="${name}"] > .nav-icon`,[node]);nav.push(node);}
  const restart=element({glyph:'◌ ',label:'重启软件',attributes:{'data-window':'restart',tabindex:'0'}}),settings=element({glyph:'⚙ ',label:'设置'}),about=element({glyph:'ⓘ ',label:'关于'});
  for(const [selector,node]of [['.header-tools [data-window="restart"]',restart],['.header-tools [data-page="settings"]',settings],['.header-tools [data-page="about"]',about]])map.set(selector,[node]);
  const labels=[restart,settings,about].map(node=>node.childNodes[1]),attributes=structuredClone(restart.attributes),untouched={badge:'16',platform:'WhatsApp',reply:'设置',composer:'我的原有草稿'};
  const document={querySelectorAll(selector){assert.ok(map.has(selector),'不扫描平台、用户内容或网页');return map.get(selector);}};
  assert.equal(decorate(document),9);assert.equal(decorate(document),0);assert.deepEqual(restart.attributes,attributes);
  for(const [index,node]of [restart,settings,about].entries()){assert.deepEqual(node.childNodes,[labels[index]]);assert.equal(node.childNodes[0],labels[index]);}
  assert.deepEqual(untouched,{badge:'16',platform:'WhatsApp',reply:'设置',composer:'我的原有草稿'});assert.ok(nav.every(node=>node.html.startsWith('<svg')));
});
test('header只删除已知独立符号文本，不吞并其他文本节点',()=>{
  const custom=element({glyph:'自有其他文本 ⚙',label:'设置'}),original=[...custom.childNodes];
  decorate({querySelectorAll:selector=>selector==='.header-tools [data-page="settings"]'?[custom]:[]});assert.deepEqual(custom.childNodes,original);assert.match(custom.html,/data-free-ui-icon="settings"/);
});
