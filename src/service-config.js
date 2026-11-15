'use strict';

(function(root){
  const profiles=Object.freeze({
    openai:Object.freeze({label:'OpenAI 官方',endpoint:'https://api.openai.com/v1'}),
    gemini:Object.freeze({label:'Gemini 官方',endpoint:'https://generativelanguage.googleapis.com/v1beta'}),
    custom:Object.freeze({label:'自定义兼容服务',endpoint:''})
  });
  function endpointURL(endpoint){
    if(typeof endpoint!=='string')return null;
    try{return new URL(endpoint);}catch{return null;}
  }
  function inferProfile(endpoint){
    const url=endpointURL(endpoint);
    if(!url||url.username||url.password||url.search||url.hash)return 'custom';
    const base=url.origin+url.pathname.replace(/\/$/,'');
    if(base===profiles.gemini.endpoint)return 'gemini';
    return base.replace(/\/(?:chat\/completions|models)$/,'')===profiles.openai.endpoint?'openai':'custom';
  }
  function isGeminiEndpoint(endpoint){
    return endpointURL(endpoint)?.origin==='https://generativelanguage.googleapis.com';
  }
  // Verified against official model cards on 2026-11-14. Availability still
  // depends on the user's project; these are choices, not a successful API test.
  const catalogue=Object.freeze({
    openai:Object.freeze({text:Object.freeze(['gpt-6.1-terra','gpt-6-luna','gpt-6-astra']),voice:Object.freeze(['gpt-transcribe'])}),
    gemini:Object.freeze({text:Object.freeze(['gemini-3.5-flash-lite','gemini-3.8-flash']),voice:Object.freeze(['gemini-3.5-flash-lite','gemini-3.8-flash'])})
  });
  function getModels({kind,provider}){return [...(catalogue[provider]?.[kind==='voice'?'voice':'text']||[])];}
  function apiProvider(config={}){
    if(['openai','gemini'].includes(config.provider))return config.provider;
    return inferProfile(config.endpoint)==='gemini'?'gemini':'openai';
  }
  function modelSupports({kind,provider,model}){
    if(typeof model!=='string')return false;
    if(kind==='voice')return getModels({kind,provider}).some(id=>model===id||model.startsWith(id+'-20'));
    if(provider==='gemini')return /^gemini-/.test(model)&&!/(?:image|tts|live|transcribe|embedding|omni|banana)/i.test(model);
    return /^(?:gpt-\d|o[1-9])/.test(model)&&!/(?:image|audio|tts|realtime|transcribe|search|codex|cyber|deep-research)/i.test(model);
  }
  const api=Object.freeze({profiles,inferProfile,isGeminiEndpoint,getModels,apiProvider,modelSupports});
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.FreeServiceConfig=api;
})(globalThis);
