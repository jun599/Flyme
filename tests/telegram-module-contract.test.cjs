'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {discoverTelegramContract}=require('../src/telegram-module-contract.cjs');

// Public Telegram's Teact facade and selectors, with arbitrary local/export
// names. No fixture source is evaluated by discovery.
const core=`
let state={}, handlers={}, actions={}, offset=0;
function getState(){return state}
function observe(name,handler){handlers[name]||(handlers[name]=[],actions[name]=(data,other)=>dispatch(name,data,other)),handlers[name].push(handler)}
function typed(){return {getGlobal:getState,setGlobal:setState,getActions:getActions,getPromiseActions:getActions,addActionHandler:observe,withGlobal:connect,execAfterActions:flush}}
const facade=typed(), globalGetter=facade.getGlobal, actionListener=facade.addActionHandler;
function selectTab(global,...[tab=tabId()]){return global.byTabId[tab]}
function listGetter(global,...[tab=tabId()]){let {messageLists:lists}=selectTab(global,tab);if(lists.length)return lists[lists.length-1]}
function serverTime(){return Math.floor(Date.now()/1000)+offset}
export {globalGetter as publicGlobal,listGetter as publicList,actionListener as publicAction,serverTime as publicClock};
`;
const voice=`
let listeners=[], progress=new Map(), worker={}, shared=false, ready=true, deferred=[];
function messages(global,chat){return global.messages.byChatId[chat]?.byId}
function messageGetter(global,chat,id){let records=messages(global,chat);return records?records[id]:void 0}
function voiceGetter(message){return message.content.voice}
function audioGetter(message){return message.content.audio}
function documentHash(media,mode){let hash=\`document\${media.id}\`;switch(mode){case 'micro':case 'pictogram':return;case 'download':return \`\${hash}?download\`;default:return hash}}
function mediaHash(media,mode){switch(media.mediaType){case 'photo':return photoHash(media,mode);case 'video':return videoHash(media,mode);case 'document':return otherHash(media,mode);case 'audio':return documentHash(media,mode);case 'voice':return documentHash(media,mode);case 'sticker':return stickerHash(media,mode);case 'webDocument':return webHash(media);default:return}}
function api(name,...args){if(!ready&&shared){deferred.push({name,args});return}return shared?remote({type:'callMethod',name,args}):local({name,args})}
function cancel(callback){callback.isCanceled=true;let {messageId:id}=progress.get(callback)||{};id&&(shared?cancelRemote(id):worker.postMessage({type:'cancelApiProgress',token:tabId(),messageId:id}))}
function listen(callback){listeners.push(callback)}
function unlisten(callback){let index=listeners.indexOf(callback);index!==-1&&listeners.splice(index,1)}
function notify(){listeners.forEach(callback=>callback(state))}
export {messageGetter as publicMessage,voiceGetter as publicVoice,audioGetter as publicAudio,mediaHash as publicHash,api as publicApi,cancel as publicCancel,listen as publicSubscribe,unlisten as publicUnsubscribe};
`;
const all=core+voice;
const coreExports={getGlobal:'publicGlobal',getCurrentList:'publicList',addActionHandler:'publicAction',clock:'publicClock'};
const fullExports={...coreExports,getMessage:'publicMessage',getVoice:'publicVoice',getAudio:'publicAudio',getMediaHash:'publicHash',callApi:'publicApi',cancelProgress:'publicCancel',subscribe:'publicSubscribe',unsubscribe:'publicUnsubscribe'};

test('recognizes the linked native store, selectors and optional voice contract',()=>{
  assert.deepEqual(discoverTelegramContract(all),{exports:fullExports,capabilities:{context:true,arrivals:true,voice:true},unavailable:{}});
});

test('export spellings and local binding names can change independently',()=>{
  const replacements={state:'store947',handlers:'registry83',actions:'dispatches52',offset:'delta31',getState:'getter91',observe:'observer72',typed:'factory64',facade:'native23',globalGetter:'read19',actionListener:'on18',selectTab:'chooseTab77',listGetter:'readList81',serverTime:'now32',listeners:'subscribers91',progress:'progress44',messages:'rows61',messageGetter:'lookup71',voiceGetter:'voice42',audioGetter:'audio32',documentHash:'build86',mediaHash:'hash56',api:'dispatch94',cancel:'abort25',listen:'observe63',unlisten:'remove62',notify:'broadcast23'};
  // Preserve property names (messages is part of the global schema), while
  // renaming each binding/reference using token positions rather than regex.
  delete replacements.messages;
  const source=all.replace(/\b[A-Za-z_$][\w$]*\b/g,word=>replacements[word]||word)
    .replace(/public([A-Z][A-Za-z]*)/g,'opaque$1');
  const result=discoverTelegramContract(source);
  assert.deepEqual(result.exports,Object.fromEntries(Object.entries(fullExports).map(([name,value])=>[name,value.replace('public','opaque')])));
});

test('ignores lookalike source in comments, strings, nested scopes and unexported functions',()=>{
  const source=`/* ${all} */\nconst bait=${JSON.stringify(all)};\n${all}
function nested(){function falseClock(){return Math.floor(Date.now()/1000)+offset}return falseClock}
function unusedClock(){return Math.floor(Date.now()/1000)+offset}
function unrelated(global,...[tab=tabId()]){let {messageLists:lists}=wrongTab(global,tab);if(lists.length)return lists[lists.length-1]}
function wrongTab(global,...[tab=tabId()]){return global.unrelated[tab]}
export {unrelated as fakeList};`;
  assert.deepEqual(discoverTelegramContract(source).exports,fullExports);
});

test('does not execute top-level statements or export candidates',()=>{
  delete globalThis.telegramContractExecuted;
  const result=discoverTelegramContract(`${all}\nthrow new Error('must not execute'); globalThis.telegramContractExecuted=true;`);
  assert.equal(result.capabilities.voice,true);
  assert.equal(globalThis.telegramContractExecuted,undefined);
});

test('missing clock disables arrivals without disabling context or voice',()=>{
  const result=discoverTelegramContract(all.replace('serverTime as publicClock','getState as publicClock'));
  assert.deepEqual(result.capabilities,{context:true,arrivals:false,voice:true});
  assert.match(result.unavailable.arrivals,/server clock: not found/);
  assert.equal(result.exports.clock,undefined);assert.equal(result.exports.addActionHandler,undefined);
  assert.equal(result.exports.getCurrentList,'publicList');assert.equal(result.exports.getVoice,'publicVoice');
});

test('ambiguous core function is refused rather than choosing the first',()=>{
  const duplicate=`function anotherClock(){return Math.floor(Date.now()/1000)+offset} export {anotherClock as alternateClock}`;
  const result=discoverTelegramContract(all+duplicate);
  assert.deepEqual(result.capabilities,{context:true,arrivals:false,voice:true});
  assert.match(result.unavailable.arrivals,/server clock: ambiguous/);assert.equal(result.exports.clock,undefined);
});

test('current-list getter must use the native byTabId selector',()=>{
  const result=discoverTelegramContract(all.replace('global.byTabId[tab]','global.arbitraryTabs[tab]'));
  assert.deepEqual(result.capabilities,{context:false,arrivals:true,voice:false});
  assert.match(result.unavailable.context,/current message list: not found/);
  assert.match(result.unavailable.voice,/voice current message list: not found/);
  assert.equal(result.exports.getCurrentList,undefined);assert.equal(result.exports.getMessage,undefined);
});

test('global getter and action observer cannot bind different facades',()=>{
  const source=all.replace('actionListener=facade.addActionHandler','actionListener=unrelatedFacade.addActionHandler');
  const result=discoverTelegramContract(source);
  assert.deepEqual(result.capabilities,{context:true,arrivals:false,voice:true});
  assert.match(result.unavailable.arrivals,/action observer export: not found/);
});

test('two valid global facades are an explicit ambiguity',()=>{
  const duplicate=`const otherFacade=typed(),otherGlobal=otherFacade.getGlobal,otherAction=otherFacade.addActionHandler;export {otherGlobal as alternateGlobal,otherAction as alternateAction};`;
  assert.throws(()=>discoverTelegramContract(all+duplicate),{code:'TELEGRAM_CONTRACT_UNSUPPORTED',message:/global facade: ambiguous/});
});

test('duplicate facade properties cannot disguise the actual store getter',()=>{
  assert.throws(()=>discoverTelegramContract(all.replace('getGlobal:getState,','getGlobal:getState,getGlobal:otherState,')),{code:'TELEGRAM_CONTRACT_UNSUPPORTED',message:/global facade: not found/});
});

test('asynchronous or generator functions cannot stand in for synchronous contracts',()=>{
  for(const keyword of ['async function serverTime','function* serverTime']){
    const result=discoverTelegramContract(all.replace('function serverTime',keyword));
    assert.deepEqual(result.capabilities,{context:true,arrivals:false,voice:true});
    assert.match(result.unavailable.arrivals,/server clock: not found/);
  }
});

test('action observer must initialize the same native callback list',()=>{
  const result=discoverTelegramContract(all.replace('handlers[name]=[]','differentHandlers[name]=[]'));
  assert.deepEqual(result.capabilities,{context:true,arrivals:false,voice:true});
  assert.match(result.unavailable.arrivals,/action observer: not found/);
});

test('missing observer property or export only disables arrivals',()=>{
  for(const source of [all.replace('addActionHandler:observe,',''),all.replace('actionListener as publicAction,','')]){
    const result=discoverTelegramContract(source);
    assert.deepEqual(result.capabilities,{context:true,arrivals:false,voice:true});
    assert.match(result.unavailable.arrivals,/action observer(?: export)?: not found/);
    assert.equal(result.exports.addActionHandler,undefined);
  }
});

test('ambiguous observer and current-list exports are not used by their consumers',()=>{
  const observer=discoverTelegramContract(all+'const extraAction=facade.addActionHandler;export {extraAction};');
  assert.equal(observer.capabilities.context,true);assert.equal(observer.capabilities.arrivals,false);
  assert.match(observer.unavailable.arrivals,/action observer export: ambiguous/);
  const list=discoverTelegramContract(all+`function otherList(global,...[tab=tabId()]){let {messageLists:lists}=selectTab(global,tab);if(lists.length)return lists[lists.length-1]}export {otherList};`);
  assert.deepEqual(list.capabilities,{context:false,arrivals:true,voice:false});
  assert.match(list.unavailable.context,/current message list: ambiguous/);
});

test('independent missing capabilities retain only the validated shared store',()=>{
  const result=discoverTelegramContract(core.replace('listGetter as publicList,','').replace('serverTime as publicClock','getState as publicClock'));
  assert.deepEqual(result.exports,{getGlobal:'publicGlobal'});
  assert.deepEqual(result.capabilities,{context:false,arrivals:false,voice:false});
  assert.deepEqual(Object.keys(result.unavailable),['context','arrivals','voice']);
});

test('missing optional voice functions do not disable text context and arrivals',()=>{
  const result=discoverTelegramContract(core);
  assert.deepEqual(result.exports,coreExports);
  assert.deepEqual(result.capabilities,{context:true,arrivals:true,voice:false});
  assert.match(result.unavailable.voice,/message getter: not found/);
});

test('ambiguous voice getter disables voice without making an arbitrary call',()=>{
  const source=all+`function extraVoice(message){return message.content.voice} export {extraVoice as differentVoice};`;
  const result=discoverTelegramContract(source);
  assert.deepEqual(result.exports,coreExports);
  assert.equal(result.capabilities.voice,false);
  assert.match(result.unavailable.voice,/voice getter: ambiguous/);
});

test('voice subscriptions must publish the same native global store',()=>{
  const result=discoverTelegramContract(all.replace('callback(state)','callback(unrelatedState)'));
  assert.deepEqual(result.exports,coreExports);
  assert.match(result.unavailable.voice,/global callbacks: not found/);
});

test('voice unsubscription must remove from the exact subscribed callback list',()=>{
  const result=discoverTelegramContract(all.replace('listeners.splice(index,1)','unrelated.splice(index,1)'));
  assert.equal(result.capabilities.voice,false);
  assert.match(result.unavailable.voice,/global callbacks: not found/);
});

test('media hash needs an actual voice download branch, not only matching switch labels',()=>{
  const result=discoverTelegramContract(all.replace('${hash}?download','${hash}?thumbnail'));
  assert.equal(result.capabilities.voice,false);
  assert.match(result.unavailable.voice,/media hash: not found/);
});

test('a coincidental API dispatcher string cannot satisfy the native contract',()=>{
  const result=discoverTelegramContract(all.replace("type:'callMethod'","type:'notCallMethod'"));
  assert.equal(result.capabilities.voice,false);
  assert.match(result.unavailable.voice,/API dispatcher: not found/);
});

test('invalid JavaScript and wrong input types fail with clear errors',()=>{
  assert.throws(()=>discoverTelegramContract('export {'),{code:'TELEGRAM_CONTRACT_INVALID'});
  assert.throws(()=>discoverTelegramContract(null),TypeError);
});
