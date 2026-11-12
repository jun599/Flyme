'use strict';
const fs=require('node:fs'),path=require('node:path');

// These are authored ESM fixtures for the two independently verified public
// deployments. Export only the selected aliases, so stale production aliases
// cannot pass against a fixture that happens to expose both contracts.
module.exports=function telegramDeploymentFixture(name=process.env.FREE_TELEGRAM_FIXTURE_DEPLOYMENT||'current'){
  const deployments={
    legacy:{entry:'/a/assets/index-NeLJdjHU.js',module:'/a/assets/InputText-uDC29-rO.js',aliases:['Xp','Po','qp','wf']},
    current:{entry:'/a/assets/index-4r5-hDP6.js',module:'/a/assets/InputText-Tenhrs74.js',aliases:['hh','zo','fh','wp']}
  };
  if(!Object.hasOwn(deployments,name))throw Error('FREE_TELEGRAM_FIXTURE_DEPLOYMENT must be current or legacy');
  const deployment={name,...deployments[name]};
  let nativeModule=fs.readFileSync(path.join(__dirname,'telegram-context-native.mjs'),'utf8');
  for(let index=0;index<4;index++)nativeModule=nativeModule.replace('export function '+deployments.legacy.aliases[index]+'(','export function '+deployment.aliases[index]+'(');
  return {deployment,nativeModule};
};
