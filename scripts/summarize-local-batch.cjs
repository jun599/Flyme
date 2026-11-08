'use strict';
// Summarize existing evidence; do not run tests or operate real accounts.
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict'),path=require('node:path');
process.chdir(path.resolve(__dirname,'..'));
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
try{
  const runners=read('output/acceptance/shell-runner-regressions-20261027.json');
  const sourceMismatch=Object.entries(runners.sourceHashes).filter(([file,expected])=>hash(file)!==expected).map(([file])=>file);
  assert.deepEqual(sourceMismatch,[],'source changed after regression run');
  const exported=read('output/acceptance/contact-export-real.json'),ui=read('output/acceptance/local-ui-real-final.json'),normal=read('output/acceptance/normal-handoff-final.json');
  assert.equal(exported.complete,true);assert.equal(ui.passed,true);
  for(const key of ['debugPortClosed','processRunning','mainWindowPresent','responding'])assert.equal(normal[key],true,key);
  const unit=fs.readFileSync('output/acceptance/shell-all-unit-final.log','utf8');
  for(const [key,value]of Object.entries({tests:219,pass:219,fail:0,skipped:0}))assert.ok(new RegExp('^[#ℹ] '+key+' '+value+'\\s*$','m').test(unit),'unexpected unit summary: '+key);
  const chatText=fs.readFileSync('output/acceptance/shell-chat-final.log','utf8'),start=chatText.search(/\{\s*"passed":\s*true,\s*"checks":\s*\[/);
  assert.ok(start>=0,'chat result missing');const chat=JSON.parse(chatText.slice(start).trim());assert.equal(chat.checks.length,14);
  for(const report of Object.values(runners.runners)){assert.equal(report.passed,true);assert.equal(report.exitCode,0);}
  const evidence=['docs/verification.md','docs/inner-function-audit.md','evidence/analysis/contacts-export-static-20261027.md','evidence/analysis/whatsapp-tools-static-20261027.md','output/acceptance/contact-export-real.json','output/acceptance/local-ui-real-final.json','output/acceptance/shell-runner-regressions-20261027.json','output/acceptance/shell-all-unit-final.log','output/acceptance/shell-chat-final.log','output/acceptance/normal-handoff-final.json'];
  const result={at:new Date().toISOString(),originalInstalledOrExecuted:false,packaged:false,newWhatsAppMessagesSent:0,scopeComplete:false,unit:{tests:219,passed:219,failed:0,skipped:0},chatGroups:chat.checks.length,runners:Object.fromEntries(Object.entries(runners.runners).map(([key,value])=>[key,{passed:value.passed,checks:value.checks,exitCode:value.exitCode}])),sourceFilesMatched:Object.keys(runners.sourceHashes).length,sourceMismatch,realExportVerified:true,realLocalUiChecks:ui.checks.length,normalHandoff:{processRunning:true,mainWindowPresent:true,debugPortClosed:true,configAndNotesUnchanged:normal.stateSha256==='411eca692c9581a22a0ce20eb5ce17c74254f329f2ba3539b9dad9ba66fe3ef2'&&normal.notesSha256==='23b3899283c345784c47aa55cadf22088516f00153ccc21de6520404328c58f4'},notRealActionVerified:['numeric-quick-chat-open','mark-all-read','new-arriving-message'],remainingLedger:'docs/inner-function-audit.md',evidenceHashes:Object.fromEntries(evidence.map(file=>[file,hash(file)]))};
  assert.equal(result.normalHandoff.configAndNotesUnchanged,true);
  fs.writeFileSync('output/acceptance/final-local-batch-20261027.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify({unit:result.unit,chatGroups:result.chatGroups,runners:result.runners,sourceFilesMatched:result.sourceFilesMatched,realExportVerified:true,realLocalUiChecks:result.realLocalUiChecks,normalHandoff:result.normalHandoff}));
}catch(error){console.error(error.name+': '+error.message);process.exitCode=1;}
