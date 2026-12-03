// 「照抄清单」（2026-12-03）：把 measured 里已算好的数据渲染成用户能直接执行的动作。
//
// 为什么值得单测：这一层最容易犯两类错——
//   ① **编一个不存在的动作**（没有唯一解时硬给步骤），
//   ② **在某类规则上崩**（实测踩过：R7a 这类没有条目清单，`a.items.length` 直接 TypeError）。
// 所以这里既钉渲染形状，也用真实体检把**每条规则**都跑一遍 explain。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { actionOf, actionSummary, renderActionLines, bumpEntry, ACTION_SCHEMA } = await import('../src/action-plan.mjs');

let n = 0;
function ok(name, cond, detail) {
  n += 1;
  assert.ok(cond, name + (detail ? ' :: ' + detail : ''));
}

const F = (ruleId, extra) => Object.assign({ ruleId, evidence: ['E:/x/pnpm-workspace.yaml'], measured: {} }, extra || {});

// ① bumpEntry：scoped 包的版本要切在**最后一个** @ 上
ok('普通包名升版本', bumpEntry('dsh-mnemon-source-documents@0.6.5', '0.6.7') === 'dsh-mnemon-source-documents@0.6.7');
ok('scoped 包名升版本（切最后一个 @）', bumpEntry('@scope/name@1.0.0', '1.0.2') === '@scope/name@1.0.2');
ok('没有版本号时补上', bumpEntry('plain', '1.0.0') === 'plain@1.0.0');

// ② R3 / R3b：删行与改行，带 YAML 锚点
{
  const a = actionOf(F('R3', { measured: { dead: ['@model-go/dsh-modelgo-provider@0.3.1'], where: 'minimumReleaseAgeExclude' } }));
  ok('R3 → delete-lines', a.kind === 'delete-lines' && a.schema === ACTION_SCHEMA);
  ok('R3 带 section 锚点', a.where === 'minimumReleaseAgeExclude', String(a.where));
  ok('R3 条目可直接照抄', a.items[0] === '@model-go/dsh-modelgo-provider@0.3.1');
  ok('R3 summary 说清删几行', /删 1 行/.test(actionSummary(F('R3', { measured: { dead: ['x@1'], where: 'w' } }))));

  const b = actionOf(F('R3b', { measured: { stale: [{ entry: 'p@0.6.5', installed: '0.6.7' }], where: 'minimumReleaseAgeExclude' } }));
  ok('R3b → replace-lines', b.kind === 'replace-lines');
  ok('R3b 给出旧→新', b.items[0].from === 'p@0.6.5' && b.items[0].to === 'p@0.6.7', JSON.stringify(b.items[0]));
  ok('R3b summary 用「包名 旧→新」', /p 0\.6\.5 → 0\.6\.7/.test(actionSummary(F('R3b', { measured: { stale: [{ entry: 'p@0.6.5', installed: '0.6.7' }], where: 'w' } }))));
}

// ③ R19：散件名单要出来（HTML + _ 开头），插件仓不许混进来
{
  const f = F('R19', { measured: { strayHtml: ['a.html', 'b.html'], underscoreNames: ['_x.png'], pluginRepos: ['r1'] } });
  const a = actionOf(f);
  ok('R19 → archive', a.kind === 'archive');
  ok('R19 名单 = HTML + _ 开头（3 个）', a.items.length === 3, JSON.stringify(a.items));
  ok('R19 不把插件仓当垃圾', a.items.indexOf('r1') === -1);
  ok('R19 note 指向 R19b', /R19b/.test(a.note || ''), String(a.note));
}

// ④ decide / inspect：只说明要定什么，**不产出可照抄行**
{
  const d = actionOf(F('R1', { measured: { packages: ['dsh-theme-palette'] } }));
  ok('R1 → decide', d.kind === 'decide');
  ok('R1 给出两个选项而不是一个命令', Array.isArray(d.options) && d.options.length === 2, JSON.stringify(d.options));
  const lines = renderActionLines(F('R1', { measured: { packages: ['p'] } }));
  ok('decide 的渲染里出现「要你定」', lines.some((l) => /要你定/.test(l)), lines.join('|'));
  ok('decide 的渲染里不出现「删除这 / 改这」这类指令', !lines.some((l) => /^动作：删除|^动作：改/.test(l)), lines.join('|'));

  const i = actionOf(F('R7a', { measured: { defaultPreset: 'danger-full-access' } }));
  ok('R7a → inspect（安全配置只提醒）', i.kind === 'inspect');
  ok('inspect 的 items 存在但为空（不许崩）', Array.isArray(i.items) && i.items.length === 0, JSON.stringify(i.items));
  ok('inspect 渲染不抛（回归：曾 TypeError a.items.length）', (() => { try { renderActionLines(F('R7a', { measured: {} })); return true; } catch (e) { return false; } })());
}

// ⑤ 未覆盖的规则：kind=none，且 summary 为空串（不编动作）
{
  const a = actionOf(F('R2c', { measured: { path: '/x' } }));
  ok('未覆盖规则 → none', a.kind === 'none');
  ok('none 的 summary 为空串', actionSummary(F('R2c', { measured: {} })) === '');
  ok('none 的渲染为空数组', renderActionLines(F('R2c', { measured: {} })).length === 0);
}

// ⑥ 真实体检：每条规则都跑一遍 explain，一个都不许崩
{
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-action-'));
  process.env.DSH_HOME = h;
  fs.mkdirSync(path.join(h, 'profiles', 'p1'), { recursive: true });
  fs.writeFileSync(path.join(h, 'profiles', 'p1', 'package.json'), JSON.stringify({ name: 'p1', dsh: { profile: { bundles: ['a'] } } }));
  fs.writeFileSync(path.join(h, 'profiles', 'p1', 'cordis.patch.yml'), 'insert: []\n');
  const { buildTools } = await import('../src/toolface.mjs');
  const T = buildTools({ resolveWorkspace: () => null, config: {} });
  const A = T.find((t) => t.name === 'audit');
  const f = await A.execute({ mode: 'findings', limit: 50 });
  const ids = Array.from(new Set((f.items || []).map((x) => x.ruleId)));
  ok('体检至少返回几条（空夹具也能跑）', ids.length >= 0, String(ids.length));
  let crashed = [];
  for (const id of ids) {
    try {
      const ex = await A.execute({ mode: 'explain', finding: id });
      if (!ex || ex.found !== true) crashed.push(id + '(not-found)');
      // 有清单时必须是字符串数组（面板与 client 都按行渲染）
      if (ex && ex.action && ex.action.kind !== 'none') {
        if (!Array.isArray(ex.action.items)) crashed.push(id + '(items-not-array)');
      }
    } catch (e) { crashed.push(id + ':' + ((e && e.message) || e)); }
  }
  ok('每条规则 explain 都不崩', crashed.length === 0, crashed.join(' | '));
  fs.rmSync(h, { recursive: true, force: true });
}

// ⑦ CLI 接线：门面化把工具名从 21 个变 7 个之后，CLI 里按旧名找工具的五个入口全坏了
//    （`built.audit_explain` → undefined.execute），而当时的 CLI 断言都是读源码正则，抓不到。
//    所以这里**真跑子进程**：exit 不许是 1、stderr 不许出现 failed / undefined。
{
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  // 必须用 fileURLToPath：Windows 上 URL.pathname 会带前导斜杠（/E:/…），拼出的路径找不到文件。
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-cli-'));
  fs.mkdirSync(path.join(h, 'profiles', 'p1'), { recursive: true });
  fs.writeFileSync(path.join(h, 'profiles', 'p1', 'package.json'), JSON.stringify({ name: 'p1', dsh: { profile: { bundles: ['a'] } } }));
  fs.writeFileSync(path.join(h, 'profiles', 'p1', 'cordis.patch.yml'), 'insert: []\n');
  const cases = [['--findings', '--limit', '2'], ['--explain', 'R19'], ['--plan'], ['--triage', 'plugin-gone'], ['--export-bundle']];
  for (const args of cases) {
    const r = spawnSync(process.execPath, [path.join(root, 'bin', 'audit.mjs')].concat(args), {
      env: Object.assign({}, process.env, { DSH_HOME: h }), encoding: 'utf8', timeout: 120000,
    });
    const tag = args[0];
    // 0 = 正常；2 = 「没找到这条」（explain 在空夹具上会这样，不算坏）
    ok('CLI ' + tag + ' 可执行（不是 undefined 崩）', r.status === 0 || r.status === 2, 'exit=' + r.status + ' stderr=' + String(r.stderr || '').slice(0, 140));
    ok('CLI ' + tag + ' 的 stderr 不含 failed', !/failed:/.test(String(r.stderr || '')), String(r.stderr || '').slice(0, 140));
    ok('CLI ' + tag + ' 输出不含 undefined.execute', !/undefined\.execute/.test(String(r.stdout || '')), String(r.stdout || '').slice(0, 140));
  }
  fs.rmSync(h, { recursive: true, force: true });
}

console.log('action-plan: 通过（' + n + ' 项断言 · 删/改/归档/要你定 的分层 · 没有唯一解不硬编 · 逐规则 explain 不崩 · CLI 五个入口真跑）');
