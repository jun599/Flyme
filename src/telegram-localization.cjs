'use strict';

// Independently authored adapter for the pinned WebK native language contract.
// Keep this function self-contained: the host executes its source in one page.
async function runTelegramLocalization(input) {
  const own=(object,key)=>object&&(typeof object==='object'||typeof object==='function')?Object.getOwnPropertyDescriptor(object,key):undefined;
  const read=(object,key)=>{for(let at=object,n=0;at&&n<8;at=Object.getPrototypeOf(at),n++){const descriptor=own(at,key);if(descriptor)return Object.hasOwn(descriptor,'value')?descriptor.value:undefined;}};
  const uuid=value=>typeof value==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
  const lang=value=>typeof value==='string'&&/^[a-z][a-z\d]*(?:-[a-z\d]+)*$/i.test(value)&&value.length<=48;
  const valid=input&&['configure','status'].includes(input.action)&&typeof input.accountId==='string'&&/^[\w-]{1,100}$/.test(input.accountId)&&uuid(input.intentId)&&Number.isSafeInteger(input.revision)&&input.revision>=0&&typeof input.enabled==='boolean'&&(input.bootstrap===undefined||typeof input.bootstrap==='boolean');
  const response=(state,code)=>({accountId:input?.accountId,intentId:input?.intentId,revision:input?.revision,state,code,markerEstablished:false});
  if(!valid)return response('unavailable','invalid-command');
  if(location.origin!=='https://web.telegram.org'||!/^\/k(?:\/|$)/.test(location.pathname)||window.top!==window)return response('unavailable','origin-unconfirmed');
  const SLOT=Symbol.for('free.rebuild.telegram-localization.v1');
  let actor=own(window,SLOT)?.value;
  if(actor){
    if(actor.accountId!==input.accountId)return response('unavailable','partition-conflict');
    if(!actor.current())actor.dispose();
    if(input.action==='configure')actor.configure(input);
    return actor.snapshot();
  }
  if(input.action==='status')return response('waiting','actor-not-configured');
  const native=own(window,'I18n')?.value,common=own(window,'commonStateStorage')?.value,proxy=own(window,'apiManagerProxy')?.value,root=own(window,'rootScope')?.value;
  if(!native||!common||!proxy||!root)return response('waiting','native-not-ready');
  const methods=['getLangPackAndApply','saveLangPack','getCacheLangPackAndApply','getLastRequestedLangCode','getLastAppliedLangCode'];
  if(methods.some(key=>typeof read(native,key)!=='function')||['set','getStorage','getFromCache','isAvailable'].some(key=>typeof read(common,key)!=='function')||typeof read(proxy,'invoke')!=='function'||typeof read(root,'dispatchEvent')!=='function')return response('unavailable','native-contract-unavailable');
  const originals={},patches=[],packTokens=new WeakMap(),slots=new WeakMap(),KEY='free.rebuild.telegram-language.v1:'+input.accountId;
  const MAX_QUEUED_JOBS=8; // Reserve one slot for an attributed language-change echo.
  const storageGet=Storage.prototype.getItem,storageSet=Storage.prototype.setItem;
  const fail=code=>{const error=new Error(code);error.localizationCode=code;throw error;};
  const rejectNative=code=>{const promise=Promise.reject(Object.assign(new Error(code),{localizationCode:code}));promise.catch(()=>{});return promise;};
  const stamp=pack=>pack&&lang(read(pack,'lang_code'))&&Number.isSafeInteger(read(pack,'version'))&&read(pack,'version')>=0&&Array.isArray(read(pack,'strings'))?{code:read(pack,'lang_code'),version:read(pack,'version'),count:read(pack,'strings').length,...(Number.isSafeInteger(read(pack,'localVersion'))?{localVersion:read(pack,'localVersion')}:{} )}:null;
  const sameStamp=(a,b)=>!!a&&!!b&&a.code===b.code&&a.version===b.version&&a.count===b.count&&a.localVersion===b.localVersion;
  const applied=()=>Reflect.apply(originals.applied,native,[]),requested=()=>Reflect.apply(originals.requested,native,[]);
  actor={accountId:input.accountId,intent:null,generation:0,manualEpoch:0,queue:[],running:null,pendingAcks:new Set(),nativeWrites:new Set(),forward:null,applyToken:null,echoToken:null,barrier:null,marker:null,markerText:null,markerEstablished:false,disposed:false,initialized:false,initializing:false,initializationFailure:null,reconciling:false,bootstrap:false,cacheDrained:false,attemptBaseline:null,attemptToken:null,attemptSettled:false,platformReleased:false,requireReload:false,reloadCode:'native-pack-unattributed',state:'waiting',code:'native-not-ready',persisted:undefined};
  const setState=(state,code)=>{if(!actor.disposed){actor.state=state;actor.code=code;}};
  const verifyMarker=()=>{
    if(!actor.markerEstablished||actor.disposed)return !actor.disposed;
    let code;try{const value=Reflect.apply(storageGet,localStorage,[KEY]);if(value===actor.markerText)return true;code=value===null?'marker-missing':'marker-invalid';}catch{code='marker-unavailable';}
    actor.requireReload=true;actor.reloadCode=code;setState('unavailable',code);return false;
  };
  const journal=record=>{
    if(actor.disposed)fail('native-language-unconfirmed');if(!verifyMarker())fail(actor.reloadCode);
    const value=JSON.stringify(record);if(value.length>4096)fail('marker-invalid');
    try{Reflect.apply(storageSet,localStorage,[KEY,value]);if(Reflect.apply(storageGet,localStorage,[KEY])!==value)fail('marker-unavailable');}catch{fail('marker-unavailable');}
    actor.marker=record;actor.markerText=value;actor.markerEstablished=true;
  };
  const loadJournal=()=>{
    let raw;try{raw=Reflect.apply(storageGet,localStorage,[KEY]);}catch{fail('marker-unavailable');}
    if(raw===null)return null;
    let record;try{if(raw.length>4096)fail('marker-invalid');record=JSON.parse(raw);}catch{fail('marker-invalid');}
    const allowed=['version','accountId','intentId','revision','baselineLanguage','owned','phase','manualEpoch','ownerNonce','storedStamp'];
    if(!record||typeof record!=='object'||Array.isArray(record)||Object.keys(record).some(key=>!allowed.includes(key))||record.version!==1||record.accountId!==input.accountId||!uuid(record.intentId)||!Number.isSafeInteger(record.revision)||record.revision<0||!lang(record.baselineLanguage)||typeof record.owned!=='boolean'||!['off','pending','owned','unowned','manual','unknown'].includes(record.phase)||!Number.isSafeInteger(record.manualEpoch)||record.manualEpoch<0||!uuid(record.ownerNonce))fail('marker-invalid');
    if(record.storedStamp&&(!record.storedStamp||typeof record.storedStamp!=='object'||Array.isArray(record.storedStamp)||Object.keys(record.storedStamp).some(key=>!['code','version','count','localVersion'].includes(key))||!lang(record.storedStamp.code)||!Number.isSafeInteger(record.storedStamp.version)||record.storedStamp.version<0||!Number.isSafeInteger(record.storedStamp.count)||record.storedStamp.count<0||record.storedStamp.count>100000||record.storedStamp.localVersion!==undefined&&(!Number.isSafeInteger(record.storedStamp.localVersion)||record.storedStamp.localVersion<0)))fail('marker-invalid');
    if(record.phase==='owned'&&(!record.owned||!record.storedStamp)||['off','unowned','manual'].includes(record.phase)&&record.owned)fail('marker-invalid');
    actor.markerEstablished=true;actor.markerText=raw;return record;
  };
  const patch=(object,key,replacement)=>{
    const descriptor=own(object,key),value=read(object,key);
    if(typeof value!=='function'||descriptor&&(!Object.hasOwn(descriptor,'value')||descriptor.writable!==true)||!descriptor&&!Object.isExtensible(object))fail('native-contract-unavailable');
    Object.defineProperty(object,key,{value:replacement,writable:true,configurable:descriptor?.configurable??true,enumerable:descriptor?.enumerable??false});patches.push({object,key,descriptor,replacement});return value;
  };
  const live=job=>!actor.disposed&&actor.current()&&verifyMarker()&&(
    job.platformEpoch!==undefined?job.platformEpoch===actor.manualEpoch:
      job.generation===actor.generation&&job.intentId===actor.intent.intentId&&job.revision===actor.intent.revision
  );
  const tokenPack=(pack,job)=>{if(pack&&typeof pack==='object'){const old=packTokens.get(pack);packTokens.set(pack,old&&old!==job?null:job);}};
  const rawRead=async()=>{
    if(typeof indexedDB==='undefined'||typeof indexedDB.open!=='function')fail('storage-unavailable');
    if(typeof indexedDB.databases==='function'){const databases=await indexedDB.databases();if(!databases.some(value=>value.name==='tweb-common'))return null;}
    return new Promise((resolve,reject)=>{
      const open=indexedDB.open('tweb-common');let absent=false;
      open.onupgradeneeded=()=>{absent=true;open.transaction.abort();};
      open.onerror=()=>absent?resolve(null):reject(Object.assign(new Error(),{localizationCode:'storage-read-failed'}));
      open.onsuccess=()=>{
        const db=open.result;
        if(absent||!db.objectStoreNames.contains('session')){db.close();reject(Object.assign(new Error(),{localizationCode:'storage-schema-unconfirmed'}));return;}
        let transaction,result;
        try{transaction=db.transaction(['session'],'readonly');const request=transaction.objectStore('session').get('langPack');request.onsuccess=()=>{result=stamp(request.result);};request.onerror=()=>{try{transaction.abort();}catch{}};}catch{db.close();reject(Object.assign(new Error(),{localizationCode:'storage-read-failed'}));return;}
        transaction.oncomplete=()=>{db.close();resolve(result??null);};
        transaction.onabort=transaction.onerror=()=>{db.close();reject(Object.assign(new Error(),{localizationCode:'storage-read-failed'}));};
      };
    });
  };
  const external=()=>{
    if(actor.disposed)return false;
    actor.generation++;actor.manualEpoch++;actor.persisted=undefined;
    for(const job of actor.queue.splice(0))job.reject(Object.assign(new Error('native-choice-superseded'),{localizationCode:'native-choice-superseded'}));
    actor.attemptBaseline=null;actor.attemptToken=null;actor.attemptSettled=false;
    try{
      if(actor.marker)journal({...actor.marker,intentId:actor.intent.intentId,revision:actor.intent.revision,owned:false,phase:'manual',manualEpoch:actor.manualEpoch});
      else {const baseline=applied();if(!lang(baseline))fail('marker-missing');journal({version:1,accountId:actor.accountId,intentId:actor.intent.intentId,revision:actor.intent.revision,baselineLanguage:baseline,owned:false,phase:'manual',manualEpoch:actor.manualEpoch,ownerNonce:crypto.randomUUID()});}
      setState('manual','platform-takeover');return true;
    }catch{setState('unavailable','marker-unavailable');return false;}
  };
  const finishFailure=(job,error)=>{
    if(actor.disposed||!live(job))return;
    const safe=['marker-invalid','marker-missing','marker-unavailable','storage-unavailable','storage-read-failed','storage-schema-unconfirmed','storage-write-failed','storage-write-unconfirmed','native-contract-unavailable','native-language-unconfirmed','baseline-changed','native-pack-unattributed','native-request-pending'];
    const code=safe.includes(error?.localizationCode)?error.localizationCode:'native-request-failed';
    actor.persisted=false;setState(['marker-invalid','marker-missing','marker-unavailable','storage-unavailable','native-contract-unavailable','native-pack-unattributed'].includes(code)?'unavailable':'error',code);
    try{if(actor.marker&&actor.marker.phase==='pending')journal({...actor.marker,owned:false,phase:'unknown'});}catch{setState('unavailable','marker-unavailable');}
  };
  const pump=()=>{
    if(actor.disposed||actor.running||!actor.initialized)return;
    const job=actor.queue.shift();if(!job)return;
    actor.running=job;
    const timer=setTimeout(()=>{if(actor.running===job&&!actor.disposed)setState('waiting','native-request-pending');},15000);
    Promise.resolve().then(()=>job.run(job)).then(job.resolve,error=>{finishFailure(job,error);job.reject(error);}).finally(()=>{
      clearTimeout(timer);if(actor.attemptToken===job)actor.attemptSettled=true;if(actor.running===job)actor.running=null;
      if(!actor.disposed&&!actor.queue.length&&actor.marker?.phase==='manual'&&!actor.marker.owned)actor.platformReleased=true;
      pump();void reconcile();
    });
  };
  const enqueue=(kind,language,args,run,priority=false,platformEpoch)=>{
    if(actor.initializationFailure)return rejectNative(actor.initializationFailure);
    let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
    promise.catch(()=>{});
    if(actor.queue.length>=(kind==='echo'?MAX_QUEUED_JOBS:MAX_QUEUED_JOBS-1)){
      reject(Object.assign(new Error('native-language-busy'),{localizationCode:'native-language-busy'}));return promise;
    }
    const job={kind,language,args,run,resolve,reject,generation:actor.generation,intentId:actor.intent.intentId,revision:actor.intent.revision,platformEpoch,writes:new Set()};
    if(priority)actor.queue.unshift(job);else actor.queue.push(job);pump();return promise;
  };
  const callNative=(job,fn,args)=>{
    if(!live(job))fail('native-language-unconfirmed');const previous=actor.forward;actor.forward=job;
    try{return Reflect.apply(fn,native,args);}finally{actor.forward=previous;}
  };
  const nativeRun=(fn,args)=>async job=>{
    const result=await callNative(job,fn,args);await Promise.all([...job.writes]);
    if(live(job)&&job.kind==='echo'&&actor.marker?.owned){const stored=await rawRead();if(!live(job))return result;if(!stored||stored.code!==job.language||applied()!==job.language)fail('native-language-unconfirmed');journal({...actor.marker,phase:'owned',storedStamp:stored});actor.persisted=true;setState('ready','applied-and-stored');}
    return result;
  };
  const passNativeSet=(receiver,args)=>{
    const result=Reflect.apply(originals.set,receiver,args);
    if(!actor.disposed){const ack=Promise.resolve(result);actor.pendingAcks.add(ack);ack.then(()=>actor.pendingAcks.delete(ack),()=>actor.pendingAcks.delete(ack));}
    return result;
  };
  actor.current=()=>!actor.disposed&&own(window,'I18n')?.value===native&&own(window,'commonStateStorage')?.value===common&&own(window,'apiManagerProxy')?.value===proxy&&own(window,'rootScope')?.value===root&&patches.every(({object,key,replacement})=>own(object,key)?.value===replacement);
  actor.dispose=()=>{if(actor.disposed)return;actor.disposed=true;actor.generation++;actor.state='unavailable';actor.code='page-changed';for(const job of actor.queue.splice(0))job.reject(new Error('page-changed'));};
  actor.snapshot=()=>{verifyMarker();return {accountId:actor.accountId,intentId:actor.intent?.intentId??input.intentId,revision:actor.intent?.revision??input.revision,state:actor.state,code:actor.code,...(lang(applied())?{appliedLanguage:applied()}:{}),...(actor.marker?{baselineLanguage:actor.marker.baselineLanguage}:{}),...(typeof actor.persisted==='boolean'?{persisted:actor.persisted}:{}),markerEstablished:actor.markerEstablished};};
  try{
    originals.requested=read(native,'getLastRequestedLangCode');originals.applied=read(native,'getLastAppliedLangCode');originals.set=read(common,'set');originals.getStorage=read(common,'getStorage');originals.invoke=read(proxy,'invoke');originals.dispatch=read(root,'dispatchEvent');
    for(const key of methods.slice(0,3))originals[key]=read(native,key);
    patch(proxy,'invoke',function(...args){const job=actor.forward,payload=args[1],languageCall=args[0]==='manager'&&payload?.name==='appLangPackManager'&&payload.method==='getLangPack';const result=Reflect.apply(originals.invoke,this,args);return languageCall&&job?Promise.resolve(result).then(pack=>{tokenPack(pack,job);return pack;}):result;});
    patch(root,'dispatchEvent',function(name,...args){const previous=actor.echoToken,job=actor.applyToken||actor.barrier;if(name==='language_change'&&job&&live(job)&&args[0]===job.language)actor.echoToken=job;try{return Reflect.apply(originals.dispatch,this,[name,...args]);}finally{actor.echoToken=previous;}});
    for(const key of methods.slice(0,3))patch(native,key,function(...args){
      if(actor.disposed)return Reflect.apply(originals[key],this,args);
      if(actor.initializationFailure)return rejectNative(actor.initializationFailure);
      if(key==='saveLangPack'&&!args[1])return Reflect.apply(originals[key],this,args);
      const echo=actor.echoToken,language=key==='getLangPackAndApply'?args[0]:key==='saveLangPack'?read(args[0],'lang_code'):applied();
      // Journal validation must finish before a platform choice can release or
      // replace ownership. Otherwise external() could overwrite a bad marker.
      if(key==='getLangPackAndApply'&&!echo&&!actor.initialized)return rejectNative('native-not-ready');
      if(key==='getLangPackAndApply'&&!echo&&!external())return Promise.reject(Object.assign(new Error(),{localizationCode:'marker-unavailable'}));
      const kind=echo?'echo':key==='getLangPackAndApply'?'platform':'maintenance';
      const platformEpoch=kind==='platform'?actor.manualEpoch:echo?.platformEpoch;
      return enqueue(kind,language,args,async job=>{if(key==='saveLangPack')tokenPack(args[0],job);return nativeRun(originals[key],args)(job);},!echo&&key==='getLangPackAndApply',platformEpoch);
    });
    patch(common,'set',function(object,...args){
      const pack=own(object,'langPack')?.value;if(pack===undefined)return Reflect.apply(originals.set,this,[object,...args]);
      if(actor.initializationFailure)return rejectNative(actor.initializationFailure);
      const job=pack&&typeof pack==='object'?packTokens.get(pack):undefined;
      // Known issued actor requests remain gated after disposal. Unowned native
      // work is returned to the platform once the controlled queue has drained.
      if(!job){
        if(actor.disposed||actor.platformReleased||!actor.intent?.enabled&&!actor.marker?.owned&&!actor.attemptBaseline)return passNativeSet(this,[object,...args]);
        external();actor.requireReload=true;actor.reloadCode='native-pack-unattributed';if(!actor.running&&!actor.queue.length)actor.platformReleased=true;setState('unavailable','native-pack-unattributed');
        return Promise.reject(Object.assign(new Error(),{localizationCode:'native-pack-unattributed'}));
      }
      if(!live(job)||Object.keys(object).length!==1||args[0]===true)return Promise.reject(Object.assign(new Error(),{localizationCode:'native-language-unconfirmed'}));
      if(Reflect.apply(read(common,'isAvailable'),common,[])!==true||read(common,'savingFreezed')===true)return Promise.reject(Object.assign(new Error(),{localizationCode:'storage-unavailable'}));
      let resolve,reject;const written=new Promise((yes,no)=>{resolve=yes;reject=no;});written.catch(()=>{});const slot={job,resolve,reject,seen:false};slots.set(pack,slot);
      let ack;try{ack=Reflect.apply(originals.set,this,[object,...args]);}catch(error){reject(error);throw error;}
      const gate=Promise.resolve(ack).then(()=>{if(!slot.seen)fail('storage-write-unconfirmed');return written;}).then(()=>{if(!live(job))fail('native-language-unconfirmed');});
      // Only this returned Promise's fulfillment callback is the native lexical
      // save->apply continuation. No global Promise or Intl prototype is changed.
      const then=Promise.prototype.then;
      Object.defineProperty(gate,'then',{configurable:true,value:function(yes,no){return Reflect.apply(then,gate,[typeof yes==='function'?value=>{if(!live(job))fail('native-language-unconfirmed');const previous=actor.applyToken;actor.applyToken=job;try{return yes(value);}finally{actor.applyToken=previous;}}:yes,no]);}});
      return gate;
    });
  }catch{
    for(const {object,key,descriptor,replacement}of patches.reverse())try{if(own(object,key)?.value===replacement){if(descriptor)Object.defineProperty(object,key,descriptor);else delete object[key];}}catch{}
    return response('unavailable','native-contract-unavailable');
  }
  Object.defineProperty(window,SLOT,{value:actor,configurable:true});
  window.addEventListener('pagehide',actor.dispose,{once:true});
  const reconcile=async()=>{
    if(actor.reconciling||actor.disposed||!actor.initialized||actor.running||actor.queue.length)return;
    if(!actor.current()){actor.dispose();return;}
    actor.reconciling=true;const intent=actor.intent,generation=actor.generation;
    try{
      if(!verifyMarker())return;if(actor.requireReload){setState('unavailable',actor.reloadCode);return;}
      const knownAttempt=actor.attemptBaseline!==null&&actor.attemptSettled;
      const uncertain=actor.marker?.intentId===intent.intentId&&['pending','unknown'].includes(actor.marker.phase);
      if(actor.marker?.intentId===intent.intentId&&actor.marker.revision===intent.revision&&actor.marker.phase==='manual'){setState('manual','platform-takeover');return;}
      if(uncertain&&actor.marker.revision===intent.revision){if(knownAttempt&&['error','unavailable'].includes(actor.state))return;setState('unavailable','ownership-unconfirmed');return;}
      if(actor.marker?.intentId===intent.intentId&&actor.marker.revision===intent.revision&&actor.marker.phase==='off'&&!intent.enabled){actor.platformReleased=true;setState('off',actor.code==='baseline-restored'?'baseline-restored':'off-no-ownership');return;}
      // A new Off may abandon an old process's unknown journal, but it never
      // grants that process's incomplete attempt authority to restore a code.
      if(uncertain&&!knownAttempt&&(actor.marker.revision===intent.revision||intent.enabled)){setState('unavailable','ownership-unconfirmed');return;}
      const current=applied();if(!lang(current)||requested()!==current&&!knownAttempt){setState('waiting','native-language-pending');return;}
      const record=actor.marker;
      if(record?.intentId===intent.intentId&&record.phase==='owned'&&record.owned){
        const stored=await rawRead();if(actor.disposed||actor.generation!==generation)return;
        if(!sameStamp(stored,record.storedStamp)||current!=='zh-hans'){external();return;}
        if(intent.enabled){actor.persisted=true;setState('ready','applied-and-stored');return;}
      }else if(record&&record.intentId===intent.intentId&&record.revision===intent.revision&&record.phase==='unowned'&&intent.enabled){setState('ready','already-target-language');return;}
      if(!intent.enabled&&!(record?.owned&&record.phase==='owned'&&record.intentId===intent.intentId)&&!knownAttempt){
        journal({version:1,accountId:actor.accountId,intentId:intent.intentId,revision:intent.revision,baselineLanguage:current,owned:false,phase:'off',manualEpoch:actor.manualEpoch,ownerNonce:crypto.randomUUID()});actor.platformReleased=true;setState('off','off-no-ownership');return;
      }
      if(intent.enabled&&(!record||record.intentId!==intent.intentId)&&!actor.bootstrap){setState('unavailable',record?'ownership-unconfirmed':'marker-missing');return;}
      const restore=!intent.enabled,baseline=knownAttempt?actor.attemptBaseline:restore?record.baselineLanguage:current;
      if(!restore&&current==='zh-hans'){
        journal({version:1,accountId:actor.accountId,intentId:intent.intentId,revision:intent.revision,baselineLanguage:baseline,owned:false,phase:'unowned',manualEpoch:actor.manualEpoch,ownerNonce:crypto.randomUUID()});setState('ready','already-target-language');return;
      }
      const target=restore?baseline:'zh-hans';
      journal({version:1,accountId:actor.accountId,intentId:intent.intentId,revision:intent.revision,baselineLanguage:baseline,owned:true,phase:'pending',manualEpoch:actor.manualEpoch,ownerNonce:crypto.randomUUID()});
      actor.attemptBaseline=baseline;actor.attemptSettled=false;
      setState(restore?'restoring':'applying',restore?'restoring-baseline':'applying-language');
      enqueue(restore?'restore':'enable',target,[],async job=>{
        actor.attemptToken=job;
        // AppStorage acks precede its actual save Promise. Drain both, including
        // legitimate native writes observed while ownership was surrendered.
        await Promise.allSettled([...actor.pendingAcks]);await Promise.allSettled([...actor.nativeWrites]);
        if(!live(job))fail('native-language-unconfirmed');
        // Drain the namespace's memoized cache-apply Promise before the first
        // owned change. New cache callers are already in this same queue.
        if(!actor.cacheDrained){actor.barrier={...job,language:current};try{await callNative(job,originals.getCacheLangPackAndApply,[]);actor.cacheDrained=true;}finally{actor.barrier=null;}}
        if(!live(job))fail('native-language-unconfirmed');if(applied()!==current||requested()!==current&&!knownAttempt)fail('baseline-changed');
        await callNative(job,originals.getLangPackAndApply,[target,true]);await Promise.all([...job.writes]);
        if(!live(job))return;const stored=await rawRead();if(!live(job))return;
        if(applied()!==target||requested()!==target||!stored||stored.code!==target)fail('native-language-unconfirmed');
        journal({...actor.marker,owned:!restore,phase:restore?'off':'owned',storedStamp:stored});actor.attemptBaseline=null;actor.attemptToken=null;actor.attemptSettled=false;actor.platformReleased=restore;actor.persisted=true;setState(restore?'off':'ready',restore?'baseline-restored':'applied-and-stored');
      });
    }catch(error){finishFailure({generation,intentId:intent.intentId,revision:intent.revision},error);}
    finally{actor.reconciling=false;}
  };
  actor.configure=command=>{
    if(actor.disposed)return;
    if(actor.intent?.intentId===command.intentId&&command.revision<actor.intent.revision)return;
    if(actor.initializationFailure){
      actor.intent={intentId:command.intentId,revision:command.revision,enabled:command.enabled};actor.bootstrap=false;
      setState('unavailable',actor.initializationFailure);return;
    }
    if(actor.intent?.intentId===command.intentId&&command.revision===actor.intent.revision){if(command.enabled!==actor.intent.enabled){setState('unavailable','intent-conflict');return;}if(command.bootstrap)actor.bootstrap=true;void reconcile();return;}
    actor.generation++;actor.intent={intentId:command.intentId,revision:command.revision,enabled:command.enabled};actor.bootstrap=command.bootstrap===true;actor.platformReleased=false;actor.persisted=undefined;
    // Our saved switch does not cancel Telegram's own current language choice
    // or its attributed echo. A newer platform choice, marker loss or disposal
    // still invalidates those jobs through live().
    for(const job of actor.queue.splice(0)){
      if(job.platformEpoch===actor.manualEpoch)actor.queue.push(job);
      else job.reject(new Error('intent-changed'));
    }
    setState(command.enabled?'waiting':'restoring',command.enabled?'waiting-for-native':'waiting-for-native-settle');void reconcile();
  };
  actor.configure(input);actor.initializing=true;
  Promise.resolve().then(async()=>{
    actor.marker=loadJournal();actor.manualEpoch=actor.marker?.manualEpoch??0;
    const storage=await Reflect.apply(originals.getStorage,common,[]);if(!actor.current())fail('native-contract-unavailable');const rawSave=read(storage,'save');if(typeof rawSave!=='function')fail('native-contract-unavailable');
    patch(storage,'save',function(keys,values,...args){
      const list=Array.isArray(keys)?keys:[keys],index=list.indexOf('langPack');let slot;
      if(index>=0){const pack=Array.isArray(keys)?values[index]:values;slot=pack&&typeof pack==='object'?slots.get(pack):undefined;if(slot)slot.seen=true;}
      let result;try{result=Reflect.apply(rawSave,this,[keys,values,...args]);}catch(error){slot?.reject(Object.assign(new Error(),{localizationCode:'storage-write-failed'}));throw error;}
      const promise=Promise.resolve(result);
      if(index>=0){actor.nativeWrites.add(promise);promise.then(()=>actor.nativeWrites.delete(promise),()=>actor.nativeWrites.delete(promise));}
      if(slot){slot.job.writes.add(promise);promise.then(slot.resolve,()=>slot.reject(Object.assign(new Error(),{localizationCode:'storage-write-failed'})));}
      return result;
    });
    actor.initialized=true;actor.initializing=false;pump();await reconcile();
  }).catch(error=>{
    actor.initializing=false;
    if(actor.disposed)return;
    if(actor.initialized){finishFailure({generation:actor.generation,intentId:actor.intent.intentId,revision:actor.intent.revision},error);return;}
    const code=['marker-invalid','marker-unavailable','native-contract-unavailable'].includes(error?.localizationCode)?error.localizationCode:'native-contract-unavailable';
    actor.initializationFailure=code;actor.bootstrap=false;actor.requireReload=true;actor.reloadCode=code;actor.persisted=false;
    setState('unavailable',code);
    for(const job of actor.queue.splice(0))job.reject(Object.assign(new Error(code),{localizationCode:code}));
  });
  return actor.snapshot();
}

module.exports={runTelegramLocalization};
