import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runRules } from '../src/rules.mjs';

var here = path.dirname(fileURLToPath(import.meta.url));
var facts = JSON.parse(fs.readFileSync(path.join(here, '..', 'fixtures', 'facts-2026-11-16.json'), 'utf8'));
var allowlist = JSON.parse(fs.readFileSync(path.join(here, '..', 'config', 'allowlist.json'), 'utf8'));
var findings = runRules(facts, allowlist);
var ids = findings.map(function (f) { return f.ruleId; });

var mustFire = ['R7a', 'R8', 'R9', 'R11', 'R13', 'R18', 'R19', 'R19b', 'R21a', 'R23', 'R14b', 'R3d'];
var mustNotFire = ['R22', 'R2c', 'R5'];
var fails = [];
mustFire.forEach(function (r) {
  var hit = ids.indexOf(r) !== -1;
  console.log((hit ? 'PASS ' : 'FAIL ') + 'must-fire ' + r);
  if (!hit) fails.push(r);
});
mustNotFire.forEach(function (r) {
  var hit = ids.indexOf(r) !== -1;
  console.log((hit ? 'FAIL ' : 'PASS ') + 'must-not-fire ' + r);
  if (hit) fails.push(r);
});
var reclaimMisjudge = findings.filter(function (f) {
  return f.ruleId === 'R17' && f.measured && f.measured.engineAsset === true && f.measured.verdict !== 'ENGINE_ASSET_NO_RECLAIM';
});
console.log((reclaimMisjudge.length ? 'FAIL ' : 'PASS ') + 'engine-asset-not-reclaimable');
if (reclaimMisjudge.length) fails.push('R17-engine-asset');

// 审计反哺 V03：指纹必须逐条唯一——退役只该静音它自己。
// R13 跨 profile、R17 跨目录的 measured 必须带标识（profile/dir），否则 fp 退化成裸规则号。
var fps = findings.map(function (f) { return f.fp; });
var seen = {};
fps.forEach(function (fp) { seen[fp] = (seen[fp] || 0) + 1; });
var dups = Object.keys(seen).filter(function (k) { return seen[k] > 1; });
console.log((dups.length ? 'FAIL ' : 'PASS ') + 'fingerprints-unique (' + fps.length + ' 条 / ' + Object.keys(seen).length + ' 个指纹)' + (dups.length ? '  重复: ' + dups.join(', ') : ''));
if (dups.length) fails.push('fp-unique');

// 2026-12-02 反哺 #6：R3c/R3d 的 fp 必须带 profile——两个 profile 各一条「历史多版本列表」
// 不能撞成同一个裸「R3c」（此前 audit_explain 只能解释其一、audit_retire 会一刀记两）。
{
  var multi = JSON.parse(JSON.stringify(facts));
  var base = multi.profiles[0];
  var second = JSON.parse(JSON.stringify(base));
  second.name = 'web';
  second.dir = String(base.dir || '/tmp/profiles').replace(/[^/\\]+$/, 'web');
  multi.profiles.push(second);
  multi.exclusions = multi.exclusions || {};
  multi.exclusions[base.name] = ['dshmarket@1.0.0 || 1.0.1'];
  multi.exclusions[second.name] = ['dshmarket@1.0.0 || 1.0.1'];
  base.installedExclusions = Object.assign({}, base.installedExclusions, { dshmarket: '2.0.0' });
  second.installedExclusions = Object.assign({}, second.installedExclusions, { dshmarket: '2.0.0' });
  var r3c = runRules(multi, allowlist).filter(function (f) { return f.ruleId === 'R3c'; });
  var uniqueFp = r3c.length === 2 && r3c[0].fp !== r3c[1].fp && /#/.test(r3c[0].fp) && /#/.test(r3c[1].fp);
  console.log((uniqueFp ? 'PASS ' : 'FAIL ') + 'R3c-fp-per-profile (' + r3c.map(function (f) { return f.fp; }).join(', ') + ')');
  if (!uniqueFp) fails.push('R3c-fp');
}

// 2026-12-02 反哺 #20：把 patch entry 的 id 全部改掉（模拟用户换插件/自写实现），
// R13 / R7a / R6 必须仍按 **config 形状** 命中——旧实现只认 llm-pi-ai / compaction-basic /
// agent-default-model / permission 四个 id，换掉后规则静默不跑，面板上什么都不显示。
{
  var renamed = JSON.parse(JSON.stringify(facts));
  var renameMap = {
    'llm-pi-ai': 'my-own-llm', 'compaction-basic': 'my-compaction',
    'agent-default-model': 'my-default-model', 'permission': 'my-permission',
  };
  Object.keys(renamed.patchEntries).forEach(function (pn) {
    renamed.patchEntries[pn].forEach(function (e) { if (renameMap[e.id]) e.id = renameMap[e.id]; });
  });
  var ids2 = runRules(renamed, allowlist).map(function (f) { return f.ruleId; });
  var ok13 = ids2.indexOf('R13') !== -1;
  var ok7a = ids2.indexOf('R7a') !== -1;
  var ok6 = ids2.indexOf('R6') !== -1;
  console.log((ok13 ? 'PASS ' : 'FAIL ') + 'R13-shape-after-rename');
  console.log((ok7a ? 'PASS ' : 'FAIL ') + 'R7a-shape-after-rename');
  console.log((ok6 ? 'PASS ' : 'FAIL ') + 'R6-shape-after-rename');
  if (!ok13) fails.push('R13-shape');
  if (!ok7a) fails.push('R7a-shape');
  if (!ok6) fails.push('R6-shape');
}

console.log('---');
console.log('findings=' + findings.length + ' failed=' + fails.length + ' (' + fails.join(',') + ')');
if (fails.length) process.exit(1);
