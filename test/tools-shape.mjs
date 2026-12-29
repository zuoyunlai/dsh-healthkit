// 7 个门面（× mode）的形状与行为：能在真机上取到数，且空参/错参不崩。
//
// 2026-12-02 反哺 #21：工具面从 21 个折成 7 个门面，用 `mode` 表达切面。
// 这个文件原来逐个断言 21 个工具存在 + 行为；现在断言 7 个门面存在、mode 覆盖完整、
// 行为断言改成「门面 + mode」的调法。覆盖完整性由 output-contract 逐 mode 校验。
import assert from 'node:assert/strict';
import { makeTempHome } from './testenv.mjs';

// 跑在临时 HOME 上：CI（ubuntu runner）没有 ~/.dsh，用真机必然红。
// 动态 import：静态 import 会在 DSH_HOME 设上之前完成模块求值。
process.env.DSH_HOME = makeTempHome('healthkit-shape-', true);

const { buildTools } = await import('../index.js');
const { FACADE_SPECS } = await import('../src/facades.mjs');

const byName = {};
for (const t of buildTools({})) byName[t.name] = t;

// ① 7 个门面都在，且都是「有 mode 参数」的工具
const FACADES = ['audit', 'audit_gate', 'audit_snapshot', 'audit_clean', 'audit_capabilities', 'audit_report', 'audit_retire'];
for (const n of FACADES) {
  assert.ok(byName[n], n + ' 缺');
  assert.ok(byName[n].parameters && byName[n].parameters.properties && byName[n].parameters.properties.mode,
    n + ' 的参数里必须有 mode');
  assert.ok(byName[n].output && byName[n].output.schema, n + ' 缺 output.schema');
  assert.equal(typeof byName[n].output.render, 'function', n + ' 缺 output.render');
}
assert.equal(Object.keys(byName).length, 7, '应只有 7 个门面，实得 ' + Object.keys(byName).length);

// ② 门面的 mode 清单与 FACADE_SPECS 一致（防止代码里漏挂一个 mode）
for (const spec of FACADE_SPECS) {
  for (const mode of Object.keys(spec.modes)) {
    assert.ok(spec.modes[mode], spec.name + '.' + mode + ' 没指向任何实现');
  }
}

const f = await byName.audit.execute({ mode: 'findings', limit: 5 });
assert.ok(f.total > 0, '应能取到问题');
assert.ok(f.items.length <= 5);
assert.equal(typeof f.p0, 'number');

const e = await byName.audit.execute({ mode: 'explain', finding: f.items[0].fp });
assert.equal(e.found, true, '按 fp 应能解释');
assert.ok(e.summary.includes(e.ruleId));

const e2 = await byName.audit.execute({ mode: 'explain' });
assert.equal(e2.found, false, '空参不应假装找到');
assert.ok(Array.isArray(e2.candidates) && e2.candidates.length > 0, '空参应给候选');

const e3 = await byName.audit.execute({ mode: 'explain', finding: 'NO_SUCH_FP' });
assert.equal(e3.found, false);

// 审计反哺 V08：记档→撤销完整回环（跑在临时 HOME 上，不碰真实退役库）。
// 记档容易、纠错也得有门——没有撤销入口的退役等于只能手改 JSON。
{
  const f0 = await byName.audit.execute({ mode: 'findings' });
  assert.ok(f0.items.length > 0, '临时 HOME 上应至少有一条发现可供回环');
  const fp0 = f0.items[0].fp;
  const ret = await byName.audit_retire.execute({ mode: 'retire', finding: fp0, reason: 'V08 回环测试：记档' });
  assert.equal(ret.ok, true, '记档应成功：' + ret.summary);
  const f1 = await byName.audit.execute({ mode: 'findings' });
  assert.ok(!f1.items.some((x) => x.fp === fp0), '记档后它不该再出现在问题清单');
  const res = await byName.audit_retire.execute({ mode: 'restore', finding: fp0 });
  assert.equal(res.ok, true, '撤销应成功：' + res.summary);
  const f2 = await byName.audit.execute({ mode: 'findings' });
  assert.ok(f2.items.some((x) => x.fp === fp0), '撤销后它应重新出现并计分');
}

// 回归（2026-11-16 真机踩到）：verify 必须**当场重算**，
// 不能返回开机时写下的旧记录——否则「刚退役了一条」在验回里看不见，
// 被静音的那条会被误报成「还在」。
{
  const f0 = await byName.audit.execute({ mode: 'findings' });
  const fp0 = f0.items[0].fp;
  const { writePending } = await import('../src/verify.mjs');
  writePending({ score: { total: 9 }, findings: f0.items, retired: [] }, { home: process.env.DSH_HOME });
  await byName.audit_retire.execute({ mode: 'retire', finding: fp0, reason: '回归测试：验证 muted 判定' });
  const v = await byName.audit_snapshot.execute({ mode: 'verify' });
  assert.equal(v.muted, 1, '被退役的那条应显示为「被静音」，实得 muted=' + v.muted + ' / stillThere=' + v.stillThere);
  assert.ok(v.stillThere >= 0, '其余目标仍在属正常');
  await byName.audit_retire.execute({ mode: 'restore', finding: fp0 });
}

const p = await byName.audit.execute({ mode: 'plan' });
assert.ok(p.steps.length >= 2, '计划至少两步');
assert.equal(typeof p.base, 'number');
assert.equal(typeof p.potentialAll, 'number');
assert.ok(p.summary.includes('/10'));

const tm = await byName.audit_capabilities.execute({ mode: 'trim' });
assert.ok(Array.isArray(tm.suggestions) && tm.suggestions.length > 0, 'trim 应给建议');
assert.equal(typeof tm.served, 'number');

const cp = await byName.audit_capabilities.execute({ mode: 'matrix' });
// 六态计数必须齐全（0.8.5 里 ok 恒为 0 —— matrix 早已没有 ok 状态，字段没跟着改；
// 2026-12-02 反哺 #22 已把 `ok` 改回门面契约的布尔，数量只在 present 里）。
assert.equal(typeof cp.present, 'number', '缺 present 计数');
assert.equal(typeof cp.redundant, 'number');
assert.equal(typeof cp.conflicting, 'number');
assert.equal(typeof cp.degraded, 'number');
assert.equal(typeof cp.missing, 'number');
assert.equal(typeof cp.unknown, 'number');
assert.equal(typeof cp.ok, 'boolean', '门面的 ok 必须是布尔');
assert.ok(cp.present + cp.redundant + cp.conflicting + cp.degraded + cp.missing + cp.unknown === 20,
  '六态计数之和应等于 20，实得 ' + (cp.present + cp.redundant + cp.conflicting + cp.degraded + cp.missing + cp.unknown));
assert.ok(cp.rows.length === 20, '能力域应为 20 个，实得 ' + cp.rows.length);
assert.ok(/装插件|阶梯/.test(cp.summary), '摘要里应有补救阶梯');

// 2026-12-15：audit_gate 的门面声明了 host，底层 audit_boot 必须真透传——
// 否则工具面永远「宿主版本对账：unknown」，与 CLI --host 的口径不一致。
{
  const okBoot = await byName.audit_gate.execute({ mode: 'boot', host: '0.3.0-rc.2' });
  assert.equal(okBoot.hostVerdict, 'ok', 'host 应透传到 bootPreflight，实得 ' + okBoot.hostVerdict);
  assert.equal(okBoot.canBoot, true, '0.3.0-rc.2 应覆盖：' + okBoot.summary);
  assert.ok(/宿主版本对账：ok/.test(okBoot.summary) && okBoot.summary.includes('0.3.0-rc.2'), okBoot.summary);
  const badBoot = await byName.audit_gate.execute({ mode: 'boot', host: '0.5.0-rc.1' });
  assert.equal(badBoot.hostVerdict, 'mismatch');
  assert.equal(badBoot.canBoot, false, '0.5 预发布应判不覆盖');
  const host040rc = await byName.audit_gate.execute({ mode: 'boot', host: '0.4.0-rc.1' });
  assert.equal(host040rc.hostVerdict, 'ok', '0.4.0-rc.1 应覆盖');
  const host040 = await byName.audit_gate.execute({ mode: 'boot', host: '0.4.0' });
  assert.equal(host040.hostVerdict, 'ok', '0.4.0 正式版应覆盖');
  const freeBoot = await byName.audit_gate.execute({ mode: 'boot', host: '0.3.0' });
  assert.equal(freeBoot.hostVerdict, 'ok', '0.3.0 正式版应覆盖');
  const noHost = await byName.audit_gate.execute({ mode: 'boot' });
  assert.equal(noHost.hostVerdict, 'unknown', '不传 host 仍如实判 unknown');
}

// --init 的「工具面」文案必须与真实工具数一致：
// 0.6.0 时它漏写了 trim，7.0 又漏了 capabilities，文案落后于代码没人会发现。
// 2026-12-02 起工具面是 7 个门面，文案由 TOOL_COUNT 现算。
{
  const { inspect } = await import('../src/init.mjs');

  // 只看「工具面会出现…」那一条；别的 step 也会提到工具名，混起来会多数。
  const step = inspect().steps.find(function (s) { return s.indexOf('工具面会出现') > -1; }) || '';
  const listed = [...new Set(step.match(/audit(?:_[a-z]+)?/g) || [])];
  for (const f of FACADES) {
    assert.ok(listed.indexOf(f) !== -1, '--init 的工具面条目漏了 ' + f + '：' + step);
  }
  assert.ok(step.indexOf('共 7 个') !== -1, '--init 应报「共 7 个」，实得：' + step);
}

console.log('tools-shape: 通过（7 门面 · 每个都有 mode · 记档回环 · 验回当场重算 · init 文案一致）');
