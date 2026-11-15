'use strict';

// A daily rollover moves an attempt to membersRecord. Older files can contain
// snapshots of that same attempt in both places; they describe one send.
function* mediaSyncMembers(job) {
  yield* job.members;
  for(const record of job.membersRecord||[])if(Array.isArray(record?.members))yield* record.members;
}
function findMediaSyncMembers(job,uid,attemptId) {
  if(!job)return[];
  const matches=new Set();for(const member of mediaSyncMembers(job))if(member?.uid===uid&&member.attemptId===attemptId)matches.add(member);return[...matches];
}
function mediaSyncReceipts(members,index) {
  if(!members.length)return null;
  const receipts=[];
  for(const member of members){
    if(!['waiting','sending','fail','uncertain','complete'].includes(member.status))return null;
    const found=member.mediaResults?.filter(value=>value.index===index);
    // A partial-attempt archive predates later attachments. It does not own
    // those receipts and must not veto the resumed attempt's local update.
    if(!found?.length||found.length===1&&found[0].status==='not-submitted')continue;
    if(found.length!==1||found[0].status!=='submitted')return null;
    const receipt=found[0];
    if(['assetId','localUpdateId','messageId'].some(key=>typeof receipt[key]!=='string'||!receipt[key]))return null;
    if(receipts.length&&['assetId','localUpdateId','messageId'].some(key=>receipt[key]!==receipts[0][key]))return null;
    if(!['pending','applied','failed','blocked'].includes(receipt.localUpdateState))return null;
    receipts.push(receipt);
  }
  if(!receipts.length)return null;
  const states=new Set(receipts.map(receipt=>receipt.localUpdateState).filter(value=>value!=='pending'));
  if(states.size>1||states.has('blocked')&&receipts.some(receipt=>receipt.localUpdateState==='pending'))return null;
  return{receipt:receipts[0],receipts,pending:receipts.filter(receipt=>receipt.localUpdateState==='pending'),state:[...states][0]||'pending'};
}
module.exports={mediaSyncMembers,findMediaSyncMembers,mediaSyncReceipts};
