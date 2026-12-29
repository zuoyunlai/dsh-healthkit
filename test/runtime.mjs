// 运行时信号采样（2026-12-02 反哺 #25）。
//
// 为什么值得单测：这是把 R16/R15 从 UNKNOWN 变 MEASURED 的唯一入口，而它的每一步都依赖
// **可选服务**（sessions / tokenMeter）。任何一步拿不到都必须如实降级，不能假装通过——
// 而这个插件最贵的教训就是「判不了长得像没问题」。所以这里把每条失败路径都钉住。
import assert from 'node:assert/strict';

const { sampleRuntime, sessionOf, renderRuntime, RUNTIME_SCHEMA } = await import('../src/runtime.mjs');

let n = 0;
function ok(name, cond, detail) {
  n += 1;
  assert.ok(cond, name + (detail ? ' :: ' + detail : ''));
  return cond;
}

// 假的 Session / tokenMeter：只实现被用到的形状
function mkSession(opts) {
  const o = opts || {};
  return {
    header: { origin: o.origin },
    toolHistory() {
      if (o.toolHistoryThrows) throw new Error('boom');
      return { tools: o.tools || [{ name: 'audit' }, { name: 'my_tool' }], updates: [] };
    },
    deriveMessages() {
      if (o.deriveThrows) throw new Error('boom');
      return o.messages || [
        { role: 'system', content: 'x' },
        { role: 'developer', content: 'y' },
        { role: 'user', content: 'z' },
      ];
    },
  };
}
function mkTokenMeter(opts) {
  const o = opts || {};
  return {
    contextPressure(session) {
      if (o.cpThrows) throw new Error('cp boom');
      return { pressureTokens: o.pressure !== undefined ? o.pressure : 1234, contextWindow: 65536 };
    },
    measure(session) {
      if (o.measureThrows) throw new Error('m boom');
      return { surfaceTokens: o.surface !== undefined ? o.surface : 9000, totalTokens: 12000, nodes: [1, 2, 3] };
    },
    estimateMessage(m) {
      if (o.estimateThrows) throw new Error('e boom');
      return { system: 500, developer: 300, user: 100 }[m.role] || 10;
    },
  };
}
function getter(services) {
  return (name) => (services && services[name]) || null;
}

// ① 拿不到 agent.id：不是错误，是「采不了」
{
  const r = sampleRuntime({}, { getService: getter({}) });
  ok('无 exec.agent → ok=false', r.ok === false);
  ok('原因写明 no-agent-id', r.reason === 'no-agent-id', r.reason);
  ok('失败也带 schema 与耗时', r.schema === RUNTIME_SCHEMA && typeof r.tookMs === 'number');
}

// ② 有 agent 但 sessions 服务未注入
{
  const r = sampleRuntime({ agent: { id: 's1' } }, { getService: getter({}) });
  ok('无 sessions 服务 → sessions-unavailable', r.ok === false && r.reason === 'sessions-unavailable', r.reason);
}

// ③ 服务在、会话不在（宿主重启后旧 id）
{
  const r = sampleRuntime({ agent: { id: 'gone' } }, {
    getService: getter({ sessions: { get: () => undefined } }),
  });
  ok('会话不在 → session-not-live', r.ok === false && r.reason === 'session-not-live', r.reason);
}

// ④ 正常路径：工具面 + 按 role 估算 + 压力 + measure
{
  const session = mkSession({});
  const r = sampleRuntime({ agent: { id: 's-ok' } }, {
    getService: getter({ sessions: { get: () => session }, tokenMeter: mkTokenMeter({}) }),
  });
  ok('正常采样 ok=true', r.ok === true);
  ok('带 sessionId', r.sessionId === 's-ok');
  ok('工具数是实测值', r.toolCount === 2, String(r.toolCount));
  ok('工具名透出', r.toolNames.indexOf('audit') !== -1 && r.toolNames.indexOf('my_tool') !== -1, r.toolNames.join(','));
  ok('按 role 拆出 system=500 / developer=300', r.byRole.byRole.system === 500 && r.byRole.byRole.developer === 300, JSON.stringify(r.byRole.byRole));
  ok('固定注入 = system+developer = 800', r.fixedInjectionTokens === 800, String(r.fixedInjectionTokens));
  ok('消息条数正确', r.messageCount === 3, String(r.messageCount));
  ok('压力值透出', r.pressureTokens === 1234 && r.contextWindow === 65536, JSON.stringify({ p: r.pressureTokens, w: r.contextWindow }));
  ok('surface 值透出', r.surfaceTokens === 9000 && r.totalTokens === 12000, JSON.stringify({ s: r.surfaceTokens, t: r.totalTokens }));
  ok('节点数透出', r.nodeCount === 3);
  ok('origin 默认 primary', r.origin === 'primary');
}

// ⑤ tokenMeter 未注入：ok=true 但只给工具面，且明说「成本维持 UNKNOWN」
{
  const r = sampleRuntime({ agent: { id: 's1' } }, {
    getService: getter({ sessions: { get: () => mkSession({}) } }),
  });
  ok('无 tokenMeter 仍 ok=true', r.ok === true);
  ok('工具面仍然采到', r.toolCount === 2);
  ok('压力/measure 都是 null', r.pressureTokens === null && r.surfaceTokens === null);
  ok('notes 里明说 tokenMeter 未注入', (r.notes || []).some((x) => /tokenMeter/.test(x)), (r.notes || []).join('；'));
  ok('byRole 为 null（没有估算器）', r.byRole === null);
}

// ⑥ measure 有时间预算：预算 0 时跳过，但仍出工具面与压力
{
  const r = sampleRuntime({ agent: { id: 's1' } }, {
    getService: getter({ sessions: { get: () => mkSession({}) }, tokenMeter: mkTokenMeter({}) }),
    budgetMs: 0,
  });
  ok('预算为 0 时跳过 measure', r.surfaceTokens === null, String(r.surfaceTokens));
  ok('跳过时留下说明', (r.notes || []).some((x) => /预算/.test(x)), (r.notes || []).join('；'));
  ok('压力仍然采到（它不贵）', r.pressureTokens === 1234);
}

// ⑦ 单点失败不拖垮整体：toolHistory / deriveMessages / measure 各自抛错
{
  const session = mkSession({ toolHistoryThrows: true, deriveThrows: true });
  const r = sampleRuntime({ agent: { id: 's1' } }, {
    getService: getter({ sessions: { get: () => session }, tokenMeter: mkTokenMeter({ cpThrows: true, measureThrows: true }) }),
  });
  ok('局部抛错时整体仍 ok=true', r.ok === true, JSON.stringify(r));
  ok('toolCount 为 null 而不是崩', r.toolCount === null);
  ok('压力为 null 而不是崩', r.pressureTokens === null);
  ok('notes 记录了失败项', (r.notes || []).length >= 1, (r.notes || []).join('；'));
}

// ⑧ 子代理：origin 透传（规则层据此决定要不要下结论）
{
  const r = sampleRuntime({ agent: { id: 'sub1' } }, {
    getService: getter({ sessions: { get: () => mkSession({ origin: 'subagent' }) }, tokenMeter: mkTokenMeter({}) }),
  });
  ok('子会话 origin=subagent', r.origin === 'subagent');
}

// ⑨ renderRuntime：给人读的一行，不许出现 undefined
{
  const rt = sampleRuntime({ agent: { id: 's1' } }, {
    getService: getter({ sessions: { get: () => mkSession({}) }, tokenMeter: mkTokenMeter({}) }),
  });
  const line = renderRuntime(rt);
  ok('渲染不含 undefined/NaN', !/undefined|NaN/.test(line), line);
  ok('渲染含「固定注入」', /固定注入/.test(line), line);
  ok('不可用时也要说清原因', /运行时信号不可用/.test(renderRuntime({ ok: false, reason: 'no-agent-id' })));
}

// ⑩ sessionOf 的容错：getService 抛错也算「采不了」，不是崩
{
  const r = sessionOf({ agent: { id: 's1' } }, () => { throw new Error('svc boom'); });
  ok('getService 抛错 → 采不了而不是崩', r.ok === false && /session-lookup-failed/.test(r.reason), r.reason);
}

// ⑪ 端到端：`audit mode=run live=true` 把实测数喂进 facts.runtime，R15/R16 从 UNKNOWN 变 MEASURED。
//    （用 tmp HOME，不碰真实账本；假 session 只实现被用到的形状。）
{
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-runtime-e2e-'));
  process.env.DSH_HOME = home;
  fs.mkdirSync(path.join(home, 'profiles', 'p1'), { recursive: true });
  fs.writeFileSync(path.join(home, 'profiles', 'p1', 'package.json'), JSON.stringify({ name: 'p1', dsh: { profile: { bundles: ['a', 'b'] } } }));
  fs.writeFileSync(path.join(home, 'profiles', 'p1', 'cordis.patch.yml'), 'insert: []\n');

  const fakeSession = {
    header: {},
    toolHistory: () => ({ tools: [{ name: 'tool_a' }, { name: 'tool_b' }] }),
    deriveMessages: () => [{ role: 'system' }, { role: 'developer' }],
  };
  const fakeTM = {
    estimateMessage: () => 100,
    contextPressure: () => ({ pressureTokens: 5000, contextWindow: 60000 }),
    measure: () => ({ surfaceTokens: 7000, totalTokens: 9000, nodes: [] }),
  };
  const { buildTools } = await import('../src/toolface.mjs');
  const T = buildTools({
    resolveWorkspace: () => null, config: {},
    getService: (n) => ({ sessions: { get: () => fakeSession }, tokenMeter: fakeTM })[n],
  });
  const A = T.find((t) => t.name === 'audit');
  const r = await A.execute({ mode: 'run', record: false, live: true }, { agent: { id: 's-e2e' } });
  ok('端到端 runtime 摘要非空', typeof r.runtime === 'string' && r.runtime.length > 0, String(r.runtime));
  ok('摘要含已装载工具数（实测）', /已装载工具 2 个/.test(r.runtime), r.runtime);
  ok('摘要含固定注入（system+developer=200）', /固定注入 ≈ 200/.test(r.runtime), r.runtime);
  ok('摘要含压力值', /最近一次 prompt 5000/.test(r.runtime), r.runtime);

  const f = await A.execute({ mode: 'findings', limit: 50 });
  const items = Array.isArray(f.items) ? f.items : [];
  const r16 = items.find((x) => x.ruleId === 'R16');
  ok('tmp HOME 上应报 R16（未发现记忆插件）', !!r16, items.map((x) => x.ruleId).join(','));
  // 注意：findings 分支不带 live（每次都跑全量采集），所以这里只断言 R16 在无 runtime 时仍是 MEASURED 的 INFO
  ok('无 runtime 时 R16 仍是 INFO', r16 && r16.severity === 'INFO', JSON.stringify(r16 && { s: r16.severity }));
  const ex = await A.execute({ mode: 'explain', finding: 'R16' });
  ok('无 runtime 时 R16 置信度是 MEASURED（不是 UNKNOWN）', /MEASURED/.test(ex.summary), String(ex.summary).slice(0, 160));
}

// ⑫ 2026-12-03：live 结果留档（saveLast / readLast）——采样只能在调用现场做，
// 不落盘就永远无法复盘「上次到底采到什么」，而 live 的失败模式正是「看起来跑了、其实没采到」。
{
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-rt-last-'));
  process.env.DSH_HOME = h;
  const { saveLast, readLast, runtimeLastPath } = await import('../src/runtime.mjs');
  const rt = { schema: RUNTIME_SCHEMA, ok: true, sessionId: 's-last', toolCount: 3, fixedInjectionTokens: 700 };
  ok('saveLast 写盘成功', saveLast(rt, h) === true);
  const back = readLast(h);
  ok('readLast 读回同样内容', back && back.toolCount === 3 && back.fixedInjectionTokens === 700, JSON.stringify(back));
  ok('留档带 writtenAt', back && typeof back.writtenAt === 'string');
  ok('路径在插件自己的数据目录下', runtimeLastPath(h).indexOf('dsh-healthkit') !== -1, runtimeLastPath(h));
  ok('无文件时 readLast 返回 null（不抛）', readLast(path.join(h, 'nope')) === null);
  fs.rmSync(h, { recursive: true, force: true });
}

// ⑬ 2026-12-03：live 留档的 stale 兜底——findings / plan 这些「不跑 live」的分支也要能读到实测数。
// 规则：≤30 分钟的新鲜采样可用（标题标「上次 live 采样」），过期就当没有（旧数据比没数据更糟）。
{
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-rt-stale-'));
  process.env.DSH_HOME = h;
  delete process.env.DSH_HEALTHKIT_NO_CACHE;
  fs.mkdirSync(path.join(h, 'profiles', 'p1'), { recursive: true });
  fs.writeFileSync(path.join(h, 'profiles', 'p1', 'package.json'), JSON.stringify({ name: 'p1', dsh: { profile: { bundles: ['a'] } } }));
  fs.writeFileSync(path.join(h, 'profiles', 'p1', 'cordis.patch.yml'), 'insert: []\n');

  const { buildTools } = await import('../src/toolface.mjs');
  const { saveLast, runtimeLastPath } = await import('../src/runtime.mjs');
  const T = buildTools({ resolveWorkspace: () => null, config: {}, getService: () => null });
  const A = T.find((t) => t.name === 'audit');

  // 新鲜采样：findings 应带实测数
  saveLast({ schema: RUNTIME_SCHEMA, ok: true, sessionId: 's-stale', toolCount: 7, fixedInjectionTokens: 999 }, h);
  let f = await A.execute({ mode: 'findings', limit: 50 });
  let r16 = (f.items || []).find((x) => x.ruleId === 'R16');
  ok('新鲜采样时 R16 带实测数', r16 && /固定注入 ≈ 999/.test(r16.title), String(r16 && r16.title));
  ok('并标明这是上次采样（不是现采）', r16 && /上次 live 采样/.test(r16.title), String(r16 && r16.title));

  // 过期采样（2 小时前）：应回落「未量化」
  const old = JSON.parse(fs.readFileSync(runtimeLastPath(h), 'utf8'));
  old.writtenAt = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  fs.writeFileSync(runtimeLastPath(h), JSON.stringify(old), 'utf8');
  delete process.env.DSH_HEALTHKIT_NO_CACHE;
  f = await A.execute({ mode: 'findings', limit: 50, scenario: 'code' }); // 换 scenario 避开 facts 缓存
  r16 = (f.items || []).find((x) => x.ruleId === 'R16');
  ok('过期采样不再被使用', r16 && !/固定注入 ≈ 999/.test(r16.title), String(r16 && r16.title));
  fs.rmSync(h, { recursive: true, force: true });
}

// ⑭ 2026-12-03（用户提问触发）：工具数必须拆成「官方基线 / 第三方」。
// 189 这个总数会让人以为「插件太多」，而官方预装本来就占三成。
{
  const { classifyTools, loadOfficialTools, renderRuntime } = await import('../src/runtime.mjs');
  const list = loadOfficialTools();
  ok('官方工具清单可读', Array.isArray(list) && list.length > 20, String(list && list.length));
  ok('清单里没有重复项', list && new Set(list).size === list.length);
  ok('清单里没有空串', list && list.every((n) => typeof n === 'string' && n.length > 0));
  // 2026-12-28：清单对齐 DSH 0.4.0-rc.1——新官方工具在列，第三方/已移除的不混进来。
  ok('清单已对齐 0.4.0-rc.1（新官方工具在列）',
    ['apply_patch', 'pwsh', 'read', 'glob', 'grep', 'cordis_inspect', 'timeline_tree', 'plugin_manager', 'cua_run_code', 'enter_worktree', 'exit_worktree']
      .every((n) => list.includes(n)),
    list.filter((n) => ['apply_patch', 'pwsh', 'read', 'glob', 'grep', 'cordis_inspect', 'timeline_tree', 'plugin_manager', 'cua_run_code', 'enter_worktree', 'exit_worktree'].indexOf(n) === -1).join(','));
  ok('第三方工具不混入官方清单',
    ['ops_bash', 'create_skill', 'render_ui', 'sidebar_open', 'validate_dsh_ui'].every((n) => !list.includes(n)),
    list.filter((n) => ['ops_bash', 'create_skill', 'render_ui', 'sidebar_open', 'validate_dsh_ui'].includes(n)).join(','));
  ok('0.3.0-rc.3 已删除的 workflow / ralph 已移出清单',
    !list.includes('workflow') && !list.includes('ralph'),
    list.filter((n) => n === 'workflow' || n === 'ralph').join(','));

  const names = ['ops_bash', 'read_image', 'my_plugin_tool', 'ego_navigate', 'audit'];
  const cls = classifyTools(names, ['ops_bash', 'read_image', 'audit']);
  ok('清单内的算官方', cls.officialCount === 3, String(cls.officialCount));
  ok('清单外的算第三方', cls.thirdPartyCount === 2, JSON.stringify(cls.thirdParty));
  ok('第三方列表点名', cls.thirdParty.indexOf('ego_navigate') !== -1 && cls.thirdParty.indexOf('my_plugin_tool') !== -1);
  ok('清单为空时标 classified=false', classifyTools(names, []).classified === false);

  // render 必须把拆分写出来；没有拆分数据时退回总数
  const withSplit = renderRuntime({ ok: true, sessionId: 's1', toolCount: 189, officialToolCount: 58, thirdPartyToolCount: 131, toolsClassified: true });
  ok('渲染含「官方 58 / 第三方 131」', /官方 58 \/ 第三方 131/.test(withSplit), withSplit);
  const noSplit = renderRuntime({ ok: true, sessionId: 's1', toolCount: 189 });
  ok('无拆分时只报总数（不编）', /已装载工具 189 个/.test(noSplit) && !/官方/.test(noSplit), noSplit);
}

console.log('runtime: 通过（' + n + ' 项断言 · 可选服务降级 / 按 role 拆 token / 预算 / 子代理 / 渲染 / 端到端 / 留档 / stale 兜底 / 官方-第三方拆分）');
