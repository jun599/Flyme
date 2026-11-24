'use strict';

const {parse}=require('acorn');

// Inspect the official page's module without evaluating it. These recognizers
// describe the getters/observers we use, not a build name or minified spelling.
const unchain=node=>node?.type==='ChainExpression'?node.expression:node;
const identifier=(node,name)=>node?.type==='Identifier'&&(name===undefined||node.name===name);
const literal=(node,value)=>node?.type==='Literal'?node.value===value:node?.type==='TemplateLiteral'&&node.expressions.length===0&&node.quasis[0].value.cooked===value;
const propertyName=node=>node?.computed?(node.property?.type==='Literal'?node.property.value:undefined):node?.property?.name;
const member=(node,object,property)=>{node=unchain(node);return node?.type==='MemberExpression'&&(!object||identifier(node.object,object))&&propertyName(node)===property;};
const index=(node,object,key)=>{node=unchain(node);return node?.type==='MemberExpression'&&node.computed&&identifier(node.object,object)&&identifier(node.property,key);};
const call=node=>unchain(node)?.type==='CallExpression'?unchain(node):null;
const property=(object,name)=>{
  if(object?.type!=='ObjectExpression')return;
  const matches=object.properties.filter(value=>value.type==='Property'&&!value.computed&&(value.key.name??value.key.value)===name);
  return matches.length===1&&matches[0].kind==='init'?matches[0].value:undefined;
};
const soleReturn=fn=>fn?.body?.body?.length===1&&fn.body.body[0].type==='ReturnStatement'?fn.body.body[0].argument:null;
const params=(fn,count)=>fn?.params?.length===count&&fn.params.every(node=>identifier(node))?fn.params.map(node=>node.name):null;
const undefinedValue=node=>node?.type==='UnaryExpression'&&node.operator==='void'&&literal(node.argument,0);
const oneDeclaration=node=>node?.type==='VariableDeclaration'&&node.declarations.length===1?node.declarations[0]:null;
const statementExpression=node=>node?.type==='ExpressionStatement'?node.expression:null;
const returnStatement=node=>node?.type==='ReturnStatement'?node.argument:node?.type==='BlockStatement'&&node.body.length===1?returnStatement(node.body[0]):null;

function unsupported(part,count=0) {
  const error=new Error(`Telegram module contract ${part}: ${count?'ambiguous':'not found'}`);
  error.code='TELEGRAM_CONTRACT_UNSUPPORTED';
  return error;
}

function walk(node,visitor) {
  if(!node||typeof node!=='object')return;
  visitor(node);
  for(const value of Object.values(node)){
    if(Array.isArray(value)){for(const child of value)if(child?.type)walk(child,visitor);}
    else if(value?.type)walk(value,visitor);
  }
}

function discoverTelegramContract(source,kind='store') {
  if(typeof source!=='string')throw new TypeError('Telegram module source must be text');
  let ast;
  try{ast=parse(source,{ecmaVersion:'latest',sourceType:'module'});}
  catch(cause){const error=new Error('Telegram module is not valid JavaScript',{cause});error.code='TELEGRAM_CONTRACT_INVALID';throw error;}
  const functions=new Map(),variables=new Map(),exported=new Map();
  for(const statement of ast.body){
    const declaration=statement.type==='ExportNamedDeclaration'?statement.declaration:statement;
    if(declaration?.type==='FunctionDeclaration'&&declaration.id&&!declaration.async&&!declaration.generator)functions.set(declaration.id.name,declaration);
    if(declaration?.type==='VariableDeclaration')for(const item of declaration.declarations)if(identifier(item.id))variables.set(item.id.name,item.init);
    if(statement.type==='ExportNamedDeclaration'&&!statement.source){
      for(const item of statement.specifiers){
        const name=item.local.name,aliases=exported.get(name)||[];
        aliases.push(item.exported.name??item.exported.value);exported.set(name,aliases);
      }
      if(declaration?.type==='FunctionDeclaration')exported.set(declaration.id.name,[declaration.id.name]);
      if(declaration?.type==='VariableDeclaration')for(const item of declaration.declarations)if(identifier(item.id))exported.set(item.id.name,[item.id.name]);
    }
  }
  const exportAlias=name=>{const values=exported.get(name);return values?.length===1?values[0]:null;};
  const find=(name,predicate)=>{
    const candidates=[...functions].filter(([local,fn])=>exportAlias(local)&&predicate(fn)).map(([local])=>local);
    if(candidates.length!==1)throw unsupported(name,candidates.length);
    return candidates[0];
  };
  if(kind==='unread'){
    const getter=find('All-folder unread counters',fn=>{
      const expr=soleReturn(fn);
      if(!params(fn,0)||expr?.type!=='SequenceExpression'||expr.expressions.length!==2)return false;
      const [guard,cache]=expr.expressions,init=call(guard.right);
      if(guard.type!=='LogicalExpression'||guard.operator!=='||'||!identifier(guard.left)||!init||init.arguments.length||!identifier(init.callee)||!functions.has(init.callee.name)||!member(cache,null,'unreadCountersByFolderId'))return false;
      // The native notification total consumes this same getter at All (0).
      return [...functions.values()].some(other=>{
        const value=soleReturn(other);
        if(!params(other,0)||value?.operator!=='||'||!literal(value.right,0)||!member(value.left,null,'notificationsCount'))return false;
        const all=unchain(value.left).object,invoke=call(all.object);
        return all.computed&&literal(all.property,0)&&invoke?.arguments.length===0&&identifier(invoke.callee,fn.id.name);
      });
    });
    return {exports:{getUnreadCounters:exportAlias(getter)}};
  }

  // Establish the native store first. Optional observers/selectors must not
  // disable consumers that only need a different part of this same store.
  const facades=[];
  for(const [globalAlias,initializer]of variables){
    if(!exportAlias(globalAlias)||!member(initializer,null,'getGlobal')||!identifier(initializer.object))continue;
    const facade=initializer.object.name,created=call(variables.get(facade));
    if(!created||!identifier(created.callee)||created.arguments.length)continue;
    const factory=functions.get(created.callee.name),shape=soleReturn(factory);
    if(factory?.params.length||shape?.type!=='ObjectExpression')continue;
    const keys=['getGlobal','setGlobal','getActions','getPromiseActions','withGlobal','execAfterActions'];
    if(!keys.every(key=>identifier(property(shape,key))))continue;
    const getter=functions.get(property(shape,'getGlobal').name),global=soleReturn(getter);
    if(getter?.params.length||!identifier(global)||!variables.has(global.name))continue;
    facades.push({getGlobal:globalAlias,name:facade,shape,globalVariable:global.name});
  }
  if(facades.length!==1)throw unsupported('global facade',facades.length);
  const facade=facades[0];

  function currentList(fn) {
    if(fn.params.length!==2||!identifier(fn.params[0])||fn.params[1].type!=='RestElement')return false;
    const array=fn.params[1].argument,defaultTab=array?.type==='ArrayPattern'&&array.elements.length===1?array.elements[0]:null;
    if(defaultTab?.type!=='AssignmentPattern'||!identifier(defaultTab.left)||!call(defaultTab.right))return false;
    const body=fn.body.body,decl=oneDeclaration(body[0]);
    if(body.length!==2||decl?.id.type!=='ObjectPattern'||decl.id.properties.length!==1)return false;
    const item=decl.id.properties[0],name=item?.key?.name??item?.key?.value;
    if(item.type!=='Property'||item.computed||name!=='messageLists'||!identifier(item.value))return false;
    const select=call(decl.init);
    if(!select||!identifier(select.callee)||select.arguments.length!==2||!identifier(select.arguments[0],fn.params[0].name)||!identifier(select.arguments[1],defaultTab.left.name))return false;
    const selector=functions.get(select.callee.name),selected=unchain(soleReturn(selector));
    if(!selector||!identifier(selector.params[0])||selected?.type!=='MemberExpression'||!selected.computed||!member(selected.object,selector.params[0].name,'byTabId'))return false;
    const selectorTab=selector.params[1]?.argument?.elements?.[0]?.left;
    if(!identifier(selectorTab)||!identifier(selected.property,selectorTab.name))return false;
    const branch=body[1],last=unchain(returnStatement(branch?.consequent)),sub=last?.property;
    return branch?.type==='IfStatement'&&!branch.alternate&&member(branch.test,item.value.name,'length')&&last?.type==='MemberExpression'&&last.computed&&identifier(last.object,item.value.name)&&sub?.type==='BinaryExpression'&&sub.operator==='-'&&member(sub.left,item.value.name,'length')&&literal(sub.right,1);
  }

  function globalCallbacks() {
    const callbacks=[];
    for(const [local,fn]of functions){
      if(!exportAlias(local))continue;
      const args=params(fn,1),push=call(statementExpression(fn.body.body[0]));
      if(!args||fn.body.body.length!==1||push?.arguments.length!==1||!identifier(push.arguments[0],args[0])||!member(push.callee,null,'push')||!identifier(push.callee.object))continue;
      const array=push.callee.object.name;if(variables.get(array)?.type!=='ArrayExpression')continue;
      const removes=[...functions].filter(([name,value])=>exportAlias(name)&&removeCallback(value,array));
      if(removes.length!==1)continue;
      // Tie the list to the native global store, not an arbitrary push/splice pair.
      let updatesGlobal=false;
      for(const value of functions.values())walk(value.body,node=>{
        const invocation=call(node);if(!invocation||!member(invocation.callee,array,'forEach')||invocation.arguments.length!==1)return;
        const callback=invocation.arguments[0],argument=callback?.params?.[0],invoke=call(callback?.body);
        if(callback?.type==='ArrowFunctionExpression'&&callback.params.length===1&&identifier(argument)&&invoke?.arguments.length===1&&identifier(invoke.callee,argument.name)&&identifier(invoke.arguments[0],facade.globalVariable))updatesGlobal=true;
      });
      if(updatesGlobal)callbacks.push({subscribe:local,unsubscribe:removes[0][0]});
    }
    if(callbacks.length!==1)throw unsupported('global callbacks',callbacks.length);
    return callbacks;
  }
  const result={exports:{getGlobal:exportAlias(facade.getGlobal)},capabilities:{context:false,arrivals:false,voice:false,jobs:false},unavailable:{}};
  try{
    result.exports.getCurrentList=exportAlias(find('current message list',currentList));
    result.capabilities.context=true;
  }catch(error){
    if(error.code!=='TELEGRAM_CONTRACT_UNSUPPORTED')throw error;
    result.unavailable.context=error.message;
  }
  try{
    const observer=property(facade.shape,'addActionHandler');
    if(!identifier(observer)||!actionObserver(functions.get(observer.name)))throw unsupported('action observer');
    const aliases=[...variables].filter(([name,value])=>exportAlias(name)&&member(value,facade.name,'addActionHandler'));
    if(aliases.length!==1)throw unsupported('action observer export',aliases.length);
    result.exports.addActionHandler=exportAlias(aliases[0][0]);
    result.capabilities.arrivals=true;
  }catch(error){
    if(error.code!=='TELEGRAM_CONTRACT_UNSUPPORTED')throw error;
    result.unavailable.arrivals=error.message;
  }

  try{
    if(!result.capabilities.context)throw unsupported('voice current message list');
    const voiceNames={
      getMessage:find('message getter',fn=>messageGetter(fn,functions)),
      getVoice:find('voice getter',fn=>contentGetter(fn,'voice')),
      getAudio:find('audio getter',fn=>contentGetter(fn,'audio')),
      getMediaHash:find('media hash',fn=>mediaHash(fn,functions)),
      callApi:find('API dispatcher',apiDispatcher),
      cancelProgress:find('API progress cancellation',cancelProgress)
    };
    const callbacks=globalCallbacks();
    Object.assign(voiceNames,callbacks[0]);
    Object.assign(result.exports,Object.fromEntries(Object.entries(voiceNames).map(([name,local])=>[name,exportAlias(local)])));
    result.capabilities.voice=true;
  }catch(error){
    if(error.code!=='TELEGRAM_CONTRACT_UNSUPPORTED')throw error;
    result.unavailable.voice=error.message;
  }
  // Sending uses the same native store/API, independently of voice selectors
  // and the currently displayed conversation. Actions are only used to finish
  // the native active/archive dialog lists, never to target a send.
  try{
    const observer=property(facade.shape,'addActionHandler');
    if(!identifier(observer)||!actionObserver(functions.get(observer.name)))throw unsupported('jobs action observer');
    const observerAliases=[...variables].filter(([name,value])=>exportAlias(name)&&member(value,facade.name,'addActionHandler'));
    if(observerAliases.length!==1)throw unsupported('jobs action observer export',observerAliases.length);
    const actionAliases=[...variables].filter(([name,value])=>exportAlias(name)&&(member(value,facade.name,'getActions')||member(value,facade.name,'getPromiseActions')));
    // Both getters refer to the same native action table. Prefer the promise
    // alias when available; multiple aliases for one member are ambiguous.
    const promiseAliases=actionAliases.filter(([,value])=>member(value,facade.name,'getPromiseActions'));
    const aliases=promiseAliases.length?promiseAliases:actionAliases;
    if(aliases.length!==1)throw unsupported('jobs actions export',aliases.length);
    const jobs={getActions:aliases[0][0],addActionHandler:observerAliases[0][0],callApi:find('jobs API dispatcher',apiDispatcher),...globalCallbacks()[0]};
    Object.assign(result.exports,Object.fromEntries(Object.entries(jobs).map(([name,local])=>[name,exportAlias(local)])));
    result.capabilities.jobs=true;
  }catch(error){
    if(error.code!=='TELEGRAM_CONTRACT_UNSUPPORTED')throw error;
    result.unavailable.jobs=error.message;
  }
  return result;
}

function actionObserver(fn) {
  const args=params(fn,2);if(!args||fn.body.body.length!==1)return false;
  const expression=statementExpression(fn.body.body[0]);
  if(expression?.type!=='SequenceExpression'||expression.expressions.length!==2)return false;
  const [initialize,pushExpression]=expression.expressions,push=call(pushExpression),target=unchain(push?.callee?.object);
  if(initialize.type!=='LogicalExpression'||initialize.operator!=='||'||!member(push?.callee,null,'push')||push.arguments.length!==1||!identifier(push.arguments[0],args[1])||target?.type!=='MemberExpression'||!target.computed||!identifier(target.object)||!identifier(target.property,args[0]))return false;
  const setup=initialize.right.type==='SequenceExpression'?initialize.right.expressions[0]:initialize.right;
  return index(initialize.left,target.object.name,args[0])&&setup?.type==='AssignmentExpression'&&setup.operator==='='&&index(setup.left,target.object.name,args[0])&&setup.right.type==='ArrayExpression'&&setup.right.elements.length===0;
}

function contentGetter(fn,key) {
  const args=params(fn,1),value=unchain(soleReturn(fn));
  return !!args&&member(value,null,key)&&member(value.object,args[0],'content');
}

function messageGetter(fn,functions) {
  const args=params(fn,3),body=fn.body.body,decl=oneDeclaration(body[0]),read=call(decl?.init),value=body[1]?.type==='ReturnStatement'?body[1].argument:null;
  if(!args||body.length!==2||!identifier(decl?.id)||!read||!identifier(read.callee)||read.arguments.length!==2||!identifier(read.arguments[0],args[0])||!identifier(read.arguments[1],args[1])||value?.type!=='ConditionalExpression'||!identifier(value.test,decl.id.name)||!index(value.consequent,decl.id.name,args[2])||!undefinedValue(value.alternate))return false;
  const helper=functions.get(read.callee.name),helperArgs=params(helper,2),returned=unchain(soleReturn(helper));
  if(!helperArgs||!member(returned,null,'byId'))return false;
  const chat=unchain(returned.object);
  return chat?.type==='MemberExpression'&&chat.computed&&identifier(chat.property,helperArgs[1])&&member(chat.object,null,'byChatId')&&member(chat.object.object,helperArgs[0],'messages');
}

function mediaHash(fn,functions) {
  const args=params(fn,2),body=fn.body.body,switcher=body[0];
  if(!args||body.length!==1||switcher.type!=='SwitchStatement'||!member(switcher.discriminant,args[0],'mediaType'))return false;
  const required=['photo','video','document','audio','voice','sticker','webDocument'];
  if(switcher.cases.length!==required.length+1)return false;
  for(const kind of required){
    const cases=switcher.cases.filter(value=>literal(value.test,kind));if(cases.length!==1)return false;
    const item=cases[0];if(item.consequent.length!==1||item.consequent[0].type!=='ReturnStatement')return false;
    const dispatch=call(item.consequent[0].argument);
    if(!dispatch||!identifier(dispatch.callee)||dispatch.arguments.length!==(kind==='webDocument'?1:2)||!identifier(dispatch.arguments[0],args[0])||kind!=='webDocument'&&!identifier(dispatch.arguments[1],args[1]))return false;
    if(['audio','voice'].includes(kind)&&!documentDownloadHash(functions.get(dispatch.callee.name)))return false;
  }
  const fallback=switcher.cases.find(value=>value.test===null);
  return fallback?.consequent.length===1&&fallback.consequent[0].type==='ReturnStatement'&&!fallback.consequent[0].argument;
}

function documentDownloadHash(fn) {
  const args=params(fn,2),body=fn?.body?.body,decl=oneDeclaration(body?.[0]),start=decl?.init,switcher=body?.[1];
  if(!args||body.length!==2||!identifier(decl?.id)||start?.type!=='TemplateLiteral'||start.expressions.length!==1||start.quasis[0].value.cooked!=='document'||start.quasis[1].value.cooked!==''||!member(start.expressions[0],args[0],'id')||switcher?.type!=='SwitchStatement'||!identifier(switcher.discriminant,args[1]))return false;
  const downloads=switcher.cases.filter(value=>literal(value.test,'download'));
  if(downloads.length!==1||downloads[0].consequent.length!==1)return false;
  const value=returnStatement(downloads[0].consequent[0]);
  return value?.type==='TemplateLiteral'&&value.expressions.length===1&&identifier(value.expressions[0],decl.id.name)&&value.quasis[0].value.cooked===''&&value.quasis[1].value.cooked==='?download';
}

function apiDispatcher(fn) {
  if(fn.params.length!==2||!identifier(fn.params[0])||fn.params[1].type!=='RestElement'||!identifier(fn.params[1].argument))return false;
  const body=fn.body.body,value=body[1]?.type==='ReturnStatement'?body[1].argument:null;
  if(body.length!==2||body[0].type!=='IfStatement'||value?.type!=='ConditionalExpression'||!identifier(value.test))return false;
  const remote=call(value.consequent),local=call(value.alternate);
  if(!remote||!local||!identifier(remote.callee)||!identifier(local.callee)||remote.arguments.length!==1||local.arguments.length!==1)return false;
  const name=fn.params[0].name,args=fn.params[1].argument.name;
  return literal(property(remote.arguments[0],'type'),'callMethod')&&identifier(property(remote.arguments[0],'name'),name)&&identifier(property(remote.arguments[0],'args'),args)&&identifier(property(local.arguments[0],'name'),name)&&identifier(property(local.arguments[0],'args'),args);
}

function cancelProgress(fn) {
  const args=params(fn,1),body=fn.body.body,assign=statementExpression(body[0]),decl=oneDeclaration(body[1]),last=statementExpression(body[2]);
  if(!args||body.length!==3||assign?.type!=='AssignmentExpression'||assign.operator!=='='||!member(assign.left,args[0],'isCanceled')||!(literal(assign.right,true)||assign.right?.type==='UnaryExpression'&&assign.right.operator==='!'&&literal(assign.right.argument,0)))return false;
  const item=decl?.id?.type==='ObjectPattern'&&decl.id.properties.length===1?decl.id.properties[0]:null;
  if(item?.type!=='Property'||item.computed||(item.key.name??item.key.value)!=='messageId'||!identifier(item.value))return false;
  const read=decl.init?.type==='LogicalExpression'&&decl.init.operator==='||'?call(decl.init.left):null;
  if(!read||!member(read.callee,null,'get')||read.arguments.length!==1||!identifier(read.arguments[0],args[0])||last?.type!=='LogicalExpression'||last.operator!=='&&'||!identifier(last.left,item.value.name)||last.right.type!=='ConditionalExpression')return false;
  const post=call(last.right.alternate);
  return !!post&&member(post.callee,null,'postMessage')&&post.arguments.length===1&&literal(property(post.arguments[0],'type'),'cancelApiProgress')&&identifier(property(post.arguments[0],'messageId'),item.value.name);
}

function removeCallback(fn,array) {
  const args=params(fn,1),body=fn.body.body,decl=oneDeclaration(body[0]),lookup=call(decl?.init),last=statementExpression(body[1]);
  if(!args||body.length!==2||!identifier(decl?.id)||!lookup||!member(lookup.callee,array,'indexOf')||lookup.arguments.length!==1||!identifier(lookup.arguments[0],args[0])||last?.type!=='LogicalExpression'||last.operator!=='&&')return false;
  const condition=last.left,negative=condition?.right,splice=call(last.right);
  return condition?.type==='BinaryExpression'&&condition.operator==='!=='&&identifier(condition.left,decl.id.name)&&negative?.type==='UnaryExpression'&&negative.operator==='-'&&literal(negative.argument,1)&&!!splice&&member(splice.callee,array,'splice')&&splice.arguments.length===2&&identifier(splice.arguments[0],decl.id.name)&&literal(splice.arguments[1],1);
}

module.exports={discoverTelegramContract};
