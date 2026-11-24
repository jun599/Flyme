'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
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

function platformRailFixture(){
  const document={activeElement:null,focusCalls:0};
  class Node{
    constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.attributes={};this.dataset={};this.parentElement=null;this.textContent='';this.className='';}
    get classList(){return{contains:name=>this.className.split(/\s+/).includes(name),toggle:(name,force)=>{const classes=new Set(this.className.split(/\s+/).filter(Boolean)),on=force??!classes.has(name);if(on)classes.add(name);else classes.delete(name);this.setAttribute('class',[...classes].join(' '));return on;}};}
    get isConnected(){return this===rail||!!this.parentElement?.isConnected;}
    setAttribute(name,value){this.attributes[name]=String(value);if(name==='class')this.className=String(value);if(name==='data-platform-family')this.dataset.platformFamily=String(value);}
    getAttribute(name){return this.attributes[name]??null;}
    append(node){node.parentElement=this;this.children.push(node);}
    remove(){const parent=this.parentElement;if(parent)parent.children=parent.children.filter(node=>node!==this);this.parentElement=null;if(document.activeElement===this)document.activeElement=null;}
    focus(){document.activeElement=this;document.focusCalls++;}
    querySelector(selector){assert.equal(selector,'.unread-badge');return this.children.find(node=>node.className==='unread-badge')??null;}
    querySelectorAll(selector){assert.equal(selector,'[data-platform-family]');return this.children.filter(node=>node.dataset.platformFamily);}
  }
  const rail=new Node('div');rail.replacements=0;
  const parseAttributes=(node,text)=>{for(const match of text.matchAll(/([\w-]+)="([^"]*)"/g))node.setAttribute(match[1],match[2]);};
  Object.defineProperty(rail,'innerHTML',{set(markup){
    this.replacements++;
    for(const node of [...this.children])node.remove();
    for(const match of markup.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)){
      const button=new Node('button');parseAttributes(button,match[1]);button.authoredMarkup=match[2];this.append(button);
      const badge=/<small\b([^>]*)>(.*?)<\/small>/.exec(match[2]);
      if(badge){const node=new Node('small');parseAttributes(node,badge[1]);node.textContent=badge[2];button.append(node);}
    }
  }});
  document.createElement=tag=>new Node(tag);
  const state={platformOrder:['telegram-k','whatsapp'],accounts:[{id:'wa-one',platform:'whatsapp'},{id:'wa-two',platform:'whatsapp',isOff:true},{id:'tg-one',platform:'telegram-k'}]};
  const source=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8'),scope={document,state,accountUnread:new Map(),currentPage:'workspace',activePlatformFamily:'whatsapp',getPlatform:id=>({name:id}),platformIcon:platform=>'<svg data-platform-icon="'+platform.name+'"></svg>',escapeHTML:value=>String(value),t:value=>value,ui:(parts,...values)=>parts.reduce((text,part,index)=>text+part+(index<values.length?values[index]:''),''),$:selector=>{assert.equal(selector,'#sidebar-apps');return rail;}};
  const helpers=source.slice(source.indexOf('const renderSnapshots='),source.indexOf('function accountPresentation('));
  const start=source.indexOf('function renderSidebarApps('),end=source.indexOf('function resetPlatformFilters(',start);assert.ok(start>0&&end>start);
  vm.runInNewContext(helpers+source.slice(start,end),scope);
  return{document,rail,state,scope,render:scope.renderSidebarApps,button:id=>rail.children.find(node=>node.dataset.platformFamily===id)};
}

test('平台未读变化保留已聚焦按钮和其他平台节点，不重建也不补调focus',()=>{
  const h=platformRailFixture();h.render();const button=h.button('whatsapp'),other=h.button('telegram-k');button.focus();
  for(const count of [1,250,0]){
    h.scope.accountUnread.set('wa-one',count);h.scope.accountUnread.set('wa-two',900);h.render();
    assert.equal(h.button('whatsapp'),button,'未读变化不得替换键盘正在使用的平台按钮');assert.equal(h.button('telegram-k'),other);assert.equal(button.isConnected,true);assert.equal(h.document.activeElement,button);
    const badge=button.querySelector('.unread-badge');
    if(!count)assert.equal(badge,null);else{assert.equal(badge.tagName,'SMALL');assert.equal(String(badge.textContent),String(Math.min(99,count)));assert.equal(badge.getAttribute('title'),`平台未读合计 ${count}`);assert.equal(badge.getAttribute('aria-label'),`平台未读合计 ${count}`);}
  }
  assert.equal(h.rail.replacements,1);assert.equal(h.document.focusCalls,1,'刷新不能通过抢回焦点掩盖节点被替换');
});

test('全部平台到WA再到TG只切激活态，保留被点击按钮及键盘焦点',()=>{
  const h=platformRailFixture();h.scope.activePlatformFamily='all';h.render();
  const wa=h.button('whatsapp'),tg=h.button('telegram-k');assert.equal(wa.classList.contains('active'),false);assert.equal(tg.classList.contains('active'),false);
  for(const [platform,button]of [['whatsapp',wa],['telegram-k',tg]]){
    button.focus();h.scope.activePlatformFamily=platform;h.render();
    assert.equal(h.button('whatsapp'),wa,'选择平台不应替换WA按钮');assert.equal(h.button('telegram-k'),tg,'选择平台不应替换TG按钮');
    assert.equal(button.isConnected,true);assert.equal(h.document.activeElement,button);assert.equal(wa.classList.contains('active'),platform==='whatsapp');assert.equal(tg.classList.contains('active'),platform==='telegram-k');
  }
  assert.equal(h.rail.replacements,1);assert.equal(h.document.focusCalls,2,'只允许两次模拟用户聚焦，不应补调focus');
});

test('工作区与其他页面往返原位切平台激活态，不移除已聚焦按钮',()=>{
  const h=platformRailFixture();h.render();const button=h.button('whatsapp');button.focus();
  for(const page of ['home','settings','workspace']){
    h.scope.currentPage=page;h.render();
    assert.equal(h.button('whatsapp'),button,'切页面不应重建平台按钮');assert.equal(button.isConnected,true);assert.equal(h.document.activeElement,button);assert.equal(button.classList.contains('active'),page==='workspace');
  }
  assert.equal(h.rail.replacements,1);assert.equal(h.document.focusCalls,1);
});

test('平台排序、图标、激活入口和账号增删仍按当前结构更新，角标跟随各平台',()=>{
  const h=platformRailFixture();h.scope.accountUnread.set('wa-one',7);h.scope.accountUnread.set('tg-one',3);h.render();
  const order=()=>h.rail.children.map(node=>node.dataset.platformFamily);assert.deepEqual(order(),['telegram-k','whatsapp']);
  const wa=h.button('whatsapp');assert.match(wa.getAttribute('class'),/ active$/);assert.equal(wa.getAttribute('draggable'),'true');assert.equal(wa.getAttribute('aria-label'),'whatsapp账号');assert.match(wa.getAttribute('title'),/2 个账号 · 拖动排序/);assert.match(wa.authoredMarkup,/data-platform-icon="whatsapp"/);
  h.state.platformOrder=['whatsapp','telegram-k'];h.render();assert.deepEqual(order(),['whatsapp','telegram-k']);assert.equal(String(h.button('whatsapp').querySelector('.unread-badge').textContent),'7');assert.equal(String(h.button('telegram-k').querySelector('.unread-badge').textContent),'3');
  h.scope.activePlatformFamily='telegram-k';h.render();assert.doesNotMatch(h.button('whatsapp').getAttribute('class'),/ active$/);assert.match(h.button('telegram-k').getAttribute('class'),/ active$/);
  h.state.accounts=h.state.accounts.filter(account=>account.platform!=='telegram-k');h.render();assert.deepEqual(order(),['whatsapp']);
  h.state.accounts.push({id:'pure-one',platform:'whatsapp-pure'});h.render();assert.deepEqual(order(),['whatsapp','whatsapp-pure']);assert.equal(h.button('whatsapp-pure').querySelector('.unread-badge'),null);
});


test('平台聚合有未同步账号显示问号及已知小计，关闭账号不阻止同步完成',()=>{
  const h=platformRailFixture();h.state.accounts.find(account=>account.id==='wa-two').isOff=false;
  h.scope.accountUnread.set('wa-one',5);h.scope.accountUnread.set('wa-two',null);h.render();
  const button=h.button('whatsapp');button.focus();const badge=button.querySelector('.unread-badge');
  assert.equal(badge.textContent,'?');assert.match(badge.getAttribute('title'),/1 个账号待同步.*合计 5/);
  h.scope.accountUnread.set('wa-two',2);h.render();assert.equal(button.querySelector('.unread-badge'),badge);assert.equal(String(badge.textContent),'7');assert.equal(badge.getAttribute('title'),'平台未读合计 7');
  h.scope.accountUnread.set('wa-two',null);h.state.accounts.find(account=>account.id==='wa-two').isOff=true;h.render();assert.equal(String(badge.textContent),'5');
  h.scope.accountUnread.set('wa-one',null);h.render();assert.equal(badge.textContent,'?');assert.match(badge.getAttribute('title'),/1 个账号待同步/);
  assert.equal(h.document.activeElement,button);assert.equal(h.rail.replacements,1);
});
