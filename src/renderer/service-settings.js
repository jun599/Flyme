'use strict';
(function(root){
  const CUSTOM_MODEL='__custom__',KINDS=['translation','ai','voice'];
  function normalizedDraft(kind,value={}){
    const common={endpoint:String(value.endpoint||'').trim(),apiKey:String(value.apiKey||'').trim()};
    if(kind==='voice')return {provider:value.provider,enabled:value.enabled===true,reuseTranslation:value.reuseTranslation!==false,...common,audioModel:String(value.audioModel??'gpt-transcribe').trim()};
    const provider=kind==='translation'?{provider:value.provider||'none'}:value.provider===undefined?{}:{provider:value.provider};
    return {...provider,...common,model:String(value.model||'').trim(),...(kind==='translation'?{prompt:String(value.prompt||'').trim()}:{})};
  }
  function create({document,invoke,config,errorMessage=error=>error.message,onEdit=()=>{}}){
    const forms={},get=id=>document.getElementById(id);
    for(const kind of KINDS){
      forms[kind]={kind,revision:0,passedSignature:null,testRequest:null,modelRequest:null,loadedModelKey:null,models:[],baseline:null,lastEndpoint:'',independentVoice:false,explicitAIProvider:false,
        profile:get(`setting-${kind}-provider`),endpoint:get(`setting-${kind}-endpoint`),model:get(`setting-${kind}-model`),custom:get(`setting-${kind}-custom-model`),customField:get(`${kind}-custom-model-field`),key:get(`setting-${kind}-key`),
        result:get(kind==='voice'?'voice-test-status':`${kind}-test-result`),button:get(`${kind}-test`),modelStatus:get(`${kind}-model-list-status`),keyStatus:get(`${kind}-key-status`),prompt:kind==='translation'?get('setting-translation-prompt'):null};
    }
    function read(kind){
      const form=forms[kind],profile=form.profile.value,model=form.model.value===CUSTOM_MODEL?form.custom.value:form.model.value;
      const value={provider:profile==='custom'?'openai':profile,endpoint:form.endpoint.value,apiKey:form.key.value,model,prompt:form.prompt?.value};
      if(kind==='ai'&&!form.explicitAIProvider)delete value.provider;
      if(kind==='voice'){
        Object.assign(value,{enabled:get('setting-voice-enabled').checked,reuseTranslation:get('setting-voice-reuse-translation').checked,audioModel:model});
        // Reading old settings must not convert an inherited address into an independent one.
        if(!form.independentVoice){value.provider=undefined;value.endpoint=form.baseline?.endpoint||'';}
      }
      return normalizedDraft(kind,value);
    }
    function credentials(translation){return {provider:config.apiProvider(translation),endpoint:translation.endpoint,apiKey:translation.apiKey||''};}
    function voiceService(voice,translation){
      const inherited=voice.reuseTranslation,legacy=!voice.provider&&inherited;
      return {provider:voice.provider||config.apiProvider(inherited?translation:voice),endpoint:legacy?translation.endpoint:voice.endpoint,audioModel:voice.audioModel,
        credentials:inherited?credentials(translation):{provider:config.apiProvider(voice),endpoint:voice.endpoint,apiKey:voice.apiKey||''}};
    }
    function signature(kind){const draft=read(kind);return JSON.stringify(kind==='voice'?[draft,voiceService(draft,read('translation'))]:draft);}
    function changed(kind){
      const draft=read(kind),baseline=normalizedDraft(kind,forms[kind].baseline||{});
      if(kind==='voice'){
        const ownChange=JSON.stringify({...draft,enabled:false})!==JSON.stringify({...baseline,enabled:false});
        return ownChange||draft.enabled&&(!baseline.enabled||JSON.stringify(voiceService(draft,read('translation')))!==JSON.stringify(voiceService(baseline,normalizedDraft('translation',forms.translation.baseline||{}))));
      }
      return !!draft.apiKey||JSON.stringify(draft)!==JSON.stringify(baseline);
    }
    function profileFor(kind,value){
      if(kind==='translation'&&!['openai','gemini'].includes(value.provider))return value.provider;
      if(value.provider==='gemini')return 'gemini';
      return config.inferProfile(value.endpoint)==='openai'?'openai':'custom';
    }
    function voiceDisplay(voice,translation){const service=voiceService(voice,translation);return {...voice,provider:service.provider,endpoint:service.endpoint};}
    function renderModels(form){
      const allowCustom=form.profile.value==='custom',custom=allowCustom&&form.model.value===CUSTOM_MODEL,current=form.model.value===CUSTOM_MODEL?form.custom.value.trim():form.model.value;
      const builtin=config.getModels({kind:form.kind,provider:form.profile.value});
      const models=[...new Set([current,...builtin,...form.models].filter(Boolean))];
      const choices=[['','请选择模型'],...models.map(model=>[model,model]),...(allowCustom?[[CUSTOM_MODEL,'自定义模型…']]:[])];
      form.model.replaceChildren(...choices.map(([value,label])=>{const option=document.createElement('option');option.value=value;option.textContent=label;return option;}));
      form.model.value=custom?CUSTOM_MODEL:current;form.customField.hidden=!custom;form.custom.disabled=form.model.disabled||!custom;
    }
    function renderFields(kind){
      const form=forms[kind],profile=form.profile.value,api=['openai','gemini','custom'].includes(profile),external=api||profile==='libretranslate',reuse=kind==='voice'&&get('setting-voice-reuse-translation').checked;
      form.endpoint.disabled=!external;form.endpoint.readOnly=api&&profile!=='custom';form.model.disabled=!api;form.key.disabled=!external||reuse;
      get(`${kind}-model-field`).hidden=!api;get(`${kind}-endpoint-field`).hidden=!external;get(`${kind}-key-field`).hidden=!external||reuse;
      form.modelStatus.hidden=!api;form.keyStatus.hidden=!external;
      form.customField.hidden=!api||profile!=='custom'||form.model.value!==CUSTOM_MODEL;form.custom.disabled=form.customField.hidden;
      form.button.disabled=profile==='none'||!!form.testRequest;form.lastEndpoint=form.endpoint.value.trim();
      const sameAddress=form.endpoint.value.trim()===form.baseline?.endpoint;
      form.keyStatus.textContent=reuse?'仅复用文字服务中同类、同址的 Key；语音模型独立。类型或地址不同请取消复用并填写独立 Key。':sameAddress&&form.baseline?.hasApiKey?'已保存此地址的 API Key；留空保留。':'未保存此地址的 API Key；无需密钥的本机服务可留空。';
      if(kind==='translation'){
        form.prompt.disabled=!api;get('translation-prompt-reset').disabled=!api;get('translation-prompt-field').hidden=!api;get('translation-prompt-controls').hidden=!api;
        get('translation-prompt-note').textContent='留空使用默认翻译指令。语气或术语偏好最多 4000 字符；测试当前草稿后保存生效。';
        get('translation-provider-note').textContent=profile==='google'?'Google 网页翻译无需模型或 Key；已保存的 API 配置会保留，仍可供同类语音服务复用。':profile==='none'?'尚未选择翻译服务。账号翻译开关不会在此状态下上传消息。':profile==='gemini'?'直接调用 Gemini 原生 API；使用所选模型处理文字。':'请求将发送到所填服务地址；修改地址后请重新填写对应 Key。';
      }
    }
    function invalidate(kind,message='服务设置有未保存的改动，请测试当前草稿后保存。'){
      const form=forms[kind];form.revision++;form.passedSignature=null;form.testRequest=null;form.modelRequest=null;
      form.button.disabled=form.profile.value==='none';form.button.setAttribute('aria-busy','false');form.model.setAttribute('aria-busy','false');form.result.classList.remove('test-failed');if(message)form.result.textContent=message;
    }
    function refreshInheritedVoice(){
      const form=forms.voice;if(!form.baseline||!get('setting-voice-reuse-translation').checked)return;
      invalidate('voice');form.loadedModelKey=null;
      if(!form.independentVoice){const display=voiceDisplay(read('voice'),read('translation'));form.endpoint.value=display.endpoint;form.profile.value=profileFor('voice',display);form.models=[];renderModels(form);}
      renderFields('voice');
    }
    function fill(settings,{saved=false,preserveDraft=false}={}){
      const beforeCredentials=forms.translation.baseline&&JSON.stringify([credentials(forms.translation.baseline),forms.translation.baseline.hasApiKey]);
      for(const kind of KINDS){
        const form=forms[kind],value=settings[kind]||{},baseline={...normalizedDraft(kind,value),hasApiKey:value.hasApiKey===true},updated=JSON.stringify(baseline)!==JSON.stringify(form.baseline);
        if(preserveDraft){if(updated){form.baseline=baseline;form.loadedModelKey=null;invalidate(kind);renderFields(kind);}continue;}
        if(updated||saved&&JSON.stringify(read(kind))!==JSON.stringify(normalizedDraft(kind,value))){
          invalidate(kind,null);form.baseline=baseline;form.models=[];form.loadedModelKey=null;form.modelStatus.textContent='已列出适用模型；填写 Key 后可验证当前服务提供的模型。';
          let display=baseline;
          if(kind==='ai')form.explicitAIProvider=baseline.provider!==undefined;
          if(kind==='voice'){
            form.independentVoice=!!baseline.provider;get('setting-voice-enabled').checked=baseline.enabled;get('setting-voice-reuse-translation').checked=baseline.reuseTranslation;
            display=voiceDisplay(baseline,normalizedDraft('translation',settings.translation||{}));
          }
          const profile=profileFor(kind,display);
          if(profile==='libretranslate'&&!form.profile.querySelector('option[value="libretranslate"]')){const option=document.createElement('option');option.value=profile;option.textContent='LibreTranslate（已有配置）';form.profile.append(option);}
          form.profile.value=profile;form.endpoint.value=display.endpoint;form.key.value='';form.custom.value='';
          const model=kind==='voice'?baseline.audioModel:baseline.model;
          form.model.replaceChildren();form.models=model?[model]:[];renderModels(form);form.model.value=model;if(form.prompt)form.prompt.value=baseline.prompt;
          form.result.textContent=saved?'服务设置已保存。':'测试当前填写的草稿，成功后保存；不会使用聊天内容。';
        }
        if(saved&&!form.testRequest){form.result.textContent='服务设置已保存。';form.passedSignature=null;}renderFields(kind);
      }
      const afterCredentials=JSON.stringify([credentials(forms.translation.baseline),forms.translation.baseline.hasApiKey]);
      if(beforeCredentials&&beforeCredentials!==afterCredentials&&preserveDraft)refreshInheritedVoice();
    }
    function handleInput(event){
      const kind=KINDS.find(name=>event.target.id.startsWith(`setting-${name}-`));if(!kind)return;const form=forms[kind];invalidate(kind);
      if(kind==='voice'&&event.target===form.endpoint)form.independentVoice=true;
      if(event.target===form.endpoint||event.target===form.key){
        if(event.target===form.endpoint&&form.endpoint.value.trim()!==form.lastEndpoint&&form.key.value){form.key.value='';form.result.textContent='服务地址已更改，请重新填写对应 Key，再测试当前草稿。';}form.loadedModelKey=null;renderFields(kind);
      }
      if(kind==='voice'&&event.target.id==='setting-voice-reuse-translation'){
        if(!form.independentVoice){const display=voiceDisplay(read('voice'),read('translation'));form.endpoint.value=display.endpoint;form.profile.value=profileFor('voice',display);form.models=[];renderModels(form);}form.loadedModelKey=null;renderFields(kind);
      }
      if(event.target===form.model)renderFields(kind);
      if(kind==='translation'&&['setting-translation-provider','setting-translation-endpoint','setting-translation-key'].includes(event.target.id))refreshInheritedVoice();
    }
    function changeProfile(kind){
      const form=forms[kind],profile=form.profile.value,official=config.profiles[profile];if(kind==='voice')form.independentVoice=true;if(kind==='ai')form.explicitAIProvider=true;
      if(official?.endpoint&&form.endpoint.value!==official.endpoint){form.endpoint.value=official.endpoint;form.key.value='';form.models=[];form.model.value='';form.custom.value='';}
      form.loadedModelKey=null;invalidate(kind);renderModels(form);renderFields(kind);onEdit();if(kind==='translation')refreshInheritedVoice();void loadModels(kind);
    }
    function modelRequestData(kind){const draft=read(kind);return kind==='voice'?{draft,translationDraft:read('translation')}:{kind,draft};}
    function canReadModels(kind){
      const form=forms[kind];if(form.model.disabled)return false;if(form.profile.value==='custom')return true;
      const draft=read(kind),reuse=kind==='voice'&&draft.reuseTranslation,source=reuse?read('translation'):draft,baseline=forms[reuse?'translation':kind].baseline;
      return !!source.apiKey||!!(baseline?.hasApiKey&&source.endpoint===baseline.endpoint);
    }
    async function loadModels(kind){
      const form=forms[kind];if(form.model.disabled)return false;if(!canReadModels(kind)){form.modelStatus.textContent='已显示适用模型；填写此服务的 Key 后验证可用性。';return false;}
      const payload=modelRequestData(kind),draft=payload.draft,key=JSON.stringify(kind==='voice'?voiceService(draft,payload.translationDraft):[draft.provider,draft.endpoint,draft.apiKey]);
      if(form.loadedModelKey===key||form.modelRequest?.key===key)return false;
      const request={revision:form.revision,key};form.modelRequest=request;form.model.setAttribute('aria-busy','true');form.modelStatus.textContent='正在验证当前服务的适用模型…';
      try{
        const result=await invoke(kind==='voice'?'voiceModels':'listModels',payload);if(form.modelRequest!==request||form.revision!==request.revision)return false;
        if(!Array.isArray(result?.models)||result.models.some(model=>typeof model!=='string'||!model.trim()))throw new Error('服务未返回有效模型列表');
        form.models=form.profile.value==='custom'?result.models:result.models.filter(model=>config.modelSupports({kind,provider:form.profile.value,model}));form.loadedModelKey=key;renderModels(form);
        form.modelStatus.textContent=form.models.length?`已验证 ${form.models.length} 个适用模型，保留当前选择；请测试服务草稿。`:'服务未列出适用模型；保留已有选择与内置目录，请测试所选模型。';
        const datalist=get(`${kind}-models`);if(datalist)datalist.replaceChildren(...form.models.map(model=>{const option=document.createElement('option');option.value=model;return option;}));return true;
      }catch(error){if(form.modelRequest===request&&form.revision===request.revision)form.modelStatus.textContent='验证模型失败：'+errorMessage(error)+'。保留当前模型和内置目录，仍可测试；再次打开下拉可重试。';return false;}
      finally{if(form.modelRequest===request){form.modelRequest=null;form.model.setAttribute('aria-busy','false');}}
    }
    async function test(kind){
      const form=forms[kind];if(form.profile.value==='none')return false;
      const draft=read(kind),translationDraft=kind==='voice'?read('translation'):null,request={revision:form.revision,signature:signature(kind),translationSignature:translationDraft&&JSON.stringify(translationDraft)};
      form.testRequest=request;form.passedSignature=null;form.button.disabled=true;form.button.setAttribute('aria-busy','true');form.result.classList.remove('test-failed');
      form.result.textContent=kind==='voice'?'正在上传固定的 4 秒公开英语样本测试当前草稿…':kind==='translation'?'正在使用固定公开短语 Hello world 测试当前草稿…':'正在使用固定公开问题测试当前草稿…';
      try{
        const result=await invoke({translation:'testTranslation',ai:'testAI',voice:'testVoice'}[kind],{draft,...(translationDraft?{translationDraft}:{})});
        if(form.testRequest!==request||form.revision!==request.revision||signature(kind)!==request.signature)return false;
        const text=kind==='voice'?result?.transcript:result?.text;if(typeof text!=='string'||!text.trim())throw new Error(kind==='voice'?'语音服务未返回有效转写文本。':'服务没有返回有效文本。');form.passedSignature=request.signature;
        let secondStage='';
        if(kind==='voice')secondStage=request.translationSignature!==JSON.stringify(read('translation'))?'文字翻译设置已更改，请单独测试当前文字服务。':result.translationError?`文字翻译失败：${result.translationError}。转写已成功；请检查文字服务。`:typeof result.translation==='string'&&result.translation.trim()?`文字译文：${result.translation}。`:'未测试文字翻译阶段。';
        form.result.textContent=`${kind==='voice'?'转写测试成功':'测试成功'}：${text}${Number.isFinite(result.elapsedMs)?`（${result.elapsedMs} ms）`:''}。${secondStage}${changed(kind)?'当前草稿尚未保存，请点击保存。':'当前设置未更改。'}未使用聊天内容。`;return true;
      }catch(error){if(form.testRequest===request&&form.revision===request.revision){form.result.textContent='测试失败：'+errorMessage(error);form.result.classList.add('test-failed');}return false;}
      finally{if(form.testRequest===request){form.testRequest=null;form.button.disabled=false;form.button.setAttribute('aria-busy','false');}}
    }
    function assertCanSave(){
      for(const kind of KINDS){
        if(kind==='translation'&&read(kind).provider==='none')continue;
        if(changed(kind)&&forms[kind].passedSignature!==signature(kind)){const message=`请先测试当前${{translation:'翻译',ai:'AI',voice:'语音'}[kind]}服务草稿，成功后再保存。`;forms[kind].result.textContent=message;forms[kind].result.classList.add('test-failed');throw new Error(message);}
      }
    }
    function bind(){
      for(const kind of KINDS){
        const form=forms[kind];form.profile.onchange=()=>changeProfile(kind);form.key.onblur=()=>{void loadModels(kind);};form.endpoint.onblur=()=>{void loadModels(kind);};
        form.model.onpointerdown=()=>{void loadModels(kind);};form.model.onkeydown=event=>{if(['ArrowDown','ArrowUp','Enter',' '].includes(event.key))void loadModels(kind);};form.button.onclick=()=>{void test(kind);};
      }
      get('translation-prompt-reset').onclick=()=>{const form=forms.translation;if(form.prompt.disabled)return;form.prompt.value='';invalidate('translation');onEdit();form.prompt.focus();};
    }
    return {read,fill,handleInput,changeProfile,loadModels,test,assertCanSave,bind};
  }
  const api={create,normalizedDraft,CUSTOM_MODEL};if(typeof module==='object'&&module.exports)module.exports=api;else root.FreeServiceSettings=api;
})(globalThis);
