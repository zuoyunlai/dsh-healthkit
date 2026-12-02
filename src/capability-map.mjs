// 能力域矩阵：把「现在有什么能力、缺什么、缺了怎么补」摊开。
//
// 依据 PLAN-2026-11-16.md §4：
//   · 判定单位是**能力域**（20 个），不是插件名——插件会改名、下架，能力不会。
//   · **六种状态**：present / missing / redundant / degraded / conflicting / unknown。
//     「冗余与冲突同样是缺口」：装了 5 套记忆插件、或者抓取能力被两个实现同时接管，
//     都是缺口，不是「有就万事大吉」。
//   · **补救阶梯固定四级**：配置 → provider → 插件 → 习惯。
//   · **硬规则**：任何指向「装插件」的建议必须写明「为什么只用配置补不上」。
//     写不出这句就不许出这条建议（见 assertPluginAdvice）。
//
// 只读：全部判据来自静态证据；取不到证据时给 unknown，不猜用户需不需要。
import fs from 'node:fs';
import path from 'node:path';

export const STATES = ['present', 'missing', 'redundant', 'degraded', 'conflicting', 'unknown'];

export const STATE_LABEL = {
  present: '有实现',
  missing: '无实现',
  redundant: '多实现',
  degraded: '有实现但失效',
  conflicting: '实现互相冲突',
  unknown: '无法判定',
};

// ---------------------------------------------------------------- 判据采集

// 从 patch 条目的 config 里抠出各域需要的信号。
// patchEntries 已在 collect 阶段采好（含 config），这里不再读盘。
export function deriveSignals(facts) {
  const sig = {
    fetchProviders: [], searchProviders: [], takeovers: [],
    modelProviders: [], modelPolicies: [], compactionAuto: null,
    memoryPlugins: [], memoryLayers: [], permissions: [],
    blockedDomains: [], allowedUrlHosts: [], automationBundles: [],
    profiles: [],
  };
  const profiles = (facts && facts.profiles) || [];
  sig.profiles = profiles.map((p) => p.name);

  for (const p of profiles) {
    const entries = (facts && facts.patchEntries && facts.patchEntries[p.name]) || [];
    if (!Array.isArray(entries)) continue;
    for (const e of entries) {
      const c = e.config || {};
      const name = e.name || e.id;
      if (c.fetchProvider) sig.fetchProviders.push({ profile: p.name, id: e.id, name, provider: c.fetchProvider });
      if (c.searchProvider) sig.searchProviders.push({ profile: p.name, id: e.id, name, provider: c.searchProvider });
      if (c.fetchProviderTakeover === true) sig.takeovers.push({ profile: p.name, id: e.id, name, provider: c.fetchProvider || null });
      if (c.providers && typeof c.providers === 'object') {
        // 2026-11-22（B1）：连模型的**数量**一起带上——判缺口要区分「有模型的 provider」
        // 与「0 模型的空壳 provider」，只留 key 就分不出来。
        sig.modelProviders.push({
          profile: p.name, id: e.id, name,
          list: Object.keys(c.providers).map(function (k) {
            var v = (c.providers[k] && typeof c.providers[k] === 'object') ? c.providers[k] : {};
            return { name: k, models: Array.isArray(v.models) ? v.models.length : 0 };
          }),
        });
      }
      if (Array.isArray(c.modelPolicies)) {
        for (const m of c.modelPolicies) {
          sig.modelPolicies.push({ profile: p.name, provider: m.provider || null, model: m.model || null });
        }
      }
      if (typeof c.auto === 'boolean') sig.compactionAuto = c.auto;
      if (c.memoryTopology && c.memoryTopology.layers) {
        for (const layer of Object.keys(c.memoryTopology.layers)) {
          sig.memoryLayers.push({ profile: p.name, id: e.id, name, layer });
        }
      }
      if (c.defaultPreset || c.presets) {
        // 2026-12-02 反哺 #4：原来写的是 `sig.permission = {...}`——单值覆盖，按 profile 字母序遍历，
        // 最后一个声明了 defaultPreset 的 profile 把前面的全盖掉。实测 desktop 是 danger-full-access
        // （R7a 判 P0），矩阵却显示「默认档位 workspace-write」——同一事实三种说法，根因就在这一行。
        // 改成 per-profile 数组，securityBoundary 逐个看、谁危险点名谁。
        sig.permissions.push({
          profile: p.name,
          defaultPreset: c.defaultPreset || null,
          presets: Object.keys(c.presets || {}),
        });
      }
      if (Array.isArray(c.blockedDomains)) sig.blockedDomains = sig.blockedDomains.concat(c.blockedDomains);
      if (Array.isArray(c.allowedUrlHosts)) sig.allowedUrlHosts = sig.allowedUrlHosts.concat(c.allowedUrlHosts);
    }
    (p.thirdPartyBundles || []).forEach((b) => {
      if (/(automation|schedule|cron)/i.test(b)) sig.automationBundles.push({ profile: p.name, name: b });
    });
    (p.bundles || []).forEach((b) => {
      if (/(memory|chronicle|mnemon|openviking)/i.test(b)) {
        if (!sig.memoryPlugins.some((x) => x.name === b)) sig.memoryPlugins.push({ profile: p.name, name: b });
      }
    });
  }
  return sig;
}

// ---------------------------------------------------------------- 域定义

// re 同时匹配 bundle 名与描述。宁窄勿宽：把「插件市场」误判成「搜索实现」比少报更糟。
const THIRD_RE = {
  search: /(free-search|web search|web-search|search engine|搜索引擎|crawl|scrap)/i,
  browser: /(browser|ego)/i,
  image: /(image-gen|image generation|image gen|文生图)/i,
  vision: /(vision|modlens|ocr|看图|视觉)/i,
  doc: /(office|docx|xlsx|pptx|pdf)/i,
  memory: /(memory|chronicle|mnemon|openviking|recall|记忆)/i,
  remote: /(remote|ssh)/i,
  task: /(automation|schedule|cron|定时)/i,
  theme: /(theme|palette|color|appearance|主题)/i,
  panel: /(sidebar|panel|rightbar|tab)/i,
  market: /(market|awesome|registry|插件市场)/i,
  code: /(git|test|formatter|lint|repo)/i,
  writing: /(lunheng|article|writing|长文|pipeline)/i,
  av: /(tts|voice|speech|audio|video|ffmpeg|语音|视频)/i,
  data: /(table|xlsx|csv|dataframe|chart|plot|visuali|图谱|报表)/i,
  shell: /(shell|bash|niubash|exec|终端)/i,
  persist: /(session|persist|storage|会话.*持久)/i,
};

// 20 个域，与 PLAN §4.1 一一对应。
const DOMAINS = [
  { key: 'model-routing', label: '模型路由', detect: 'modelRouting' },
  { key: 'session-persist', label: '会话持久化', detect: 'sessionPersist' },
  { key: 'file-shell', label: '文件与 shell', detect: 'fileShell' },
  { key: 'web-search', label: '检索（web）', detect: 'webSearch' },
  { key: 'memory-short', label: '记忆（短期）', detect: 'memoryShort' },
  { key: 'memory-long', label: '记忆（长期/项目）', detect: 'memoryLong' },
  { key: 'context-budget', label: '上下文预算', detect: 'contextBudget' },
  { key: 'image-gen', label: '图像生成', detect: 'imageGen' },
  { key: 'vision-ocr', label: '视觉理解 / OCR', detect: 'visionOcr' },
  { key: 'doc-output', label: '文档产出', detect: 'docOutput' },
  { key: 'browser', label: '浏览器自动化', detect: 'browser' },
  { key: 'remote-ssh', label: '远程 / SSH', detect: 'remoteSsh' },
  { key: 'task-orchestration', label: '任务编排', detect: 'taskOrchestration' },
  { key: 'cost-visibility', label: '成本可见性', detect: 'costVisibility' },
  { key: 'security-boundary', label: '安全边界', detect: 'securityBoundary' },
  { key: 'code-engineering', label: '代码工程', detect: 'codeEngineering' },
  { key: 'long-writing', label: '长文写作', detect: 'longWriting' },
  { key: 'av', label: '音视频', detect: 'av' },
  { key: 'data-chart', label: '数据与图表', detect: 'dataChart' },
  { key: 'theme-a11y', label: '主题与可用性', detect: 'themeA11y' },
];

function thirdPartyOf(facts) {
  const out = [];
  for (const p of ((facts && facts.profiles) || [])) {
    for (const b of p.thirdPartyBundles || []) {
      if (!out.some((x) => x.name === b)) out.push({ name: b, profile: p.name });
    }
  }
  return out;
}

function hits(facts, re) {
  return thirdPartyOf(facts).filter((x) => re.test(x.name));
}

// ---------------------------------------------------------------- 判定器
// 每个判定器返回 { status, detail, evidence, extra }

const DETECT = {
  modelRouting(facts, sig) {
    // 2026-11-22 修（B1）：旧判据拿「跨 profile 累加的 provider 数」当分母、拿「策略里出现过的
    // provider 去重数」当分子 —— 两个数不是同一集合（同桌还含声明面之外的账号 provider，同 provider
    // 在 desktop/web 各算一次）。实测得出「声明 10 个，只有 5 个有策略」，实际缺口只有 2 个。
    // 新判据：按 (profile, provider) 同集合比对，缺口 = **声明了模型却没有 modelPolicy** 的 provider；
    // 0 模型的空壳 provider 单列，不算缺口。
    const missing = [];
    const empty = [];
    const policyOnly = [];
    let declaredProviders = 0;
    let declaredModels = 0;
    for (const entry of sig.modelProviders) {
      const pol = new Set(sig.modelPolicies.filter((m) => m.profile === entry.profile && m.provider).map((m) => m.provider));
      for (const item of entry.list) {
        declaredProviders += 1;
        declaredModels += item.models;
        if (pol.has(item.name)) continue;
        if (item.models === 0) empty.push(entry.profile + '/' + item.name);
        else missing.push(entry.profile + '/' + item.name + '（' + item.models + ' 个模型）');
      }
      for (const name of pol) {
        if (!entry.list.some((x) => x.name === name)) policyOnly.push(entry.profile + '/' + name);
      }
    }
    if (!declaredProviders) return { status: 'unknown', detail: '未读到模型 provider 配置', evidence: [] };
    // 2026-12-02 反哺 #5：B1 把「缺压缩策略」判成 degraded（「有实现但失效」）——语义错位。
    // 压缩策略归「上下文预算」域，R13 已经在报覆盖率；模型路由本身只要 provider 声明了模型就是
    // present，静态层面看不出「路由失效」（apiKeyEnv 有没有效要运行时才知道）。
    // 缺策略的 provider 仍点名，但作为附注而不是失效判词。
    const notes = [];
    if (missing.length) notes.push(missing.length + ' 个 provider 缺压缩策略（见 R13）：' + missing.join('、'));
    if (empty.length) notes.push(empty.length + ' 个空壳 provider（0 模型，不计）：' + empty.join('、'));
    if (policyOnly.length) notes.push(policyOnly.length + ' 个策略指向未声明的 provider：' + policyOnly.join('、'));
    return {
      status: 'present',
      detail: declaredProviders + ' 个 provider（' + declaredModels + ' 个模型）可路由' + (notes.length ? '；' + notes.join('；') : ''),
      evidence: sig.modelProviders.map((x) => x.id),
      extra: { declaredProviders, declaredModels, missing, empty, policyOnly },
    };
  },
  sessionPersist(facts, sig) {
    const h = hits(facts, THIRD_RE.persist);
    if (h.length) return { status: 'present', detail: h.map((x) => x.name).join('、'), evidence: [] };
    return { status: 'unknown', detail: '会话持久化由宿主内置承担，静态审计分不出是否挂载', evidence: [] };
  },
  fileShell(facts, sig) {
    const h = hits(facts, THIRD_RE.shell);
    if (h.length >= 2) return { status: 'redundant', detail: h.map((x) => x.name).join('、'), evidence: [] };
    if (h.length === 1) return { status: 'present', detail: h[0].name, evidence: [] };
    return { status: 'unknown', detail: 'shell 由宿主 ops 能力提供，插件层看不到', evidence: [] };
  },
  webSearch(facts, sig) {
    // 2026-11-22 修（B3a）：旧判据「有人 takeover=true 且存在别的 fetchProvider」把**宿主委托给
    // 插件 provider** 的合法接线判成冲突。实测形态：web.fetchProvider = fs-quality-fetch（插件注册的
    // provider）+ 插件 fetchProviderTakeover=true —— 这正是 dsh-free-search README 说的
    // 「官方搜索 + 插件抓取」单入口。真冲突只有两种：① 两个插件都想接管；② 两个实现把
    // fetchProvider 指向了两个不同的 provider。
    const distinctPins = [];
    for (const p of sig.fetchProviders) {
      if (p.provider && !distinctPins.includes(p.provider)) distinctPins.push(p.provider);
    }
    if (sig.takeovers.length >= 2) {
      return {
        status: 'conflicting',
        detail: '两个插件同时声明接管 web.fetchProvider：' + sig.takeovers.map((t) => t.name + '（' + t.id + '）').join('、'),
        evidence: sig.takeovers.map((t) => t.id),
        extra: { takeovers: sig.takeovers },
      };
    }
    if (distinctPins.length >= 2) {
      return {
        status: 'conflicting',
        detail: '两个实现各把 web.fetchProvider 指向不同 provider：' + distinctPins.join('、'),
        evidence: sig.fetchProviders.map((x) => x.id),
        extra: { providers: sig.fetchProviders },
      };
    }
    const pin = distinctPins[0] || null;
    if (sig.takeovers.length || pin) {
      const parts = [];
      if (sig.takeovers.length === 1) parts.push('抓取由 ' + sig.takeovers[0].name + ' 接管（fetchProviderTakeover=true）');
      if (pin) parts.push('web.fetchProvider = ' + pin);
      return { status: 'present', detail: parts.join('；') + '（单入口委托接线，非冲突）', evidence: [] };
    }
    const h = hits(facts, THIRD_RE.search);
    if (h.length >= 2) return { status: 'redundant', detail: h.map((x) => x.name).join('、'), evidence: [] };
    if (h.length === 1) return { status: 'present', detail: h[0].name, evidence: [] };
    return { status: 'missing', detail: '没有搜索/抓取实现', evidence: [] };
  },
  memoryShort(facts, sig) {
    const h = hits(facts, THIRD_RE.memory);
    const n = Math.max(h.length, sig.memoryPlugins.length);
    if (n >= 3) return { status: 'redundant', detail: n + ' 套记忆实现同时挂着，每轮都可能注入', evidence: [], extra: { count: n } };
    if (n === 1) return { status: 'present', detail: h[0] ? h[0].name : sig.memoryPlugins[0].name, evidence: [] };
    if (n === 0) return { status: 'missing', detail: '没有记忆实现', evidence: [] };
    return { status: 'present', detail: n + ' 套记忆实现', evidence: [] };
  },
  memoryLong(facts, sig) {
    const long = sig.memoryPlugins.filter((x) => /(project|index|recall|openviking|mnemon)/i.test(x.name));
    if (long.length >= 3) return { status: 'redundant', detail: long.map((x) => x.name).join('、'), evidence: [] };
    if (long.length === 1) return { status: 'present', detail: long[0].name, evidence: [], plugins: [long[0].name] };
    if (long.length === 0) return { status: 'missing', detail: '没有项目级索引 / recall 工具', evidence: [] };
    return { status: 'present', detail: long.map((x) => x.name).join('、'), evidence: [] };
  },
  contextBudget(facts, sig) {
    if (sig.compactionAuto === null) {
      return { status: 'unknown', detail: '未读到 compaction 配置', evidence: [] };
    }
    const n = sig.modelPolicies.length;
    if (n === 0) return { status: 'degraded', detail: '压缩策略 0 条', evidence: [] };
    return { status: 'present', detail: '压缩策略 ' + n + ' 条（auto=' + sig.compactionAuto + '）', evidence: [] };
  },
  imageGen(facts, sig) {
    const h = hits(facts, THIRD_RE.image);
    if (h.length >= 2) return { status: 'redundant', detail: h.map((x) => x.name).join('、'), evidence: [], plugins: h.map((x) => x.name) };
    if (h.length === 1) return { status: 'present', detail: h[0].name, evidence: [], plugins: [h[0].name] };
    return { status: 'missing', detail: '没有图像生成实现', evidence: [] };
  },
  visionOcr(facts, sig) {
    const h = hits(facts, THIRD_RE.vision);
    if (h.length >= 2) return { status: 'redundant', detail: h.map((x) => x.name).join('、'), evidence: [], plugins: h.map((x) => x.name) };
    if (h.length === 1) return { status: 'present', detail: h[0].name, evidence: [], plugins: [h[0].name] };
    return { status: 'missing', detail: '没有视觉/OCR 实现', evidence: [] };
  },
  docOutput(facts, sig) {
    const h = hits(facts, THIRD_RE.doc);
    if (h.length >= 2) return { status: 'redundant', detail: h.map((x) => x.name).join('、'), evidence: [] };
    if (h.length === 1) return { status: 'present', detail: h[0].name, evidence: [] };
    return { status: 'present', detail: '宿主自带 office 类 skill，插件层不需要补', evidence: [] };
  },
  browser(facts, sig) {
    const h = hits(facts, THIRD_RE.browser);
    if (h.length >= 2) return { status: 'redundant', detail: h.map((x) => x.name).join('、'), evidence: [] };
    if (h.length === 1) return { status: 'present', detail: h[0].name, evidence: [] };
    return { status: 'missing', detail: '没有浏览器自动化实现', evidence: [] };
  },
  remoteSsh(facts, sig) {
    const h = hits(facts, THIRD_RE.remote);
    const machines = (facts && facts.machines) || [];
    if (h.length && machines.length) return { status: 'present', detail: h[0].name + '（已注册机器 ' + machines.length + ' 台）', evidence: [] };
    if (h.length) return { status: 'degraded', detail: h[0].name + ' 已装但没有可用机器注册', evidence: [] };
    return { status: 'missing', detail: '没有远程工作区实现', evidence: [] };
  },
  taskOrchestration(facts, sig) {
    const h = hits(facts, THIRD_RE.task);
    if (h.length) return { status: 'present', detail: h.map((x) => x.name).join('、'), evidence: [] };
    if (sig.automationBundles.length) return { status: 'present', detail: sig.automationBundles.map((x) => x.name).join('、'), evidence: [] };
    return { status: 'unknown', detail: '定时任务由宿主 automation 服务承担，静态审计看不到', evidence: [] };
  },
  costVisibility(facts, sig) {
    const c = (facts && facts.costTracker) || null;
    // 2026-12-02 反哺 #5：「未发现成本记账文件」是**没有实现**（missing），不是「有实现但失效」（degraded）。
    // 六态里 degraded 的定义是「装了不顶用」，这里连装都没装。
    if (!c) return { status: 'missing', detail: '未发现成本记账文件', evidence: [] };
    if (typeof c.ageDays === 'number' && c.ageDays > 3) {
      return { status: 'degraded', detail: '记账文件已停更 ' + c.ageDays + ' 天', evidence: [c.file] };
    }
    return { status: 'present', detail: '记账 ' + (c.ageDays === null ? '时间未知' : c.ageDays + ' 天前更新'), evidence: [c.file] };
  },
  securityBoundary(facts, sig) {
    if (!sig.permissions.length) return { status: 'unknown', detail: '未读到权限预设配置', evidence: [] };
    const blocked = sig.blockedDomains.length, allowed = sig.allowedUrlHosts.length;
    const summary = sig.permissions.map((p) => p.profile + '=' + (p.defaultPreset || '未声明')).join('、');
    // 2026-12-02 反哺 #4：任一 profile 开了 danger-full-access 就是它自己的 P0（R7a），矩阵必须点名。
    const risky = sig.permissions.filter((p) => p.defaultPreset === 'danger-full-access');
    if (risky.length) {
      return {
        status: 'degraded',
        detail: '默认档位 = danger-full-access（' + risky.map((p) => p.profile).join('、') + '）；各 profile：' + summary +
          ' · 域名黑名单 ' + blocked + ' / 白名单 ' + allowed,
        evidence: [],
        extra: { risky: risky.map((p) => p.profile), profiles: summary },
      };
    }
    return {
      status: 'present',
      detail: '各 profile 默认档位：' + summary + ' · 域名黑名单 ' + blocked + ' / 白名单 ' + allowed,
      evidence: [],
      extra: { profiles: summary },
    };
  },
  codeEngineering(facts, sig) {
    const h = hits(facts, THIRD_RE.code);
    if (h.length >= 2) return { status: 'redundant', detail: h.map((x) => x.name).join('、'), evidence: [] };
    if (h.length === 1) return { status: 'present', detail: h[0].name, evidence: [] };
    return { status: 'unknown', detail: 'git/测试能力由宿主与 CLI 提供，插件层分不出', evidence: [] };
  },
  longWriting(facts, sig) {
    const h = hits(facts, THIRD_RE.writing);
    if (h.length >= 2) return { status: 'redundant', detail: h.map((x) => x.name).join('、'), evidence: [] };
    if (h.length === 1) return { status: 'present', detail: h[0].name, evidence: [] };
    return { status: 'missing', detail: '没有长文写作流水线', evidence: [] };
  },
  av(facts, sig) {
    const h = hits(facts, THIRD_RE.av);
    if (h.length >= 2) return { status: 'redundant', detail: h.map((x) => x.name).join('、'), evidence: [] };
    if (h.length === 1) return { status: 'present', detail: h[0].name, evidence: [] };
    return { status: 'missing', detail: '没有音视频实现', evidence: [] };
  },
  dataChart(facts, sig) {
    const h = hits(facts, THIRD_RE.data);
    if (h.length >= 2) return { status: 'redundant', detail: h.map((x) => x.name).join('、'), evidence: [] };
    if (h.length === 1) return { status: 'present', detail: h[0].name, evidence: [] };
    return { status: 'unknown', detail: '表格/图表能力可能由宿主 skill 提供，静态审计分不出', evidence: [] };
  },
  themeA11y(facts, sig) {
    // 2026-11-22 修（B3c）：原来把 theme 命中数 + panel 命中数相加，>=3 就判 redundant，
    // 于是「配色 + 侧栏增强 + 右侧导航」三个分工不同的插件被算成重复。面板类是否重复要看
    // 它自己那一族（audit_trim 的组冗余另判），不该并进主题域。
    const h = hits(facts, THIRD_RE.theme);
    if (h.length >= 2) return { status: 'redundant', detail: h.map((x) => x.name).join('、'), evidence: [] };
    if (h.length === 1) return { status: 'present', detail: h[0].name, evidence: [] };
    return { status: 'missing', detail: '没有主题插件', evidence: [] };
  },
};

export function buildMatrix(facts) {
  const sig = deriveSignals(facts);
  const rows = DOMAINS.map(function (d) {
    const r = DETECT[d.detect](facts, sig);
    return {
      key: d.key,
      label: d.label,
      status: r.status,
      detail: r.detail || '',
      evidence: r.evidence || [],
      extra: r.extra || null,
      // 相关实现名：面板与工具展示用。没有就空数组（不猜）。
      plugins: r.plugins || [],
    };
  });
  const byStatus = {};
  for (const s of STATES) byStatus[s] = 0;
  rows.forEach((r) => { byStatus[r.status] = (byStatus[r.status] || 0) + 1; });
  return { rows, byStatus, signals: sig };
}

// ---------------------------------------------------------------- 补救阶梯

// 「为什么只用配置补不上」——硬规则：写不出这句，就不许出「装插件」这条建议。
export function assertPluginAdvice(row, advice) {
  if (!/装插件|按关键词搜/.test(advice)) return true;
  // 「为什么只用配置补不上」有多种等价说法，逐一列出而不是死抠一个字：
  //   补不上 / 无法 / 已足够 / 不是问题 / 都试过 / 都排查过 / 收不干净 / 定不下
  // 目的是拦住「上来就让你装插件」，而不是拦住文案措辞。
  return /补不上|无法|已足够|不是问题|都试过|都排查过|收不干净|定不下|补不了|不足以断言|先人工确认|静态.{0,4}看不到/.test(advice);
}

export function ladderOf(row) {
  const L = [];
  const gap = row.status;
  if (gap === 'present') {
    return ['已有一个实现：保持现状即可；要换实现时再评估'];
  }
  if (gap === 'redundant') {
    L.push('① 配置层：确认这几条是不是都真的在用（cordis.patch.yml 里有 disabled / enabled 的可以关掉不用的）');
    L.push('② provider 层：若其中有 @deepseek-ai/* 的，优先留内置那条，第三方作为补充');
    L.push('③ 插件层：先别装。多实现本身不是问题，抢同一工具位才是——跑 audit_capabilities mode=trim 看谁是主力');
    L.push('④ 习惯层：给「什么时候用哪个」定一条默认路径，别每轮都靠现场挑');
    return L;
  }
  if (gap === 'conflicting') {
    L.push('① 配置层：两个实现同时生效通常是一个配置没收干净——先看能不能只留一个（这是最省事的一步）');
    L.push('② provider 层：确认宿主 provider 与插件 provider 谁是当前唯一入口');
    L.push('③ 插件层：配置层收不干净、provider 层也定不下唯一入口时才考虑卸掉其中一个（卸载不可逆，先跑 audit_capabilities mode=trim 看代价）');
    L.push('④ 习惯层：明确「抓取走宿主还是走插件」，避免两套结果混着信');
    return L;
  }
  if (gap === 'degraded') {
    L.push('① 配置层：装了但失效通常是配置过期（凭据/路径/策略没跟上）——先查配置');
    L.push('② provider 层：补凭据、换路由，让它重新可用');
    L.push('③ 插件层：配置层与 provider 层都试过仍失效，才考虑换实现（此时才轮到装插件）');
    L.push('④ 习惯层：给失效能力定一个兜底路径（比如记账停了先用别处记）');
    return L;
  }
  if (gap === 'unknown') {
    L.push('① 配置层：静态审计取不到证据，请到设置页或用对应工具人工确认');
    L.push('② provider 层：确认宿主是否已内置这项能力');
    L.push('③ 插件层：静态审计看不到证据，不足以断言缺失；先人工确认，确实没有再考虑装插件——先跑 --capabilities 看完整矩阵');
    L.push('④ 习惯层：这项能力不一定需要，缺了未必是问题');
    return L;
  }
  // missing
  L.push('① 配置层：先确认是不是已经装了但没启用（profile 的 package.json / cordis.patch.yml）');
  L.push('② provider 层：看 @deepseek-ai/* 里有没有现成的，装了不用额外插件');
  L.push('③ 插件层：配置层与 provider 层都排查过仍无实现（这正是本状态的前提），才考虑装插件——按关键词搜；装前先看它声明的 peer 版本是否匹配当前 DSH');
  L.push('④ 习惯层：没有这项能力也能活，先确认它对你是不是真需求');
  return L;
}

export function renderMatrix(m) {
  const L = [];
  const s = m.byStatus;
  L.push('能力域 ' + m.rows.length + ' 个：' +
    '有实现 ' + s.present + ' / 多实现 ' + s.redundant + ' / 冲突 ' + s.conflicting +
    ' / 失效 ' + s.degraded + ' / 无实现 ' + s.missing + ' / 无法判定 ' + s.unknown);
  L.push('');
  const order = ['conflicting', 'degraded', 'redundant', 'missing', 'unknown', 'present'];
  const titles = {
    conflicting: '互相冲突（最该看：两个实现抢同一位置）',
    degraded: '有实现但失效（装了不顶用）',
    redundant: '多实现（占工具位）',
    missing: '无实现（未必需要，先看阶梯）',
    unknown: '无法判定（静态审计看不到）',
    present: '有实现',
  };
  for (const k of order) {
    const list = m.rows.filter((r) => r.status === k);
    if (!list.length) continue;
    L.push('【' + titles[k] + '】');
    for (const r of list) {
      L.push('  · ' + r.label + '（' + STATE_LABEL[r.status] + '）：' + r.detail);
      if (r.status !== 'present') {
        for (const line of ladderOf(r)) {
          if (!assertPluginAdvice(r, line)) {
            L.push('    [阶梯违规] ' + line);
            continue;
          }
          L.push('    ' + line);
        }
      }
    }
    L.push('');
  }
  L.push('说明：missing / unknown 只表示「当前看不到实现」，不代表你该装。阶梯刻意把配置与宿主内置排在装插件前面。');
  return L.join('\n');
}
