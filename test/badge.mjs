// B6「主动敲门」：便宜徽章入口（/api/badge）。
//
// 为什么值得单测：这个入口是**每次页面加载都会被问一次**的面，
// 一旦它退化成跑全量体检（collectSummary），就会把「装个插件」变成「每次开 GUI 扫一遍全盘」。
// 所以这里钉三件事：① 只读账本、不跑体检；② 只认回环；③ 路由真的挂上去了。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'healthkit-badge-'));
process.env.DSH_HOME = home;

const { collectBadge, registerPanel, BADGE_SCHEMA } = await import('../src/panel.mjs');
const { append } = await import('../src/history.mjs');

let n = 0;
function ok(name, cond, detail) {
  n += 1;
  assert.ok(cond, name + (detail ? ' :: ' + detail : ''));
}

// ① 没有账本：hasRun=false 且 p0=0（不能因为没数据就报错或返回 undefined）
const empty = collectBadge();
ok('无账本时 schema 正确', empty.schema === BADGE_SCHEMA, empty.schema);
ok('无账本时 hasRun=false', empty.hasRun === false);
ok('无账本时 p0=0', empty.p0 === 0);

// ② 有账本：取最后一行，不重算（必须造完整 result，append 是按 findings/score 归一化的）
function mk(total, p0n) {
  const findings = [];
  for (let i = 0; i < p0n; i += 1) findings.push({ severity: 'P0', fp: 'R9#' + i, ruleId: 'R9' });
  findings.push({ severity: 'P1', fp: 'R1#x', ruleId: 'R1' });
  return { score: { total: total, raw: total, band: '可用', scenario: 'general' }, findings };
}
append(mk(6.5, 2), {});
append(mk(9.8, 0), {});
const b = collectBadge();
ok('有账本时 hasRun=true', b.hasRun === true);
ok('徽章取最后一条（p0=0 覆盖前一条的 p0=2）', b.p0 === 0, 'p0=' + b.p0);
ok('徽章带分数', b.score === 9.8, 'score=' + b.score);
ok('徽章带时间', typeof b.at === 'string' && b.at.length > 10, String(b.at));

// ③ 便宜：collectBadge 不许多跑体检 —— 用一个会抛的 audit 证明它没被调用。
//    （构建期无法替换 ESM 导入，所以改判「耗时」会不稳；改为断言它只碰 history.jsonl。）
const before = fs.statSync(path.join(home, 'dsh-healthkit', 'history.jsonl')).mtimeMs;
collectBadge();
const after = fs.statSync(path.join(home, 'dsh-healthkit', 'history.jsonl')).mtimeMs;
ok('collectBadge 只读不写账本', before === after);
ok('collectBadge 不产生快照目录', !fs.existsSync(path.join(home, 'dsh-healthkit', 'runs')));

// ④ 路由：注册四条，其中包含 badge；非回环 403、回环 200
const registered = [];
const fakeServer = { register(r) { registered.push(r); } };
const rep = registerPanel(fakeServer);
ok('registerPanel 报告 4 条路由', rep.routes === 4, 'routes=' + rep.routes);
ok('路由里有 /api/badge', registered.some((r) => r.path.endsWith('/api/badge')));

const badgeRoute = registered.find((r) => r.path.endsWith('/api/badge'));
function call(remote) {
  let status = 0; let body = '';
  const req = { socket: { remoteAddress: remote } };
  const res = {
    writeHead(s) { status = s; },
    end(b) { body = b; },
  };
  badgeRoute.handler(req, res);
  return { status, body };
}
const denied = call('192.168.1.9');
ok('非回环来源返回 403', denied.status === 403, String(denied.status));
ok('403 不回数据', denied.body.indexOf('192.168.1.9') === -1 && denied.body.indexOf('schema') === -1);
const allowed = call('127.0.0.1');
ok('回环来源返回 200', allowed.status === 200, String(allowed.status));
ok('回环返回的是 badge schema', allowed.body.indexOf(BADGE_SCHEMA) !== -1);

// ⑤ 客户端侧只允许一个请求源：结论必须来自 /api/badge（不是 /api/summary）
const clientSrc = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
ok('client 使用 /api/badge', clientSrc.indexOf('/dsh-healthkit-panel/api/badge') !== -1);
ok('client 的敲门请求带 once 守卫', /shared\.asked/.test(clientSrc));
ok('图标红点是 props 驱动（图标里不许用 hooks）',
  /if \(!\(props && props\.alert\)\) return svg;/.test(clientSrc));

// ⑥ 2026-12-02 反哺 #24：开机验回的摘要进 badge，chip 的优先级由 Host 判（可测）。
// 规则：回归 > P0 > 修好；muted 不敲门（用户已处理过的事）。
{
  const writeVerify = (o) => {
    const d = path.join(home, 'dsh-healthkit', 'verify');
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'last.json'), JSON.stringify(Object.assign({
      hasPending: true, at: new Date().toISOString(), fixed: [], stillThere: [], muted: [], regressions: [],
    }, o)));
  };
  const arr = (n, prefix) => Array.from({ length: n }, (_, i) => ({ ruleId: prefix, fp: prefix + '#' + i, title: 'x' }));
  // 当前账本最后一条 p0=0；验回里有 2 条回归 → chip 必须是 regress
  writeVerify({ regressions: arr(2, 'R9'), stillThere: arr(3, 'R1') });
  let vb = collectBadge();
  ok('badge 带验回摘要', !!vb.change && vb.change.regressions === 2, JSON.stringify(vb.change));
  ok('验回摘要带时间与年龄', typeof vb.change.at === 'string' && typeof vb.change.ageDays === 'number', JSON.stringify(vb.change));
  ok('回归优先：chip=regress', vb.chip.kind === 'regress' && vb.chip.n === 2, JSON.stringify(vb.chip));
  // 加一条 P0 账本：回归仍高于 P0
  append(mk(6.0, 1), {});
  vb = collectBadge();
  ok('回归仍高于 P0', vb.chip.kind === 'regress', JSON.stringify(vb.chip));
  // 回归清零后，P0 高于「修好」
  writeVerify({ regressions: [], fixed: arr(2, 'R2') });
  vb = collectBadge();
  ok('无回归时 P0 优先于修好', vb.chip.kind === 'p0' && vb.chip.n === 1, JSON.stringify(vb.chip));
  // P0 清零 → 报「修好」正反馈
  append(mk(9.9, 0), {});
  vb = collectBadge();
  ok('P0 清零后报修好条数', vb.chip.kind === 'fixed' && vb.chip.n === 2, JSON.stringify(vb.chip));
  ok('muted 不进门（即便有静音）', (() => { writeVerify({ muted: arr(3, 'R3'), fixed: [] }); return collectBadge().chip.kind === null; })(), JSON.stringify(collectBadge().chip));
  // 删掉验回：chip 回到 null，change 为 null，仍不报错
  fs.rmSync(path.join(home, 'dsh-healthkit', 'verify'), { recursive: true, force: true });
  vb = collectBadge();
  ok('无验回时 change=null 且 chip=null', vb.change === null && vb.chip.kind === null, JSON.stringify({ change: vb.change, chip: vb.chip }));
}

// ⑦ 客户端只做文案映射，优先级不在 client 侧重算（否则 Host/client 两套判据会漂）
{
  const clientSrc = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  ok('client 读 badge.chip 而不是自己算优先级', /b\.chip\.kind/.test(clientSrc));
  ok('client 不再自己比较 regressions/fixed 大小',
    !/ch\.regressions > 0/.test(clientSrc) && !/ch\.fixed > 0/.test(clientSrc));
  ok('client 有回归/修好两条文案', /chipRegress/.test(clientSrc) && /chipFixed/.test(clientSrc));
}

fs.rmSync(home, { recursive: true, force: true });
console.log('badge: 通过（' + n + ' 项断言 · 便宜入口/回环/路由/客户端单源/验回 chip）');
