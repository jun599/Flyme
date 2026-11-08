'use strict';
const {normalizeOwner}=require('./contact-store.cjs');
const MAX_CANDIDATES=10000,MAX_ROWS=100000,MAX_FIELD_LENGTH=10000,MAX_BYTES=32*1024*1024;
const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
// Source WIDs are data, never filesystem paths. The original !groupMetadata
// candidate filter also admits status/broadcast and future WhatsApp servers.
function normalizeSourceId(value) {
  if(typeof value!=='string'||value.length>256||!/^[^@\u0000-\u0020\u007f]+@[^@\u0000-\u0020\u007f]+$/.test(value))throw new Error('导出来源标识无效');
  return value;
}
function normalizeCandidates(input) {
  if(!Array.isArray(input)||input.length>MAX_CANDIDATES)throw new Error('导出候选列表无效或超过10000项');
  const result=[],seen=new Set();let sawGroup=false;
  for(const item of input) {
    if(!object(item)||Object.keys(item).some(key=>!['id','kind'].includes(key))||!['contact','group'].includes(item.kind))throw new Error('导出候选格式无效');
    const id=normalizeSourceId(item.id);
    if(seen.has(id))throw new Error('导出候选标识重复，未建立导出范围');
    if(sawGroup&&item.kind==='contact')throw new Error('导出候选顺序无效，联系人必须在群组之前');
    if(item.kind==='group')sawGroup=true;
    seen.add(id);result.push({id,kind:item.kind});
  }
  return result;
}
function normalizeSelectedIds(input,candidates) {
  if(!Array.isArray(input)||!input.length||input.length>MAX_CANDIDATES)throw new Error('请选择导出内容！');
  const ids=input.map(normalizeSourceId),selected=new Set(ids),ordered=normalizeCandidates(candidates).filter(item=>selected.has(item.id)).map(item=>item.id);
  if(selected.size!==ids.length||ordered.length!==ids.length||ids.some((id,index)=>id!==ordered[index]))throw new Error('导出选择已变化或顺序无效，请重新选择');
  return ordered;
}
function createContactExport({ownerId,candidates,selectedIds,rows}={}) {
  const owner=normalizeOwner(ownerId),selected=normalizeSelectedIds(selectedIds,candidates),order=new Map(selected.map((id,index)=>[id,index]));
  if(!Array.isArray(rows)||rows.length>MAX_ROWS)throw new Error('导出数据无效或超过100000行');
  const fields=['formattedName','pushname','formattedPhone','user','cName','formattedTitle'],seenSources=new Set(),seenRows=new Set(),lines=[];let previous=-1;
  // The original doubles quotes but leaves name/group commas and newlines
  // unquoted. Preserve its fields/fallbacks, repair CSV quoting and formula text.
  const cell=(value,alwaysQuote=false)=>{const text=/^[\t\r\n ]*[=+\-@]/.test(value)?"'"+value:value;return alwaysQuote||/[",\r\n]/.test(text)?'"'+text.replaceAll('"','""')+'"':text;};
  for(const row of rows) {
    if(!object(row)||Object.keys(row).some(key=>!['sourceId','isGroup',...fields].includes(key)))throw new Error('导出行格式无效');
    const sourceId=normalizeSourceId(row.sourceId),index=order.get(sourceId);
    if(index===undefined||index<previous)throw new Error('导出行不属于当前选择或顺序已变化');
    previous=index;seenSources.add(sourceId);
    for(const key of fields)if(Object.hasOwn(row,key)&&(typeof row[key]!=='string'||row[key].length>MAX_FIELD_LENGTH))throw new Error('导出字段类型无效或超过10000字符');
    if(Object.hasOwn(row,'isGroup')&&typeof row.isGroup!=='boolean')throw new Error('导出群组标记无效');
    const name=row.formattedName||row.pushname,phone=row.formattedPhone?.startsWith('+')?row.formattedPhone.slice(1):row.formattedPhone||row.user,group=row.isGroup?row.cName||row.formattedTitle||'':'';
    if(typeof name!=='string'||typeof phone!=='string')throw new Error('WhatsApp 联系人缺少原版导出所需昵称或号码，未生成文件');
    // Deduplicate the original final row BEFORE safe CSV/text encoding. Two
    // distinct original rows may deliberately encode to the same safe text.
    const original=name.replaceAll('"','""')+',"'+phone.replaceAll('"','""')+'",'+group.replaceAll('"','""');
    if(!seenRows.has(original)){seenRows.add(original);lines.push([cell(name),cell(phone,true),cell(group)].join(','));}
  }
  if(selected.some(id=>!seenSources.has(id)))throw new Error('所选联系人或群成员数据已变化，未生成文件');
  const csv='\ufeff昵称,手机号,所在群组\r\n'+lines.join('\r\n'),bytes=Buffer.from(csv,'utf8');
  if(bytes.length>MAX_BYTES)throw new Error('导出文件超过32 MiB，未保存');
  return{filename:owner.split('@')[0]+'.csv',csv,bytes,rowCount:lines.length};
}
module.exports={normalizeSourceId,normalizeCandidates,normalizeSelectedIds,createContactExport,MAX_CANDIDATES,MAX_ROWS,MAX_FIELD_LENGTH,MAX_BYTES};
