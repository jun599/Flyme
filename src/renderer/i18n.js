'use strict';
(function(root){
  const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  function createI18n(messages,locale='zh-CN'){
    const supported=['zh-CN','en-US','vi'];
    if(!supported.includes(locale))locale='zh-CN';
    function setLocale(value){if(!supported.includes(value))throw Error('Unsupported locale');locale=value;}
    function t(key,parameters={}){
      const value=Object.hasOwn(messages[locale]||{},key)?messages[locale][key]:Object.hasOwn(messages['zh-CN']||{},key)?messages['zh-CN'][key]:key;
      return String(value).replace(/\{\s*([A-Za-z][\w]*)\s*\}/g,(match,name)=>Object.hasOwn(parameters,name)?String(parameters[name]):match);
    }
    function text(value){
      const match=/^(\s*)([\s\S]*?)(\s*)$/.exec(value);
      const label=/^(.*?)([：:])$/.exec(match[2]);
      return match[1]+(label?t(label[1])+label[2]:t(match[2]))+match[3];
    }
    // Only call on authored literal HTML. Interpolated values never pass through
    // the dictionary, so a contact/reply/API result matching a UI key stays intact.
    function html(literal){
      return literal.replace(/\b(title|aria-label|placeholder)=(['"])(.*?)\2/g,(whole,name,quote,value)=>t(value)===value?whole:`${name}=${quote}${escape(t(value))}${quote}`)
        .replace(/(^|>)([^<>]*)(?=<|$)/g,(whole,prefix,value)=>{const translated=text(value);return translated===value?whole:prefix+escape(translated);});
    }
    function ui(strings,...values){let output='';for(let i=0;i<strings.length;i++)output+=html(strings[i])+(i<values.length?String(values[i]):'');return output;}
    function translateStatic(element){
      if(!element)return;
      if(element.nodeType===3){element.nodeValue=text(element.nodeValue);return;}
      if(element.nodeType!==1||['SCRIPT','STYLE'].includes(element.tagName))return;
      for(const attribute of ['title','aria-label','placeholder'])if(element.hasAttribute(attribute))element.setAttribute(attribute,t(element.getAttribute(attribute)));
      if(['TEXTAREA','INPUT'].includes(element.tagName))return;
      for(const child of [...element.childNodes])translateStatic(child);
    }
    return {t,html,ui,translateStatic,setLocale,get locale(){return locale;}};
  }
  const api={createI18n};if(typeof module==='object'&&module.exports)module.exports=api;else root.FreeI18n=api;
})(globalThis);
