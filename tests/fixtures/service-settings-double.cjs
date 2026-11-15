'use strict';
// Only for unrelated renderer-handler tests with bounded DOM doubles.
// Service validation and real controls are exercised by service-settings tests.
module.exports=function serviceSettingsDouble(node){
  return {
    handleInput(){},assertCanSave(){},bind(){},syncBaseline(){},
    read(kind){
      const read=field=>String(node('setting-'+kind+'-'+field).value||'').trim(),provider=read('provider');
      if(kind==='voice')return {provider:provider==='custom'?'openai':provider||undefined,enabled:node('setting-voice-enabled').checked,reuseTranslation:node('setting-voice-reuse-translation').checked,endpoint:read('endpoint'),audioModel:read('model'),apiKey:read('key')};
      return {endpoint:read('endpoint'),model:read('model'),apiKey:read('key'),provider:provider==='custom'?'openai':provider||(kind==='translation'?'none':'openai'),...(kind==='translation'?{prompt:read('prompt')}:{})};
    },
    fill(settings,{preserveDraft=false}={}){
      if(preserveDraft)return;
      for(const kind of ['translation','ai','voice']){
        const config=settings[kind]||{};
        for(const field of ['endpoint','model','prompt','provider'])node('setting-'+kind+'-'+field).value=config[field]||'';
        if(kind==='voice'){node('setting-voice-enabled').checked=config.enabled===true;node('setting-voice-reuse-translation').checked=config.reuseTranslation!==false;node('setting-voice-model').value=config.audioModel??'gpt-transcribe';}
        node('setting-'+kind+'-key').value='';
      }
    }
  };
};
