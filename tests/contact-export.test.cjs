'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizeSourceId,normalizeCandidates,normalizeSelectedIds,createContactExport,MAX_CANDIDATES,MAX_ROWS}=require('../src/contact-export.cjs');
const candidates=[{id:'200@lid',kind:'contact'},{id:'300@g.us',kind:'group'}];
const make=rows=>createContactExport({ownerId:'100@s.whatsapp.net',candidates,selectedIds:candidates.map(item=>item.id),rows});

test('导出来源沿用原候选范围，允许status/broadcast及频道但拒绝控制字符和重复来源',()=>{
  assert.equal(normalizeSourceId('status@broadcast'),'status@broadcast');assert.equal(normalizeSourceId('200@newsletter'),'200@newsletter');
  assert.deepEqual(normalizeCandidates([{id:'status@broadcast',kind:'contact'}]),[{id:'status@broadcast',kind:'contact'}]);
  for(const id of ['bad\n@c.us','200@@c.us',' @c.us','200@c.us\0'])assert.throws(()=>normalizeSourceId(id),/来源标识/);
  assert.throws(()=>normalizeCandidates([candidates[0],candidates[0]]),/重复/);
  assert.throws(()=>normalizeCandidates([...candidates].reverse()),/顺序/);
  assert.throws(()=>normalizeCandidates(new Array(MAX_CANDIDATES+1)),/超过/);
});
test('候选和选择固定联系人列再群列顺序，拒绝未授权和重复选择',()=>{
  assert.deepEqual(normalizeSelectedIds(['200@lid','300@g.us'],candidates),['200@lid','300@g.us']);
  for(const ids of [[],['300@g.us','200@lid'],['200@lid','200@lid'],['999@c.us']])assert.throws(()=>normalizeSelectedIds(ids,candidates));
});
test('CSV保留原三列/BOM/账号数字文件名/号码去首加号/CRLF和整行稳定去重',()=>{
  const rows=[{sourceId:'200@lid',formattedName:'Alice',formattedPhone:'+12345'},{sourceId:'300@g.us',pushname:'Bob',user:'67890',isGroup:true,cName:'群一'},{sourceId:'300@g.us',pushname:'Bob',user:'67890',isGroup:true,cName:'群一'},{sourceId:'300@g.us',pushname:'Alice',user:'12345',isGroup:true,cName:'群一'}];
  const result=make(rows);assert.equal(result.filename,'100.csv');assert.equal(result.rowCount,3);
  assert.equal(result.csv,'\ufeff昵称,手机号,所在群组\r\nAlice,"12345",\r\nBob,"67890",群一\r\nAlice,"12345",群一');
  assert.deepEqual([...result.bytes.subarray(0,3)],[0xef,0xbb,0xbf]);assert.equal(result.bytes.toString('utf8'),result.csv);
});
test('群名严格遵循展开item.isGroup，缺失或false都不能按来源类型补写',()=>{
  const result=make([{sourceId:'200@lid',formattedName:'A',user:'1'},{sourceId:'300@g.us',formattedName:'B',user:'2',cName:'不能补写'},{sourceId:'300@g.us',formattedName:'C',user:'3',isGroup:false,cName:'不能补写'},{sourceId:'300@g.us',formattedName:'D',user:'4',isGroup:true,formattedTitle:'后备群名'}]);
  assert.equal(result.csv,'\ufeff昵称,手机号,所在群组\r\nA,"1",\r\nB,"2",\r\nC,"3",\r\nD,"4",后备群名');
});
test('保持原字段fallback与空字符串，不加入LID/phoneNumber/软件昵称兜底',()=>{
  const result=make([{sourceId:'200@lid',formattedName:'',pushname:'',formattedPhone:'',user:'LID值'},{sourceId:'300@g.us',formattedName:'',pushname:'推送名',user:'2'}]);
  assert.equal(result.csv,'\ufeff昵称,手机号,所在群组\r\n,"LID值",\r\n推送名,"2",');
  for(const row of [{sourceId:'200@lid',user:'1'},{sourceId:'200@lid',formattedName:'A'},{sourceId:'200@lid',formattedName:5,user:'1'},{sourceId:'200@lid',formattedName:'A',user:'1',phoneNumber:'9'}])assert.throws(()=>make([row,{sourceId:'300@g.us',formattedName:'B',user:'2'}]),/字段|格式|缺少/);
});
test('相对原件修复CSV逗号/双引号/换行引用并保护公式文本',()=>{
  const result=make([{sourceId:'200@lid',formattedName:'A,"B"\r\nC',formattedPhone:'+12"34'},{sourceId:'300@g.us',formattedName:' \t=SUM(1,2)',user:'-123',isGroup:true,cName:'@SUM(A1)'}]);
  assert.equal(result.csv,'\ufeff昵称,手机号,所在群组\r\n"A,""B""\r\nC","12""34",\r\n"\' \t=SUM(1,2)","\'-123",\'@SUM(A1)');
});
test('按原最终行字符串先去重，公式安全编码碰撞不吞掉原本不同的数据',()=>{
  const result=make([{sourceId:'200@lid',formattedName:'A',user:'1'},{sourceId:'300@g.us',formattedName:'=A',user:'2'},{sourceId:'300@g.us',formattedName:"'=A",user:'2'},{sourceId:'300@g.us',formattedName:'=A',user:'2'}]);
  assert.equal(result.rowCount,3);assert.equal(result.csv,'\ufeff昵称,手机号,所在群组\r\nA,"1",\r\n\'=A,"2",\r\n\'=A,"2",');
});
test('范围不完整、跨源乱序和超量数据明确失败，不生成假空导出',()=>{
  assert.throws(()=>make([]),/已变化/);assert.throws(()=>make([{sourceId:'200@lid',formattedName:'A',user:'1'}]),/已变化/);
  assert.throws(()=>make([{sourceId:'300@g.us',formattedName:'B',user:'2'},{sourceId:'200@lid',formattedName:'A',user:'1'}]),/顺序/);
  assert.throws(()=>make([{sourceId:'999@c.us',formattedName:'X',user:'3'}]),/不属于/);
  assert.throws(()=>make(new Array(MAX_ROWS+1)),/超过/);assert.throws(()=>make([{sourceId:'200@lid',formattedName:'X'.repeat(10001),user:'1'}]),/超过/);
});
