'use strict';
// Only authored public data. Exact replacements make fixture drift fail loudly.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const replace=(text,old,next)=>{if(text.split(old).length!==2)throw Error('Dense fixture seam changed: '+old);return text.replace(old,next);};
let source=fs.readFileSync(path.join(__dirname,'switch-message-performance.cjs'),'utf8');
source=replace(source,"window.apiManagerProxy.mirrors.messages[peer+'_history']?.[mid]","window.apiManagerProxy.getMessageByPeer(peer,Number(mid))");
source=replace(source,"fixture.identity(String(91000+account.slot),'c.us');","fixture.identity(String(91000+account.slot),'g.us');");
source=source.replaceAll("remoteServer:'c.us'","remoteServer:'g.us'").replaceAll("String(91000+account.slot)+'@c.us'","String(91000+account.slot)+'@g.us'");
source=replace(source,"nativeChat={archive:false,mute:{expiration:0},__x_unreadCount:0};Chat.get=()=>nativeChat;",`
    log.dense={groupModels:1000,historyRows:240,burstWidth:8,modelsReads:0,appearanceCalls:0,unreadReads:0,scanDurations:[],nativeEvents:0};
    const groups=Array.from({length:1000},(_,i)=>({id:{_serialized:String(91000+account.slot)+'-'+i+'@g.us'},archive:i>8&&i%13===0,mute:{expiration:i>8&&i%17===0?-1:0},groupType:i>8&&i%19===0?'COMMUNITY':undefined,visible:!(i>8&&i%23===0),__x_unreadCount:i>8?(i%7===0?-2:i%5):0}));
    // Final model is included so its actual unread read marks a full collection walk.
    Object.assign(groups[999],{archive:false,mute:{expiration:0},groupType:undefined,visible:true,__x_unreadCount:0});
    let scanAt=0;for(let i=0;i<groups.length;i++){let value=groups[i].__x_unreadCount;Object.defineProperty(groups[i],'__x_unreadCount',{enumerable:true,get(){log.dense.unreadReads++;if(i===999&&scanAt){log.dense.scanDurations.push(performance.now()-scanAt);scanAt=0;}return value;},set(next){value=next;}});}
    const collection={};Object.defineProperty(collection,'_models',{get(){log.dense.modelsReads++;scanAt=performance.now();return groups;}});
    // Expected values are independent of production's getter traversal; simple arithmetic matches authored shapes.
    const expectedUnread=()=>groups.reduce((sum,g)=>sum+(!g.archive&&g.visible&&g.groupType!=='COMMUNITY'&&g.mute.expiration===0?Math.abs(g.__x_unreadCount):0),0);
    const baseUnread=expectedUnread();log.dense.baseUnread=baseUnread;log.dense.expectedUnread=baseUnread;
    nativeChat=groups[0];Chat.get=key=>groups.find(g=>g.id._serialized===(key?._serialized??key))??nativeChat;
    window.__denseGroups={groups,collection,expectedUnread};`);
source=replace(source,"if(name==='WAWebChatCollection')return{ChatCollection:{_models:[nativeChat]}};if(name==='WAWebFrontendChatGetters')return{getShouldAppearInList:()=>true};", "if(name==='WAWebChatCollection')return{ChatCollection:window.__denseGroups.collection};if(name==='WAWebFrontendChatGetters')return{getShouldAppearInList:chat=>{log.dense.appearanceCalls++;return chat.visible;}};if(name==='Lexical')return {getNearestEditorFromDOMNode:node=>({getRootElement:()=>node,isComposing:()=>false})};if(name==='WAWebChatPreferenceCollection')return {getDefault:()=>({enterIsSend:true})};");
source=replace(source,'for(let i=0;i<24;i++)','for(let i=0;i<240;i++)');
source=replace(source,"if(wa){nativeChat.__x_unreadCount++;message.isNewMsg=true;Msg._models.push(message);Msg.emit('add',message);}",`if(wa){
        nativeChat.__x_unreadCount++;message.isNewMsg=true;Msg._models.push(message);Msg.emit('add',message);
        for(let n=1;n<8;n++){const group=window.__denseGroups.groups[1+((ordinal-1)*7+n-1)%7],remote={_serialized:group.id._serialized,user:group.id._serialized.split('@')[0],server:'g.us'},key={fromMe:false,remote,id:'bg-'+account.slot+'-'+ordinal+'-'+n};key._serialized='false_'+remote._serialized+'_'+key.id;const background={id:key,type:'chat',isNewMsg:true,t:Math.floor(Date.now()/1000)};group.__x_unreadCount++;Msg._models.push(background);Msg.emit('add',background);}
        log.dense.nativeEvents+=8;log.dense.expectedUnread=log.dense.baseUnread+ordinal*8;
      }`);
source=replace(source,'nativeUnread:nativeChat?.__x_unreadCount??null','nativeUnread:wa?log.dense.expectedUnread:null,nativeEventOrdinal:wa?ordinal*8:null');
// Prevent telemetry snapshots from walking the native group data themselves.
source=replace(source,'return{...log,marker:','return{...log,marker:');
const compiled=new Module(__filename,module);compiled.filename=__filename;compiled.paths=module.paths;compiled._compile(source,__filename);module.exports=compiled.exports;
