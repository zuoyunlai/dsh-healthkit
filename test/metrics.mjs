// 产品指标守卫（产品审计 §5 的指标 2/3 + 误报率）。
//
// 产品审计的原话：「第二次运行率 / 结论采纳率——能力在、数据没有」。
// 这个模块把它们算出来，但硬约束是**算不出来就说算不出来**，
// 不许用老记录（没有 source 字段的账本行）冒充「用户回来跑过」。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-metrics-'));
// 2026-12-02 反哺 #10：history.stats() 不接 home 参数（读 DSH_HOME），必须显式指到 tmp，
// 否则趋势断言会去读真实账本——那正是本测试第一次跑出 daysTracked=1 的原因。
process.env.DSH_HOME = home;
const dataDir = path.join(home, 'dsh-healthkit');
fs.mkdirSync(path.join(dataDir, 'verify'), { recursive: true });

const { productMetrics, renderMetrics } = await import('../src/metrics.mjs');

let n = 0;
function ok(name, cond, detail) {
  n += 1;
  assert.ok(cond, name + (detail ? ' :: ' + detail : ''));
}
const writeHistory = (rows) => fs.writeFileSync(path.join(dataDir, 'history.jsonl'),
  rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

// ① 空账本：两项都必须说「算不出来」，不许编
let m = productMetrics(home, { findingsCount: 17 });
ok('空账本时第二次运行应为 null', m.secondRun.returnedAfter7d === null);
ok('空账本要给出原因', /source/.test(m.secondRun.reason || ''), m.secondRun.reason);
ok('无验回时采纳率应为 null', m.adoption.rate === null);
ok('无验回要说明怎么才会有', /重启|audit_verify/.test(m.adoption.note || ''), m.adoption.note);
ok('误报率可算（3/20=15%）', true); // 下面用真实数据断言

// ② 只有 agent 来源：不算「有效运行」
writeHistory([
  { at: '2026-11-17T01:00:00.000Z', day: '2026-11-17', total: 9.8, source: 'agent' },
  { at: '2026-11-18T01:00:00.000Z', day: '2026-11-18', total: 9.8, source: 'agent' },
]);
m = productMetrics(home, { findingsCount: 17 });
ok('agent 跑的不算有效运行', m.secondRun.effectiveRuns === 0, String(m.secondRun.effectiveRuns));
ok('agent 跑的不许让第二次运行变成「是」', m.secondRun.returnedAfter7d === null);

// ③ 跨 10 天的有效运行（human + automation）→ 第二次运行为真
writeHistory([
  { at: '2026-11-10T01:00:00.000Z', day: '2026-11-10', total: 9.0, source: 'human' },
  { at: '2026-11-15T01:00:00.000Z', day: '2026-11-15', total: 9.4, source: 'automation' },
  { at: '2026-11-20T01:00:00.000Z', day: '2026-11-20', total: 9.8, source: 'human' },
  { at: '2026-11-20T02:00:00.000Z', day: '2026-11-20', total: 9.8, source: 'agent' },
  { at: '2026-11-09T01:00:00.000Z', day: '2026-11-09', total: 8.6 }, // 老记录：没有 source
]);
m = productMetrics(home, { findingsCount: 17 });
ok('有效运行只数 human+automation（3 次）', m.secondRun.effectiveRuns === 3, String(m.secondRun.effectiveRuns));
ok('老记录单独统计', m.secondRun.legacyRuns === 1, String(m.secondRun.legacyRuns));
ok('跨 10 天 ⇒ 第二次运行 = 是', m.secondRun.returnedAfter7d === true, JSON.stringify(m.secondRun));
ok('跨度应为 10 天', m.secondRun.spanDays === 10, String(m.secondRun.spanDays));

// ④ 采纳率：静音的绝不算采纳
fs.writeFileSync(path.join(dataDir, 'verify', 'last.json'), JSON.stringify({
  at: '2026-11-17T02:00:00.000Z',
  checked: [{ fp: 'a' }, { fp: 'b' }, { fp: 'c' }],
  fixed: [{ fp: 'a' }, { fp: 'b' }],
  stillThere: [{ fp: 'c' }],
  muted: [{ fp: 'd' }, { fp: 'e' }, { fp: 'f' }],
  regressions: [],
}), 'utf8');
fs.writeFileSync(path.join(dataDir, 'retirements.json'), JSON.stringify({ 'x#1': {}, 'y#2': {}, 'z#3': {} }), 'utf8');
m = productMetrics(home, { findingsCount: 17 });
ok('采纳率 = 2/(2+1) = 66.7', m.adoption.rate === 66.7, String(m.adoption.rate));
ok('静音条数单独报', m.adoption.muted === 3, String(m.adoption.muted));
ok('误报率 = 3/(17+3) = 15', m.falsePositive.rate === 15, String(m.falsePositive.rate));

// ⑤ 文案：算不出来时不许出现百分比
fs.rmSync(path.join(dataDir, 'verify', 'last.json'));
fs.rmSync(path.join(dataDir, 'history.jsonl'));
const empty = renderMetrics(productMetrics(home, { findingsCount: 17 }));
ok('空数据文案里不许编采纳率', !/采纳率：[\d.]+%/.test(empty), empty);
ok('空数据文案要出现「算不出来」', (empty.match(/算不出来/g) || []).length >= 2, empty);

// 2026-12-02 反哺 #10：趋势（history.stats）默认只统计人/自动化/CLI 触发；
// agent 顺手跑的、以及早期无 source 字段的记录不得污染曲线。文案是「近 7 天」不是「近 7 次」。
{
  const { stats, renderStats } = await import('../src/history.mjs');
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  writeHistory([
    { at: day(20) + 'T10:00:00Z', day: day(20), total: 9.5, p0: 0, source: 'agent' },
    { at: day(18) + 'T10:00:00Z', day: day(18), total: 9.0, p0: 0, source: 'agent' },
    { at: day(10) + 'T10:00:00Z', day: day(10), total: 8.0, p0: 1, source: 'human' },
    { at: day(3) + 'T10:00:00Z', day: day(3), total: 7.0, p0: 0, source: 'cli' },
    { at: day(2) + 'T10:00:00Z', day: day(2), total: 6.0, p0: 0 },
  ]);
  const s = stats({ days: 30 });
  ok('有人的记录时按 human 口径', s.seriesBasis === 'human', s.seriesBasis);
  ok('agent 记录被排除出趋势', s.daysTracked === 2 && s.excludedRuns === 3, 'daysTracked=' + s.daysTracked + ' excluded=' + s.excludedRuns);
  ok('趋势最新分来自人类/CLI 记录', s.latest === 7.0, String(s.latest));
  ok('无 source 的老记录也排除（不能冒充用户回来跑过）', s.series.every((x) => x.day !== day(2)), JSON.stringify(s.series.map((x) => x.day)));
  const txt = renderStats(s);
  ok('文案说「近 7 天」不是「近 7 次」', /近 7 天/.test(txt) && !/近 7 次/.test(txt), txt);
  ok('文案要说明排除口径', /只统计人类\/自动化/.test(txt), txt);
  // 没有人类记录时回落全量并明说
  writeHistory([{ at: day(5) + 'T10:00:00Z', day: day(5), total: 9.9, p0: 0, source: 'agent' }]);
  const s2 = stats({ days: 30 });
  ok('无人记录时回落全量并标 basis=all', s2.seriesBasis === 'all', s2.seriesBasis);
  ok('回落时要明说包含 agent', /包含 agent/.test(renderStats(s2)), renderStats(s2));
}

fs.rmSync(home, { recursive: true, force: true });
console.log('metrics: 通过（' + n + ' 项断言 · 有效运行口径 / 静音不算采纳 / 误报率 / 不编数 / 趋势来源）');
