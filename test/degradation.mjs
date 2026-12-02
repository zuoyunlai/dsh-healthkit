// 降级测试（PLAN §16.3）：删除单个采集源（模拟宿主升级/文件缺失），
// 规则必须报 UNKNOWN 而不是崩溃、也不能把「读不到」当成「没问题」。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runRules } from '../src/rules.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const base = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'facts-2026-11-16.json'), 'utf8'));
const allowlist = JSON.parse(fs.readFileSync(path.join(root, 'config', 'allowlist.json'), 'utf8'));

function clone(o) { return JSON.parse(JSON.stringify(o)); }

// 每条降级场景：删掉某个采集源的证据，看规则怎么反应。
const cases = [
  {
    // 2026-12-02 反哺 #15：扫过四个候选目录、结果没有文件 → 这是**实测为空**（MEASURED），
    // 不是降级。原用例把它当「证据缺失」，于是 R11 永远 UNKNOWN → check 永远 WARN → CI 永远 exit 1。
    name: '成本记账文件缺失（扫过但没有 = 实测空，不算降级）',
    mutate: (f) => { f.costTracker = null; f.costTrackerScanned = true; },
    expectRule: null,
    expectUnknown: false,
  },
  {
    // 真降级：连候选目录都没扫成 —— 这时才该 UNKNOWN。
    name: '成本记账目录未扫描成功（真降级）',
    mutate: (f) => { f.costTracker = null; f.costTrackerScanned = false; },
    expectRule: 'R11',
    expectUnknown: true,
  },
  {
    name: 'YAML 解析不可用（patch 段读不到）',
    mutate: (f) => { f.yamlAvailable = false; f.patchEntries = {}; },
    expectRule: null,
    expectUnknown: true,
  },
  {
    name: '装载日志缺失',
    mutate: (f) => { f.logs = {}; },
    expectRule: null,
    expectUnknown: true,
  },
  {
    name: '远程机器注册表缺失',
    mutate: (f) => { f.machines = null; },
    expectRule: 'R9',
    expectUnknown: true,
  },
  // 审计反哺 V05：字段级缺失（不是整块采集源消失）——原来 3 个直接 TypeError。
  {
    name: 'profiles[0].depsNotBundled 缺失（字段级）',
    mutate: (f) => { delete f.profiles[0].depsNotBundled; },
    expectRule: null,
    expectUnknown: false,
  },
  {
    name: 'profiles[0].bakFiles 缺失（字段级）',
    mutate: (f) => { delete f.profiles[0].bakFiles; },
    expectRule: null,
    expectUnknown: false,
  },
  {
    name: 'profiles[0].bundles 缺失（字段级）',
    mutate: (f) => { delete f.profiles[0].bundles; },
    expectRule: null,
    expectUnknown: false,
  },
  {
    name: 'disk 整块缺失',
    mutate: (f) => { delete f.disk; },
    expectRule: null,
    expectUnknown: false,
  },
  {
    name: 'logs 整块缺失',
    mutate: (f) => { delete f.logs; },
    expectRule: null,
    expectUnknown: false,
  },
];

let checked = 0;
for (const c of cases) {
  const facts = clone(base);
  c.mutate(facts);

  // 不许崩
  let findings;
  try {
    findings = runRules(facts, allowlist);
  } catch (e) {
    assert.fail(c.name + '：规则抛异常了——降级应当出 UNKNOWN，而不是崩。' + e.message);
  }
  assert.ok(Array.isArray(findings), c.name + '：未返回数组');

  // 取不到证据时，必须有 UNKNOWN 或对应规则缺席（不能变成「一切正常」的假绿）
  const unknowns = findings.filter((f) => f.confidence === 'UNKNOWN');
  const hasUnknown = unknowns.length > 0;

  if (c.expectUnknown) {
    assert.ok(hasUnknown, c.name + '：取不到证据却没有报 UNKNOWN——这是假绿');
  }
  if (c.expectRule) {
    const hit = findings.filter((f) => f.ruleId === c.expectRule);
    const anyUnknown = hit.some((f) => f.confidence === 'UNKNOWN');
    assert.ok(hit.length === 0 || anyUnknown,
      c.name + '：' + c.expectRule + ' 在证据缺失时仍以确定口径报出（应当 UNKNOWN 或不报）');
  }
  checked++;
}

// 2026-12-02 反哺 #15：扫过但没有 → R11 必须是 MEASURED，且文案只说「未发现」，
// 不许断言「用户没有记账能力」（那是猜）。
{
  const f = clone(base);
  f.costTracker = null;
  f.costTrackerScanned = true;
  const r11 = runRules(f, allowlist).find((x) => x.ruleId === 'R11');
  assert.ok(r11, '扫过但没有时 R11 应当照报（观测用）');
  assert.equal(r11.confidence, 'MEASURED', '扫过但没有是实测，不该是 UNKNOWN');
  assert.ok(/未发现/.test(r11.title), '标题只能陈述「未发现」：' + r11.title);
  assert.ok(!/没有记账能力|用户没有/.test(r11.title), '不许替用户下结论：' + r11.title);
}

// 反向：证据齐全时不得全是 UNKNOWN（否则说明规则永远在猜）
{
  const findings = runRules(clone(base), allowlist);
  const unknownRatio = findings.filter((f) => f.confidence === 'UNKNOWN').length / Math.max(1, findings.length);
  assert.ok(unknownRatio < 0.6, '证据齐全时 UNKNOWN 占比 ' + Math.round(unknownRatio * 100) + '% 过高');
}

console.log('degradation: 通过（' + checked + ' 个降级场景 · 无崩溃 · 无假绿）');
