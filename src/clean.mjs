// dsh-healthkit 清理器（P1）
//
// 设计红线（用户 2026-11-16 拍板）：
//   ① 只碰「明确可再生」的一档：缓存、按龄淘汰的备份、审计器自己的过期索引；
//   ② 永远不直删：先移进 $DSH_HOME/dsh-healthkit/trash/<批次>/，能一键还原，7 天后才真删；
//   ③ profiles/node_modules/sessions/attachments/skills/data/凭据 一律不动，代码里用护栏硬挡；
//   ④ 「需确认」档（远程工作区镜像）默认不选中，必须显式 confirm 才动。
//
// 为什么不照抄「清出 X GB」：实测 ~/.dsh 2.2G 里大头是 node_modules 701M + dsh-runtimes 506M
// + dsh-ops 108M（都是必需品），attachments/sessions 在 30/60/90 天 TTL 下回收 0MB。
// 真正可动的只有 ~150M 量级。工具不许为了数字好看去动必需资产。
import fs from 'node:fs';
import { dataDir } from './paths.mjs';
import path from 'node:path';
import { dshHome, exists, readJson, walk, daysAgo } from './util.mjs';

const MIN_AGE_DAYS = 14;
const PURGE_AFTER_DAYS = 7;
const INDEX_STALE_HOURS = 48;

// 护栏：这些名字一律不许被搬进回收区、也不许从回收区永久删除。
//
// 2026-11-17 修（架构审计 P0-A1）：原写法是 `[\\/]name([\\/]|\$)`，
// 而 `\$` 在正则字面量里是**转义的字面美元号**，不是结尾锚点。于是
// 「路径终段就是受保护名」这种最该拦的情形全部漏过——实测
// `C:/_backup/node_modules` 直接通过，只有 `.../node_modules/xxx` 才被挡。
// 改成真锚点 `(^|[\\/])` + `([\\/]|$)`，并把名单抽出来给测试遍历。
export const PROTECTED_NAMES = [
  'node_modules', 'sessions', 'attachments', 'skills',
  'data', 'storages', 'llm-deepseek', '.git',
];
const FORBIDDEN = [
  /(^|[\\/])(node_modules|sessions|attachments|skills|data|storages|llm-deepseek|\.git)([\\/]|$)/i,
  /credentials/i,
];

export function trashDir() { return path.join(dataDir(), 'trash'); }

export function fmtBytes(n) {
  if (!n || n < 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v = v / 1024; i++; }
  return (i === 0 ? String(Math.round(v)) : v.toFixed(v >= 100 ? 0 : 1)) + ' ' + u[i];
}

function insideHome(p) {
  const home = path.resolve(dshHome());
  const r = path.resolve(p);
  return r !== home && r.indexOf(home + path.sep) === 0;
}

export function forbidden(p) {
  if (!p || typeof p !== 'string') return null;
  // 2026-11-20 审计 P2：旧版对**绝对路径**做段匹配，于是 DSH_HOME 自己含 data/credentials
  // （如 E:\data\dsh）时，每个候选都命中护栏：apply 全跳过、restore 全拒绝，还报「命中护栏」，
  // 用户会以为是保护生效。现在 home 内的路径先转相对段再判，home 本身永远不动。
  let target = p;
  const home = path.resolve(dshHome());
  const r = path.resolve(p);
  if (r === home) return 'dsh-home';
  if (r.indexOf(home + path.sep) === 0) target = path.relative(home, r);
  for (let i = 0; i < FORBIDDEN.length; i++) if (FORBIDDEN[i].test(target)) return FORBIDDEN[i].toString();
  return null;
}

function entry(p, kind) {
  let bytes = 0, files = 0;
  try {
    const st = fs.lstatSync(p);
    if (st.isDirectory()) {
      const w = walk(p, { maxDepth: 8, skipNodeModules: false });
      bytes = w.bytes; files = w.files;
    } else {
      bytes = st.size; files = 1;
    }
  } catch (e) { /* 读不到就按 0 记 */ }
  return { path: path.resolve(p), name: path.basename(p), kind: kind || (fs.existsSync(p) && fs.statSync(p).isDirectory() ? 'dir' : 'file'), bytes, files };
}

function group(id, label, risk, reason, entries) {
  const g = { id, label, risk, reason, entries };
  g.bytes = entries.reduce((a, e) => a + e.bytes, 0);
  g.files = entries.reduce((a, e) => a + e.files, 0);
  return g;
}

// 只读：算出当前有哪些可清理对象。不动任何文件。
export function scan(opts) {
  const o = opts || {};
  const minAge = Number.isFinite(o.minAgeDays) ? o.minAgeDays : MIN_AGE_DAYS;
  const home = dshHome();
  const groups = [];

  const cacheDefs = [
    { id: 'cache-image-gen', label: '图片生成缓存', dir: path.join(home, 'cache', 'dsh-image-gen') },
    { id: 'cache-attachments', label: '附件缩略图缓存', dir: path.join(home, 'cache', 'attachments') },
  ];
  for (const c of cacheDefs) {
    if (!exists(c.dir)) continue;
    groups.push(group(c.id, c.label, 'safe', '可再生缓存：删了下次按需重建', [entry(c.dir, 'dir')]));
  }

  // _backup：只按龄淘汰，今天生成的 profile 备份绝不动
  const bak = path.join(home, '_backup');
  if (exists(bak)) {
    const aged = [];
    let dirs = [];
    try { dirs = fs.readdirSync(bak, { withFileTypes: true }); } catch (e) { dirs = []; }
    for (const d of dirs) {
      const p = path.join(bak, d.name);
      let st = null;
      try { st = fs.lstatSync(p); } catch (e) { continue; }
      const age = daysAgo(st.mtimeMs);
      if (age === null || age < minAge) continue;
      aged.push(entry(p, d.isDirectory() ? 'dir' : 'file'));
    }
    if (aged.length) groups.push(group('backup-aged', '过期配置备份（≥' + minAge + '天）', 'aged', '当年改动前的回滚快照，超过 ' + minAge + ' 天基本不会再回滚；移入回收区仍可还原', aged));
  }

  // 审计器自己的过期 bundle 索引
  const idx = path.join(dataDir(home), 'bundle-index.json');
  if (exists(idx)) {
    const st = fs.statSync(idx);
    const hours = Math.floor((Date.now() - st.mtimeMs) / 3600000);
    if (hours >= INDEX_STALE_HOURS) {
      groups.push(group('auditkit-stale-index', '审计器过期 bundle 索引', 'safe', '超过 ' + INDEX_STALE_HOURS + ' 小时自动失效，重跑会重建', [entry(idx, 'file')]));
    }
  }

  // 远程工作区镜像：注册表里仍有记录，删掉等于删用户同步副本 → 需确认
  const rw = path.join(home, 'remote-workspaces');
  if (exists(rw)) {
    let dirs = [];
    try { dirs = fs.readdirSync(rw, { withFileTypes: true }); } catch (e) { dirs = []; }
    for (const d of dirs) {
      if (!d.isDirectory() || !/^\d+\.\d+\.\d+\.\d+-/.test(d.name)) continue;
      const p = path.join(rw, d.name);
      groups.push(group('mirror:' + d.name, '远程工作区镜像 ' + d.name, 'confirm', '删掉会删本地同步副本（需先确认 machines.json 里是否仍需要这台机器）；需显式确认', [entry(p, 'dir')]));
    }
  }

  // 2026-12-02 反哺 #9(a)：体检器自己的回收区也要能被清。
  // 修前 scan 只清 bundle-index.json，从不清 trash/ —— 本机实测 220 MB / 7,109 文件躺在
  // $DSH_HOME/dsh-healthkit/trash 里，最早批次已过 7 天还原期，preview 却只报 48.9 MB。
  // 这组**不能走 apply**（把垃圾再搬进回收区是荒谬的），标 via:'purge'，由 purge 永久清除。
  {
    const expired = listBatches().filter((b) => b.ageDays !== null && b.ageDays >= PURGE_AFTER_DAYS);
    if (expired.length) {
      const entries = expired.map((b) => entry(path.join(trashDir(), b.batch), 'dir'));
      const g = group('auditkit-trash-expired',
        '过期回收区（≥' + PURGE_AFTER_DAYS + ' 天的 ' + expired.length + ' 个批次）',
        'safe',
        '已过 ' + PURGE_AFTER_DAYS + ' 天还原期，restore 已不可能按原样回到原位置；用 audit_clean action=purge 永久清除（本组不走 apply）',
        entries);
      g.via = 'purge';
      groups.push(g);
    }
  }

  const total = groups.reduce((a, g) => a + g.bytes, 0);
  const safeTotal = groups.filter((g) => g.risk !== 'confirm').reduce((a, g) => a + g.bytes, 0);
  const confirmTotal = total - safeTotal;
  return { groups, totalBytes: total, totalFiles: groups.reduce((a, g) => a + g.files, 0), safeBytes: safeTotal, confirmBytes: confirmTotal, minAgeDays: minAge };
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  // 2026-11-20 审计 P2：只到秒时，同秒两次 apply 会复用批次目录并覆盖 manifest，
  // 第一批文件留在 items/ 下却失去清单（「7 天可还原」当场失效）。加毫秒。
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '-' + String(d.getMilliseconds()).padStart(3, '0');
}

function moveEntry(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
}

// 执行清理：只从 scan() 的结果里挑，逐个再过护栏。默认不动 confirm 档。
export function apply(ids, opts) {
  const o = opts || {};
  const wanted = Array.isArray(ids) ? ids.filter(Boolean) : (ids ? [String(ids)] : []);
  if (!wanted.length) return { ok: false, error: '必须显式指定要清理的分组 id（先跑 preview 看清单）' };
  const s = scan(o);
  const picked = [];
  const skipped = [];
  for (const id of wanted) {
    const g = s.groups.find((x) => x.id === id);
    if (!g) { skipped.push(id + '：不存在或当前无可清理内容'); continue; }
    // 2026-12-02 反哺 #9(a)：过期回收区只能 purge，不能再 apply（把垃圾搬回垃圾堆）。
    if (g.via === 'purge') { skipped.push(id + '：这组只能用 action=purge 永久清除，不能再次移入回收区'); continue; }
    if (g.risk === 'confirm' && !o.confirm) { skipped.push(id + '：需确认档，要加 confirm 才动'); continue; }
    picked.push(g);
  }
  if (!picked.length) return { ok: false, error: '没有可执行的分组', skipped };

  const planned = [];
  for (const g of picked) {
    for (const e of g.entries) {
      if (!insideHome(e.path)) { skipped.push(e.path + '：不在 DSH_HOME 内'); continue; }
      const f = forbidden(e.path);
      if (f) { skipped.push(e.path + '：命中护栏 ' + f); continue; }
      if (!exists(e.path)) { skipped.push(e.path + '：已不存在'); continue; }
      planned.push({ group: g.id, path: e.path, kind: e.kind, bytes: e.bytes, files: e.files });
    }
  }
  if (!planned.length) return { ok: false, error: '全部被护栏挡下', skipped };

  const freedBytes = planned.reduce((a, x) => a + x.bytes, 0);
  if (o.dryRun) return { ok: true, dryRun: true, batch: null, freedBytes, items: planned, skipped };

  const batch = stamp();
  const dir = path.join(trashDir(), batch);
  const items = [];
  let n = 0;
  for (const it of planned) {
    n++;
    const to = path.join(dir, 'items', String(n).padStart(3, '0') + '-' + path.basename(it.path));
    try {
      moveEntry(it.path, to);
      items.push({ from: it.path, to, bytes: it.bytes, files: it.files, group: it.group, kind: it.kind });
    } catch (e) {
      skipped.push(it.path + '：移动失败 ' + (e && e.message ? e.message : String(e)));
    }
  }
  const manifest = {
    batch,
    createdAt: new Date().toISOString(),
    restoreBefore: new Date(Date.now() + PURGE_AFTER_DAYS * 86400000).toISOString(),
    home: dshHome(),
    totals: { bytes: items.reduce((a, x) => a + x.bytes, 0), files: items.reduce((a, x) => a + x.files, 0), entries: items.length },
    items,
    skipped,
  };
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  } catch (e) {
    return { ok: false, error: '腾挪已完成但清单写入失败：' + (e && e.message ? e.message : String(e)), items };
  }
  return { ok: true, dryRun: false, batch, freedBytes: manifest.totals.bytes, items, skipped, restoreBefore: manifest.restoreBefore };
}

export function listBatches() {
  const root = trashDir();
  const out = [];
  if (!exists(root)) return out;
  let dirs = [];
  try { dirs = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return out; }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const m = readJson(path.join(root, d.name, 'manifest.json'), null);
    if (!m) continue;
    // 2026-11-20 审计 P1：批次身份一律用**目录名**，不采信清单里的 batch 字段——
    // 清单是数据不是授权，purge 会拿它 path.join 后 rmSync。非法目录名直接不列。
    if (!BATCH_NAME_RE.test(d.name) || d.name === '.' || d.name === '..') continue;
    out.push({ batch: d.name, createdAt: m.createdAt, ageDays: daysAgo(new Date(m.createdAt).getTime()), bytes: (m.totals && m.totals.bytes) || 0, files: (m.totals && m.totals.files) || 0, entries: (m.totals && m.totals.entries) || 0, restoreBefore: m.restoreBefore });
  }
  out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return out;
}

// 批次名只允许单段：`../..` 这类会让 trashDir() 之外的 manifest 被读、被按它搬文件。
const BATCH_NAME_RE = /^[A-Za-z0-9._-]{1,80}$/;

export function restore(batch) {
  const name = String(batch || '').trim();
  if (!name) return { ok: false, error: '要还原哪个批次？先跑 list' };
  if (!BATCH_NAME_RE.test(name) || name === '.' || name === '..') {
    return { ok: false, error: '非法批次名（只允许单段目录名）：' + name };
  }
  const root = path.resolve(trashDir());
  const dir = path.join(root, name);
  if (path.dirname(path.resolve(dir)) !== root) {
    return { ok: false, error: '批次目录越界：' + name };
  }
  const m = readJson(path.join(dir, 'manifest.json'), null);
  if (!m) return { ok: false, error: '批次不存在或清单损坏：' + name };
  if (!Array.isArray(m.items)) return { ok: false, error: '清单没有 items 数组，拒绝还原：' + name };
  const restored = [];
  const conflicts = [];
  const keep = [];
  for (const it of m.items) {
    // 清单是「数据」，不是「授权」：两端都必须落在本批次目录 / DSH_HOME 内，
    // 且目标位置不能命中护栏。apply() 侧早就有这两道校验，restore 侧此前是裸的。
    const to = path.resolve(String((it && it.to) || ''));
    const from = path.resolve(String((it && it.from) || ''));
    if (to !== dir && to.indexOf(dir + path.sep) !== 0) {
      conflicts.push(String(it && it.to) + '：不在本批次目录内，跳过');
      keep.push(it);
      continue;
    }
    if (!insideHome(from) || forbidden(from)) {
      conflicts.push(String(it && it.from) + '：目标位置越界或命中护栏，跳过');
      keep.push(it);
      continue;
    }
    if (!exists(to)) { keep.push(it); continue; }
    if (exists(from)) { conflicts.push(from + '：原位置已有同名，跳过'); keep.push(it); continue; }
    try {
      moveEntry(it.to, it.from);
      restored.push(it.from);
    } catch (e) {
      conflicts.push(it.from + '：还原失败 ' + (e && e.message ? e.message : String(e)));
      keep.push(it);
    }
  }
  m.items = keep;
  m.totals = { bytes: keep.reduce((a, x) => a + x.bytes, 0), files: keep.reduce((a, x) => a + x.files, 0), entries: keep.length };
  m.lastRestore = { at: new Date().toISOString(), restored: restored.length };
  try {
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2) + '\n', 'utf8');
    if (!keep.length) fs.rmSync(dir, { recursive: true, force: true });
  } catch (e) { /* 清单回写失败不影响已还原的文件 */ }
  return { ok: true, batch: m.batch || String(batch), restored, conflicts };
}

export function purge(opts) {
  const o = opts || {};
  // 2026-11-20 审计 P0：旧写法只做 Number.isFinite，传 -1 就绕过「7 天可还原」直接删光。
  // 下界必须钉死在 PURGE_AFTER_DAYS，不能让调用方（含模型）把保护窗改小。
  const asked = Number(o.olderThanDays);
  const olderThan = Number.isFinite(asked) ? Math.max(PURGE_AFTER_DAYS, asked) : PURGE_AFTER_DAYS;
  const victims = listBatches().filter((b) => b.ageDays !== null && b.ageDays >= olderThan);
  // 二次校验：purge 是唯一不可逆的一步。清单里只要有一项原始路径命中护栏，
  // 整个批次拒绝删除（护栏漏过的历史批次就靠这一层兜住），并如实报出来。
  const candidates = [];
  const refused = [];
  for (const v of victims) {
    // 3) 批次名本身就是路径：只允许单段目录名，且必须在 trash 内（与 restore 同一套判据）。
    const name = String(v.batch || '');
    const dir = path.join(trashDir(), name);
    if (!BATCH_NAME_RE.test(name) || name === '.' || name === '..' || path.dirname(path.resolve(dir)) !== path.resolve(trashDir())) {
      refused.push({ batch: name || '(空)', path: '(非法批次名)', guard: 'batch-name' });
      continue;
    }
    const m = readJson(path.join(dir, 'manifest.json'), null);
    const items = m && Array.isArray(m.items) ? m.items : [];
    let hit = null;
    for (const it of items) {
      const g = forbidden(it && it.from);
      if (g) { hit = { path: it.from, guard: g }; break; }
    }
    if (hit) refused.push({ batch: name, path: hit.path, guard: hit.guard });
    else candidates.push({ v, dir, name });
  }
  if (o.dryRun) return { ok: true, dryRun: true, purged: [], candidates: candidates.map((c) => c.name), refused, bytes: candidates.reduce((a, c) => a + c.v.bytes, 0) };
  const purged = [];
  for (const c of candidates) {
    try { fs.rmSync(c.dir, { recursive: true, force: true }); purged.push(c.name); } catch (e) { /* 下次再试 */ }
  }
  return { ok: true, dryRun: false, purged, refused, bytes: candidates.reduce((a, c) => a + c.v.bytes, 0) };
}

export function renderScan(s) {
  const lines = [];
  lines.push('可清理 ' + fmtBytes(s.totalBytes) + '（安全档 ' + fmtBytes(s.safeBytes) + ' · 需确认 ' + fmtBytes(s.confirmBytes) + '）');
  for (const g of s.groups) {
    // 2026-12-02 反哺 #9(a)：过期回收区单独标出来——它已经过了还原期，处置方式是 purge。
    const tag = g.via === 'purge' ? '[过期·purge]'
      : (g.risk === 'confirm' ? '[需确认]' : (g.risk === 'aged' ? '[按龄]' : '[安全]'));
    lines.push('- ' + tag + ' ' + g.id + ' · ' + g.label + ' · ' + fmtBytes(g.bytes) + ' / ' + g.files + ' 文件');
    lines.push('    ' + g.reason);
  }
  if (!s.groups.length) lines.push('（没有可清理对象）');
  return lines.join('\n');
}
