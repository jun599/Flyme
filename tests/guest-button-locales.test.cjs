'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(root,'src/chat-preload.cjs'),'utf8');
const keys=['手动翻译','点击翻译','翻译失败，点击重试','刷新','智能回复'];
const evidence=JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/guest-locale-literals.json'),'utf8'));
const original=Object.fromEntries(evidence.entriesInOriginalOrder);

function guest(){
  const ipcListeners=new Map(),created=[],draft={value:'智能回复'},calls={pump:0,reply:0};
  function element(tag='div'){
    const node={tagName:tag.toUpperCase(),children:[],attributes:{},listeners:new Map(),style:{},isConnected:true,_text:'',
      get textContent(){return this._text+this.children.map(x=>x.textContent).join('');},set textContent(value){this._text=value;this.children=[];},
      append(...children){this.children.push(...children);},setAttribute(name,value){this.attributes[name]=value;},
      addEventListener(type,fn){const list=this.listeners.get(type)||[];list.push(fn);this.listeners.set(type,list);},
      remove(){this.isConnected=false;},classList:{add(){}},insertAdjacentElement(_position,other){this.inserted=other;},
      getClientRects(){return[{}];},closest(){return null;},cloneNode(){return {textContent:this.fixtureBody||this.textContent,querySelectorAll:()=>[]};}};
    created.push(node);return node;
  }
  const document={readyState:'loading',addEventListener(){},createElement:element,querySelectorAll(){throw Error('Locale rendering must not scan page text or drafts');}};
  const context=vm.createContext({document,window:{addEventListener(){}},location:{href:'https://locale-fixture.invalid/'},crypto:{randomUUID:()=> 'locale-fixture-page'},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},console,draft,calls,
    require(name){assert.equal(name,'electron');return {ipcRenderer:{on:(channel,fn)=>ipcListeners.set(channel,fn),send(){},invoke(){throw Error('No real IPC service allowed');}},contextBridge:{}};}});
  const run=code=>vm.runInContext(code,context);
  run(source);
  run(`refreshContext=()=>context;incomingAllowed=()=>true;captureBaseline=()=>{};scheduleScan=()=>{};status=()=>{};invalidate=()=>{};
    context={conversationId:'locale-peer',conversationKey:'locale-key',conversationType:'private'};lastConversation='locale-key';
    messageId=element=>element.fixtureId;messageImageSignature=()=>'';detectContext=()=>context;
    pump=()=>{calls.pump++};requestMessageReply=(event,element,record,button)=>{calls.reply++;calls.replyAnchor=element;calls.replyRecord=record;calls.replyButton=button;};`);
  const configure=(locale,settings={})=>ipcListeners.get('free:chat:config')(null,{platform:'demo',translation:{incoming:true,outgoing:false},settings:{locale,...settings},serviceReady:true});
  function render(state,result=''){
    const message=element();message.fixtureId='locale-message';message.fixtureBody='手动翻译';
    const record={id:message.fixtureId,text:message.fixtureBody,state,result,provider:'openai',generation:run('incomingGeneration'),self:false,manual:'old'};
    context.fixtureMessage=message;context.fixtureRecord=record;
    run('messages.set(fixtureMessage,fixtureRecord);showTranslation(fixtureMessage,fixtureRecord)');
    const buttons=[];function visit(node){if(node.tagName==='BUTTON')buttons.push(node);for(const child of node.children)visit(child);}visit(record.node);
    return {message,record,buttons};
  }
  const click=(button,overrides={})=>{const event={isTrusted:true,preventDefault(){},stopImmediatePropagation(){},...overrides};for(const fn of button.listeners.get('click')||[])fn(event);};
  return {run,configure,render,click,context,calls,draft,created};
}

test('五个内联标签精确等于原g_t字典最后属性，未复制其余277个key',()=>{
  const g=guest(),table=JSON.parse(JSON.stringify(g.run('GUEST_BUTTON_LABELS')));
  assert.deepEqual(Object.keys(table),keys);
  for(const key of keys)assert.deepEqual(table[key],original[key]);
  assert.equal(g.run("guestButtonText('toString')"),'toString');
  assert.equal(g.run("guestButtonText('使用ChatGPT重新翻译')"),'使用ChatGPT重新翻译');
});

test('三种语言五个真实渲染状态只改固定button文案，正文/译文/草稿不进入字典',()=>{
  for(const locale of ['zh-CN','en-US','vi']){
    const g=guest();g.configure(locale);
    const expected=key=>locale==='zh-CN'?key:original[key][locale];
    for(const [state,key] of [['manual','手动翻译'],['same','点击翻译'],['failed','翻译失败，点击重试']]){
      const {message,record,buttons}=g.render(state);assert.equal(buttons.length,1);assert.equal(buttons[0].textContent,expected(key));
      assert.equal(message.fixtureBody,'手动翻译');assert.equal(record.text,'手动翻译');assert.equal(g.draft.value,'智能回复');
    }
    const {message,record,buttons}=g.render('done','刷新');assert.equal(buttons.length,2);
    assert.equal(buttons[0]._text,expected('刷新'));assert.equal(buttons[1].textContent,expected('智能回复'));
    assert.equal(record.node.children.find(x=>x.className==='hg-translate-res').textContent,'刷新');
    assert.equal(message.fixtureBody,'手动翻译');assert.equal(g.draft.value,'智能回复');assert.deepEqual(g.calls,{pump:0,reply:0});
  }
});

test('首次配置锁定启动语言；缺失/未知locale回退中文，后续配置和新气泡都不能切换',()=>{
  for(const [initial,later,expected] of [['en-US','vi','en-US'],['vi','zh-CN','vi'],[undefined,'en-US','zh-CN'],['vi-VN','vi','zh-CN'],['zh-CN','en-US','zh-CN']]){
    const g=guest();g.configure(initial);g.configure(later);assert.equal(g.run('guestButtonLocale'),expected);
    const label=g.render('manual').buttons[0].textContent;assert.equal(label,expected==='zh-CN'?'手动翻译':original['手动翻译'][expected]);
  }
});

test('本地化后的手动/同文/失败/刷新仍复用一次重试handler，重复或不可信点击不提交',()=>{
  for(const locale of ['zh-CN','en-US','vi'])for(const state of ['manual','same','failed','done']){
    const g=guest();g.configure(locale);const {record,buttons}=g.render(state,state==='done'?'公开译文':'');
    g.click(buttons[0],{isTrusted:false});assert.equal(g.calls.pump,0);assert.equal(record.state,state);
    g.click(buttons[0]);g.click(buttons[0]);assert.equal(g.calls.pump,1);assert.equal(record.state,'queued');assert.equal(record.retry,true);assert.equal(record.result,'');
    assert.equal(g.draft.value,'智能回复');assert.equal(g.calls.reply,0);
  }
  const g=guest();g.configure('vi');const {buttons,record,message}=g.render('done','公开译文');g.click(buttons[1]);
  assert.equal(g.calls.reply,1);assert.equal(g.calls.replyAnchor,message);assert.equal(g.calls.replyRecord,record);assert.equal(g.calls.replyButton,buttons[1]);assert.equal(g.calls.pump,0);assert.equal(g.draft.value,'智能回复');
});


const waLabelKeys=['群发工具','导出联系人','快速对话','全部已读','导出','联系人列表','群组列表','全选','取消','确定','请选择导出内容！','添加备注','查看联系人跟进记录','联系人基本信息','备注','复制','复制联系人完整信息','点击复制','跟进记录','编辑','跟进信息，最多200字符',"账号","号码","昵称","性别","国家","邮箱","标签","男","女","未知","收起","展开","联系人昵称，最多100字符","备注，最多200字符","联系人国家，最多20字符","联系人邮箱，最多100字符","支持搜索和新增，最多100字符","新增","添加跟进记录","移除","编辑跟进记录:","添加跟进信息：","确定移除该条记录？","展开/收起更多表单项","保存成功","复制成功"];
test('现有普通WA两preload只带47key原字面，重复最后属性生效且未知key不猜译',()=>{
  const union=new Set();
  for(const file of ['whatsapp-contacts-preload.cjs','whatsapp-export-preload.cjs']){
    const code=fs.readFileSync(path.join(root,'src',file),'utf8'),match=code.match(/const GUEST_LABELS = (\{[\s\S]*?\n\});/);assert.ok(match);
    const table=JSON.parse(match[1]);for(const [key,value]of Object.entries(table)){union.add(key);assert.deepEqual(value,original[key]);}
    const block=code.slice(code.indexOf('const GUEST_LABELS ='),code.indexOf(';',code.indexOf('const guestLabel ='))+1);
    for(const locale of ['zh-CN','en-US','vi']){const realm=vm.createContext({});vm.runInContext(block,realm);vm.runInContext('guestLabelLocale='+JSON.stringify(locale),realm);for(const key of Object.keys(table))assert.equal(vm.runInContext('guestLabel('+JSON.stringify(key)+')',realm),locale==='zh-CN'?key:original[key][locale]);assert.equal(vm.runInContext("guestLabel('toString')",realm),'toString');assert.equal(vm.runInContext("guestLabel('关闭导出')",realm),'关闭导出');}
  }
  assert.deepEqual([...union].sort(),[...waLabelKeys].sort());const duplicates=evidence.entriesInOriginalOrder.filter(([key])=>key==='跟进信息，最多200字符');assert.equal(duplicates.length,2);assert.notDeepEqual(duplicates[0][1],duplicates[1][1]);assert.equal(original['跟进信息，最多200字符']['en-US'],'Follow-up information, up to 200 characters');
});

test('宿主启动快照覆盖设置变化和后来窗口；原生导出标题只来自可信闭包，取消/成功不改bytes',async()=>{
  const code=fs.readFileSync(path.join(root,'src/main.cjs'),'utf8'),provider=code.match(/getSettings:(\(\)=>\{const s=store\.state\.settings;return \{[^;]+\};\})/)?.[1],callback=code.match(/saveExport:(input=>saveContactExport\(input,[^\n]+?\)),verifyOwner:/)?.[1];assert.ok(provider);assert.ok(callback);
  const helper=code.slice(code.indexOf('async function saveContactExport('),code.indexOf('\nconst actions='));assert.ok(helper.startsWith('async function saveContactExport('));
  function host(locale){const requests=[],writes=[],store={state:{settings:{locale}}};let cancelled=true;const realm=vm.createContext({store,readOnlyInspection:false,metadataInspection:false,path,win:{},beginNativeModal:()=>()=>{},dialog:{showSaveDialog:async(_win,options)=>{requests.push(options);return cancelled?{canceled:true}:{canceled:false,filePath:'isolated-public.csv'};}},atomicExportFile:async input=>{writes.push(input);return{saved:true};}});vm.runInContext('const startupLocale=store.state.settings.locale;\n'+helper+'\nglobalThis.hostSettings=('+provider+');globalThis.hostSave=('+callback+');',realm);return{realm,store,requests,writes,allow:()=>{cancelled=false;}};}
  for(const locale of ['zh-CN','en-US','vi']){
    const h=host(locale),expected=locale==='zh-CN'?'导出':original['导出'][locale],csv='=unmodified,'+waLabelKeys.join(',')+'\n',bytes=Buffer.from(csv),validate=async()=>true,isCurrent=()=>true,input={bytes,suggestedName:'123.csv',validate,isCurrent,title:'untrusted-unused-title'};h.store.state.settings.locale=locale==='vi'?'en-US':'vi';assert.equal(h.realm.hostSettings().locale,locale);
    const cancelled=await h.realm.hostSave(input);assert.equal(cancelled.cancelled,true);assert.equal(h.writes.length,0);assert.equal(h.requests[0].title,expected);assert.equal(h.requests[0].defaultPath,'123.csv');
    h.allow();assert.equal((await h.realm.hostSave(input)).saved,true);assert.equal(h.requests[1].title,expected);assert.equal(h.writes[0].bytes,bytes);assert.equal(h.writes[0].validate,validate);assert.equal(h.writes[0].isCurrent,isCurrent);assert.equal(bytes.toString(),csv);
    const restarted=host(h.store.state.settings.locale);assert.equal(restarted.realm.hostSettings().locale,h.store.state.settings.locale);
  }
});
