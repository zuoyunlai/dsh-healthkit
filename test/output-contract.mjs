// 7 个门面 × 27 个 mode 的 output 契约：每个 mode 的返回值必须过**它原工具**声明的 output.schema。
//
// 2026-12-02 反哺 #1：audit_run 在真宿主里每次调用都报 `value.topActions must be an array`
// —— toolface 把 topActions 写成了 `.length`（number），而 RUN_SCHEMA 要 array of string。
// 47 组测试全绿，因为 tools-shape 只断言「声明了 schema」，从不校验返回值。
//
// 2026-12-02 反哺 #21：工具面折成 7 个门面（mode 分派）。门面 schema 是各 mode 的并集，
// 契约强度靠这里**按 mode 逐项用原 schema 校验**保住——不因为合并而放松。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'healthkit-contract-'));
process.env.DSH_HOME = home;
process.env.DSH_HEALTHKIT_SOURCE = 'test';
fs.mkdirSync(path.join(home, 'profiles'), { recursive: true });

const { buildTools, buildRawTools } = await import('../src/toolface.mjs');
const { FACADE_SPECS, facadeMap } = await import('../src/facades.mjs');
const tools = buildTools({ resolveWorkspace: () => null, config: {} });
const rawTools = buildRawTools({ resolveWorkspace: () => null, config: {} });
const rawByName = Object.fromEntries(rawTools.map((t) => [t.name, t]));
const byName = Object.fromEntries(tools.map((t) => [t.name, t]));

let n = 0;
function ok(name, cond, detail) {
  n += 1;
  assert.ok(cond, name + (detail ? ' :: ' + detail : ''));
}

// ---- mini validator：只认宿主接受的 JSON-schema 子集（index.js 踩坑 ③：type 单字符串、additionalProperties 布尔）----
function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}
function typeOk(want, v) {
  const t = typeOf(v);
  if (want === 'number') return t === 'number' || t === 'integer';
  if (want === 'integer') return t === 'integer';
  return t === want;
}
function validate(schema, value, at, errors) {
  if (!schema || typeof schema !== 'object') return;
  if (schema.type && !typeOk(schema.type, value)) {
    errors.push(at + ': 期望 ' + schema.type + '，实得 ' + typeOf(value) + (typeof value === 'number' || typeof value === 'boolean' ? '（' + value + '）' : ''));
    return;
  }
  if (schema.type === 'object' && value && typeof value === 'object') {
    const props = schema.properties || {};
    for (const r of schema.required || []) {
      if (value[r] === undefined) errors.push(at + '.' + r + ': required 但返回值里没有');
    }
    for (const k of Object.keys(props)) {
      if (value[k] !== undefined) validate(props[k], value[k], at + '.' + k, errors);
    }
    if (schema.additionalProperties === false) {
      for (const k of Object.keys(value)) {
        if (!Object.prototype.hasOwnProperty.call(props, k)) errors.push(at + '.' + k + ': additionalProperties=false 但返回了未声明的键');
      }
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    value.forEach((v, i) => validate(schema.items, v, at + '[' + i + ']', errors));
  }
}

const SCHEMA_TYPES = new Set(['object', 'array', 'string', 'number', 'boolean', 'integer']);
function schemaShapeOk(s, at, errs) {
  if (!s || typeof s !== 'object') { errs.push(at + ': schema 不是对象'); return; }
  if (s.type !== undefined && !SCHEMA_TYPES.has(s.type)) errs.push(at + '.type=' + s.type + ' 不在闭集内');
  if (s.additionalProperties !== undefined && typeof s.additionalProperties !== 'boolean') errs.push(at + '.additionalProperties 不是布尔');
  for (const k of Object.keys(s.properties || {})) schemaShapeOk(s.properties[k], at + '.properties.' + k, errs);
  if (s.items) schemaShapeOk(s.items, at + '.items', errs);
}

// ① 门面结构：7 个，覆盖全部 21 个原始工具，每个 mode 都能找到实现
ok('应构建出 7 个门面', tools.length === 7, String(tools.length));
ok('原始工具仍是 21 个', rawTools.length === 21, String(rawTools.length));
const fmap = facadeMap();
const covered = new Set();
for (const spec of FACADE_SPECS) {
  ok('门面 ' + spec.name + ' 存在', !!byName[spec.name]);
  ok('门面 ' + spec.name + ' 的默认 mode 在 modes 里', !!spec.modes[spec.defaultMode], spec.defaultMode);
  for (const m of Object.keys(spec.modes)) {
    const rawName = spec.modes[m];
    ok(spec.name + '.' + m + ' → 原始工具 ' + rawName + ' 存在', !!rawByName[rawName], rawName);
    covered.add(rawName);
  }
}
ok('21 个原始工具全部被门面覆盖', covered.size === rawTools.length, Array.from(new Set(rawTools.map((t) => t.name).filter((x) => !covered.has(x)))).join(','));
ok('facadeMap 与 FACADE_SPECS 一致', Object.keys(fmap).length === FACADE_SPECS.length);

// ② 门面 schema 形状合法，且都声明 ok/mode/summary
for (const t of tools) {
  const errs = [];
  schemaShapeOk(t.output && t.output.schema, t.name + '.output.schema', errs);
  ok(t.name + ' 门面 schema 形状合法', errs.length === 0, errs.join('；'));
  ok(t.name + ' 门面 output.render 是函数', typeof (t.output && t.output.render) === 'function');
  const req = (t.output.schema && t.output.schema.required) || [];
  ok(t.name + ' schema 必含 ok/mode/summary', ['ok', 'mode', 'summary'].every((k) => req.indexOf(k) !== -1), req.join(','));
}

// ③ 每个 mode：真跑 execute，用**原工具**的 schema 校验返回值；render 不抛
// audit_report 拒绝写 DSH_HOME 内（tmp home 也算），所以落点放到 tmp 根。
const REPORT_OUT = path.join(os.tmpdir(), 'healthkit-contract-report.md');
function argsFor(name, mode) {
  if (name === 'audit') {
    if (mode === 'explain') return { mode, finding: 'R1' };
    if (mode === 'triage') return { mode, symptom: 'plugin-gone' };
    if (mode === 'feedback') return { mode, finding: 'R1', known: false };
    if (mode === 'findings') return { mode, limit: 2 };
    if (mode === 'plan') return { mode, limit: 2 };
    if (mode === 'digest') return { mode, limit: 2 };
    return { mode, record: false, limit: 2, days: 7 };
  }
  if (name === 'audit_gate') return mode === 'boot' ? { mode } : { mode, baseline: 'none' };
  if (name === 'audit_snapshot') {
    if (mode === 'rollback') return { mode, id: 'no-such-snapshot' };
    if (mode === 'verify') return { mode, limit: 2 };
    if (mode === 'diff') return { mode, record: false };
    return { mode, keep: 1, reason: 'contract-test' };
  }
  if (name === 'audit_clean') {
    if (mode === 'apply') return { mode, ids: ['no-such-group'], dryRun: true };
    if (mode === 'restore') return { mode, batch: 'no-such-batch' };
    if (mode === 'purge') return { mode, dryRun: true };
    return { mode };
  }
  if (name === 'audit_report') return mode === 'md' ? { mode, out: REPORT_OUT } : { mode };
  if (name === 'audit_retire') return mode === 'list' ? { mode } : { mode, finding: 'R1' };
  return { mode };
}

for (const spec of FACADE_SPECS) {
  const t = byName[spec.name];
  for (const mode of Object.keys(spec.modes)) {
    const args = argsFor(spec.name, mode);
    let out;
    try {
      out = await t.execute(args);
    } catch (e) {
      ok(spec.name + '.' + mode + ' execute 不抛', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | '));
      continue;
    }
    ok(spec.name + '.' + mode + ' 回带 mode', out && out.mode === mode, String(out && out.mode));
    ok(spec.name + '.' + mode + ' ok 是布尔', typeof (out && out.ok) === 'boolean', String(out && out.ok));
    ok(spec.name + '.' + mode + ' summary 非空', typeof (out && out.summary) === 'string' && out.summary.length > 0, String(out && out.summary && out.summary.length));
    // 用原工具的 schema 校验（门面多带的 mode 字段不在原 schema 里，但原 schema 不设 additionalProperties:false）
    const raw = rawByName[spec.modes[mode]];
    const errs = [];
    validate(raw.output.schema, out, '$', errs);
    ok(spec.name + '.' + mode + ' 返回值过原工具 output.schema', errs.length === 0, errs.join('；'));
    let rendered = null;
    try { rendered = t.output.render(args, out); } catch (e) { rendered = null; ok(spec.name + '.' + mode + ' render 不抛', false, String(e && e.message || e)); }
    ok(spec.name + '.' + mode + ' render 返回非空', rendered !== null && rendered !== undefined && JSON.stringify(rendered).length > 2);
  }
}

// ④ 未知 mode：明确报错并列出可用 mode，不许静默走默认
{
  const r = await byName.audit.execute({ mode: 'no-such-mode' });
  ok('未知 mode 必须 ok=false', r.ok === false);
  ok('未知 mode 要列出可用 mode', /可用：/.test(r.summary) && /run/.test(r.summary), r.summary);
}

// ⑤ 负向验证：把 audit run 的好返回值改坏，validator 必须报错
{
  const t = byName.audit;
  const raw = rawByName.audit_run;
  const good = await t.execute({ mode: 'run', record: false });
  ok('负向对照的前提：好返回值过 schema', (() => { const e = []; validate(raw.output.schema, good, '$', e); return e.length === 0; })());
  const bad1 = JSON.parse(JSON.stringify(good)); bad1.topActions = 3;
  const e1 = []; validate(raw.output.schema, bad1, '$', e1);
  ok('topActions 改成 number 必须被抓到（0.14.3 真宿主里的那个 bug）', e1.some((x) => /topActions/.test(x) && /期望 array/.test(x)), e1.join('；'));
  const bad2 = JSON.parse(JSON.stringify(good)); delete bad2.summary;
  const e2 = []; validate(raw.output.schema, bad2, '$', e2);
  ok('required 字段缺失必须被抓到', e2.some((x) => /summary.*required/.test(x)), e2.join('；'));
  const bad3 = JSON.parse(JSON.stringify(good)); bad3.gains = ['ok', 42];
  const e3 = []; validate(raw.output.schema, bad3, '$', e3);
  ok('数组元素类型错必须被抓到', e3.some((x) => /gains\[1\]/.test(x)), e3.join('；'));
}

fs.rmSync(home, { recursive: true, force: true });
console.log('output-contract: ' + n + ' assertions ok（7 门面 × 27 mode）');
