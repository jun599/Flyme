'use strict';

// Read-only candidate/evidence identity checks. This does not run tests or build.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { planRuntimeDependencies } = require('./copy-runtime-dependencies.cjs');
const root = path.resolve(__dirname, '..');
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const sha = file => digest(fs.readFileSync(file));
const json = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const sorted = value => Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));

function resolveFile(base, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\\') || path.posix.normalize(relative) !== relative || path.isAbsolute(relative) || relative.split('/').some(part => part === '..' || part === '.')) throw Error('路径必须是项目内规范相对路径');
  if (/^(data|evidence|\.git|\.env)(\/|$)/.test(relative)) throw Error('验收清单不得读取真实数据或原包材料');
  const full = path.resolve(base, relative), real = fs.realpathSync(full), diff = path.relative(fs.realpathSync(base), real);
  if (diff === '..' || diff.startsWith('..' + path.sep) || path.isAbsolute(diff)) throw Error('验收文件越过项目目录');
  if (!fs.statSync(real).isFile()) throw Error('验收路径不是普通文件');
  return full;
}

function snapshot(base = root) {
  const source = {};
  function visit(directory) {
    for (const entry of fs.readdirSync(path.join(base, directory), { withFileTypes: true })) {
      const relative = directory + '/' + entry.name;
      if (entry.isSymbolicLink()) throw Error('源码快照不接受链接');
      if (entry.isDirectory()) visit(relative);
      else source[relative] = sha(resolveFile(base, relative));
    }
  }
  visit('src');
  const inputs = Object.fromEntries(['package.json', 'package-lock.json'].map(file => [file, sha(resolveFile(base, file))]));
  const plan = planRuntimeDependencies(base), dependencyFiles = {};
  for (const item of plan.packages) for (const local of item.files) {
    const relative = item.location + '/' + local.replaceAll('\\', '/');
    dependencyFiles[relative] = sha(resolveFile(base, relative));
  }
  const runtime = {};
  for (const file of ['runtime/electron.exe', 'runtime/version', 'runtime/resources/app/index.cjs']) if (fs.existsSync(path.join(base, file))) runtime[file] = sha(resolveFile(base, file));
  return { version: json(path.join(base, 'package.json')).version, source: sorted(source), inputs, runtime, dependencies: { packages: plan.packages.map(({ name, version, location }) => ({ name, version, location })), files: sorted(dependencyFiles) } };
}

function fingerprint(identity) { return digest(JSON.stringify(identity)); }
function fileMap(base, expected, label) {
  if (!expected || typeof expected !== 'object' || Array.isArray(expected) || !Object.keys(expected).length) throw Error(label + '必须提供文件哈希');
  for (const [file, value] of Object.entries(expected)) {
    if (!/^[a-f0-9]{64}$/.test(value) || sha(resolveFile(base, file)) !== value) throw Error(label + '身份不一致：' + file);
  }
}

function validate(manifest, base = root) {
  if (manifest.schema !== 1 || typeof manifest.id !== 'string' || !manifest.id.trim()) throw Error('候选清单 schema/id 无效');
  if (manifest.artifact !== null) throw Error('源码候选必须 artifact=null；包验收仍使用 tests/package.cjs，不得把旧包绑定到本轮');
  const actual = snapshot(base);
  if (JSON.stringify(manifest.identity) !== JSON.stringify(actual)) throw Error('候选源码、运行时或依赖已改变，需要重新冻结并复核受影响检查');
  if (manifest.identityHash !== fingerprint(actual)) throw Error('候选身份摘要不一致');
  if (!Array.isArray(manifest.checks)) throw Error('checks 必须是列表');
  const ids = new Set(), counts = { passed: 0, reused: 0, failed: 0, blocked: 0, 'not-run': 0 };
  for (const check of manifest.checks) {
    if (!check.id || ids.has(check.id)) throw Error('检查 ID 为空或重复');
    ids.add(check.id);
    if (!Object.hasOwn(counts, check.status)) throw Error('检查状态无效：' + check.id);
    if (!['unit', 'isolated', 'live', 'review'].includes(check.environment) || typeof check.scope !== 'string' || !check.scope.trim() || !Array.isArray(check.limits)) throw Error('检查环境、范围或限制缺失：' + check.id);
    if (check.evidence) for (const entry of check.evidence) fileMap(base, { [entry.path]: entry.sha256 }, '证据');
    if (['passed', 'reused'].includes(check.status)) {
      if (!check.evidence?.length) throw Error('通过项缺少证据：' + check.id);
      fileMap(base, check.testedFiles, '检查源码');
      if (!Object.keys(check.testedFiles).some(file => file.startsWith('src/'))) throw Error('通过项必须绑定生产源码：' + check.id);
      if (check.status === 'reused' && (typeof check.reuseReason !== 'string' || !check.reuseReason.trim())) throw Error('复用项缺少理由：' + check.id);
      if (check.result) {
        const evidence = check.evidence.find(entry => entry.path === check.result.path);
        if (!evidence) throw Error('结构化结果必须同时列入证据');
        const result = json(resolveFile(base, evidence.path));
        if (result[check.result.field || 'passed'] !== true) throw Error('结构化结果未通过：' + check.id);
      }
    } else if (typeof check.reason !== 'string' || !check.reason.trim()) throw Error('未通过项缺少原因：' + check.id);
    counts[check.status]++;
  }
  return { valid: true, candidate: manifest.id, version: actual.version, identityHash: manifest.identityHash, artifact: null, counts, allListedChecksAccepted: manifest.checks.length > 0 && counts.failed + counts.blocked + counts['not-run'] === 0 };
}

function summary(manifest, result) {
  const cell = value => String(value).replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ');
  const lines = ['# 候选验收清单', '', `候选：${manifest.id}；版本：${manifest.identity.version}；**未打包**。`, '', `身份校验：${result.valid ? '通过' : '失败'}。清单校验通过仅表示记录有效，不代表未验流程通过。`, '', '| 检查 | 环境 | 状态 | 范围 | 限制／未通过原因 |', '| --- | --- | --- | --- | --- |'];
  for (const check of manifest.checks) lines.push('| ' + [check.id, check.environment, check.status, check.scope, [...check.limits, check.reason || '', check.reuseReason || ''].filter(Boolean).join('；')].map(cell).join(' | ') + ' |');
  lines.push('', '状态计数：' + Object.entries(result.counts).map(([key, value]) => `${key}=${value}`).join('，') + '。', '', '源码候选没有安装包身份；将来构建时仍须绑定新的打包输入与 tests/package.cjs 成品验收，不能复用旧包文件。', '');
  return lines.join('\n');
}

function main(argv) {
  const [command, file, id] = argv;
  if (!['init', 'check', 'summary'].includes(command) || !file) throw Error('用法：node scripts/candidate-acceptance.cjs init <清单路径> <候选ID> | check <清单路径> | summary <清单路径>');
  if (command === 'init') {
    if (!id) throw Error('init 需要候选 ID');
    const identity = snapshot();
    fs.writeFileSync(file, JSON.stringify({ schema: 1, id, createdAt: new Date().toISOString(), identity, identityHash: fingerprint(identity), artifact: null, checks: [] }, null, 2) + '\n', { flag: 'wx' });
    return console.log('已创建未打包源码候选：' + file);
  }
  const manifest = json(file), result = validate(manifest);
  console.log(command === 'summary' ? summary(manifest, result) : JSON.stringify(result, null, 2));
}
if (require.main === module) { try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; } }
module.exports = { snapshot, fingerprint, validate, summary, resolveFile };
