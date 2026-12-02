// 运行时信号采样（2026-12-02 反哺 #25）：把「静态推断」升级成「实测」。
//
// 背景：R16 的修法曾写「本插件拿不到 Session 句柄」——这是错的。宿主契约是：
//   · 工具 execute 收到的 exec.agent 是 `Agent { id: SessionId }`
//   · `sessions.get(id)` 返回活的 `Session`
//   · `tokenMeter.contextPressure(session)` / `measure(session)` / `estimateMessage(msg)` 能给出实测值
//   · `session.toolHistory()` 给出当前会话实际装载的工具
// 所以「每轮固定注入多少 token / 实际注册了几个工具」不是能力问题，是当时没探这条路径。
//
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './paths.mjs';
//
// 设计约束：
//   · 全部可选服务：拿不到就返回 `{ ok:false, reason }`，规则层据此维持 UNKNOWN——**不许假装通过**。
//   · 纯读：不写盘、不改会话、不跑体检。
//   · 有预算：`measure()` 是 O(surface)，大会话可能慢；超过 opts.budgetMs 就放弃 measure，只留 toolHistory。
//   · 子代理：`agent.id` 是子会话 id，采到的是子会话那一段——结果里标 `origin:'subagent'` 由调用方判断。

export const RUNTIME_SCHEMA = 'dsh-healthkit/runtime/v1';

// 2026-12-03：上次 live 采样的结果留档（本模块唯一的写）。
// 为什么值得写：采样只能在「工具调用现场」做，事后无法复盘「上次到底采到什么」；
// 而 live 的失败模式恰恰是「看起来跑了、其实什么都没拿到」。文件很小，只写插件自己的数据目录。
export function runtimeLastPath(home) {
  return path.join(dataDir(home), 'runtime-last.json');
}
export function saveLast(rt, home) {
  try {
    const p = runtimeLastPath(home);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(Object.assign({ writtenAt: new Date().toISOString() }, rt), null, 2) + '\n', 'utf8');
    return true;
  } catch (e) { return false; }
}
export function readLast(home) {
  try { return JSON.parse(fs.readFileSync(runtimeLastPath(home), 'utf8')); } catch (e) { return null; }
}

function nowMs() { return Date.now(); }

// 取 Session：只有 agent.id 一条路，拿不到就如实说拿不到。
export function sessionOf(exec, getService) {
  try {
    const agent = exec && exec.agent;
    const id = agent && agent.id;
    if (!id) return { ok: false, reason: 'no-agent-id' };
    if (typeof getService !== 'function') return { ok: false, reason: 'no-service-getter' };
    const sessions = getService('sessions');
    if (!sessions || typeof sessions.get !== 'function') return { ok: false, reason: 'sessions-unavailable' };
    const session = sessions.get(id);
    if (!session) return { ok: false, reason: 'session-not-live' };
    return { ok: true, session: session, sessionId: String(id) };
  } catch (e) {
    return { ok: false, reason: 'session-lookup-failed: ' + ((e && e.message) || e) };
  }
}

// 按 role 拆 token：记忆/上下文插件通常注入 system 或 developer，所以「固定注入」≈ 这两类之和。
function tokensByRole(session, tokenMeter) {
  if (!tokenMeter || typeof tokenMeter.estimateMessage !== 'function') return null;
  if (typeof session.deriveMessages !== 'function') return null;
  let msgs = null;
  try { msgs = session.deriveMessages(); } catch (e) { return null; }
  if (!Array.isArray(msgs)) return null;
  const byRole = {};
  let total = 0;
  for (const m of msgs) {
    let t = 0;
    try { t = Number(tokenMeter.estimateMessage(m)) || 0; } catch (e) { t = 0; }
    const r = (m && m.role) || 'unknown';
    byRole[r] = (byRole[r] || 0) + t;
    total += t;
  }
  return { byRole: byRole, messageCount: msgs.length, estimatedTokens: total };
}

// 主采样。opts: { budgetMs=800, getService }
export function sampleRuntime(exec, opts) {
  const o = opts || {};
  const budget = Number.isFinite(o.budgetMs) ? o.budgetMs : 800;
  const t0 = nowMs();
  const hit = sessionOf(exec, o.getService);
  if (!hit.ok) return { schema: RUNTIME_SCHEMA, ok: false, reason: hit.reason, tookMs: nowMs() - t0 };
  const session = hit.session;

  const out = {
    schema: RUNTIME_SCHEMA,
    ok: true,
    sessionId: hit.sessionId,
    sampledAt: new Date().toISOString(),
    // 子代理采到的是子会话那一段——由规则层决定要不要据此下结论。
    origin: (session.header && session.header.origin) || 'primary',
    toolCount: null,
    toolNames: [],
    pressureTokens: null,
    contextWindow: null,
    surfaceTokens: null,
    totalTokens: null,
    byRole: null,
    messageCount: null,
    estimatedTokens: null,
    notes: [],
  };

  // ① 工具面：当前会话实际装载了哪些工具（静态审计看不到这个）
  try {
    if (typeof session.toolHistory === 'function') {
      const th = session.toolHistory();
      const tools = (th && Array.isArray(th.tools)) ? th.tools : [];
      out.toolCount = tools.length;
      out.toolNames = tools.map((t) => String((t && t.name) || '')).filter(Boolean).slice(0, 200);
    }
  } catch (e) { out.notes.push('toolHistory 读不出：' + ((e && e.message) || e)); }

  // ② 上下文压力：宿主记过最近一次 provider prompt 大小
  const tokenMeter = (function () { try { return o.getService ? o.getService('tokenMeter') : null; } catch (e) { return null; } })();
  if (!tokenMeter) {
    out.notes.push('tokenMeter 未注入（上下文成本维持 UNKNOWN）');
    out.tookMs = nowMs() - t0;
    return out;
  }
  if (typeof tokenMeter.contextPressure === 'function') {
    try {
      const cp = tokenMeter.contextPressure(session);
      if (cp && typeof cp.pressureTokens === 'number') out.pressureTokens = cp.pressureTokens;
      if (cp && typeof cp.contextWindow === 'number') out.contextWindow = cp.contextWindow;
    } catch (e) { out.notes.push('contextPressure 读不出：' + ((e && e.message) || e)); }
  }
  // ③ 逐 role 估算：不依赖 provider usage，随时可用
  try { out.byRole = tokensByRole(session, tokenMeter); } catch (e) { out.notes.push('byRole 估算失败：' + ((e && e.message) || e)); }
  if (out.byRole) {
    out.messageCount = out.byRole.messageCount;
    out.estimatedTokens = out.byRole.estimatedTokens;
    // 展平到顶层，规则层只读这两个数（固定注入 = system + developer）
    const br = out.byRole.byRole || {};
    out.fixedInjectionTokens = (br.system || 0) + (br.developer || 0);
  }
  // ④ 精确measure 有时间预算，超了就放弃（它是 O(surface)）
  if (typeof tokenMeter.measure === 'function' && (nowMs() - t0) < budget) {
    try {
      const m = tokenMeter.measure(session);
      if (m) {
        if (typeof m.surfaceTokens === 'number') out.surfaceTokens = m.surfaceTokens;
        if (typeof m.totalTokens === 'number') out.totalTokens = m.totalTokens;
        if (Array.isArray(m.nodes)) out.nodeCount = m.nodes.length;
      }
    } catch (e) { out.notes.push('measure 失败：' + ((e && e.message) || e)); }
  } else if (typeof tokenMeter.measure === 'function') {
    out.notes.push('已到预算 ' + budget + 'ms，跳过 measure（surface 太大）');
  }

  out.tookMs = nowMs() - t0;
  return out;
}

// 给人读的一行摘要（工具面与报告共用）
export function renderRuntime(rt) {
  if (!rt) return '（未采样）';
  if (!rt.ok) return '运行时信号不可用：' + (rt.reason || '未知原因');
  const L = [];
  L.push('会话 ' + rt.sessionId + (rt.origin === 'subagent' ? '（子代理）' : ''));
  if (typeof rt.toolCount === 'number') L.push('已装载工具 ' + rt.toolCount + ' 个');
  if (typeof rt.fixedInjectionTokens === 'number') L.push('每轮固定注入 ≈ ' + rt.fixedInjectionTokens + ' tokens（system+developer 估算）');
  if (typeof rt.pressureTokens === 'number') L.push('最近一次 prompt ' + rt.pressureTokens + (rt.contextWindow ? ' / 窗口 ' + rt.contextWindow : '') + ' tokens');
  if (typeof rt.surfaceTokens === 'number') L.push('会话面 ' + rt.surfaceTokens + ' tokens');
  if (rt.notes && rt.notes.length) L.push('注：' + rt.notes.join('；'));
  return L.join(' · ');
}
