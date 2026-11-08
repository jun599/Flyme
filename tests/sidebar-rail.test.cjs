'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {initialize}=require('../src/renderer/sidebar-rail.js');
class Element{
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.attributes={};this.events=new Map();this.classes=new Set();this.classList={toggle:(name,force)=>{const on=force??!this.classes.has(name);if(on)this.classes.add(name);else this.classes.delete(name);return on;},remove:name=>this.classes.delete(name),contains:name=>this.classes.has(name)};}
  setAttribute(name,value){this.attributes[name]=String(value);}
  addEventListener(name,fn){if(!this.events.has(name))this.events.set(name,new Set());this.events.get(name).add(fn);}
  removeEventListener(name,fn){this.events.get(name)?.delete(fn);}
  append(node){this.children.push(node);node.parent=this;}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(node=>node!==this);}
  emit(name,extra={}){const event={target:this,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},...extra};for(const fn of this.events.get(name)||[])fn(event);return event;}
}
function fixture(){
  const sidebar=new Element('aside'),window=new Element('window'),calls=[];
  const document={querySelector:selector=>selector==='.sidebar'?sidebar:null,getElementById:id=>sidebar.children.find(node=>node.id===id)||null,createElement:tag=>new Element(tag)};
  return {sidebar,window,document,calls,options:{document,window,translate:label=>'t:'+label,onLayout:()=>calls.push('layout')}};
}
test('默认窄栏、明确矢量按钮、原生键盘语义；重复初始化不加监听或按钮',()=>{
  const f=fixture(),control=initialize(f.options),button=f.sidebar.children[0];
  assert.equal(control.expanded,false);assert.equal(f.sidebar.classList.contains('sidebar-expanded'),false);assert.equal(button.tagName,'BUTTON');assert.equal(button.type,'button');assert.equal(button.attributes['aria-expanded'],'false');assert.equal(button.attributes['aria-controls'],'platform-sidebar');assert.equal(button.attributes['aria-label'],'t:展开平台导航');assert.match(button.innerHTML,/<svg/);assert.equal(button.events.has('keydown'),false);assert.equal(f.calls.length,0);
  assert.equal(initialize(f.options),control);assert.equal(f.sidebar.children.length,1);assert.equal(button.events.get('click').size,1);
});
test('点击展开/收起只改临时布局，方向和无障碍状态同步并通知原生view重新排版',()=>{
  const f=fixture(),control=initialize(f.options),button=f.sidebar.children[0],first=button.emit('click');
  assert.equal(first.prevented,true);assert.equal(first.stopped,true);assert.equal(control.expanded,true);assert.equal(f.sidebar.classList.contains('sidebar-expanded'),true);assert.equal(button.attributes['aria-expanded'],'true');assert.equal(button.title,'t:收起平台导航');assert.equal(f.calls.length,1);
  button.emit('click');assert.equal(control.expanded,false);assert.equal(button.attributes['aria-expanded'],'false');assert.equal(f.calls.length,2);control.setExpanded(false);assert.equal(f.calls.length,2);assert.throws(()=>control.setExpanded('true'),/布尔/);
});
test('宽度过渡和窗口缩放重排；销毁移除全部监听/按钮，重新初始化仍默认窄栏',()=>{
  const f=fixture(),control=initialize(f.options);control.setExpanded(true);f.sidebar.emit('transitionend',{propertyName:'width'});f.sidebar.emit('transitionend',{propertyName:'color'});f.sidebar.emit('transitionend',{propertyName:'width',target:{}});f.window.emit('resize');assert.equal(f.calls.length,3);
  control.destroy();assert.equal(f.calls.length,4);assert.equal(f.sidebar.children.length,0);assert.equal(f.sidebar.classList.contains('sidebar-expanded'),false);assert.equal(f.sidebar.events.get('transitionend').size,0);assert.equal(f.window.events.get('resize').size,0);control.setExpanded(true);control.destroy();assert.equal(f.calls.length,4);assert.equal(initialize(f.options).expanded,false);
});
test('样式保留原10×56中段柄、截图56/原展开220与内部边缘命中，未引入缩放文字',()=>{
  const css=fs.readFileSync(require.resolve('../src/renderer/sidebar-rail.css'),'utf8');assert.match(css,/\.sidebar\{[^}]*width:56px/);assert.match(css,/\.sidebar\.sidebar-expanded\{width:220px/);assert.match(css,/\.sidebar-rail-toggle\{[^}]*right:0[^}]*top:50%[^}]*width:10px;height:56px/);assert.match(css,/rotate\(180deg\)/);assert.doesNotMatch(css,/scale\(/);assert.match(css,/prefers-reduced-motion/);
  const js=fs.readFileSync(require.resolve('../src/renderer/sidebar-rail.js'),'utf8');assert.doesNotMatch(js,/localStorage|sessionStorage|free\.invoke|saveSettings/);
});
