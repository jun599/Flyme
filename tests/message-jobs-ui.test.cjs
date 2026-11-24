'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');

// Execute our production renderer with a bounded modal/DOM double. These tests
// exercise asynchronous ownership, not an original script or a live account.
const source=fs.readFileSync(require.resolve('../src/renderer/message-jobs.js'),'utf8');
const emptySnapshot=()=>({runtime:{halted:false},jobs:[]});
const targets=()=>({ready:true,ownerId:'100@c.us',targets:[]});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const account=id=>({id,platform:'whatsapp',name:'Public fixture '+id});

function harness({invoke=async action=>action==='messageTargets'?targets():emptySnapshot(),acceptModal=true,addDroppedTaskMedia}={}){
  const calls=[],queries=[],roots=[],subscriptions=[],toasts=[],unsubscribed=[],observers=new Set();
  let current=null,queryCount=0,modalCount=0,revision=0,subscriptionId,frameSequence=0;
  const frames=new Map(),timers=new Map();let knownIds=new Set(),timerSequence=0;
  const modal={open:true,dataset:{existing:'preserve'},listeners:[],addEventListener(...args){this.listeners.push(args);},close(){this.open=false;for(const [type,listener]of this.listeners)if(type==='close')listener();}};
  const decode=value=>String(value).replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
  const attrs=text=>Object.fromEntries([...text.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(match=>[match[1],match[2]===undefined?true:decode(match[2])]));
  const encode=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const descendants=element=>element.children.flatMap(child=>[child,...descendants(child)]);
  const matches=(value,selector)=>{
    if(selector.includes(','))return selector.split(',').some(part=>matches(value,part.trim()));
    const tag=selector.match(/^[\w-]+/)?.[0];if(tag&&value.tagName!==tag.toUpperCase())return false;
    const id=selector.match(/#([\w-]+)/)?.[1];if(id&&value.id!==id)return false;
    for(const name of [...selector.matchAll(/\.([\w-]+)/g)].map(match=>match[1]))if(!value.classList.contains(name))return false;
    for(const match of selector.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)){const key=match[1].startsWith('data-')?match[1].slice(5).replace(/-([a-z])/g,(_,char)=>char.toUpperCase()):null,actual=key?value.dataset[key]:value.getAttribute(match[1]);if(actual===undefined||actual===null||match[2]!==undefined&&String(actual)!==match[2])return false;}
    return true;
  };
  function node(tag='div',properties={}){
    const result={tagName:tag.toUpperCase(),dataset:{},children:[],_parts:[],attributes:{},writes:[],hidden:false,disabled:false,checked:false,required:false,value:'',open:false,className:'',append(...values){for(const value of values){value.remove?.();value.parent=this;this.children.push(value);this._parts.push(value);}},insertBefore(value,before){value.remove?.();value.parent=this;const index=before?this.children.indexOf(before):-1,part=before?this._parts.indexOf(before):-1;this.children.splice(index<0?this.children.length:index,0,value);this._parts.splice(part<0?this._parts.length:part,0,value);},remove(){if(this.parent){const p=this.parent;p.children.splice(p.children.indexOf(this),1);p._parts.splice(p._parts.indexOf(this),1);this.parent=null;}},replaceChildren(...values){for(const value of this.children)value.parent=null;this.children=[];this._parts=[];this.append(...values);},contains(value){return this===value||this.children.some(child=>child.contains(value));},setAttribute(name,value){this.attributes[name]=String(value);if(name==='class')this.className=String(value);else if(name.startsWith('data-'))this.dataset[name.slice(5).replace(/-([a-z])/g,(_,char)=>char.toUpperCase())]=String(value);else this[name]=String(value);},getAttribute(name){return this.attributes[name]??null;},querySelectorAll(selector){return descendants(this).filter(value=>matches(value,selector));},querySelector(selector){return this.querySelectorAll(selector)[0]||null;}};
    Object.defineProperty(result,'textContent',{get:()=>result._parts.map(value=>typeof value==='string'?value:value.textContent).join(''),set(value){result.replaceChildren();result._parts=[String(value)];}});
    Object.defineProperty(result,'innerHTML',{configurable:true,get:()=>result._parts.map(value=>typeof value==='string'?encode(value):serialize(value)).join(''),set(value){result.writes.push(String(value));result.replaceChildren();const stack=[result];for(const token of String(value).match(/<[^>]+>|[^<]+/g)||[]){if(token.startsWith('</')){stack.pop();continue;}if(token.startsWith('<')){const match=token.match(/^<([\w-]+)\b([^>]*)>/);if(!match)continue;const child=node(match[1]),a=attrs(match[2]);for(const [name,data]of Object.entries(a)){child.attributes[name]=data;if(name==='class')child.className=String(data);else if(name.startsWith('data-'))child.dataset[name.slice(5).replace(/-([a-z])/g,(_,char)=>char.toUpperCase())]=data===true?'':data;else child[name]=data;}stack.at(-1).append(child);if(!['input','img','br','hr'].includes(match[1]))stack.push(child);}else stack.at(-1)._parts.push(decode(token));}for(const select of result.querySelectorAll('select')){const options=select.querySelectorAll('option');select.value=String((options.find(value=>value.selected)||options[0]||{}).value||'');}}});
    Object.defineProperty(result,'details',{get:()=>result.querySelector('details')});
    Object.defineProperty(result,'parentElement',{get:()=>result.parent||null});
    Object.defineProperty(result,'isConnected',{get:()=>!!(result.parent?result.parent.isConnected:current?.isConnected&&[...current.nodes.values()].includes(result))});
    result.classList={toggle(name,enabled){const classes=new Set(result.className.split(/\s+/).filter(Boolean));if(enabled??!classes.has(name))classes.add(name);else classes.delete(name);result.className=[...classes].join(' ');},add(name){this.toggle(name,true);},remove(name){this.toggle(name,false);},contains:name=>result.className.split(/\s+/).includes(name)};
    const children=properties.children;for(const [name,value]of Object.entries(properties))if(name!=='children')result[name]=value;if(children)result.append(...children);
    return result;
  }
  function serialize(value){const a={...value.attributes};if(value.className)a.class=value.className;else delete a.class;for(const [name,data]of Object.entries(value.dataset))a['data-'+name.replace(/[A-Z]/g,char=>'-'+char.toLowerCase())]=data;for(const name of ['open','disabled','hidden','checked','required'])if(value[name])a[name]=true;else delete a[name];const attributes=Object.entries(a).map(([name,data])=>data===true?name:name+'="'+encode(data)+'"').join(' '),opening='<'+value.tagName.toLowerCase()+(attributes?' '+attributes:'')+'>';return opening+(['input','img','br','hr'].includes(value.tagName.toLowerCase())?'':value.innerHTML+'</'+value.tagName.toLowerCase()+'>');}
  const parseControls=(content,tag)=>[...content.matchAll(new RegExp('<'+tag+'\\b([^>]*)'+(tag==='input'?'>':'>[\\s\\S]*?<\\/'+tag+'>'),'g'))].map(match=>{
    const a=attrs(match[1]),value=node(tag,{value:String(a.value||''),checked:a.checked===true,disabled:a.disabled===true,required:a.required===true});
    for(const [name,data]of Object.entries(a))if(name.startsWith('data-'))value.dataset[name.slice(5).replace(/-([a-z])/g,(_,char)=>char.toUpperCase())]=data===true?'':data;
    value.name=a.name;
    if(tag==='textarea')value.value=decode(match[0].slice(match[0].indexOf('>')+1).replace(/<\/textarea>$/,''));
    if(tag==='select'){const options=[...match[0].matchAll(/<option\b([^>]*)>/g)].map(option=>attrs(option[1]));value.value=String((options.find(option=>option.selected)||options[0]||{}).value||'');}
    return value;
  });
  function replace(content,{loading=false}={}){
    if(current)current.isConnected=false;
    const nodes=new Map(),root={isConnected:true,writes:[],_html:content,textContent:'',className:loading?'message-jobs':'',querySelector:selector=>nodes.get(selector)||null,actions:[],retries:[],resolutions:[],targetInputs:[],accountInputs:[],allTargets:[]};
    const controls=(selector,items)=>selector.includes(':checked')?items.filter(input=>input.checked):items;
    Object.defineProperty(root,'innerHTML',{get:()=>root._html,set(value){root.writes.push(value);root._html=value;
      if(value.includes('id="message-job-form"')){
        for(const selector of ['#message-job-form','#job-add-text','#job-message-list','#job-add-media','#job-media-dropzone','#job-media-list','#job-media-state','#job-save-result','#job-refresh-error','#job-refresh','#message-jobs-storage','#message-jobs-list','#modal-error','#job-save','#job-editing-state','#job-cancel-edit','#message-jobs-capability','#job-target-state','#job-target-refresh','section.message-jobs'])nodes.set(selector,node());
        if(value.includes('id="job-account-options"'))nodes.set('#job-account-options',node());
        const all=[...parseControls(value,'input'),...parseControls(value,'textarea'),...parseControls(value,'select')],form=nodes.get('#message-job-form'),fields=new Map(all.filter(value=>value.name).map(value=>[value.name,value]));
        root.accountInputs=all.filter(value=>Object.hasOwn(value.dataset,'jobAccount'));root.allTargets=all.filter(value=>Object.hasOwn(value.dataset,'allTargets'));
        for(const kind of ['contact','group']){
          let markup=value.match(new RegExp('<div data-target-kind="'+kind+'">([\\s\\S]*?)<\\/div>'))?.[1]||'';
          const target=node();Object.defineProperty(target,'innerHTML',{get:()=>markup,set(value){markup=value;root.targetInputs=root.targetInputs.filter(input=>input.kind!==kind);root.targetInputs.push(...parseControls(value,'input').map(input=>Object.assign(input,{kind})));}});target.innerHTML=markup;nodes.set(`[data-target-kind="${kind}"]`,target);
        }
        const messages=nodes.get('#job-message-list');messages.append(node('label',{children:all.filter(value=>Object.hasOwn(value.dataset,'jobText'))}));
        form.fields=fields;form.elements={namedItem:name=>fields.get(name)};form.reportValidity=()=>[...fields.values(),...descendants(messages)].every(value=>!value.required||!!value.value);form.querySelectorAll=selector=>selector.startsWith('[data-job-text]')?descendants(messages).filter(value=>Object.hasOwn(value.dataset,'jobText')):selector.startsWith('[data-job-account]')?controls(selector,root.accountInputs):selector.startsWith('[data-job-target]')?controls(selector,root.targetInputs):[];
        const list=nodes.get('#message-jobs-list');Object.defineProperty(list,'innerHTML',{get:()=>list.children.map(row=>'<article>'+row.innerHTML+'</article>').join('')});
        for(const [key,attribute]of [['actions','jobCommand'],['retries','jobRetryFailed'],['resolutions','resolveJob']])Object.defineProperty(root,key,{get:()=>descendants(list).filter(value=>Object.hasOwn(value.dataset,attribute))});
      }
    }});
    root.nodes=nodes;root.loading=loading;current=root;roots.push(root);for(const observer of observers)queueMicrotask(()=>observer.callback());return root;
  }
  const document={querySelector(selector){queryCount++;queries.push(selector);if(selector==='#modal')return modal;if(selector==='#message-jobs-loading')return current?.loading?current:null;return current?.nodes.get(selector)||null;},querySelectorAll:selector=>selector==='[data-job-command]'?current.actions:selector==='[data-job-retry-failed]'?current.retries:selector==='[data-resolve-job]'?current.resolutions:selector==='[data-all-targets]'?current.allTargets:selector.startsWith('[data-target-kind=')?current.targetInputs.filter(input=>input.kind===selector.match(/"([^"]+)"/)[1]):selector.startsWith('[data-job-target]')?current.targetInputs.filter(input=>!selector.includes(':checked')||input.checked):[],createElement:tag=>node(tag)};
  const window={free:{addDroppedTaskMedia,onMessageJobs(listener){subscriptions.push(listener);let called=false;return()=>{if(!called){called=true;unsubscribed.push(listener);}};}}};
  class TestFormData{constructor(form){this.form=form;}get(name){return this.form.elements.namedItem(name)?.value||'';}}
  class TestMutationObserver{constructor(callback){this.callback=callback;}observe(){observers.add(this);}disconnect(){observers.delete(this);}}
  vm.runInNewContext(source,{window,document,crypto:{randomUUID:()=>`public-dialog-${++modalCount}`},Date,FormData:TestFormData,MutationObserver:TestMutationObserver,console,setTimeout:(callback,delay)=>{const id=++timerSequence;timers.set(id,{callback,delay});return id;},clearTimeout:id=>timers.delete(id),requestAnimationFrame:callback=>{frames.set(++frameSequence,callback);return frameSequence;},cancelAnimationFrame:id=>frames.delete(id)},{filename:'src/renderer/message-jobs.js'});
  const paint=()=>{for(const [id,callback]of [...frames]){frames.delete(id);callback();}};
  const progress=(value,{paint:draw=true,listener=0}={})=>{
    let delta=value;
    if(!value.removed){const ids=new Set(value.jobs.map(job=>job.id));delta={subscriptionId,revision:++revision,jobs:value.jobs,removed:[...knownIds].filter(id=>!ids.has(id)),runtime:value.runtime};knownIds=ids;}
    else revision=Math.max(revision,value.revision);
    subscriptions[listener](structuredClone(delta));if(draw)paint();
  };
  const open=(id,extra={})=>window.FreeMessageJobs.open({account:account(id),accounts:[account(id)],kind:'broadcast',invoke:async(action,input)=>{calls.push({action,input});if(action==='getMessageJobs'&&input?.subscriptionId)subscriptionId=input.subscriptionId;const result=await invoke(action,input);if(action==='getMessageJobs'){knownIds=new Set(result.jobs.map(job=>job.id));return {...structuredClone(result),revision:result.revision??revision,...(input?.subscriptionId?{subscriptionId:input.subscriptionId}:{})};}return result;},showModal:async(title,content)=>{if(!acceptModal)return false;replace(content,{loading:true});return true;},escapeHTML:value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char])),toast:value=>toasts.push(value),...extra});
  const row=id=>current.nodes.get('#message-jobs-list').children.find(value=>value.dataset.jobRecord===id);
  const expand=id=>{const details=row(id).details;details.open=true;details.ontoggle();};
  return {calls,queries,roots,modal,subscriptions,toasts,unsubscribed,frames,timers,runTimer:async()=>{const first=timers.entries().next().value;if(first){timers.delete(first[0]);await first[1].callback();}},paint,progress,open,replace,document,row,expand,field:name=>current.nodes.get('#message-job-form').elements.namedItem(name),action:(command,id)=>current.actions.find(value=>value.dataset.jobCommand===command&&(!id||value.dataset.jobId===id)),get current(){return current;},get queryCount(){return queryCount;},get subscriptionId(){return subscriptionId;},window};
}

test('showModal 拒绝后不读取IPC、不访问或改写现有DOM、不取消其他订阅',async()=>{
  const ui=harness({acceptModal:false});let oldUnsubscribe=0;
  ui.window.FreeMessageJobs.unsubscribe=()=>oldUnsubscribe++;
  const existing=ui.replace('<form id="unrelated-form">Unsaved public fixture</form>');
  await ui.open('A');
  assert.deepEqual(ui.calls,[]);assert.equal(ui.queryCount,0);assert.equal(oldUnsubscribe,0);
  assert.deepEqual(existing.writes,[]);assert.equal(existing.isConnected,true);
  assert.deepEqual(ui.modal.dataset,{existing:'preserve'});assert.equal(ui.subscriptions.length,0);
});

test('慢账号A对象回执不覆盖已完成打开的账号B，A不继续读取任务或绑定事件',async()=>{
  const slow=deferred(),ui=harness({invoke:(action,input)=>action==='messageTargets'&&input.accountId==='A'?slow.promise:action==='messageTargets'?targets():emptySnapshot()});
  const openA=ui.open('A');await flush();const rootA=ui.current;
  await ui.open('B');const rootB=ui.current,htmlB=rootB.innerHTML,datasetB={...ui.modal.dataset};
  assert.match(htmlB,/Public fixture B/);assert.equal(ui.subscriptions.length,1);
  slow.resolve(targets());await openA;
  assert.equal(ui.current,rootB);assert.equal(rootB.innerHTML,htmlB);assert.deepEqual(ui.modal.dataset,datasetB);
  assert.deepEqual(rootA.writes,[]);assert.equal(rootA.isConnected,false);
  assert.equal(ui.calls.filter(call=>call.action==='getMessageJobs').length,1);assert.equal(ui.subscriptions.length,1);
  assert.equal(ui.modal.listeners.length,1);assert.deepEqual(ui.toasts,[]);
});

test('慢任务快照返回时若已换其他表单，不改其内容、dataset、错误或事件',async()=>{
  const slow=deferred(),ui=harness({invoke:action=>action==='messageTargets'?targets():slow.promise});
  const opening=ui.open('A');await flush();const oldRoot=ui.current;
  assert.deepEqual(ui.calls.map(call=>call.action),['messageTargets','getMessageJobs']);
  const other=ui.replace('<form id="other-form">Keep unsaved public values</form>');
  const dataset={...ui.modal.dataset};slow.resolve(emptySnapshot());await opening;
  assert.equal(ui.current,other);assert.deepEqual(other.writes,[]);assert.deepEqual(oldRoot.writes,[]);
  assert.deepEqual(ui.modal.dataset,dataset);assert.equal(ui.subscriptions.length,1);assert.equal(ui.unsubscribed.length,1);assert.equal(ui.modal.listeners.length,1);
  assert.equal(ui.calls.filter(call=>call.action==='unsubscribeMessageJobs').length,1,'the provisional listener must release its main-process subscription');
});

test('旧弹窗请求失败只终止旧请求，不把错误写入后打开的B弹窗',async()=>{
  const slow=deferred(),ui=harness({invoke:(action,input)=>action==='messageTargets'&&input.accountId==='A'?slow.promise:action==='messageTargets'?targets():emptySnapshot()});
  const openA=ui.open('A');await flush();const rootA=ui.current;
  await ui.open('B');const rootB=ui.current,htmlB=rootB.innerHTML;
  slow.reject(new Error('public obsolete failure'));await openA;
  assert.equal(rootA.textContent,'');assert.equal(rootB.textContent,'');assert.equal(rootB.innerHTML,htmlB);
  assert.equal(ui.subscriptions.length,1);assert.deepEqual(ui.toasts,[]);
});

test('仍属当前弹窗的加载失败明确显示错误，不伪造对象或保存成功',async()=>{
  const ui=harness({invoke:async action=>{if(action==='messageTargets')throw new Error('public fixture load failed');return emptySnapshot();}});
  await ui.open('A');
  assert.match(ui.current.nodes.get('#job-target-state').textContent,/读取失败.*public fixture load failed/);assert.ok(ui.current.nodes.get('#job-target-refresh'));assert.equal(ui.current.targetInputs.length,0);
  assert.equal(ui.calls.length,2);assert.equal(ui.subscriptions.length,1);assert.deepEqual(ui.toasts,[]);assert.equal(ui.timers.size,0);
});

const savedJob=(extra={})=>({id:'public-job',accountId:'B',platform:'whatsapp',ownerId:'public-owner-B',kind:'cron',title:'Public scheduled job',status:'paused',execTime:new Date(2030,0,2,9,35).getTime(),outTime:new Date(2030,0,2,11,45,12,345).getTime(),specifiedDate:'2030-01-02',hours:9,minutes:35,stepMin:5,stepMax:15,sendType:'scheduled',dailySend:'everyDay',messageList:['Public first message','Public second message'],mediaList:[],members:[{uid:'loaded-peer',status:'waiting'},{uid:'manual-peer',status:'waiting'}],...extra});
const jobSnapshot=jobs=>({runtime:{halted:false,activeAccountIds:[]},jobs});
const originalTargets=id=>({ready:true,ownerId:'public-owner-'+id,targets:[{uid:'loaded-peer',name:'Public peer',kind:'contact'}]});
const submit=ui=>{const form=ui.current.nodes.get('#message-job-form');return form.onsubmit({currentTarget:form,preventDefault(){}});};

const groupTargets=(items,extra={})=>({ready:true,targetState:'ready',ownerId:'public-owner-A',targets:items.map(([uid,name,selectable=true])=>({uid,name,kind:'group',selectable,...(!selectable?{reasonCode:'target-send-forbidden'}:{})})),...extra});
const refreshTargets=ui=>ui.current.nodes.get('#job-target-refresh').onclick();

test('群列表同步未完有限补读，群稍后出现时更新且不丢输入草稿',async()=>{
  let snapshot=groupTargets([],{ready:false,targetState:'loading',code:'session-not-synchronized'});
  const ui=harness({invoke:async action=>action==='messageTargets'?snapshot:emptySnapshot()});await ui.open('A');
  ui.field('title').value='Public retained draft';assert.match(ui.current.nodes.get('#job-target-state').textContent,/正在加载/);assert.equal(ui.timers.size,1);
  snapshot=groupTargets([['100@g.us','Public late group']]);await ui.runTimer();
  assert.match(ui.current.nodes.get('[data-target-kind="group"]').innerHTML,/Public late group/);assert.equal(ui.field('title').value,'Public retained draft');assert.equal(ui.timers.size,0);
  assert.deepEqual(ui.calls.filter(value=>value.action==='messageTargets').map(value=>value.input.ownerId),[undefined,'public-owner-A']);assert.ok(!ui.calls.some(value=>/save|Action/.test(value.action)));
});

test('群列表补读最多三次，只在同步或资料未就绪时执行，关闭立即清理',async()=>{
  const pending=groupTargets([],{ready:false,targetState:'loading',code:'session-not-synchronized'}),ui=harness({invoke:async action=>action==='messageTargets'?pending:emptySnapshot()});await ui.open('A');
  for(const delay of [1000,2000,4000]){assert.equal([...ui.timers.values()][0].delay,delay);await ui.runTimer();}
  assert.equal(ui.calls.filter(value=>value.action==='messageTargets').length,4);assert.equal(ui.timers.size,0);assert.match(ui.current.nodes.get('#job-target-state').textContent,/稍后点击刷新/);
  await refreshTargets(ui);assert.equal(ui.timers.size,1);ui.modal.close();assert.equal(ui.timers.size,0);
});

test('刷新按群ID保留选择，同名和重排不换群，保存携带原列表账号身份',async()=>{
  let snapshot=groupTargets([['100@g.us','Same name'],['200@g.us','Same name']]);
  const ui=harness({invoke:async action=>action==='messageTargets'?snapshot:emptySnapshot()});await ui.open('A');ui.current.targetInputs.find(value=>value.value==='200@g.us').checked=true;
  snapshot=groupTargets([['200@g.us','Renamed selected group'],['300@g.us','Same name'],['100@g.us','Same name']]);await refreshTargets(ui);
  assert.deepEqual(ui.current.targetInputs.filter(value=>value.checked).map(value=>value.value),['200@g.us']);
  ui.current.nodes.get('#job-message-list').children[0].children[0].value='Public exact group message';await submit(ui);
  const saved=ui.calls.find(value=>value.action==='saveMessageJob');assert.deepEqual([...saved.input.targets],['200@g.us']);assert.deepEqual({...saved.input.targetSource},{accountId:'A',ownerId:'public-owner-A'});
});

test('群列表移除已选群时保留不可发送行并阻止保存，不能偷偷删选中或替换目标',async()=>{
  let snapshot=groupTargets([['100@g.us','Public selected group']]);const ui=harness({invoke:async action=>action==='messageTargets'?snapshot:emptySnapshot()});await ui.open('A');ui.current.targetInputs[0].checked=true;
  snapshot=groupTargets([['200@g.us','Public different group']]);await refreshTargets(ui);const selected=ui.current.targetInputs.find(value=>value.value==='100@g.us');assert.equal(selected.checked,true);assert.equal(selected.disabled,false);
  ui.current.nodes.get('#job-message-list').children[0].children[0].value='Public preserve target';await submit(ui);assert.ok(!ui.calls.some(value=>value.action==='saveMessageJob'));assert.match(ui.current.nodes.get('#modal-error').textContent,/不可发送.*100@g.us/);selected.checked=false;selected.onchange();assert.equal(selected.disabled,true);ui.current.targetInputs.find(value=>value.value==='200@g.us').checked=true;await submit(ui);assert.deepEqual([...ui.calls.find(value=>value.action==='saveMessageJob').input.targets],['200@g.us']);
});

test('刷新失败保留群和选择，明确报错且不把旧选择当作新验证成功',async()=>{
  let fail=false;const ui=harness({invoke:async action=>{if(action==='messageTargets'){if(fail)throw Error('Public target refresh error');return groupTargets([['100@g.us','Public retained group']]);}return emptySnapshot();}});await ui.open('A');ui.current.targetInputs[0].checked=true;fail=true;await refreshTargets(ui);
  assert.equal(ui.current.targetInputs[0].checked,true);assert.equal(ui.current.targetInputs[0].disabled,false);assert.match(ui.current.nodes.get('#job-target-state').textContent,/读取失败.*Public target refresh error/);assert.equal(ui.timers.size,0);
  fail=false;await refreshTargets(ui);assert.equal(ui.current.targetInputs[0].checked,true);assert.equal(ui.current.targetInputs[0].disabled,false);
});

test('部分对象失败或资料未就绪不妨碍已核对的群；全选跳过禁止发送项',async()=>{
  for(const extra of [{targetState:'loading',code:'target-details-pending'},{targetState:'error',code:'target-read-failed',failedCount:1}]){
    const ui=harness({invoke:async action=>action==='messageTargets'?groupTargets([['100@g.us','Public ready group'],['200@g.us','Public unavailable',false]],extra):emptySnapshot()});await ui.open('A');
    const all=ui.current.allTargets.find(value=>value.dataset.allTargets==='group');all.checked=true;all.onchange();assert.deepEqual(ui.current.targetInputs.filter(value=>value.checked).map(value=>value.value),['100@g.us']);assert.equal(ui.current.targetInputs[0].disabled,false);assert.equal(ui.current.targetInputs[1].disabled,true);ui.modal.close();
  }
});

test('群列表刷新迟到不覆盖新弹窗，换登录身份的结果不能替换旧列表',async()=>{
  const gate=deferred();let reads=0;const ui=harness({invoke:async(action,input)=>action==='messageTargets'?(input.accountId==='A'&&++reads>1?gate.promise:groupTargets([[input.accountId==='A'?'100@g.us':'200@g.us','Public '+input.accountId]])):emptySnapshot()});await ui.open('A');const pending=refreshTargets(ui);await flush();await ui.open('B');const current=ui.current;gate.resolve(groupTargets([['999@g.us','Public stale group']]));await pending;assert.equal(ui.current,current);assert.doesNotMatch(current.innerHTML,/Public stale group/);
  let changed=false;const next=harness({invoke:async action=>action==='messageTargets'?groupTargets([['100@g.us','Public original']],{ownerId:changed?'public-new-owner':'public-owner-A'}):emptySnapshot()});await next.open('A');next.current.targetInputs[0].checked=true;changed=true;await refreshTargets(next);assert.match(next.current.nodes.get('#job-target-state').textContent,/登录账号已变化/);assert.equal(next.current.targetInputs[0].disabled,false);assert.equal(next.current.targetInputs[0].checked,true);next.current.targetInputs[0].checked=false;next.current.targetInputs[0].onchange();assert.equal(next.current.targetInputs[0].disabled,true);
});

test('任务进度刷新不重复扫描大型群列表或发起对象读取',async()=>{
  let reads=0;const snapshot=groupTargets(Array.from({length:2000},(_,i)=>[(10000+i)+'@g.us','Public group '+i]));for(const item of snapshot.targets){const kind=item.kind;Object.defineProperty(item,'kind',{get(){reads++;return kind;}});}
  const ui=harness({invoke:async action=>action==='messageTargets'?snapshot:emptySnapshot()});await ui.open('A');reads=0;
  for(let i=0;i<20;i++)ui.progress({jobs:[],runtime:{halted:false,activeAccountIds:[]}});
  assert.equal(reads,0);assert.equal(ui.calls.filter(value=>value.action==='messageTargets').length,1);assert.equal(ui.timers.size,0);
});

test('群列表补读遇到保存中的短暂占用会在保存结束后恢复，仍有次数上限',async()=>{
  const gate=deferred();let current=groupTargets([['100@g.us','Public ready group']],{targetState:'loading',code:'target-details-pending'});
  const ui=harness({invoke:async action=>action==='messageTargets'?current:action==='saveMessageJob'?gate.promise:emptySnapshot()});await ui.open('A');ui.current.targetInputs[0].checked=true;ui.current.nodes.get('#job-message-list').children[0].children[0].value='Public selected group';
  const saving=submit(ui);await flush();await ui.runTimer();assert.equal(ui.calls.filter(value=>value.action==='messageTargets').length,1);assert.equal(ui.timers.size,0);
  gate.resolve(savedJob({accountId:'A',ownerId:'public-owner-A'}));await saving;assert.equal(ui.timers.size,1);
  current=groupTargets([['100@g.us','Public ready group'],['200@g.us','Public loaded later']]);await ui.runTimer();assert.equal(ui.calls.filter(value=>value.action==='messageTargets').length,2);assert.equal(ui.current.targetInputs.length,2);assert.equal(ui.timers.size,0);
});

test('定时任务编辑重读原账号/owner并回填目标、全部消息和毫秒计划，保存固定原账号且仍暂停',async()=>{
  const original=savedJob({mediaList:[{path:'public-fixture.png',type:'image'}]}),snapshot=jobSnapshot([original]);
  const ui=harness({invoke:async(action,input)=>action==='messageTargets'?originalTargets(input.accountId):action==='getMessageJobs'?snapshot:{ok:true}});
  await ui.open('A',{kind:'cron',accounts:[account('A'),account('B')]});
  assert.equal(ui.current.className,'','Outer loading wrapper must not retain the inner padding class without classList');
  ui.field('title').value='Public unsaved create draft';ui.field('manualInput').value='create-peer';
  await ui.action('edit','public-job').onclick();
  assert.equal(ui.calls.filter(value=>value.action==='messageTargets').at(-1).input.accountId,'B');
  assert.equal(ui.field('title').value,original.title);assert.equal(ui.field('manualInput').value,'manual-peer');assert.equal(ui.field('time').value,'09:35');assert.equal(ui.field('dailySend').value,'everyDay');assert.equal(new Date(ui.field('outTime').value).getTime(),original.outTime);
  const form=ui.current.nodes.get('#message-job-form');assert.deepEqual(form.querySelectorAll('[data-job-text]').map(value=>value.value),original.messageList);assert.equal(form.querySelectorAll('[data-job-target]:checked')[0].value,'loaded-peer');
  ui.field('title').value='Public edited title';await submit(ui);
  const update=ui.calls.find(value=>value.action==='updateMessageJob');assert.ok(update);assert.equal(update.input.id,original.id);assert.equal(update.input.accountId,'B');assert.equal(update.input.kind,'cron');assert.equal(update.input.accountIds,undefined);assert.deepEqual([...update.input.targets],['loaded-peer','manual-peer']);assert.deepEqual([...update.input.messageList],original.messageList);assert.equal(update.input.outTime,original.outTime);assert.deepEqual(update.input.mediaList,original.mediaList);
  assert.equal(ui.field('title').value,'Public unsaved create draft');assert.equal(ui.field('manualInput').value,'create-peer');assert.match(ui.toasts.at(-1),/修改已保存为暂停/);assert.ok(!ui.calls.some(value=>value.action==='messageJobAction'));
});

test('群发编辑即使当前为另一账号也固定原实例，不走多实例分配；取消恢复创建草稿',async()=>{
  const original=savedJob({kind:'broadcast',sendType:'immediately',dailySend:'once'}),snapshot=jobSnapshot([original]);
  const ui=harness({invoke:async(action,input)=>action==='messageTargets'?originalTargets(input.accountId):action==='getMessageJobs'?snapshot:{ok:true}});
  await ui.open('A',{accounts:[account('A'),account('B')]});ui.field('title').value='Public create draft';
  await ui.action('edit').onclick();assert.equal(ui.current.nodes.get('#job-account-options').hidden,true);assert.ok(ui.current.accountInputs.every(value=>value.disabled));assert.deepEqual(ui.current.accountInputs.filter(value=>value.checked).map(value=>value.value),['B']);
  ui.current.accountInputs.forEach(value=>value.checked=true);await submit(ui);
  const update=ui.calls.find(value=>value.action==='updateMessageJob');assert.equal(update.input.accountId,'B');assert.equal(update.input.accountIds,undefined);assert.equal(update.input.sendType,'immediately');assert.equal(update.input.dailySend,'once');assert.ok(!ui.calls.some(value=>value.action==='saveDistributedMessageJobs'));
  await ui.action('edit').onclick();ui.field('title').value='Discard only edit draft';ui.current.nodes.get('#job-cancel-edit').onclick();assert.equal(ui.field('title').value,'Public create draft');assert.equal(ui.current.nodes.get('#job-account-options').hidden,false);assert.ok(ui.current.accountInputs.every(value=>!value.disabled));assert.deepEqual(ui.current.accountInputs.filter(value=>value.checked).map(value=>value.value),['A']);
});

test('复制cron/broadcast只传原任务ID，不借当前表单迁移账号或自动开始',async()=>{
  for(const kind of ['cron','broadcast']){
    const original=savedJob({kind,status:'complete',members:[{uid:'loaded-peer',status:'complete',submitted:true}]}),snapshot=jobSnapshot([original]);
    const ui=harness({invoke:async(action,input)=>action==='messageTargets'?originalTargets(input.accountId):action==='getMessageJobs'?snapshot:{...original,id:'public-copy',status:'paused'}});
    await ui.open('A',{kind,accounts:[account('A'),account('B')]});assert.equal(ui.action('edit'),undefined);ui.field('title').value='Must not copy current form';await ui.action('copy').onclick();
    const copies=ui.calls.filter(value=>value.action==='copyMessageJob');assert.equal(copies.length,1);assert.deepEqual(Object.keys(copies[0].input),['id']);assert.equal(copies[0].input.id,original.id);assert.ok(!ui.calls.some(value=>['saveMessageJob','saveDistributedMessageJobs','messageJobAction'].includes(value.action)));assert.match(ui.toasts.at(-1),/新的暂停任务.*原账号/);
  }
});

test('只有明确fail/submitted=false成员出现单项重试，重置后任务仍暂停；未明结果保留核对入口',async()=>{
  const original=savedJob({status:'blocked',members:[{uid:'retry-peer',status:'fail',submitted:false},{uid:'unknown-fail',status:'fail',submitted:null},{uid:'uncertain-peer',status:'uncertain',submitted:null},{uid:'complete-peer',status:'complete',submitted:true}]}),snapshot=jobSnapshot([original]);
  const ui=harness({invoke:async(action,input)=>action==='messageTargets'?originalTargets(input.accountId):action==='getMessageJobs'?snapshot:{ok:true}});await ui.open('A',{accounts:[account('A'),account('B')]});
  ui.expand(original.id);
  assert.equal(ui.current.retries.length,1);assert.equal(ui.current.retries[0].dataset.uid,'retry-peer');assert.equal(ui.current.resolutions.length,1);assert.equal(ui.current.resolutions[0].dataset.uid,'uncertain-peer');
  await ui.current.retries[0].onclick();const retry=ui.calls.find(value=>value.action==='messageJobAction');assert.equal(retry.input.command,'retryFailed');assert.equal(retry.input.id,original.id);assert.equal(retry.input.uid,'retry-peer');assert.match(ui.toasts.at(-1),/保持暂停/);assert.ok(!ui.calls.some(value=>value.input?.command==='start'||value.input?.command==='resume'));
  const stale=ui.current.retries[0],changed=jobSnapshot([{...original,members:original.members.map(value=>value.uid==='retry-peer'?{...value,status:'uncertain',submitted:null}:value)}]);ui.progress(changed);await stale.onclick();assert.equal(ui.calls.filter(value=>value.action==='messageJobAction').length,1);assert.match(ui.current.nodes.get('#modal-error').textContent,/仅明确未提交/);
});

test('逐附件回执显示已确认与未明及本地同步状态，已知部分提交禁止整批未提交重试且文件名转义',async()=>{
  const original=savedJob({status:'blocked',mediaList:[{name:'<img onerror=public-test>.png'},{name:'second.mp4'}],members:[{uid:'partial-peer',status:'uncertain',submitted:null,mediaResults:[{index:0,assetId:'public-a',status:'submitted',messageId:'public-message',localUpdateState:'pending',localUpdateId:'public-op:0'},{index:1,assetId:'public-b',status:'uncertain'}]}]}),snapshot=jobSnapshot([original]);
  const ui=harness({invoke:async(action,input)=>action==='messageTargets'?originalTargets(input.accountId):action==='getMessageJobs'?snapshot:{ok:true}});await ui.open('A',{accounts:[account('A'),account('B')]});
  ui.expand(original.id);
  const markup=ui.current.nodes.get('#message-jobs-list').innerHTML;
  assert.match(markup,/原站已确认提交/);assert.match(markup,/second\.mp4 · 提交结果未明/);assert.match(markup,/回执时网页显示同步待确认/);assert.match(markup,/已有附件确认提交/);assert.match(markup,/<option value="not-submitted" disabled>/);assert.equal(ui.current.retries.length,0);
  assert.equal(markup.includes('<img onerror=public-test>'),false);assert.match(markup,/&lt;img onerror=public-test&gt;\.png/);
});

test('编辑owner变更/任务开始和旧弹窗迟到回执不覆盖当前草稿，读取期间禁止保存错任务',async()=>{
  const original=savedJob(),snapshot=jobSnapshot([original]),slow=deferred();
  const ui=harness({invoke:async(action,input)=>action==='messageTargets'?(input.accountId==='B'?slow.promise:originalTargets('A')):action==='getMessageJobs'?snapshot:{ok:true}});
  await ui.open('A',{accounts:[account('A'),account('B')]});ui.field('title').value='Public draft to preserve';const editing=ui.action('edit').onclick();await flush();assert.equal(ui.current.nodes.get('#job-save').disabled,true);await submit(ui);assert.ok(!ui.calls.some(value=>value.action==='saveMessageJob'));
  slow.resolve({...originalTargets('B'),ownerId:'different-owner'});await editing;assert.equal(ui.field('title').value,'Public draft to preserve');assert.match(ui.current.nodes.get('#modal-error').textContent,/登录身份已变化/);assert.equal(ui.current.nodes.get('#job-save').disabled,false);
  const late=deferred(),next=harness({invoke:async(action,input)=>action==='messageTargets'?(input.accountId==='B'?late.promise:originalTargets('A')):action==='getMessageJobs'?snapshot:{ok:true}});await next.open('A',{accounts:[account('A'),account('B')]});const request=next.action('edit').onclick();await flush();const replacement=next.replace('<form id="unrelated-form">Keep other draft</form>');late.resolve(originalTargets('B'));await request;assert.deepEqual(replacement.writes,[]);assert.deepEqual(next.toasts,[]);
});

const mediaItem=(id,extra={})=>({id:'public-item-'+id,assetId:id,name:id+'.png',type:'image/png',size:32,legacy:false,available:true,previewable:true,previewUrl:'free-media://public-fixture/'+id,...extra});
const mediaCards=ui=>ui.current.nodes.get('#job-media-list').children;
const mediaButton=ui=>ui.current.nodes.get('#job-add-media');
const removeMedia=(ui,index)=>mediaCards(ui)[index].children.find(value=>value.tagName==='BUTTON');
const mediaNames=ui=>mediaCards(ui).map(card=>card.children.find(value=>value.className==='message-job-media-name').textContent);

function mediaService({jobs=[],choose=async()=>mediaItem('public-asset'),intercept}={}){
  const drafts=new Map();let sequence=0;
  const copy=value=>JSON.parse(JSON.stringify(value));
  const snapshot=value=>copy(value);
  const invoke=async(action,input)=>{
    if(intercept){const answer=intercept(action,input,drafts);if(answer!==undefined)return answer;}
    if(action==='messageTargets')return originalTargets(input.accountId);
    if(action==='getMessageJobs')return jobSnapshot(jobs);
    if(action==='openTaskMediaDraft'){
      const job=jobs.find(value=>value.id===input.jobId),draftId='public-media-draft-'+(++sequence);
      const mediaList=(job?.mediaList||[]).map((item,index)=>item.assetId?{...copy(item),...(item.available&&item.previewable?{previewUrl:'free-media://public-fixture/'+item.assetId}:{})}:{...copy(item),id:'public-legacy-'+index,legacy:true,available:false});
      const draft={draftId,accountId:input.accountId,mediaList};drafts.set(draftId,draft);return snapshot(draft);
    }
    if(action==='addTaskMedia'){
      const draft=drafts.get(input.draftId),item=await choose(input,draft);
      if(!drafts.has(input.draftId))throw new Error('public obsolete draft closed');
      if(item)draft.mediaList.push(copy(item));return {...snapshot(draft),...(item?{}:{cancelled:true})};
    }
    if(action==='removeTaskMedia'){
      const draft=drafts.get(input.draftId);draft.mediaList=draft.mediaList.filter(value=>value.id!==input.itemId);return snapshot(draft);
    }
    if(action==='closeTaskMediaDraft'){drafts.delete(input.draftId);return {closed:true};}
    return {ok:true};
  };
  return {invoke,drafts};
}

test('空表单懒建媒体草稿；文本或媒体二选一校验不依赖首条required',async()=>{
  const service=mediaService(),ui=harness({invoke:service.invoke});await ui.open('A');
  assert.ok(!ui.calls.some(value=>/TaskMedia|addTaskMedia|removeTaskMedia/.test(value.action)));
  const fields=ui.current.nodes.get('#message-job-form').querySelectorAll('[data-job-text]');assert.equal(fields[0].required,false);
  await submit(ui);assert.match(ui.current.nodes.get('#modal-error').textContent,/消息内容或媒体/);assert.ok(!ui.calls.some(value=>value.action==='saveMessageJob'));
  fields[0].value='Public original caption';await submit(ui);assert.equal(ui.calls.find(value=>value.action==='saveMessageJob').input.mediaDraftId,undefined);assert.equal(service.drafts.size,0);
});

test('同一原任务媒体区追加图片和视频、保持顺序、取消选择不变、按id删除且只使用可信预览URL',async()=>{
  const selections=[mediaItem('first'),null,mediaItem('second',{name:'Public clip.mp4',type:'video/mp4'})],service=mediaService({choose:async()=>selections.shift()}),ui=harness({invoke:service.invoke});await ui.open('A',{kind:'cron'});
  await mediaButton(ui).onclick();assert.deepEqual(mediaNames(ui),['first.png']);
  const firstPreview=mediaCards(ui)[0].children[0];assert.equal(firstPreview.tagName,'IMG');assert.equal(firstPreview.src,'free-media://public-fixture/first');assert.equal(firstPreview.alt,'first.png');
  await mediaButton(ui).onclick();assert.deepEqual(mediaNames(ui),['first.png']);
  await mediaButton(ui).onclick();assert.deepEqual(mediaNames(ui),['first.png','Public clip.mp4']);
  const video=mediaCards(ui)[1].children[0];assert.equal(video.tagName,'VIDEO');assert.equal(video.controls,true);assert.equal(video.preload,'metadata');
  assert.equal(ui.calls.filter(value=>value.action==='openTaskMediaDraft').length,1);assert.deepEqual(Object.keys(ui.calls.find(value=>value.action==='addTaskMedia').input),['draftId']);
  await removeMedia(ui,0).onclick();assert.deepEqual(mediaNames(ui),['Public clip.mp4']);assert.equal(ui.calls.find(value=>value.action==='removeTaskMedia').input.itemId,'public-item-first');assert.notEqual(ui.calls.find(value=>value.action==='removeTaskMedia').input.itemId,'first');
  assert.ok(!ui.current.innerHTML.includes('type="file"'),'Renderer must use the native picker instead of reading file paths');
});

test('媒体忙碌和保存失败只更新按钮状态，不重建原图片视频或打断预览',async()=>{
  const pendingImport=deferred(),pendingSave=deferred(),selections=[mediaItem('first'),mediaItem('clip',{type:'video/mp4'}),pendingImport.promise];
  const service=mediaService({choose:()=>selections.shift(),intercept:action=>action==='saveMessageJob'?pendingSave.promise:undefined}),ui=harness({invoke:service.invoke});
  await ui.open('A');await mediaButton(ui).onclick();await mediaButton(ui).onclick();
  const previews=mediaCards(ui).map(card=>card.children[0]);previews[1].currentTime=3;
  const assertPreviews=disabled=>{
    for(let index=0;index<previews.length;index++){
      assert.equal(mediaCards(ui)[index].children[0],previews[index],'button-only state changes must not reload the preview');
      assert.equal(removeMedia(ui,index).disabled,disabled);
    }
    assert.equal(previews[1].currentTime,3);assert.equal(mediaButton(ui).disabled,disabled);
  };
  const adding=mediaButton(ui).onclick();await flush();
  try{assertPreviews(true);}finally{pendingImport.reject(new Error('Public import failure'));await adding;}
  assertPreviews(false);assert.match(ui.current.nodes.get('#modal-error').textContent,/Public import failure|媒体文件导入失败/);
  ui.field('manualInput').value='public-peer';const saving=submit(ui);await flush();
  try{assertPreviews(true);}finally{pendingSave.reject(new Error('Public save failure'));await saving;}
  assertPreviews(false);assert.match(ui.current.nodes.get('#modal-error').textContent,/Public save failure/);
});

test('媒体-only可经单实例/多实例保存，payload只传草稿ID，caption原文保留且保存即释放草稿',async()=>{
  for(const distributed of [false,true]){
    const service=mediaService(),ui=harness({invoke:service.invoke});await ui.open('A',{accounts:[account('A'),account('B')]});await mediaButton(ui).onclick();
    ui.field('manualInput').value='public-peer';
    ui.current.accountInputs.forEach(value=>value.checked=distributed||value.value==='B');
    await submit(ui);
    const save=ui.calls.find(value=>value.action===(distributed?'saveDistributedMessageJobs':'saveMessageJob'));assert.ok(save);assert.equal(save.input.mediaDraftId,'public-media-draft-1');assert.equal(save.input.mediaList,undefined);assert.deepEqual([...save.input.messageList],['']);assert.equal(save.input.accountId,distributed?'A':'B');
    assert.deepEqual([...save.input.accountIds||[]],distributed?['A','B']:[]);assert.equal(service.drafts.size,0);assert.deepEqual(mediaNames(ui),[]);assert.match(ui.toasts.at(-1),/已保存为暂停/);assert.ok(!ui.calls.some(value=>value.input?.command==='start'||value.input?.command==='resume'));
  }
  const service=mediaService(),ui=harness({invoke:service.invoke});await ui.open('A');await mediaButton(ui).onclick();
  const original='  Public caption\n原文不自动翻译  ';ui.current.nodes.get('#message-job-form').querySelectorAll('[data-job-text]')[0].value=original;await submit(ui);
  assert.equal(ui.calls.find(value=>value.action==='saveMessageJob').input.messageList[0],original);assert.ok(!ui.calls.some(value=>value.action==='translate'));
});

test('创建媒体稿与原任务编辑独立，取消恢复创建稿且不别名修改任务；保存修改使用原账号draft',async()=>{
  const original=savedJob({mediaList:[mediaItem('saved-asset')]}),before=JSON.stringify(original),selections=[mediaItem('creation-asset'),mediaItem('edit-asset')],service=mediaService({jobs:[original],choose:async()=>selections.shift()}),ui=harness({invoke:service.invoke});await ui.open('A',{accounts:[account('A'),account('B')]});
  await mediaButton(ui).onclick();ui.field('title').value='Public create draft';await ui.action('edit').onclick();
  assert.deepEqual(mediaNames(ui),['saved-asset.png']);assert.equal(mediaCards(ui)[0].children[0].src,'free-media://public-fixture/saved-asset');
  assert.deepEqual(ui.calls.filter(value=>value.action==='openTaskMediaDraft').map(value=>({...value.input})),[{accountId:'A'},{accountId:'B',jobId:original.id}]);
  await removeMedia(ui,0).onclick();await mediaButton(ui).onclick();assert.deepEqual(mediaNames(ui),['edit-asset.png']);assert.equal(JSON.stringify(original),before);
  ui.current.nodes.get('#job-cancel-edit').onclick();assert.equal(ui.field('title').value,'Public create draft');assert.deepEqual(mediaNames(ui),['creation-asset.png']);assert.equal(service.drafts.size,1);
  await ui.action('edit').onclick();assert.deepEqual(mediaNames(ui),['saved-asset.png']);await submit(ui);
  const update=ui.calls.find(value=>value.action==='updateMessageJob');assert.equal(update.input.accountId,'B');assert.equal(update.input.id,original.id);assert.equal(update.input.mediaDraftId,'public-media-draft-3');assert.equal(update.input.mediaList,undefined);assert.deepEqual([...update.input.messageList],original.messageList);
  assert.deepEqual(mediaNames(ui),['creation-asset.png']);assert.equal(service.drafts.size,1);assert.equal(JSON.stringify(original),before);
  ui.modal.close();assert.equal(service.drafts.size,0);
});

test('legacy仅显示并懒建，可按id删除；坏文件和预览失败保留条目并报错',async()=>{
  const legacy={path:'Z:\\public-fixture-must-not-be-read.png',previewUrl:'file:///Z:/public-fixture-must-not-be-read.png',type:'image'},original=savedJob({mediaList:[legacy]}),service=mediaService({jobs:[original]}),ui=harness({invoke:service.invoke});await ui.open('A',{accounts:[account('A'),account('B')]});await ui.action('edit').onclick();
  assert.ok(!ui.calls.some(value=>value.action==='openTaskMediaDraft'));assert.match(mediaCards(ui)[0].children.find(value=>value.className==='message-job-media-note').textContent,/旧附件.*无法预览/);assert.ok(!mediaCards(ui)[0].children.some(value=>['IMG','VIDEO'].includes(value.tagName)));
  await removeMedia(ui,0).onclick();assert.deepEqual(mediaNames(ui),[]);assert.equal(ui.calls.find(value=>value.action==='removeTaskMedia').input.itemId,'public-legacy-0');assert.deepEqual(original.mediaList,[legacy]);
  const broken=savedJob({mediaList:[mediaItem('missing',{available:false,error:'Public fixture file missing'}),mediaItem('preview-broken')]}),nextService=mediaService({jobs:[broken]}),next=harness({invoke:nextService.invoke});await next.open('A',{accounts:[account('A'),account('B')]});await next.action('edit').onclick();
  assert.equal(mediaCards(next).length,2);assert.ok(!mediaCards(next)[0].children.some(value=>value.tagName==='IMG'));assert.match(mediaCards(next)[0].children.find(value=>value.className==='message-job-media-error').textContent,/file missing/);
  mediaCards(next)[1].children[0].onerror();assert.equal(mediaCards(next).length,2);assert.match(mediaCards(next)[1].children.find(value=>value.className==='message-job-media-error').textContent,/预览失败.*仍保留/);
});

test('预览同时要求available与previewable；不支持格式明确保留且使用条目id删除',async()=>{
  const original=savedJob({mediaList:[mediaItem('no-preview',{previewable:false,previewUrl:undefined}),mediaItem('url-must-not-override-flag',{previewable:false}),mediaItem('unavailable',{available:false})]}),service=mediaService({jobs:[original]}),ui=harness({invoke:service.invoke});
  await ui.open('A',{accounts:[account('A'),account('B')]});await ui.action('edit').onclick();
  assert.equal(mediaCards(ui).length,3);assert.ok(mediaCards(ui).every(card=>!card.children.some(value=>['IMG','VIDEO'].includes(value.tagName))));
  for(const card of mediaCards(ui).slice(0,2)){
    const text=card.children.find(value=>value.className==='message-job-media-note').textContent;assert.match(text,/本地附件已保存；此格式暂不预览/);assert.doesNotMatch(text,/正在读取/);
  }
  assert.match(mediaCards(ui)[2].children.find(value=>value.className==='message-job-media-error').textContent,/缺失或损坏/);
  await removeMedia(ui,0).onclick();assert.equal(ui.calls.find(value=>value.action==='removeTaskMedia').input.itemId,'public-item-no-preview');assert.deepEqual(mediaNames(ui),['url-must-not-override-flag.png','unavailable.png']);
  await submit(ui);assert.equal(ui.calls.find(value=>value.action==='updateMessageJob').input.mediaDraftId,'public-media-draft-1');assert.equal(original.mediaList.length,3);
});

test('picker待定期间禁保存/编辑并显示读取状态，取消恢复；导入失败保留原条目和草稿',async()=>{
  const pick=deferred(),original=savedJob(),service=mediaService({jobs:[original],choose:async()=>pick.promise}),ui=harness({invoke:service.invoke});await ui.open('A',{accounts:[account('A'),account('B')]});
  const pending=mediaButton(ui).onclick();await flush();assert.equal(ui.current.nodes.get('#job-save').disabled,true);assert.equal(ui.action('edit').disabled,true);assert.match(ui.current.nodes.get('#job-media-state').textContent,/正在处理/);await submit(ui);assert.ok(!ui.calls.some(value=>value.action==='saveMessageJob'));await ui.action('edit').onclick();assert.equal(ui.field('title').value,'');
  pick.resolve(null);await pending;assert.equal(ui.current.nodes.get('#job-save').disabled,false);assert.equal(mediaButton(ui).disabled,false);assert.equal(ui.action('edit').disabled,false);assert.deepEqual(mediaNames(ui),[]);
  const choose=[mediaItem('keep'),new Error('单个媒体文件须为1字节至100MiB')],failureService=mediaService({choose:async()=>{const value=choose.shift();if(value instanceof Error)throw value;return value;}}),failure=harness({invoke:failureService.invoke});await failure.open('A');await mediaButton(failure).onclick();await mediaButton(failure).onclick();assert.deepEqual(mediaNames(failure),['keep.png']);assert.match(failure.current.nodes.get('#modal-error').textContent,/单个媒体文件须为1字节至100MiB/);assert.equal(mediaButton(failure).disabled,false);assert.equal(failureService.drafts.size,1);assert.deepEqual(failure.toasts,[]);
});

test('关闭/换表单释放草稿并拒绝迟到picker；迟到open也释放其返回草稿且不污染新表单',async()=>{
  for(const replacement of [false,true]){
    const pick=deferred(),service=mediaService({choose:async()=>pick.promise}),ui=harness({invoke:service.invoke});await ui.open('A');const old=ui.current,pending=mediaButton(ui).onclick();await flush();
    if(replacement)ui.replace('<form id="other-form">Public untouched form</form>');else ui.modal.close();await flush();assert.equal(service.drafts.size,0);const after=ui.current;pick.resolve(mediaItem('late'));await pending;
    assert.equal(ui.current,after);assert.deepEqual(ui.toasts,[]);assert.equal(ui.calls.filter(value=>value.action==='closeTaskMediaDraft').length,1);assert.equal(old.nodes.get('#job-media-list').children.length,0);if(replacement)assert.deepEqual(after.writes,[]);
  }
  const opening=deferred(),service=mediaService({intercept:action=>action==='openTaskMediaDraft'?opening.promise:undefined}),ui=harness({invoke:service.invoke});await ui.open('A');const pending=mediaButton(ui).onclick();await flush();const other=ui.replace('<form id="other-form">Public other draft</form>');await flush();opening.resolve({draftId:'public-late-draft',accountId:'A',mediaList:[mediaItem('late')]});await pending;
  assert.ok(ui.calls.some(value=>value.action==='closeTaskMediaDraft'&&value.input.draftId==='public-late-draft'));assert.ok(!ui.calls.some(value=>value.action==='addTaskMedia'));assert.deepEqual(other.writes,[]);assert.deepEqual(ui.toasts,[]);
});

test('重开新任务表单释放前一创建和编辑草稿；失败保存保留媒体与caption供重试',async()=>{
  const original=savedJob({mediaList:[mediaItem('saved')]}),service=mediaService({jobs:[original],intercept:action=>action==='updateMessageJob'?Promise.reject(new Error('Public save failed')):undefined}),ui=harness({invoke:service.invoke});await ui.open('A',{accounts:[account('A'),account('B')]});await mediaButton(ui).onclick();await ui.action('edit').onclick();
  const caption='Public pending caption';ui.current.nodes.get('#message-job-form').querySelectorAll('[data-job-text]')[0].value=caption;await submit(ui);assert.match(ui.current.nodes.get('#modal-error').textContent,/save failed/);assert.equal(service.drafts.size,2);assert.deepEqual(mediaNames(ui),['saved.png']);assert.equal(ui.current.nodes.get('#message-job-form').querySelectorAll('[data-job-text]')[0].value,caption);assert.deepEqual(ui.toasts,[]);
  await ui.open('C');assert.equal(service.drafts.size,0);assert.deepEqual(mediaNames(ui),[]);assert.equal(ui.unsubscribed.length,1);
});

test('新建/编辑/分配写入成功后立即确认身份与媒体，列表读取失败只读重试且不重复提交',async t=>{
  for(const mode of ['create','edit','distribute'])await t.test(mode,async()=>{
    const original=savedJob({mediaList:[mediaItem('original-asset')]}),records=mode==='edit'?[original]:[],written=[],firstRefresh=deferred();let readCount=0,failRefresh=true;
    const writeAction=mode==='edit'?'updateMessageJob':mode==='distribute'?'saveDistributedMessageJobs':'saveMessageJob';
    const service=mediaService({jobs:records,choose:async()=>mediaItem('selected-asset'),intercept:(action,input,drafts)=>{
      if(action===writeAction){
        const mediaList=drafts.get(input.mediaDraftId).mediaList.map(item=>Object.fromEntries(['id','assetId','name','type','size'].map(name=>[name,item[name]]))),ids=mode==='distribute'?[...input.accountIds]:[input.accountId];
        const saved=ids.map(accountId=>savedJob({id:mode==='edit'?original.id:'public-saved-'+accountId,accountId,ownerId:'public-owner-'+accountId,kind:input.kind,title:input.title,messageList:[...input.messageList],mediaList:JSON.parse(JSON.stringify(mediaList)),members:input.targets.map(uid=>({uid,status:'waiting'}))}));
        written.push({action,input,saved});for(const job of saved){const index=records.findIndex(value=>value.id===job.id);if(index<0)records.push(job);else records[index]=job;}return Promise.resolve(mode==='distribute'?saved:saved[0]);
      }
      if(action==='getMessageJobs'&&written.length){readCount++;if(readCount===1)return firstRefresh.promise;if(failRefresh)return Promise.reject(new Error('Public readonly refresh failed'));return Promise.resolve(jobSnapshot(records));}
    }}),ui=harness({invoke:service.invoke});
    await ui.open('A',{accounts:[account('A'),account('B')]});if(mode==='edit')await ui.action('edit',original.id).onclick();else ui.current.accountInputs.forEach(value=>value.checked=mode==='distribute'||value.value==='B');
    await mediaButton(ui).onclick();ui.field('title').value='Public committed '+mode;ui.field('manualInput').value='public-peer';const caption='Public caption 原文\nDo not repeat';ui.current.nodes.get('#message-job-form').querySelectorAll('[data-job-text]')[0].value=caption;
    const submitting=submit(ui);await flush();assert.equal(written.length,1);assert.equal(ui.toasts.length,1);assert.match(ui.toasts[0],/已保存为暂停/);assert.equal(ui.current.nodes.get('#job-save-result').hidden,false);assert.match(ui.current.nodes.get('#job-save-result').textContent,/Public committed/);assert.equal(ui.current.nodes.get('#job-save').disabled,true);assert.equal(service.drafts.size,0);assert.deepEqual(mediaNames(ui),[]);assert.deepEqual(ui.current.nodes.get('#message-job-form').querySelectorAll('[data-job-text]').map(value=>value.value),['']);assert.equal(ui.field('title').value,'');
    assert.equal(written[0].input.accountId,mode==='distribute'?'A':'B');assert.equal(written[0].input.mediaDraftId,'public-media-draft-1');assert.equal(written[0].input.mediaList,undefined);assert.equal(written[0].input.id,mode==='edit'?original.id:undefined);
    for(const saved of written[0].saved){assert.equal(saved.messageList[0],caption);assert.deepEqual(saved.mediaList.map(value=>value.assetId),mode==='edit'?['original-asset','selected-asset']:['selected-asset']);assert.ok(ui.action('edit',saved.id),'Confirmed write response must retain the saved task ID even before refresh');}
    firstRefresh.reject(new Error('Public readonly refresh failed'));await submitting;assert.equal(ui.current.nodes.get('#job-refresh-error').hidden,false);assert.match(ui.current.nodes.get('#job-refresh-error').textContent,/任务已保存.*列表读取失败.*无需再次保存/);assert.equal(ui.current.nodes.get('#job-refresh').hidden,false);assert.equal(ui.current.nodes.get('#job-refresh').disabled,false);assert.equal(ui.current.nodes.get('#job-save').disabled,true);
    const before=ui.calls.length;await submit(ui);await ui.current.nodes.get('#job-refresh').onclick();assert.equal(written.length,1);assert.deepEqual(ui.calls.slice(before).map(value=>value.action),['getMessageJobs']);assert.equal(ui.toasts.length,1);assert.equal(ui.current.nodes.get('#job-save').disabled,true);
    failRefresh=false;await ui.current.nodes.get('#job-refresh').onclick();assert.equal(ui.current.nodes.get('#job-refresh-error').hidden,true);assert.equal(ui.current.nodes.get('#job-refresh').hidden,true);assert.equal(ui.current.nodes.get('#job-save').disabled,false);await submit(ui);assert.equal(written.length,1);assert.match(ui.current.nodes.get('#modal-error').textContent,/消息内容或媒体/);assert.equal(ui.calls.filter(value=>['saveMessageJob','updateMessageJob','saveDistributedMessageJobs'].includes(value.action)).length,1);assert.ok(!ui.calls.some(value=>value.action==='translate'||value.input?.command==='start'));
  });
});

test('新建/编辑/分配真实写入失败保留表单与附件，不显示保存成功或只读重试',async t=>{
  for(const mode of ['create','edit','distribute'])await t.test(mode,async()=>{
    const original=savedJob({mediaList:[mediaItem('original-asset')]}),writeAction=mode==='edit'?'updateMessageJob':mode==='distribute'?'saveDistributedMessageJobs':'saveMessageJob',service=mediaService({jobs:mode==='edit'?[original]:[],choose:async()=>mediaItem('pending-asset'),intercept:action=>action===writeAction?Promise.reject(new Error('Public durable write failed')):undefined}),ui=harness({invoke:service.invoke});
    await ui.open('A',{accounts:[account('A'),account('B')]});if(mode==='edit')await ui.action('edit',original.id).onclick();else ui.current.accountInputs.forEach(value=>value.checked=mode==='distribute'||value.value==='B');await mediaButton(ui).onclick();ui.field('title').value='Public pending '+mode;const caption='Public unsaved caption 原文';ui.current.nodes.get('#message-job-form').querySelectorAll('[data-job-text]')[0].value=caption;const beforeMedia=mediaNames(ui),beforeReads=ui.calls.filter(value=>value.action==='getMessageJobs').length;
    await submit(ui);assert.deepEqual(ui.toasts,[]);assert.equal(ui.field('title').value,'Public pending '+mode);assert.equal(ui.current.nodes.get('#message-job-form').querySelectorAll('[data-job-text]')[0].value,caption);assert.deepEqual(mediaNames(ui),beforeMedia);assert.equal(service.drafts.size,1);assert.ok(!ui.calls.some(value=>value.action==='closeTaskMediaDraft'));assert.equal(ui.calls.filter(value=>value.action==='getMessageJobs').length,beforeReads);assert.equal(ui.current.nodes.get('#job-save-result').hidden,true);assert.equal(ui.current.nodes.get('#job-refresh').hidden,true);assert.equal(ui.current.nodes.get('#job-save').disabled,false);assert.match(ui.current.nodes.get('#modal-error').textContent,/durable write failed/);if(mode==='edit')assert.match(ui.current.nodes.get('#job-editing-state').textContent,/原账号/);
  });
});

test('复制已持久化后立即保留新ID/原账号媒体，读取失败锁复制且只读重试不再次复制',async()=>{
  const original=savedJob({mediaList:[mediaItem('copied-asset')]}),copied={...original,id:'public-durable-copy',status:'paused'},records=[original],firstRefresh=deferred();let copies=0,reads=0,failRefresh=true;
  const service=mediaService({jobs:records,choose:async()=>mediaItem('independent-form-asset'),intercept:(action,input)=>{
    if(action==='copyMessageJob'){copies++;assert.deepEqual(Object.keys(input),['id']);assert.equal(input.id,original.id);records.push(copied);return Promise.resolve(copied);}
    if(action==='getMessageJobs'&&copies){if(++reads===1)return firstRefresh.promise;return failRefresh?Promise.reject(new Error('Public copy refresh failed')):Promise.resolve(jobSnapshot(records));}
  }}),ui=harness({invoke:service.invoke});
  await ui.open('A',{accounts:[account('A'),account('B')]});await mediaButton(ui).onclick();ui.field('title').value='Public independent form';ui.current.nodes.get('#message-job-form').querySelectorAll('[data-job-text]')[0].value='Public independent caption';const stale=ui.action('copy',original.id),copying=stale.onclick();await flush();
  assert.equal(copies,1);assert.equal(ui.toasts.length,1);assert.match(ui.toasts[0],/已复制为新的暂停任务.*原账号/);assert.match(ui.current.nodes.get('#job-save-result').textContent,/已复制.*Public scheduled job/);assert.ok(ui.action('copy',copied.id));assert.equal(ui.action('copy',copied.id).disabled,true);assert.equal(ui.action('copy',original.id).disabled,true);assert.deepEqual(records[1].mediaList,original.mediaList);assert.equal(records[1].accountId,'B');assert.equal(records[1].ownerId,original.ownerId);assert.equal(ui.field('title').value,'Public independent form');assert.deepEqual(mediaNames(ui),['independent-form-asset.png']);assert.equal(service.drafts.size,1);
  firstRefresh.reject(new Error('Public copy refresh failed'));await copying;assert.match(ui.current.nodes.get('#job-refresh-error').textContent,/任务已复制.*列表读取失败.*无需再次复制/);assert.equal(ui.current.nodes.get('#job-refresh').hidden,false);assert.equal(ui.action('copy',original.id).disabled,true);assert.equal(ui.action('copy',copied.id).disabled,true);
  stale.disabled=false;await stale.onclick();assert.equal(copies,1,'A stale handler must also reject copying while a confirmed write awaits refresh');const before=ui.calls.length;await ui.current.nodes.get('#job-refresh').onclick();assert.deepEqual(ui.calls.slice(before).map(value=>value.action),['getMessageJobs']);assert.equal(copies,1);assert.equal(ui.toasts.length,1);
  failRefresh=false;await ui.current.nodes.get('#job-refresh').onclick();assert.equal(ui.current.nodes.get('#job-refresh').hidden,true);assert.equal(ui.action('copy',copied.id).disabled,false);await ui.action('edit',copied.id).onclick();assert.equal(ui.calls.filter(value=>value.action==='openTaskMediaDraft').at(-1).input.jobId,copied.id);assert.deepEqual(mediaNames(ui),['copied-asset.png']);assert.equal(ui.current.nodes.get('#message-job-form').querySelectorAll('[data-job-text]')[0].value,original.messageList[0]);ui.current.nodes.get('#job-cancel-edit').onclick();assert.equal(ui.field('title').value,'Public independent form');assert.deepEqual(mediaNames(ui),['independent-form-asset.png']);assert.equal(copies,1);assert.ok(!ui.calls.some(value=>['saveMessageJob','updateMessageJob','saveDistributedMessageJobs','messageJobAction'].includes(value.action)));
});

test('真正复制失败不显示成功或读取重试，不清当前表单和媒体草稿',async()=>{
  const original=savedJob({mediaList:[mediaItem('saved-asset')]}),service=mediaService({jobs:[original],choose:async()=>mediaItem('pending-form-asset'),intercept:action=>action==='copyMessageJob'?Promise.reject(new Error('Public copy persistence failed')):undefined}),ui=harness({invoke:service.invoke});await ui.open('A',{accounts:[account('A'),account('B')]});await mediaButton(ui).onclick();ui.field('title').value='Public form to retain';ui.current.nodes.get('#message-job-form').querySelectorAll('[data-job-text]')[0].value='Public caption to retain';const before=ui.calls.filter(value=>value.action==='getMessageJobs').length;await ui.action('copy',original.id).onclick();
  assert.deepEqual(ui.toasts,[]);assert.match(ui.current.nodes.get('#modal-error').textContent,/copy persistence failed/);assert.equal(ui.current.nodes.get('#job-save-result').hidden,true);assert.equal(ui.current.nodes.get('#job-refresh').hidden,true);assert.equal(ui.calls.filter(value=>value.action==='getMessageJobs').length,before);assert.equal(ui.action('copy',original.id).disabled,false);assert.equal(ui.action('copy','public-durable-copy'),undefined);assert.equal(ui.field('title').value,'Public form to retain');assert.equal(ui.current.nodes.get('#message-job-form').querySelectorAll('[data-job-text]')[0].value,'Public caption to retain');assert.deepEqual(mediaNames(ui),['pending-form-asset.png']);assert.equal(service.drafts.size,1);assert.ok(!ui.calls.some(value=>value.action==='closeTaskMediaDraft'));
});

const droppedFiles=files=>({dataTransfer:{types:['Files'],files,dropEffect:'none'},preventDefault(){this.prevented=true;}});
test('拖入多项按顺序复用同一草稿，关闭移除拖入事件且不发送',async()=>{
  const service=mediaService(),imports=[];
  const ui=harness({invoke:service.invoke,addDroppedTaskMedia:async(draftId,file)=>{imports.push(file.name);const draft=service.drafts.get(draftId);draft.mediaList.push(mediaItem(file.name));return structuredClone(draft);}});
  await ui.open('A');const root=ui.current,zone=root.nodes.get('#job-media-dropzone'),event=droppedFiles([{name:'first'},{name:'second'}]);
  root.ondragover(event);assert.equal(event.prevented,true);assert.equal(event.dataTransfer.dropEffect,'copy');assert.equal(zone.classList.contains('drag-active'),true);
  await root.ondrop(event);assert.deepEqual(imports,['first','second']);assert.deepEqual(mediaNames(ui),['first.png','second.png']);assert.equal(zone.classList.contains('drag-active'),false);assert.equal(service.drafts.size,1);
  assert.ok(!ui.calls.some(call=>['addTaskMedia','saveMessageJob','messageJobAction'].includes(call.action)));
  ui.modal.close();await flush();assert.equal(root.ondrop,null);assert.equal(root.ondragover,null);assert.equal(service.drafts.size,0);
});

test('拖入中途失败保留成功附件、显示错误且后续可继续添加',async()=>{
  const service=mediaService(),imports=[];
  const ui=harness({invoke:service.invoke,addDroppedTaskMedia:async(draftId,file)=>{imports.push(file.name);if(file.name==='bad')throw new Error('媒体内容与文件类型不符或格式不受支持');const draft=service.drafts.get(draftId);draft.mediaList.push(mediaItem(file.name));return structuredClone(draft);}});
  await ui.open('A');await ui.current.ondrop(droppedFiles([{name:'first'},{name:'bad'},{name:'later'}]));
  assert.deepEqual(imports,['first','bad']);assert.deepEqual(mediaNames(ui),['first.png']);assert.match(ui.current.nodes.get('#modal-error').textContent,/媒体内容与文件类型不符或格式不受支持/);assert.equal(mediaButton(ui).disabled,false);
  assert.match(ui.current.nodes.get('#modal-error').textContent,/导入第 2 项失败/);assert.match(ui.current.nodes.get('#modal-error').textContent,/本次已导入 1 项，后续 1 项未导入/);assert.match(ui.current.nodes.get('#modal-error').textContent,/原有和已导入的附件保留/);
  await ui.current.ondrop(droppedFiles([{name:'later'}]));assert.deepEqual(mediaNames(ui),['first.png','later.png']);assert.equal(ui.current.nodes.get('#modal-error').hidden,true);
});

test('媒体格式准备错误显示中文原因，明确未提交的成员仍可手动重试',async()=>{
  for(const [reasonCode,hint]of [['media-metadata-unconfirmed','附件尺寸或时长未确认'],['native-media-upload-unconfirmed','原站未确认附件上传类型或数据'],['native-media-preparation-unconfirmed','原站未确认附件准备结果'],['native-media-preparation-failed','原站附件准备失败']]){
    const job=savedJob({status:'complete',members:[{uid:'public-target',status:'fail',submitted:false,reasonCode}]}),ui=harness({invoke:async action=>action==='messageTargets'?targets():jobSnapshot([job])});
    await ui.open('A');ui.expand(job.id);const text=ui.row(job.id).textContent;
    assert.ok(text.includes(hint));assert.ok(!text.includes(reasonCode));assert.match(text,/失败，未提交/);assert.equal(ui.current.retries.length,1);
  }
});

test('同一媒体回执存储错误根据已知ACK显示上下文，不推断尚未提交或全部已提交',async()=>{
  for(const known of [false,true]){
    const mediaList=Array.from({length:10},(_,index)=>mediaItem('public-'+index)),mediaResults=mediaList.map((item,index)=>({index,assetId:item.assetId,status:known?'submitted':'uncertain',...(known?{messageId:'public-ack-'+index}:{})}));
    const job=savedJob({status:'blocked',mediaList,members:[{uid:'public-target',status:'uncertain',submitted:null,reasonCode:'media-progress-storage-unavailable',mediaResults}]}),ui=harness({invoke:async action=>action==='messageTargets'?targets():jobSnapshot([job])});
    await ui.open('A');ui.expand(job.id);const text=ui.row(job.id).textContent;
    assert.match(text,/附件回执存储不可用/);assert.doesNotMatch(text,/附件回执存储不可用，尚未提交/);assert.equal(ui.current.retries.length,0);
    assert.equal(text.includes('已有部分附件提交'),known);assert.equal((text.match(/原站已确认提交/g)||[]).length,known?10:0);
    if(known)assert.equal(ui.current.resolutions[0].children.find(value=>value.value==='not-submitted').disabled,true);
  }
});

test('前项已有媒体ACK后再解码失败或取消，不显示整批尚未提交且不允许重试整批',async()=>{
  for(const reasonCode of ['media-decode-unavailable','cancelled-before-submit']){
    const mediaList=[mediaItem('first'),mediaItem('second')],job=savedJob({status:'blocked',mediaList,members:[{uid:'public-target',status:'uncertain',submitted:null,reasonCode,mediaResults:[{index:0,assetId:mediaList[0].assetId,status:'submitted',messageId:'public-first-ack'}]}]}),ui=harness({invoke:async action=>action==='messageTargets'?targets():jobSnapshot([job])});
    await ui.open('A');ui.expand(job.id);const text=ui.row(job.id).textContent;
    assert.match(text,/已有部分附件提交，请核对逐项回执，勿整批重发/);assert.match(text,/first\.png · 原站已确认提交/);assert.doesNotMatch(text,/附件无法解码，尚未提交|已取消，尚未提交/);assert.equal(ui.current.retries.length,0);
  }
});

test('媒体导入保留Electron包装的固定错误，未知文件读取错误不暴露本地路径且可再次添加',async()=>{
  const failures=[new Error("Error invoking remote method 'free:invoke': Error: 单个媒体文件须为1字节至100MiB"),new Error('请从文件管理器拖入本地图片或视频'),new Error('请拖入本地图片或视频文件'),Object.assign(new Error('EACCES: open Z:\\public-fixture-private-path\\file.png'),{code:'EACCES'}),mediaItem('recovered')],service=mediaService({choose:async()=>{const value=failures.shift();if(value instanceof Error)throw value;return value;}}),ui=harness({invoke:service.invoke});
  await ui.open('A');await mediaButton(ui).onclick();assert.match(ui.current.nodes.get('#modal-error').textContent,/单个媒体文件须为1字节至100MiB/);assert.doesNotMatch(ui.current.nodes.get('#modal-error').textContent,/Error invoking/);
  for(const fixed of ['请从文件管理器拖入本地图片或视频','请拖入本地图片或视频文件']){await mediaButton(ui).onclick();assert.ok(ui.current.nodes.get('#modal-error').textContent.includes(fixed));}
  await mediaButton(ui).onclick();const safe=ui.current.nodes.get('#modal-error').textContent;assert.match(safe,/媒体文件导入失败，请检查格式、大小和读取权限/);assert.doesNotMatch(safe,/Z:|private-path|file\.png|EACCES/);assert.equal(mediaButton(ui).disabled,false);
  await mediaButton(ui).onclick();assert.deepEqual(mediaNames(ui),['recovered.png']);assert.equal(ui.current.nodes.get('#modal-error').hidden,true);
});

test('任务处理完但全部未提交，外显失败计数和原因，执行记录按需展开',async()=>{
  const job=savedJob({status:'complete',members:Array.from({length:5},(_,index)=>({uid:'public-peer-'+index,status:'fail',submitted:false,reasonCode:'native-media-contract-unavailable'}))});
  const ui=harness({invoke:async action=>action==='messageTargets'?targets():jobSnapshot([job])});await ui.open('A');const markup=ui.current.nodes.get('#message-jobs-list').innerHTML;
  assert.match(markup,/执行结束 · 已提交 0\/5 · 失败 5/);assert.match(markup,/<p class="inline-error" role="status">当前网站媒体接口未匹配，后续附件已停止<\/p>/);assert.match(markup,/<details><summary>执行记录/);assert.doesNotMatch(markup,/已完成 · 0\/5/);
});

test('大任务折叠不生成成员DOM；仅变动行更新，展开状态和创建草稿跨快照保留',async()=>{
  const large=savedJob({id:'large-job',status:'waiting',members:Array.from({length:10000},(_,index)=>({uid:'public-large-'+index,status:'waiting'}))}),small=savedJob({id:'small-job',status:'blocked',members:[{uid:'public-small-failed',status:'fail',submitted:false,reasonCode:'native-media-contract-unavailable'}]});
  const snapshot=jobSnapshot([large,small]),ui=harness({invoke:async action=>action==='messageTargets'?targets():snapshot});await ui.open('A');ui.field('title').value='Keep public unsaved title';
  const largeRow=ui.row(large.id),smallRow=ui.row(small.id),parts=row=>({summary:row.children.find(child=>child.tagName==='DIV'&&!child.classList.contains('message-job-actions')),actions:row.querySelector('.message-job-actions'),details:row.details,members:row.details.children.find(child=>child.tagName==='DIV')}),largeParts=parts(largeRow),smallParts=parts(smallRow);
  for(const value of [largeParts,smallParts])for(const [key,node]of Object.entries(value))assert.ok(node,'each stable record needs its '+key+' region');
  assert.equal(largeParts.members.children.length,0);assert.equal(smallParts.members.children.length,0);assert.doesNotMatch(largeRow.innerHTML,/public-large-/);assert.doesNotMatch(smallRow.innerHTML,/public-small-failed/);assert.match(smallRow.innerHTML,/当前网站媒体接口未匹配/);
  ui.expand(small.id);assert.match(ui.row(small.id).innerHTML,/public-small-failed/);assert.equal(ui.row(small.id).details.open,true);const smallExpandedWrites=smallParts.members.writes.length,smallSummaryWrites=smallParts.summary.writes.length,smallMemberNodes=[...smallParts.members.children];
  const next=structuredClone(snapshot);next.jobs[0].members[0]={uid:'public-large-0',status:'complete',submitted:true};ui.progress(next);
  assert.equal(ui.row(large.id),largeRow);assert.equal(ui.row(small.id),smallRow);for(const key of Object.keys(largeParts)){assert.equal(parts(largeRow)[key],largeParts[key],'large '+key+' identity must survive progress');assert.equal(parts(smallRow)[key],smallParts[key],'unchanged small '+key+' identity must survive progress');}
  assert.match(largeParts.summary.textContent,/已提交 1\/10000/);assert.equal(largeParts.members.children.length,0);assert.equal(smallParts.summary.writes.length,smallSummaryWrites);assert.equal(smallParts.members.writes.length,smallExpandedWrites);assert.deepEqual(smallParts.members.children,smallMemberNodes);assert.equal(smallRow.details.open,true);assert.equal(ui.field('title').value,'Keep public unsaved title');assert.doesNotMatch(largeRow.innerHTML,/public-large-/);
  const observed=()=>[largeRow,smallRow,...Object.values(largeParts),...Object.values(smallParts)].map(node=>({node,writes:node.writes.length,children:[...node.children]})),unchanged=observed();ui.progress(next);assert.deepEqual(observed(),unchanged,'repeating the same snapshot must not rewrite or replace any stable region or its descendants');
  const details=smallRow.details;details.open=false;details.ontoggle();assert.doesNotMatch(smallRow.innerHTML,/public-small-failed/);assert.equal(smallRow.details.open,false);
  ui.progress(jobSnapshot([small]));assert.equal(ui.row(large.id),undefined);assert.equal(ui.row(small.id),smallRow);assert.equal(ui.field('title').value,'Keep public unsaved title');
  ui.modal.close();const closed=observed();ui.progress(snapshot);assert.deepEqual(observed(),closed,'an obsolete subscription must not mutate detached regions');
});

test('原生details已开合但toggle尚未投递时，摘要更新沿用当前DOM事实而不反向重开或收起',async()=>{
  for(const opening of [true,false]){
    const job=savedJob({id:'public-toggle-race',status:'blocked',members:[{uid:'public-toggle-member',status:'fail',submitted:false,reasonCode:'native-preparation-failed'}]}),snapshot=jobSnapshot([job]);
    const ui=harness({invoke:async action=>action==='messageTargets'?targets():snapshot});await ui.open('A');if(!opening)ui.expand(job.id);
    const oldDetails=ui.row(job.id).details;oldDetails.open=opening;
    const next=structuredClone(snapshot);next.jobs[0].title='Changed before native toggle event';ui.progress(next);
    const current=ui.row(job.id).details;assert.equal(current,oldDetails,'summary updates retain the real native details node');assert.equal(current.open,opening,'任务摘要更新不能覆盖浏览器已生效的开合');assert.equal(ui.row(job.id).innerHTML.includes('public-toggle-member'),opening);
    oldDetails.ontoggle();assert.equal(ui.row(job.id).details,current,'迟到toggle不能重建稳定记录');assert.equal(current.open,opening);
  }
});

test('结果未明单独计数，不把未明或提交回执显示为送达',async()=>{
  const job=savedJob({status:'blocked',members:[{uid:'public-peer',status:'uncertain',reasonCode:'native-media-result-uncertain'}]});
  const ui=harness({invoke:async action=>action==='messageTargets'?targets():jobSnapshot([job])});await ui.open('A');const markup=ui.current.nodes.get('#message-jobs-list').innerHTML;
  assert.match(markup,/已提交 0\/1 · 结果未明 1/);assert.match(markup,/原站附件提交结果未明/);assert.match(markup,/<details>/);assert.doesNotMatch(markup,/· 失败 1|已送达/);
});

test('任务独立禁汉字失败显示操作建议，不只显示内部错误码',async()=>{
  const job=savedJob({status:'complete',members:[{uid:'public-peer',status:'fail',submitted:false,reasonCode:'chinese-prohibited'}]});
  const ui=harness({invoke:async action=>action==='messageTargets'?targets():jobSnapshot([job])});await ui.open('A');const markup=ui.current.nodes.get('#message-jobs-list').innerHTML;
  assert.match(markup,/含汉字，已按禁止发中文设置阻止；修改内容或关闭该开关/);assert.match(markup,/已提交 0\/1 · 失败 1/);assert.doesNotMatch(markup,/chinese-prohibited/);
});

const actionFeedback=(ui,id='public-job')=>ui.row(id)?.querySelector('[data-job-action-status]')?.textContent||'';
const allowedAction=(ui,command,id='public-job')=>{const button=ui.action(command,id);return !!button&&!button.disabled;};

test('按钮合同：waiting不重复继续，暂停态不再暂停，结束/停止/过期任务不保留无效执行按钮',async t=>{
  for(const status of ['waiting','paused','complete','stopped','outTime'])await t.test(status,async()=>{
    const job=savedJob({status,dailySend:'once'}),ui=harness({invoke:async action=>action==='messageTargets'?targets():jobSnapshot([job])});await ui.open('A',{accounts:[account('A'),account('B')]});
    if(status==='waiting'){assert.equal(ui.action('resume'),undefined,'waiting already has authorization and must not offer resume');assert.ok(allowedAction(ui,'pause'));}
    if(status==='paused'){assert.ok(allowedAction(ui,'start'));assert.equal(ui.action('pause'),undefined,'already paused is not a useful pause action');}
    if(['complete','stopped','outTime'].includes(status))for(const command of ['start','resume','pause'])assert.equal(ui.action(command),undefined,status+' cannot offer '+command);
    assert.ok(ui.action('copy'));assert.ok(ui.action('remove'));
  });
});

test('按钮合同：历史未明不阻塞其他任务，活动提交须排队，只有未明或提交中的本任务不能盲重发',async t=>{
  for(const kind of ['other-uncertain','other-active','own-uncertain','own-sending','own-uncertain-active','other-account'])await t.test(kind,async()=>{
    const own=kind.startsWith('own-'),sending=kind==='own-sending',job=savedJob({status:'paused',members:[{uid:'public-own-member',status:own?(sending?'sending':'uncertain'):'waiting',submitted:own?null:false}]}),blocking=savedJob({id:'public-blocker',title:'Public unresolved blocker',accountId:kind==='other-account'?'C':'B',status:kind==='other-active'?'waitSending':'blocked',members:[{uid:'public-blocker-member',status:kind==='other-active'?'sending':'uncertain',submitted:null}]}),snapshot=jobSnapshot([job,...(own?[]:[blocking])]);
    if(['other-active','own-sending','own-uncertain-active'].includes(kind)){snapshot.runtime.activeAccountIds=['B'];snapshot.runtime.pendingJobIds=[own?job.id:blocking.id];snapshot.runtime.pendingMembers=[{jobId:own?job.id:blocking.id,uid:own?job.members[0].uid:blocking.members[0].uid}];}if(kind==='other-account')snapshot.runtime.activeAccountIds=['C'];
    const ui=harness({invoke:async(action,input)=>{if(action==='messageTargets')return targets();if(action==='messageJobAction'){assert.equal(input.id,job.id);assert.equal(input.command,'start');job.status='waiting';return job;}return snapshot;}});await ui.open('A',{accounts:[account('A'),account('B'),account('C')]});
    if(own){assert.equal(allowedAction(ui,'start')||allowedAction(ui,'resume'),false,'a task with its own unresolved or in-flight member must not restart');assert.match(actionFeedback(ui),sending?/提交|等待|尚未结束/:/未明|核对|确认提交|尚未结束/);if(snapshot.runtime.activeAccountIds.length){assert.equal(allowedAction(ui,'remove'),false);ui.expand(job.id);for(const select of ui.current.resolutions)assert.equal(select.disabled,true,'active native submission cannot be overridden by result confirmation');}assert.equal(ui.calls.filter(call=>call.action==='messageJobAction').length,0);return;}
    assert.ok(allowedAction(ui,'start'),'another task can block dispatch without cancelling this task’s authorization to queue');const button=ui.action('start');
    if(kind==='other-account'||kind==='other-uncertain'){assert.equal(button.textContent,'开始','settled unknown results and other accounts do not hold this account’s execution lock');assert.doesNotMatch(actionFeedback(ui),/Public unresolved blocker|未明|核对/);}
    else{assert.equal(button.textContent,'开始','another target no longer holds an account-wide lock');assert.doesNotMatch(actionFeedback(ui),/同账号.*等待/);}
    await button.onclick();const actions=ui.calls.filter(call=>call.action==='messageJobAction');assert.equal(actions.length,1);assert.equal(actions[0].input.command,'start');assert.equal(actions[0].input.id,job.id);assert.equal(job.status,'waiting');assert.equal(ui.action('start'),undefined);assert.equal(ui.action('resume'),undefined);assert.match(actionFeedback(ui),/等待|排队/,'waiting is an authorized scheduler state, not a native send result');
    if(kind==='other-uncertain'){assert.doesNotMatch(actionFeedback(ui),/Public unresolved blocker|未明|核对/);assert.equal(blocking.members[0].status,'uncertain','starting another task cannot resolve or resend the unknown target');}if(kind==='other-active')assert.match(actionFeedback(ui),/同账号.*提交|排队|等待/);
  });
});

test('按钮合同：异步任务命令跨进度重绘保持pending，不能由新按钮重入',async()=>{
  const job=savedJob({status:'paused'}),snapshot=jobSnapshot([job]),gate=deferred(),ui=harness({invoke:async action=>action==='messageTargets'?targets():action==='getMessageJobs'?snapshot:action==='messageJobAction'?gate.promise:{ok:true}});await ui.open('A',{accounts:[account('A'),account('B')]});
  const first=ui.action('start').onclick();await flush();let second;
  try{const progress=structuredClone(snapshot);progress.jobs[0].title='Public progress changed during command';ui.progress(progress);const button=ui.action('start');assert.ok(!button||button.disabled,'pending must survive a fresh snapshot');if(button)second=button.onclick();await flush();assert.equal(ui.calls.filter(call=>call.action==='messageJobAction').length,1,'only one command may be in flight for this task');assert.match(actionFeedback(ui),/正在|处理|等待/,'pending must be visible next to the task');}
  finally{gate.resolve({ok:true});await Promise.allSettled([first,second].filter(Boolean));}
});

test('任务行：操作失败和成功在原任务旁反馈，成功清理旧失败但保留其他表单草稿',async()=>{
  const job=savedJob({status:'paused'}),snapshot=jobSnapshot([job]);let fail=true;
  const ui=harness({invoke:async action=>{if(action==='messageTargets')return targets();if(action==='getMessageJobs')return snapshot;if(action==='messageJobAction'){if(fail)throw Error('Public row action rejected');return {ok:true};}return {ok:true};}});await ui.open('A',{accounts:[account('A'),account('B')]});ui.field('title').value='Keep public unsaved form';
  await ui.action('start').onclick();assert.match(actionFeedback(ui),/Public row action rejected/,'failure must be visible beside the affected task');assert.equal(ui.field('title').value,'Keep public unsaved form');
  fail=false;await ui.action('start').onclick();assert.ok(actionFeedback(ui).trim(),'successful action must have a row feedback');assert.doesNotMatch(actionFeedback(ui),/Public row action rejected/);assert.equal(ui.field('title').value,'Keep public unsaved form');
});

test('鼠标按下后的进度重绘保持合法按钮身份；已失效旧按钮不能偷偷发出命令',async()=>{
  const job=savedJob({status:'waiting',members:[{uid:'loaded-peer',status:'sending',submitted:null},{uid:'manual-peer',status:'waiting'}]}),snapshot=jobSnapshot([job]),ui=harness({invoke:async action=>action==='messageTargets'?targets():action==='getMessageJobs'?snapshot:{ok:true}});await ui.open('A',{accounts:[account('A'),account('B')]});
  const pressed=ui.action('pause'),row=ui.row(job.id),details=row.details,progress=structuredClone(snapshot);progress.jobs[0].members[0]={...progress.jobs[0].members[0],status:'complete',submitted:true};ui.progress(progress);
  assert.equal(ui.row(job.id),row);assert.equal(row.details,details,'summary updates must not replace native details');assert.equal(ui.action('pause'),pressed,'a mouse-down target must still be the same legal button when mouse-up arrives');await pressed.onclick();assert.equal(ui.calls.filter(call=>call.action==='messageJobAction').length,1);
  const stale=ui.action('pause'),completed=structuredClone(snapshot);completed.jobs[0].status='complete';ui.progress(completed);const before=ui.calls.filter(call=>call.action==='messageJobAction').length;await stale.onclick();assert.equal(ui.calls.filter(call=>call.action==='messageJobAction').length,before,'a removed or stale command must recheck current legality');
});

test('按钮合同：成员重试与未明结果核对跨摘要重绘保持单飞和原选择，不重复写入',async t=>{
  for(const command of ['retryFailed','resolveUncertain'])await t.test(command,async()=>{
    const job=savedJob({status:'blocked',members:[{uid:'public-member',status:command==='retryFailed'?'fail':'uncertain',submitted:command==='retryFailed'?false:null}]}),snapshot=jobSnapshot([job]),gate=deferred(),ui=harness({invoke:async action=>action==='messageTargets'?targets():action==='getMessageJobs'?snapshot:action==='messageJobAction'?gate.promise:{ok:true}});await ui.open('A',{accounts:[account('A'),account('B')]});ui.expand(job.id);
    const initial=command==='retryFailed'?ui.current.retries[0]:ui.current.resolutions[0];if(command==='resolveUncertain')initial.value='submitted';const first=initial[command==='retryFailed'?'onclick':'onchange']();await flush();let second;
    try{const progress=structuredClone(snapshot);progress.jobs[0].title='Public title changed while member action is pending';ui.progress(progress);const control=command==='retryFailed'?ui.current.retries[0]:ui.current.resolutions[0];assert.equal(control,initial,'unrelated summary updates preserve the member control');assert.equal(control.disabled,true);if(command==='resolveUncertain')assert.equal(control.value,'submitted');second=control[command==='retryFailed'?'onclick':'onchange']();await flush();assert.equal(ui.calls.filter(call=>call.action==='messageJobAction').length,1);assert.match(actionFeedback(ui),/正在|处理|等待/);}
    finally{gate.resolve({ok:true});await Promise.allSettled([first,second].filter(Boolean));}
    assert.equal(ui.calls.find(call=>call.action==='messageJobAction').input.command,command);
  });
});

test('按钮合同：删除二次确认跨普通进度更新保留同一按钮与确认事实，不要求重复多点',async()=>{
  const job=savedJob({status:'paused'}),snapshot=jobSnapshot([job]),ui=harness({invoke:async action=>action==='messageTargets'?targets():action==='getMessageJobs'?snapshot:{ok:true}});await ui.open('A',{accounts:[account('A'),account('B')]});const remove=ui.action('remove');await remove.onclick();assert.equal(ui.calls.filter(call=>call.action==='messageJobAction').length,0);assert.match(actionFeedback(ui),/确认删除|再次点击/);assert.match(remove.textContent,/再次点击/);
  const next=structuredClone(snapshot);next.jobs[0].title='Public progress before deletion confirmation';ui.progress(next);assert.equal(ui.action('remove'),remove);assert.equal(remove.dataset.confirmed,'1');await remove.onclick();assert.equal(ui.calls.filter(call=>call.action==='messageJobAction'&&call.input.command==='remove').length,1);
});

test('任务行：命令成功后列表读取失败只读恢复，刷新成功清旧行错误且不再次mutation',async()=>{
  const original=savedJob({status:'waiting'}),paused={...original,status:'paused'};let reads=0,mutations=0,refreshFails=true;
  const ui=harness({invoke:async(action,input)=>{if(action==='messageTargets')return targets();if(action==='messageJobAction'){mutations++;assert.equal(input.command,'pause');return paused;}if(action==='getMessageJobs'){reads++;if(reads===1)return jobSnapshot([original]);if(refreshFails)throw Error('Public post-command readonly refresh failed');return jobSnapshot([paused]);}return {ok:true};}});
  await ui.open('A',{accounts:[account('A'),account('B')]});ui.field('title').value='Keep public draft during readonly recovery';await ui.action('pause').onclick();
  assert.equal(mutations,1);assert.match(actionFeedback(ui),/已暂停/);assert.match(actionFeedback(ui),/Public post-command readonly refresh failed/);assert.match(actionFeedback(ui),/不要重复|无需再次/);assert.equal(ui.action('pause'),undefined,'the confirmed paused result is reflected even though the list refresh failed');assert.equal(ui.current.nodes.get('#job-refresh').hidden,false);assert.equal(ui.row(original.id).querySelector('[data-job-action-status]').className,'inline-error');
  const before=ui.calls.length;refreshFails=false;await ui.current.nodes.get('#job-refresh').onclick();assert.deepEqual(ui.calls.slice(before).map(call=>call.action),['getMessageJobs'],'recovery only rereads the existing list');assert.equal(mutations,1);assert.equal(reads,3);assert.match(actionFeedback(ui),/已暂停/);assert.doesNotMatch(actionFeedback(ui),/refresh failed|刷新失败|不要重复/);assert.equal(ui.row(original.id).querySelector('[data-job-action-status]').className,'subtle');assert.equal(ui.current.nodes.get('#job-refresh').hidden,true);assert.equal(ui.field('title').value,'Keep public draft during readonly recovery');
});

test('同命令标签变化保留全部按钮、鼠标目标和删除确认，不能因排队文案改变重建动作区',async()=>{
  const blocker=savedJob({id:'public-label-blocker',title:'Public label blocker',status:'blocked',members:[{uid:'public-old-uncertain',status:'uncertain',submitted:null}]}),candidate=savedJob({id:'public-label-candidate',status:'paused',members:[{uid:'public-already-complete',status:'complete',submitted:true},{uid:'public-new-waiting',status:'waiting',submitted:false}]});let snapshot=jobSnapshot([blocker,candidate]);
  const ui=harness({invoke:async(action,input)=>{if(action==='messageTargets')return targets();if(action==='messageJobAction'){assert.equal(input.command,'remove');assert.equal(input.id,candidate.id);snapshot={...snapshot,jobs:snapshot.jobs.filter(job=>job.id!==candidate.id)};return {removed:true,id:candidate.id};}return snapshot;}});await ui.open('A',{accounts:[account('A'),account('B')]});
  const row=ui.row(candidate.id),actions=row.querySelector('.message-job-actions'),buttons=new Map(ui.current.actions.filter(button=>button.dataset.jobId===candidate.id).map(button=>[button.dataset.jobCommand,button])),pressed=buttons.get('remove');assert.equal(buttons.get('start').textContent,'开始');await pressed.onclick();assert.equal(pressed.dataset.confirmed,'1');assert.match(pressed.textContent,/再次点击确认删除/);assert.equal(ui.calls.filter(call=>call.action==='messageJobAction').length,0);
  snapshot=structuredClone(snapshot);snapshot.runtime.activeAccountIds=[candidate.accountId];snapshot.runtime.pendingJobIds=[candidate.id];ui.progress(snapshot);assert.equal(buttons.get('start').textContent,'开始其余对象');assert.equal(pressed.disabled,true);assert.equal(pressed.dataset.confirmed,'1');
  snapshot=structuredClone(snapshot);snapshot.runtime.activeAccountIds=[];snapshot.runtime.pendingJobIds=[];snapshot.jobs[0].status='paused';snapshot.jobs[0].members[0]={...snapshot.jobs[0].members[0],status:'complete',submitted:true};ui.progress(snapshot);
  const current=new Map(ui.current.actions.filter(button=>button.dataset.jobId===candidate.id).map(button=>[button.dataset.jobCommand,button]));assert.deepEqual([...current.keys()],[...buttons.keys()],'the legal commands are unchanged; only the start label changed');assert.equal(ui.row(candidate.id),row);assert.equal(row.querySelector('.message-job-actions'),actions);assert.ok([...buttons].every(([command,button])=>current.get(command)===button),'label-only changes must keep every existing command node, including a pressed mouse target');assert.equal(current.get('remove'),pressed);assert.equal(pressed.dataset.confirmed,'1');assert.match(pressed.textContent,/再次点击确认删除/,'a label refresh must preserve the outstanding deletion confirmation');assert.equal(current.get('start').textContent,'开始');await pressed.onclick();assert.equal(ui.calls.filter(call=>call.action==='messageJobAction'&&call.input.command==='remove').length,1,'the second explicit click completes the existing confirmation without a third click');
});

test('本任务未明优先于同账号其他blocker，数组顺序不能让不可开始的任务提示可以排队',async t=>{
  for(const status of ['paused','blocked'])for(const ownFirst of [false,true])await t.test(status+'-'+(ownFirst?'own-first':'other-first'),async()=>{
    const other=savedJob({id:'public-other-uncertain',title:'Public other unresolved task',status:'blocked',members:[{uid:'public-other-member',status:'uncertain',submitted:null}]}),own=savedJob({id:'public-own-uncertain',status,members:[{uid:'public-own-member',status:'uncertain',submitted:null}]}),snapshot=jobSnapshot(ownFirst?[own,other]:[other,own]),ui=harness({invoke:async action=>action==='messageTargets'?targets():snapshot});await ui.open('A',{accounts:[account('A'),account('B')]});
    assert.equal(allowedAction(ui,'start',own.id)||allowedAction(ui,'resume',own.id),false,'own unresolved results always block reauthorization');const feedback=actionFeedback(ui,own.id);assert.match(feedback,/有提交结果未明的对象|本任务.*未明/,'the row must first explain its own unresolved result');assert.doesNotMatch(feedback,/可加入等待队列/,'an own-uncertain task cannot claim that queue authorization is available');assert.equal(ui.calls.filter(call=>call.action==='messageJobAction').length,0);
  });
});

test('结果未明与未提交对象并存时可显式继续其余对象，未明项不被确认或重试',async t=>{
  for(const status of ['paused','blocked'])for(const pending of ['none','own','other'])await t.test(status+'-'+pending,async()=>{
    const job=savedJob({status,members:[{uid:'public-unknown',status:'uncertain',submitted:null,reasonCode:'execution-timeout',executionPhase:'native-submit'},{uid:'public-waiting',status:'waiting',submitted:false}]}),snapshot=jobSnapshot([job]);
    if(pending!=='none'){snapshot.runtime.activeAccountIds=[job.accountId];snapshot.runtime.pendingJobIds=[pending==='own'?job.id:'public-other-task'];snapshot.runtime.pendingMembers=[{jobId:pending==='own'?job.id:'public-other-task',uid:'public-unknown'}];}
    const ui=harness({invoke:async(action,input)=>action==='messageTargets'?targets():action==='getMessageJobs'?snapshot:input.command==='start'||input.command==='resume'?{...job,status:'waiting'}:{ok:true}});await ui.open('A');
    const button=ui.action(status==='paused'?'start':'resume',job.id);assert.ok(button);assert.equal(button.disabled,false);assert.match(button.textContent,/其余对象/);
    assert.match(actionFeedback(ui),pending==='own'?/本任务部分对象原提交尚未结束/:/未明的对象会跳过/);ui.expand(job.id);assert.match(ui.row(job.id).textContent,/等待原站回执：本阶段等待超时/);assert.doesNotMatch(ui.row(job.id).textContent,/execution-timeout/);
    assert.equal(ui.current.retries.length,0);assert.equal(ui.current.resolutions[0].disabled,pending==='own');assert.ok(allowedAction(ui,'stop',job.id));if(status==='blocked')assert.ok(allowedAction(ui,'pause',job.id));
    if(pending==='own')assert.match(actionFeedback(ui),/可以继续其余/);
    await button.onclick();const actions=ui.calls.filter(call=>call.action==='messageJobAction');assert.equal(actions.length,1);assert.equal(actions[0].input.command,status==='paused'?'start':'resume');assert.equal(job.members[0].status,'uncertain');
  });
});

test('并行任务只锁本成员核对和本任务删除；迟到runtime变化不重建操作按钮',async()=>{
  const job=savedJob({status:'blocked',members:[{uid:'public-unknown',status:'uncertain',submitted:null},{uid:'public-waiting',status:'waiting',submitted:false}]}),snapshot=jobSnapshot([job]);
  snapshot.runtime.activeAccountIds=[job.accountId];snapshot.runtime.pendingJobIds=['public-other-task'];
  const ui=harness({invoke:async action=>action==='messageTargets'?targets():snapshot});await ui.open('A');ui.expand(job.id);
  const row=ui.row(job.id),button=ui.action('resume',job.id),remove=ui.action('remove',job.id);assert.equal(button.textContent,'继续其余对象');assert.equal(button.disabled,false);assert.equal(remove.disabled,false);assert.equal(ui.current.resolutions[0].disabled,false);
  const progress=(revision,pending)=>({subscriptionId:ui.subscriptionId,revision,jobs:[],removed:[],runtime:{halted:false,activeAccountIds:[job.accountId],pendingJobIds:pending?[job.id]:['public-other-task'],pendingMembers:pending?[{jobId:job.id,uid:'public-unknown'}]:[]}});
  ui.progress(progress(1,true));assert.equal(ui.row(job.id),row);assert.equal(ui.action('resume',job.id),button);assert.equal(button.disabled,false,'waiting targets remain explicitly resumable');assert.equal(remove.disabled,true);assert.equal(ui.current.resolutions[0].disabled,true);assert.ok(allowedAction(ui,'pause',job.id));assert.ok(allowedAction(ui,'stop',job.id));
  ui.progress(progress(2,false));assert.equal(remove.disabled,false);assert.equal(ui.current.resolutions[0].disabled,false);
  await remove.onclick();assert.equal(remove.dataset.confirmed,'1');ui.progress(progress(3,true),{paint:false});await remove.onclick();assert.equal(ui.calls.filter(call=>call.action==='messageJobAction').length,0,'unpainted runtime facts must still prevent deleting in-flight records');
});

test('部分附件已提交且剩余明确未提交，只提供续发剩余附件，保留原逐项回执',async()=>{
  const mediaList=[mediaItem('first'),mediaItem('second'),mediaItem('third')],mediaResults=[{index:0,assetId:mediaList[0].assetId,status:'submitted',messageId:'public-native-ack'},{index:1,assetId:mediaList[1].assetId,status:'not-submitted'}];
  const member={uid:'public-partial',status:'fail',submitted:null,reasonCode:'native-media-preparation-failed',mediaResults},job=savedJob({status:'complete',mediaList,members:[member]}),snapshot=jobSnapshot([job]);
  const ui=harness({invoke:async(action,input)=>action==='messageTargets'?targets():action==='getMessageJobs'?snapshot:input.command==='retryFailed'?{...job,status:'paused',members:[{...member,status:'waiting'}]}:{ok:true}});await ui.open('A');ui.expand(job.id);
  const text=ui.row(job.id).textContent;assert.match(text,/部分附件未提交/);assert.doesNotMatch(text,/失败，未提交/);assert.match(text,/first\.png · 原站已确认提交/);assert.match(text,/second\.png · 明确未提交/);assert.match(text,/已提交附件会保留，不会整批重发/);
  assert.equal(ui.current.retries.length,1);assert.equal(ui.current.retries[0].textContent,'重试剩余附件');await ui.current.retries[0].onclick();
  const actions=ui.calls.filter(call=>call.action==='messageJobAction');assert.equal(actions.length,1);assert.deepEqual(structuredClone(actions[0].input),{command:'retryFailed',id:job.id,uid:member.uid});assert.deepEqual(member.mediaResults,mediaResults);
});

test('部分附件含未明回执或原调用尚未结束时，不提供剩余附件重试；旧按钮也不能越过新锁',async()=>{
  const mediaList=[mediaItem('first'),mediaItem('second')],member={uid:'public-partial',status:'fail',submitted:null,mediaResults:[{index:0,assetId:mediaList[0].assetId,status:'submitted',messageId:'public-native-ack'}]},job=savedJob({status:'complete',mediaList,members:[member]}),snapshot=jobSnapshot([job]),ui=harness({invoke:async action=>action==='messageTargets'?targets():snapshot});await ui.open('A');ui.expand(job.id);const old=ui.current.retries[0];assert.ok(old);
  const locked=structuredClone(snapshot);locked.runtime.activeAccountIds=[job.accountId];locked.runtime.pendingJobIds=[job.id];locked.runtime.pendingMembers=[{jobId:job.id,uid:member.uid}];ui.progress(locked);assert.equal(ui.current.retries.length,0);await old.onclick();assert.equal(ui.calls.filter(call=>call.action==='messageJobAction').length,0);assert.match(ui.current.nodes.get('#modal-error').textContent,/仅明确未提交/);
  const unknown=structuredClone(snapshot);unknown.jobs[0].members[0].mediaResults.push({index:1,assetId:mediaList[1].assetId,status:'uncertain'});ui.progress(unknown);assert.equal(ui.current.retries.length,0);assert.match(ui.row(job.id).textContent,/second\.png · 提交结果未明/);
});

test('打开前先接进度，慢完整快照只回放更新revision，同token旧delta和其他工具delta不能倒退',async()=>{
  const original=savedJob({title:'Public initial snapshot'}),gate=deferred(),ui=harness({invoke:async action=>action==='messageTargets'?targets():action==='getMessageJobs'?gate.promise:{unsubscribed:true}});
  const opening=ui.open('A');await flush();assert.equal(ui.subscriptions.length,1,'listen before requesting the subscription snapshot');
  const newest={...original,title:'Public latest buffered delta'};
  ui.subscriptions[0]({subscriptionId:ui.subscriptionId,revision:2,jobs:[newest],removed:[],runtime:{halted:false,activeAccountIds:[]}});
  gate.resolve({...jobSnapshot([original]),revision:1});await opening;
  assert.match(ui.row(original.id).textContent,/Public latest buffered delta/);assert.doesNotMatch(ui.row(original.id).textContent,/Public initial snapshot/);
  ui.subscriptions[0]({subscriptionId:ui.subscriptionId,revision:1,jobs:[original],removed:[],runtime:{halted:false}});
  ui.subscriptions[0]({subscriptionId:'public-other-tool',revision:99,jobs:[original],removed:[],runtime:{halted:false}});
  assert.equal(ui.frames.size,0);assert.match(ui.row(original.id).textContent,/Public latest buffered delta/);
});

test('突发delta每帧只绘制一次，新增/删除正确合并，关闭取消待绘制并立即精确退订',async()=>{
  const first=savedJob({id:'public-delta-first',title:'Public first before',accountId:'B'}),second=savedJob({id:'public-delta-second',accountId:'C'}),ui=harness({invoke:async action=>action==='messageTargets'?targets():jobSnapshot([first,second])});
  await ui.open('A');ui.field('title').value='Keep public pending draft';const firstRow=ui.row(first.id),secondRow=ui.row(second.id),button=ui.action('remove',first.id);
  await button.onclick();assert.equal(button.dataset.confirmed,'1');const token=ui.subscriptionId,writes=firstRow.querySelector('[data-job-summary]').writes.length;
  for(const [revision,title]of [[1,'Public intermediate'],[2,'Public latest per frame']])ui.subscriptions[0]({subscriptionId:token,revision,jobs:[{...first,title}],removed:[],runtime:{halted:false,activeAccountIds:[]}});
  assert.equal(ui.frames.size,1);assert.equal(firstRow.querySelector('[data-job-summary]').writes.length,writes);assert.match(firstRow.textContent,/Public first before/);
  ui.paint();assert.equal(ui.frames.size,0);assert.equal(firstRow.querySelector('[data-job-summary]').writes.length,writes+1);assert.match(firstRow.textContent,/Public latest per frame/);assert.equal(ui.row(second.id),secondRow);assert.equal(ui.action('remove',first.id),button);assert.equal(button.dataset.confirmed,'1');assert.equal(ui.field('title').value,'Keep public pending draft');
  const third=savedJob({id:'public-delta-third',accountId:'D'});ui.subscriptions[0]({subscriptionId:token,revision:3,jobs:[third],removed:[second.id],runtime:{halted:false,activeAccountIds:[]}});ui.paint();assert.equal(ui.row(second.id),undefined);assert.ok(ui.row(third.id));assert.equal(ui.row(first.id),firstRow);
  ui.subscriptions[0]({subscriptionId:token,revision:4,jobs:[],removed:[first.id],runtime:{halted:false,activeAccountIds:[]}});assert.equal(ui.frames.size,1);
  ui.modal.close();assert.equal(ui.frames.size,0);assert.equal(ui.unsubscribed.length,1);assert.equal(ui.calls.filter(call=>call.action==='unsubscribeMessageJobs').length,1);assert.equal(ui.calls.find(call=>call.action==='unsubscribeMessageJobs').input.subscriptionId,token);ui.paint();assert.equal(ui.row(first.id),firstRow,'a closed modal does not paint its queued deletion');
});

test('原生按钮点击前即合并delta事实，旧合法外观不能发出已经失效的命令',async()=>{
  const original=savedJob({status:'waiting'}),ui=harness({invoke:async action=>action==='messageTargets'?targets():jobSnapshot([original])});await ui.open('A');const pause=ui.action('pause');
  ui.subscriptions[0]({subscriptionId:ui.subscriptionId,revision:1,jobs:[{...original,status:'complete'}],removed:[],runtime:{halted:false,activeAccountIds:[]}});
  assert.ok(ui.frames.size,'the visual update has not run yet');await pause.onclick();
  assert.equal(ui.calls.filter(call=>call.action==='messageJobAction').length,0);assert.match(ui.current.nodes.get('#modal-error').textContent,/任务状态已变化/);assert.equal(ui.action('pause'),undefined);
});

test('未变化的大任务不重新扫描成员，原生执行锁变化仍刷新原按钮文案',async()=>{
  const large=savedJob({id:'public-cached-large',accountId:'C',status:'waiting'}),blocker=savedJob({id:'public-cached-blocker',accountId:'B',status:'blocked',members:[{uid:'public-uncertain',status:'uncertain'}]}),candidate=savedJob({id:'public-cached-candidate',accountId:'B',status:'paused'}),ui=harness({invoke:async action=>action==='messageTargets'?targets():jobSnapshot([large,blocker,candidate])});
  await ui.open('A');let reads=0;
  const measured={...large,members:Array.from({length:1000},(_,index)=>({uid:'public-counted-'+index,get status(){reads++;return 'waiting';}}))};
  ui.subscriptions[0]({subscriptionId:ui.subscriptionId,revision:1,jobs:[measured],removed:[],runtime:{halted:false,activeAccountIds:['B'],pendingJobIds:[candidate.id]}});ui.paint();const measuredReads=reads,button=ui.action('start',candidate.id);assert.match(button.textContent,/开始其余对象/);
  ui.subscriptions[0]({subscriptionId:ui.subscriptionId,revision:2,jobs:[{...blocker,status:'paused',members:[{uid:'public-uncertain',status:'complete',submitted:true}]}],removed:[],runtime:{halted:false,activeAccountIds:[]}});ui.paint();
  assert.equal(reads,measuredReads,'unchanged task members are neither rescanned nor rendered');assert.equal(ui.action('start',candidate.id),button);assert.equal(button.textContent,'开始');
});

test('命令后的慢只读快照不能覆盖期间较新的delta，命令反馈无需等待下一帧',async()=>{
  const original=savedJob({status:'waiting'}),gate=deferred();let reads=0;
  const ui=harness({invoke:async action=>{if(action==='messageTargets')return targets();if(action==='getMessageJobs')return ++reads===1?{...jobSnapshot([original]),revision:1}:gate.promise;if(action==='messageJobAction')return {...original,status:'paused'};return {ok:true};}});
  await ui.open('A');const pending=ui.action('pause').onclick();await flush();
  const newest={...original,status:'complete',members:original.members.map(member=>({...member,status:'complete',submitted:true}))};
  ui.subscriptions[0]({subscriptionId:ui.subscriptionId,revision:3,jobs:[newest],removed:[],runtime:{halted:false,activeAccountIds:[]}});
  gate.resolve({...jobSnapshot([{...original,status:'paused'}]),revision:2});await pending;
  assert.equal(ui.frames.size,0,'the command completion paints the already-merged latest state immediately');assert.match(ui.row(original.id).textContent,/执行结束 · 已提交 2\/2/);assert.match(actionFeedback(ui),/已暂停后续发送/);assert.equal(ui.action('start'),undefined);
});

test('打开期间关闭即退订；旧慢快照结束不能退订后打开的新工具',async()=>{
  const gate=deferred();let reads=0;const ui=harness({invoke:async action=>action==='messageTargets'?targets():action==='getMessageJobs'?(++reads===1?gate.promise:emptySnapshot()):{unsubscribed:true}});
  const first=ui.open('A');await flush();const oldToken=ui.subscriptionId;ui.modal.close();assert.equal(ui.calls.filter(call=>call.action==='unsubscribeMessageJobs').length,1);
  ui.modal.open=true;await ui.open('B');const nextToken=ui.subscriptionId;assert.notEqual(oldToken,nextToken);gate.resolve(emptySnapshot());await first;
  assert.equal(ui.calls.filter(call=>call.action==='unsubscribeMessageJobs'&&call.input.subscriptionId===oldToken).length,1);assert.equal(ui.calls.filter(call=>call.action==='unsubscribeMessageJobs'&&call.input.subscriptionId===nextToken).length,0);assert.match(ui.current.innerHTML,/Public fixture B/);
});

test('恢复保存直接使用命令最新完整结果，普通进度不替换有焦点的恢复按钮',async()=>{
  const job=savedJob(),initial={...jobSnapshot([job]),revision:1};initial.runtime.halted=true;
  const ui=harness({invoke:async(action,input)=>{if(action==='messageTargets')return targets();if(action==='getMessageJobs')return initial;if(action==='messageJobAction'){assert.equal(input.command,'retryPersistence');return {...jobSnapshot([job]),revision:3};}return {ok:true};}});
  await ui.open('A');const storage=ui.current.nodes.get('#message-jobs-storage'),retry=storage.querySelector('button');ui.document.activeElement=retry;
  ui.subscriptions[0]({subscriptionId:ui.subscriptionId,revision:2,jobs:[{...job,title:'Public halted progress'}],removed:[],runtime:{halted:true,activeAccountIds:[]}});ui.paint();
  assert.equal(storage.querySelector('button'),retry);assert.equal(ui.document.activeElement,retry);assert.equal(retry.isConnected,true);
  await retry.onclick();assert.equal(storage.querySelector('button'),null);assert.match(storage.textContent,/存储已恢复/);assert.equal(ui.calls.filter(call=>call.action==='getMessageJobs').length,1,'successful storage recovery already returns the latest full snapshot');assert.equal(ui.action('start').disabled,false);
});

test('已知文字提交的未明记录禁止标成未提交，不显示可重发入口',async()=>{
  const original=savedJob({platform:'telegram-z',status:'blocked',mediaList:[],members:[{uid:'menu_-1009007199254740993',status:'uncertain',submitted:null,textReceipt:{messageId:'public-local-text'}}]}),snapshot=jobSnapshot([original]);
  const ui=harness({invoke:async(action,input)=>action==='messageTargets'?originalTargets(input.accountId):action==='getMessageJobs'?snapshot:{ok:true}});await ui.open('A',{account:{...account('A'),platform:'telegram-z'},accounts:[{...account('A'),platform:'telegram-z'},{...account('B'),platform:'telegram-z'}]});ui.expand(original.id);
  const markup=ui.current.nodes.get('#message-jobs-list').innerHTML;assert.match(markup,/已有文字确认提交/);assert.match(markup,/<option value="not-submitted" disabled>/);assert.equal(ui.current.retries.length,0);
});
