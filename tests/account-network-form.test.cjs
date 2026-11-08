'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {Store,PLATFORMS,USER_AGENTS,parseProxyInput,customWebURL,proxyConfig}=require('../src/core.cjs');
const base=path.resolve(__dirname,'../output/tests');fs.mkdirSync(base,{recursive:true});
function fixture(t){const directory=fs.mkdtempSync(path.join(base,'account-network-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return new Store(path.join(directory,'state.json'),value=>'encrypted:'+value);}
test('自定义网页补https，UA按账号保存且默认回退平台Firefox，不改变其他平台默认',t=>{
 const store=fixture(t);store.saveAccount({platform:'custom',url:'example.test/chat',userAgent:USER_AGENTS.chrome});const id=store.state.selectedId;
 assert.equal(store.state.accounts[0].url,'https://example.test/chat');assert.equal(store.state.accounts[0].userAgent,USER_AGENTS.chrome);assert.equal(new Store(store.file).state.accounts[0].userAgent,USER_AGENTS.chrome);
 store.saveAccount({id,userAgent:USER_AGENTS.firefox});assert.equal(store.state.accounts[0].userAgent,USER_AGENTS.firefox);store.saveAccount({id,userAgent:''});assert.equal(store.state.accounts[0].userAgent,'');assert.equal(PLATFORMS.find(p=>p.id==='custom').userAgent,USER_AGENTS.firefox);assert.equal(PLATFORMS.find(p=>p.id==='whatsapp').userAgent,undefined);assert.deepEqual(store.public().userAgents,USER_AGENTS);
 assert.equal(customWebURL('localhost:8080/chat'),'https://localhost:8080/chat');assert.equal(customWebURL('http://127.0.0.1:8080/chat'),'http://127.0.0.1:8080/chat');assert.throws(()=>customWebURL('javascript:alert(1)'),/HTTP/);
});
test('旧盘缺UA只在内存补空值，非法UA拒绝且保留原文件',t=>{
 const store=fixture(t);store.saveAccount({platform:'demo'});const old=JSON.parse(fs.readFileSync(store.file,'utf8'));delete old.accounts[0].userAgent;const original=JSON.stringify(old);fs.writeFileSync(store.file,original);
 const restored=new Store(store.file);assert.equal(restored.state.accounts[0].userAgent,'');assert.equal(fs.readFileSync(store.file,'utf8'),original);
 for(const userAgent of ['A\r\nInjected: header','A\u0000B','x'.repeat(2049),null,5]){assert.throws(()=>restored.saveAccount({id:restored.state.selectedId,userAgent}),/User-Agent/);assert.equal(fs.readFileSync(store.file,'utf8'),original);}
});
test('原专用代理格式拆为独立字段，凭据空格和@原样保留至加密保存',t=>{
 const parsed=parseProxyInput(' http:// 127.0.0.1 : 8080 : user : p@ss ');assert.deepEqual(parsed,{protocol:'http',host:'127.0.0.1',port:'8080',server:'http://127.0.0.1:8080',username:' user ',password:' p@ss '});
 const store=fixture(t);store.saveAccount({platform:'demo',proxy:{enabled:true,...parsed}});const account=store.state.accounts[0];assert.equal(account.proxy.username,' user ');assert.equal(account.proxy.passwordEncrypted,'encrypted: p@ss ');assert.equal(new Store(store.file).state.accounts[0].proxy.username,' user ');assert.equal(store.public().accounts[0].proxy.hasPassword,true);assert.equal(store.public().accounts[0].proxy.passwordEncrypted,undefined);
 assert.deepEqual(parseProxyInput('socks5://localhost:1080'),{protocol:'socks5',host:'localhost',port:'1080',server:'socks5://localhost:1080',username:'',password:''});
});
test('无法无歧义拆分的代理明确拒绝，不丢弃多余字段或截断密码',()=>{
 for(const value of ['http://host:8080:u:p:tail','http://[::1]:8080','http://u:p@host:8080','http://host:0','http://host:65536','ftp://host:21','http://host:8080\r\nX:header'])assert.throws(()=>parseProxyInput(value));
 for(const value of ['host:8080','https://host','socks4://host:1080'])assert.throws(()=>parseProxyInput(value));
});
test('同址编辑保留加密密码，改址不会沿用密码；独立字段支持IPv6和含冒号密码',()=>{
 const saved=proxyConfig({enabled:true,server:'http://[::1]:8080',username:'u',password:'a:b '},{},value=>'encrypted:'+value);
 assert.equal(saved.passwordEncrypted,'encrypted:a:b ');assert.equal(proxyConfig({enabled:true,server:saved.server,username:saved.username,password:''},saved).passwordEncrypted,saved.passwordEncrypted);
 assert.equal(proxyConfig({enabled:false,server:'http://other.test:8080',username:'u',password:''},saved).passwordEncrypted,'');const socks=proxyConfig({enabled:true,server:'socks5://[::1]:1080',username:'u',password:'a:b '},{},value=>'encrypted:'+value);assert.equal(socks.server,'socks5://[::1]:1080');assert.equal(socks.passwordEncrypted,'encrypted:a:b ');assert.throws(()=>proxyConfig({enabled:true,server:'socks4://host:1080',username:'u',password:'p'}),/SOCKS4/);
});
