'use strict';
const {isIP}=require('node:net');

function normalizedHost(value) {
  if(typeof value!=='string'||!value||/[\s/@?#\\]/.test(value))return null;
  const host=value.startsWith('[')&&value.endsWith(']')?value.slice(1,-1):value;
  const ipv6=isIP(host)===6;
  if(!ipv6&&/[\[\]:]/.test(host))return null;
  try {return new URL(`http://${ipv6?'['+host+']':host}/`).hostname.replace(/\.$/,'').toLowerCase();}
  catch {return null;}
}

function proxyEndpoint(server) {
  try {
    const url=new URL(server);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/')return null;
    const host=normalizedHost(url.hostname),port=Number(url.port||(url.protocol==='https:'?443:80));
    return host?{host,port}:null;
  }catch {return null;}
}

function getProxyCredentials({proxy,configuredProxy,authInfo,isCurrent}={},decode) {
  if(isCurrent!==true||!proxy||!configuredProxy||proxy.enabled!==true||authInfo?.isProxy!==true)return null;
  if(!['enabled','server','username','passwordEncrypted'].every(key=>proxy[key]===configuredProxy[key]))return null;
  if(typeof proxy.username!=='string'||typeof proxy.passwordEncrypted!=='string'||!proxy.username&&!proxy.passwordEncrypted)return null;
  const endpoint=proxyEndpoint(proxy.server);
  if(!endpoint||normalizedHost(authInfo.host)!==endpoint.host||!Number.isInteger(authInfo.port)||authInfo.port!==endpoint.port)return null;
  return {username:proxy.username,password:proxy.passwordEncrypted?decode(proxy.passwordEncrypted):''};
}

module.exports={getProxyCredentials};
