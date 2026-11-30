'use strict';
const fs=require('node:fs'),path=require('node:path');

// Each authored ESM exposes one alias set. "renamed" deliberately has no known
// production filename or alias: the actual parser must identify its interface.
module.exports=function telegramDeploymentFixture(name=process.env.FREE_TELEGRAM_FIXTURE_DEPLOYMENT||'current'){
  const deployments={
    legacy:{entry:'/a/assets/index-NeLJdjHU.js',module:'/a/assets/InputText-uDC29-rO.js',aliases:['Xp','Po','qp','wf']},
    current:{entry:'/a/assets/index-4r5-hDP6.js',module:'/a/assets/InputText-Tenhrs74.js',aliases:['hh','zo','fh','wp']},
    split:{entry:'/a/assets/index-D1HiFJSR.js',module:'/a/assets/animatedAssets-DaPV45iT.js',folderModule:'/a/assets/folderManager-DFtI5nib.js',aliases:['_g','Fo','mg','publicClock']},
    renamed:{entry:'/a/assets/index-public-new.js',module:'/a/assets/InputText-public-new.js',aliases:['getPublicStore','currentPublicList','publicObserver','publicClock']}
  };
  if(!Object.hasOwn(deployments,name))throw Error('Unknown Telegram fixture deployment: '+name);
  const deployment={name,...deployments[name]};
  let nativeModule=fs.readFileSync(path.join(__dirname,'telegram-context-native.mjs'),'utf8');
  for(let index=0;index<4;index++)nativeModule=nativeModule.replace(new RegExp('\\b'+deployments.legacy.aliases[index]+'\\b','g'),deployment.aliases[index]);
  return {deployment,nativeModule};
};
