'use strict';
const fs=require('node:fs'),vm=require('node:vm');
const {runTelegramAMessage}=require('../../src/telegram-a-message.cjs');
const source=fs.readFileSync(require.resolve('../fixtures/telegram-a-message-native.mjs'),'utf8').replace(/^export \{[^\n]+\};?\s*$/m,'');
function telegramAFixture({waitLimit=5000}={}){
  const events=new Map(),nodes=new Map(),location={origin:'https://web.telegram.org',pathname:'/a/',href:'https://web.telegram.org/a/'};
  const window={addEventListener:(name,fn)=>{const list=events.get(name)||[];list.push(fn);events.set(name,list);}};
  const context=vm.createContext({window,location,URL,Blob,File,Uint8Array,structuredClone,queueMicrotask,clearTimeout,setTimeout:(fn,ms)=>setTimeout(fn,Math.min(ms,waitLimit)),document:{querySelector:selector=>{if(!nodes.has(selector))nodes.set(selector,{dataset:{}});return nodes.get(selector);}}});
  vm.runInContext(source+';window.nativeNamespace={getGlobal:publicGlobal,getActions:publicActions,addActionHandler:publicObserver,callApi:publicApi,subscribe:publicSubscribe,unsubscribe:publicUnsubscribe};',context);
  const api={...window.nativeNamespace,capabilities:{jobs:true}};let selected=api;
  window[Symbol.for('flyme.telegram.native.v1')]={load:async()=>selected};
  return {context,window,api,location,control:window.fixture,global:api.getGlobal(),events,
    replaceApi(value){selected=value;},
    update(value){context.updateValue=value;vm.runInContext('update(updateValue)',context);delete context.updateValue;},
    invoke(input){return vm.runInContext('('+runTelegramAMessage.toString()+')('+JSON.stringify({platform:'telegram-z',...input})+')',context);},
    run(fn,input){return vm.runInContext('('+fn.toString()+')('+JSON.stringify(input)+')',context);},
    read(expression){return vm.runInContext(expression,context);}
  };
}
module.exports={telegramAFixture};
