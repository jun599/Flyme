'use strict';
// Runs the production TSX with deterministic React commits, without Electron or GUI.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createRequire}=require('node:module');
assert(process.env.SIGNAL_SOURCE_DIR,'Set SIGNAL_SOURCE_DIR to the isolated, pinned Signal source');
const sourceRequire=createRequire(path.join(path.resolve(process.env.SIGNAL_SOURCE_DIR),'package.json'));
const ts=sourceRequire('typescript');
const component=path.resolve(__dirname,'../overlay/ts/flyme/FlymeIncoming.preload.tsx');
const compiled=ts.transpileModule(fs.readFileSync(component,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const tick=()=>new Promise(setImmediate);

test('synced sent bubbles and peer text containing the account recovery key never leave the renderer',async()=>{
  const folder=path.dirname(component),sent=[];
  // A short artificial marker exercises Signal's paste normalization without using a real key.
  const state={items:{accountEntropyPool:'exampleo0marker'}};
  const bridgeChannels={update:'update',view:'view',translate:'translate',cancel:'cancel'};
  const deps={
    electron:{ipcRenderer:{on(){},async invoke(channel,payload){if(channel==='view')return {phase:'ready'};sent.push({channel,payload});return {text:'ok',revision:1,cached:false};}}},
    react:{},'../state/selectors/conversations.dom.ts':{},'../state/selectors/items.dom.ts':{getItems:s=>s.items},
    '../state/selectors/nav.std.ts':{},'../util/registration.preload.ts':{},'../util/countUnreadStats.std.ts':{},
    './SignalBridge.std.ts':{bridgeChannels,standaloneView:{}},'./flymeSendPolicy.preload.ts':{bindFlymeSendPolicy(){}},
  };
  const load=name=>{
    if(Object.hasOwn(deps,name))return deps[name];
    assert(['./flymeBridge.preload.ts','./RecoveryKey.std.ts'].includes(name));
    const source=ts.transpileModule(fs.readFileSync(path.join(folder,name),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const exports={};vm.runInNewContext(source,{exports,require:load,crypto:require('node:crypto').webcrypto,window:{reduxStore:{getState:()=>state}}});
    return exports;
  };
  const {requestFlymeTranslation}=load('./flymeBridge.preload.ts');
  for(const isSelf of [true,false]){
    const bubble=harness({direction:isSelf?'outgoing':'incoming',status:isSelf?'sent':undefined,text:'Saved text: EXAMple #\n=marker here.'});
    bubble.render();
    const result=await requestFlymeTranslation(bubble.requests[0].input,bubble.requests[0].signal);
    assert.equal(sent.length,0,'no translation IPC can carry protected text');assert.equal(result.skipped,true);
  }
  const ordinary=harness();ordinary.render();
  await requestFlymeTranslation(ordinary.requests[0].input,ordinary.requests[0].signal);
  assert.equal(sent.length,1);assert.equal(sent[0].channel,'translate');
});

function harness(overrides={}) {
  const h={now:100,requests:[],view:{phase:'ready',active:true,incomingGeneration:1,outgoingGeneration:1,revision:1},config:{revision:1,translation:{incoming:true,outgoing:true,group:true,fontSize:14,fontColor:'#18a058'}},message:{direction:'incoming',status:undefined,conversationId:'conversation-a',id:'message-a',timestamp:1,isMessageRequestAccepted:true,text:'Public English body',...overrides},slots:[],pending:[],index:0,refs:new Set(),node:{dataset:{},title:'',removeAttribute(name){if(name==='title')this.title='';else if(name==='data-flyme-translation-ms')delete this.dataset.flymeTranslationMs;},setAttribute(name,value){if(name==='title')this.title=value;else if(name==='data-flyme-translation-ms')this.dataset.flymeTranslationMs=value;}}};
  const effect=(fn,deps,layout)=>{const index=h.index++,old=h.slots[index];if(!old||deps.some((value,i)=>!Object.is(value,old.deps[i]))){h.slots[index]={deps,cleanup:old?.cleanup};h.pending.push({index,fn,layout});}};
  const react={useState(initial){const index=h.index++;if(!(index in h.slots))h.slots[index]={value:initial};return[h.slots[index].value,value=>{h.slots[index].value=value;}];},useRef(value){const index=h.index++;if(!(index in h.slots))h.slots[index]={current:value};return h.slots[index];},useEffect:(fn,deps)=>effect(fn,deps,false),useLayoutEffect:(fn,deps)=>effect(fn,deps,true)};
  const jsx=(type,props)=>{if(props.ref){props.ref.current=h.node;h.refs.add(props.ref);}return{type,props,node:h.node};};
  const exports={};
  const deps={react,'react/jsx-runtime':{jsx,jsxs:jsx},'../components/conversation/MessageBodyReadMore.dom.tsx':{isFullBodyVisible:(body,limit)=>limit===undefined||body.length<=limit},'../types/BodyRange.std.ts':{BodyRange:{isFormatting:value=>value.style!==undefined,Style:{SPOILER:1}},applyRangesToText:({body})=>({body})},'../util/Attachment.std.ts':{isDownloaded:value=>value.downloaded!==false},'./SignalBridge.std.ts':{flymeMessage:(_locale,zh)=>zh,maxTranslationLength:12000},'./flymeBridge.preload.ts':{useFlymeView:()=>h.view,useFlymeConfiguration:()=>h.config,requestFlymeTranslation:(input,signal)=>new Promise((resolve,reject)=>h.requests.push({input,signal,resolve,reject}))}};
  const timers = new Set();
  deps['../util/timeout.std.ts'] = {LongTimeout: class {
    constructor(callback, delay) {
      this.deadline = h.now + delay;
      this.callback = callback;
      timers.add(this);
    }
    clear() { timers.delete(this); }
  }};
  h.advance = ms => {
    h.now += ms;
    for (const timer of timers) {
      if (timer.deadline <= h.now) { timer.clear(); timer.callback(); }
    }
    return h.render();
  };
  vm.runInNewContext(compiled,{exports,require:name=>{assert(Object.hasOwn(deps,name),'Unexpected runtime dependency '+name);return deps[name];},AbortController,Date:{now:()=>h.now},performance:{now:()=>h.now}});
  h.render=()=>{h.index=0;h.pending=[];const output=exports.FlymeIncoming({message:h.message,i18n:{getLocale:()=> 'zh-CN'}});if(!output)for(const ref of h.refs)ref.current=null;for(const entry of [...h.pending.filter(item=>item.layout),...h.pending.filter(item=>!item.layout)]){h.slots[entry.index].cleanup?.();h.slots[entry.index].cleanup=entry.fn();}h.output=output;return output;};
  h.translate=async(index=0,text='公开译文')=>{h.requests[index].resolve({text,revision:h.requests[index].input.revision,cached:false});await tick();return h.render();};
  return h;
}

test('only confirmed native outgoing bubbles use incoming display requests with true isSelf',async()=>{
  for(const status of ['sent','delivered','read','viewed']){
    const h=harness({direction:'outgoing',status});h.render();assert.equal(h.requests.length,1,status);
    assert.equal(h.requests[0].input.direction,'incoming');assert.equal(h.requests[0].input.isSelf,true);assert.equal(h.requests[0].input.messageId,'message-a');
    const output=await h.translate();assert.equal(output.props.children,'公开译文');
  }
  for(const status of [undefined,'sending','error','paused','partial-sent']){const h=harness({direction:'outgoing',status});assert.equal(h.render(),null);assert.equal(h.requests.length,0,status);}
});

test('incoming metadata remains false and host policy decides own cached results when outgoing is off',()=>{
  const incoming=harness();incoming.render();assert.equal(incoming.requests[0].input.isSelf,false);
  const own=harness({direction:'outgoing',status:'sent'});own.config.translation.outgoing=false;own.render();assert.equal(own.requests[0].input.isSelf,true);
  for(const change of [h=>h.config.translation.incoming=false,h=>{h.message.conversationType='group';h.config.translation.group=false;}]){const h=harness({direction:'outgoing',status:'sent'});change(h);h.render();assert.equal(h.requests.length,0);}
});

test('own bubbles keep deleted, disappearing, view-once, spoiler and incomplete-body protections',()=>{
  for(const patch of [{deletedForEveryone:true},{expirationLength:10},{expirationTimestamp:99},{isTapToView:true},{isMessageRequestAccepted:false},{bodyRanges:[{style:1,start:0,length:4}]},{textAttachment:{pending:true}},{textAttachment:{downloaded:false}},{textAttachment:{wasTooBig:true}},{displayLimit:3}]){
    const h=harness({direction:'outgoing',status:'sent',...patch});h.render();assert.equal(h.requests.length,0,JSON.stringify(patch));
  }
  const visible=harness({direction:'outgoing',status:'sent',bodyRanges:[{style:1,start:0,length:4}],isSpoilerExpanded:{1:true}});visible.render();assert.equal(visible.requests.length,1);
});

test('late own-bubble results cannot appear under a changed message, conversation, source, direction or generation',async()=>{
  for(const change of [h=>h.message.id='message-b',h=>h.message.conversationId='conversation-b',h=>h.message.text='Changed body',h=>h.message.direction='incoming',h=>h.view={...h.view,incomingGeneration:2},h=>h.config={...h.config,revision:2}]){
    const h=harness({direction:'outgoing',status:'sent'});h.render();change(h);h.render();assert.equal(h.requests[0].signal.aborted,true);h.requests[0].resolve({text:'stale',revision:1,cached:false});await tick();assert.equal(h.render(),null);
  }
});

test('disappearing group text uses an uncached request, then removes its translation at the native deadline',async()=>{
  for(const direction of ['incoming','outgoing']){
    const h=harness({conversationType:'group',direction,status:'sent',expirationLength:1000});
    h.render();
    assert.equal(h.requests[0].input.ephemeral,true);
    assert.equal((await h.translate()).props.children,'公开译文');
    // The native read transition supplies a deadline after the request was made.
    h.message.expirationTimestamp=h.now+1000;
    h.render();
    assert.equal(h.advance(999).props.children,'公开译文');
    assert.equal(h.requests.length,1);
    assert.equal(h.advance(1),null);
    assert.equal(h.requests[0].signal.aborted,true);
    assert.ok(!h.slots.some(slot=>slot.value?.text==='公开译文'));
  }
  const ordinary=harness({conversationType:'group'});ordinary.render();
  assert.equal(Object.hasOwn(ordinary.requests[0].input,'ephemeral'),false);
});

test('expired, deleted, hidden and unmounted group bubbles cancel work and ignore late completions',async()=>{
  const expiring={conversationType:'group',expirationLength:1000,expirationTimestamp:500};
  for(const end of ['expire','delete','hide','unmount','switch']){
    const h=harness(expiring);h.render();const request=h.requests[0];
    if(end==='expire')h.advance(400);
    else if(end==='unmount'){for(const slot of h.slots)slot.cleanup?.();}
    else{
      if(end==='delete')h.message.deletedForEveryone=true;
      if(end==='hide')h.view={...h.view,active:false};
      if(end==='switch')h.message={...h.message,conversationId:'different-group',id:'different-message'};
      assert.equal(h.render(),null);
    }
    assert.equal(request.signal.aborted,true,end);
    request.resolve({text:'late translation',revision:1,cached:false});await tick();
    assert.ok(!h.slots.some(slot=>slot.value?.text==='late translation'),end);
  }
  for(const patch of [{expirationTimestamp:99},{isTapToView:true},{deletedForEveryone:true},{isMessageRequestAccepted:false},{bodyRanges:[{style:1,start:0,length:4}]},{displayLimit:3},{textAttachment:{pending:true}}]){
    const h=harness({...expiring,...patch});h.render();
    assert.equal(h.requests.length,0,JSON.stringify(patch));
  }
  const off=harness(expiring);off.config.translation.group=false;
  assert.equal(off.render(),null);assert.equal(off.requests.length,0);
});

function luminance(color){const rgb=color.slice(1).match(/../g).map(value=>parseInt(value,16)/255).map(value=>value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4);return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;}
test('own translation preserves configured text color with at least 4.5:1 contrast on its explicit background',async()=>{
  for(const color of ['#18a058','#ffffff','#000000','#ff0000','#4285f4','#777777']){
    const h=harness({direction:'outgoing',status:'sent'});h.config.translation.fontColor=color;h.render();const output=await h.translate();
    assert.equal(output.props.style.color,color);const background=output.props.style.backgroundColor;assert.match(background,/^#[\da-f]{6}$/i);
    const [light,dark]=[luminance(color),luminance(background)].sort((a,b)=>b-a);assert.ok((light+0.05)/(dark+0.05)>=4.5,color);
  }
});

test('new visible body and translation commits expose elapsed milliseconds without logging identities',async()=>{
  const h=harness({direction:'outgoing',status:'sent'});h.render();h.now=426;const output=await h.translate();
  assert.equal(output.node.dataset.flymeTranslationMs,'326');assert.equal(output.node.title,'译文显示耗时 326 毫秒');
});

test('hidden completion and an already rendered result after reopening do not claim measured display latency',async()=>{
  const h=harness({direction:'outgoing',status:'sent'});h.render();h.view={...h.view,active:false};h.render();h.now=500;await h.translate();assert.equal(h.node.dataset.flymeTranslationMs,undefined);
  h.view={...h.view,active:true};h.now=800;h.render();assert.equal(h.node.dataset.flymeTranslationMs,undefined);assert.equal(h.node.title,'');
});

test('body commit timing includes configuration wait and rejects negative clock intervals',async()=>{
  const h=harness();const config=h.config;h.config=null;h.render();h.now=200;h.config=config;h.render();h.now=450;await h.translate();assert.equal(h.node.dataset.flymeTranslationMs,'350');
  const invalid=harness();invalid.render();invalid.now=50;await invalid.translate();assert.equal(invalid.node.dataset.flymeTranslationMs,undefined);
});

test('child main schema accepts boolean self metadata only on incoming bubble requests',()=>{
  const file=path.resolve(__dirname,'../overlay/ts/flyme/FlymeBridge.main.ts'),exports={};
  const source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  vm.runInNewContext(source+'\nexports.testRequest=request;',{exports,require:name=>{
    if(name==='node:crypto')return require(name);
    if(name==='electron')return {};
    if(name==='zod')return sourceRequire(name);
    if(name==='./BridgeSocket.node.ts')return {};
    if(name==='./managedMode.main.ts')return {managedLaunch:undefined};
    if(name==='./SignalBridge.std.ts')return {maxTranslationLength:12000,bridgeChannels:{},standaloneView:{}};
    throw Error(name);
  }});
  const base={requestId:'2b6bc463-8ce5-48df-a842-e098e473f00e',revision:1,conversationId:'conversation-a',conversationType:'private',text:'Published text'};
  for(const isSelf of [true,false])assert.equal(exports.testRequest.parse({...base,direction:'incoming',messageId:'message-a',sentAt:1,isSelf}).isSelf,isSelf);
  assert.equal(exports.testRequest.safeParse({...base,direction:'incoming',messageId:'message-a',sentAt:1,isSelf:'true'}).success,false);
  assert.equal(exports.testRequest.safeParse({...base,direction:'outgoing',isSelf:true}).success,false);
  assert.equal(exports.testRequest.safeParse({...base,direction:'outgoing'}).success,true);
  const group={...base,conversationType:'group',direction:'incoming',messageId:'group-message',sentAt:1,isSelf:false};
  assert.equal(exports.testRequest.parse({...group,ephemeral:true}).ephemeral,true);
  assert.equal(exports.testRequest.safeParse({...group,ephemeral:false}).success,false);
  assert.equal(exports.testRequest.safeParse({...base,direction:'outgoing',ephemeral:true}).success,false);
});
