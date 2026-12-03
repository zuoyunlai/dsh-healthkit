// 「照抄清单」：把 measured 里已经算好的数据，渲染成用户能直接执行的**动作**。
//
// 2026-12-03 加这一层的理由（用户问「有没有必要做一键修复」）：
// 诉求的真实来源不是「懒得一条条修」，而是「每条都要我自己翻文件定位」。实测 fixHint 只给方向：
//   R3  → 「删除这些条目」        ← 哪几条？在哪个 section？
//   R3b → 「改成实装版本」        ← 改成什么版本？
//   R19 → 「把散件归档到 _archive」← 哪 6 个散件？
// 而 measured 里 dead/stale/strayHtml 全都算好了。
//
// 设计边界（刻意）：
//   · **只渲染，不写文件**。本插件仍然只读；用户照抄或自己判断。
//   · **没有唯一解时不编**：kind=decide / inspect 不产出「照抄行」，只说明要定什么。
//   · 不按规则号硬编码「改哪个 YAML」（那是 R3/R3b 的 where 字段负责），这里只做渲染。

export const ACTION_SCHEMA = 'dsh-healthkit/action/v1';

// `pkg@old` → `pkg@installed`。scoped 包（@scope/name@1.2.3）用 lastIndexOf 才切得对。
export function bumpEntry(entry, installed) {
  const s = String(entry || '');
  const at = s.lastIndexOf('@');
  if (at <= 0) return s + '@' + installed;
  return s.slice(0, at) + '@' + installed;
}

function fileOf(finding) {
  const ev = (finding && finding.evidence) || [];
  return ev.length ? String(ev[0]) : null;
}

function list(items, cap) {
  return (Array.isArray(items) ? items : []).slice(0, cap || 40).map(String);
}

// 返回 { schema, ruleId, kind, file, where, items, note, options }
// kind: delete-lines | replace-lines | archive | decide | inspect | none
export function actionOf(finding) {
  const f = finding || {};
  const m = f.measured || {};
  const id = String(f.ruleId || '');
  const base = { schema: ACTION_SCHEMA, ruleId: id, file: fileOf(f), where: m.where || null, note: null, options: null,
    // items 永远存在：renderActionLines 的各分支都读它，缺字段会让 explain 崩在「安全配置」这类
    // 没有条目清单的规则上（2026-12-03 实测：R7a 触发 TypeError）。
    items: [] };

  if (id === 'R3') {
    return Object.assign(base, {
      kind: 'delete-lines',
      where: m.where || 'minimumReleaseAgeExclude',
      items: list(m.dead),
      note: '这些包没装，豁免它们零收益、纯风险。',
    });
  }
  if (id === 'R3b') {
    return Object.assign(base, {
      kind: 'replace-lines',
      where: m.where || 'minimumReleaseAgeExclude',
      items: (Array.isArray(m.stale) ? m.stale : []).slice(0, 40).map(function (s) {
        return { from: String(s.entry || ''), to: bumpEntry(s.entry, s.installed) };
      }),
      note: '改成实装版本；不想豁免就删掉那一行。',
    });
  }
  if (id === 'R4') {
    return Object.assign(base, {
      kind: 'archive',
      items: list(m.files),
      note: '先垫一份再删；回收区可还原（audit_clean mode=preview 能一起看）。',
    });
  }
  if (id === 'R19') {
    const items = [];
    list(m.strayHtml).forEach(function (x) { items.push(x); });
    list(m.underscoreNames).forEach(function (x) { items.push(x); });
    return Object.assign(base, {
      kind: 'archive',
      items: items,
      note: (m.pluginRepos && m.pluginRepos.length)
        ? '插件仓不在这张单子里——它们不是垃圾（见 R19b）。'
        : '这些是工作区根目录的散件，属于你的文件，归档前请自己确认一遍。',
    });
  }
  if (id === 'R19b') {
    return Object.assign(base, {
      kind: 'inspect',
      items: list(m.dirs),
      note: '开发中的插件仓，不是垃圾。真实风险只在 profile 用 file:/link: 指向它们（见 R22）。',
    });
  }
  if (id === 'R1') {
    return Object.assign(base, {
      kind: 'decide',
      items: list(m.packages),
      options: ['加回该 profile 的 dsh.profile.bundles', '卸载（重新启用需重装）'],
      note: '要不要保留是你的事——这里只把候选点出来。',
    });
  }
  if (id === 'R6') {
    return Object.assign(base, {
      kind: 'decide',
      items: list(m.profiles),
      options: ['以其中一份为准，用 sync-providers.mjs --write 同步', '抽到 home 层'],
      note: '各 profile 的 providers 段不一致，以哪个为准得你定。',
    });
  }
  if (id === 'R7a' || id === 'R7b' || id === 'R7') {
    return Object.assign(base, {
      kind: 'inspect',
      where: 'permission（cordis.patch.yml）',
      note: '改 defaultPreset 与该 preset 的 approval 即可；这是你的选择，不是待修项。',
    });
  }
  if (id === 'R8' || id === 'R10') {
    return Object.assign(base, { kind: 'inspect', note: '安全配置类：只提醒，改不改由你。' });
  }
  if (id === 'R23') {
    // 唯一解：给每个包补 dsh.bundle。没有它宿主静默跳过——这是本插件最能「一句话修好」的规则。
    const bundles = list(m.bundles);
    return Object.assign(base, {
      kind: 'patch-manifest',
      items: bundles.map(function (b) {
        return { bundle: b, file: installPathOf(base.file, b) };
      }),
      note: '在这些包的 package.json 里加 "dsh": { "bundle": "./cordis.patch.yml" }（路径按包内实际 patch 文件名）；没有它宿主不报错、但插件不生效。',
    });
  }
  if (id === 'R25') {
    const missing = list(m.missingFromDeps).concat(list(m.notInstalled));
    return Object.assign(base, {
      kind: 'decide',
      items: missing,
      options: ['把它们安装/加回 dependencies', '从该 profile 的 dsh.profile.bundles 里移除'],
      note: '宿主会静默跳过这些声明的 bundle——你以为在跑，其实没加载。',
    });
  }
  if (id === 'R22') {
    const broken = Array.isArray(m.broken) ? m.broken : [];
    return Object.assign(base, {
      kind: 'decide',
      where: 'dependencies（file:/link: 的 spec）',
      items: broken.map(function (x) { return String(x.dep || '') + '  (' + String(x.spec || '') + ')'; }),
      options: ['把目录恢复回来（例如把开发仓迁回原路径）', '改 dependencies 里的 spec 指向真实路径'],
      note: '目标不存在时宿主解析失败，对应 bundle 会被静默跳过；其中 ' + broken.length + ' 个依赖受影响。',
    });
  }
  if (id === 'R2c') {
    // 给不出「改哪一行」——但能给 YAML 的报错原文，比「解析失败」有用。
    return Object.assign(base, {
      kind: 'inspect',
      where: 'cordis.patch.yml',
      items: m.error ? [String(m.error)] : [],
      note: '按报错定位到那一行；改完用 audit_gate mode=boot 先验，别直接重启。',
    });
  }
  if (id === 'R16') {
    return Object.assign(base, {
      kind: 'decide',
      items: list(m.bundles),
      options: ['定一套主用，其余从 profile.bundles 里关掉', '保留但要接受每轮固定注入的开销'],
      note: (typeof m.fixedInjectionTokens === 'number')
        ? '每轮固定注入 ≈ ' + m.fixedInjectionTokens + ' tokens（system+developer 估算）；关掉其余能省下的具体数额要按插件逐个关掉复测。'
        : '拿不到 token 实测；先跑 audit mode=run live=true 让它算一次。',
    });
  }
  // 其余规则：给不出唯一动作就当没有（宁可空着，也不编一个操作步骤）
  return Object.assign(base, { kind: 'none', items: [] });
}

// findings 列表用的一行摘要（没有唯一动作时返回空串，让调用方决定不显示）
export function actionSummary(finding) {
  const a = actionOf(finding);
  const n = (a.items || []).length;
  if (a.kind === 'delete-lines') return '删 ' + n + ' 行（' + a.where + '）' + (n ? '：' + a.items[0] : '');
  if (a.kind === 'replace-lines') {
    const first = a.items[0];
    // 一行里把「哪个包、从什么版本到什么版本」说清；作用域省掉，包名不重复。
    return '改 ' + n + ' 行（' + a.where + '）' + (first
      ? '：' + shortPkg(nameOf(first.from)) + ' ' + verOf(first.from) + ' → ' + verOf(first.to)
      : '');
  }
  if (a.kind === 'archive') return '归档 ' + n + ' 个' + (n ? '：' + a.items.slice(0, 3).join('、') : '');
  if (a.kind === 'patch-manifest') return '补 dsh.bundle：' + n + ' 个包的 package.json';
  if (a.kind === 'decide') return '待你定 ' + n + ' 个：' + a.items.slice(0, 3).join('、');
  return '';
}

// `@scope/name@1.2.3` → `name@1.2.3`（列表里省掉作用域，够认）
function nameOf(s) { const str = String(s || ''); const at = str.lastIndexOf('@'); return at > 0 ? str.slice(0, at) : str; }
function verOf(s) { const str = String(s || ''); const at = str.lastIndexOf('@'); return at > 0 ? str.slice(at + 1) : ''; }
// 由 profile/package.json 推出包的安装路径。只拼字符串，不读文件（这一层必须保持只读）。
function installPathOf(profilePkg, bundle) {
  if (!profilePkg) return null;
  const dir = String(profilePkg).replace(/[\\/][^\\/]+$/, '');
  return dir + '/node_modules/' + String(bundle) + '/package.json';
}
function shortPkg(s) {
  const str = String(s || '');
  const at = str.indexOf('/');
  return str.charAt(0) === '@' && at > 0 ? str.slice(at + 1) : str;
}

// explain 用的多行文本。只渲染有唯一动作的 kind；decide/inspect 只给「要定什么」。
export function renderActionLines(finding) {
  const a = actionOf(finding);
  if (a.kind === 'none') return [];
  const L = [];
  L.push('— 照抄清单 —');
  if (a.file) L.push('文件：' + a.file);
  if (a.where) L.push('位置：' + a.where);
  if (a.note) L.push('说明：' + a.note);

  if (a.kind === 'delete-lines') {
    L.push('动作：删除这 ' + a.items.length + ' 行');
    a.items.forEach(function (x) { L.push('  - "' + x + '"'); });
  } else if (a.kind === 'replace-lines') {
    L.push('动作：改这 ' + a.items.length + ' 行（旧 → 新）');
    a.items.forEach(function (x) { L.push('  ' + x.from + '  →  ' + x.to); });
  } else if (a.kind === 'archive') {
    L.push('动作：把这 ' + a.items.length + ' 个移到归档目录（确认后再删）');
    a.items.forEach(function (x) { L.push('  ' + x); });
  } else if (a.kind === 'patch-manifest') {
    L.push('动作：给这 ' + a.items.length + ' 个包的 package.json 补字段');
    L.push('  "dsh": { "bundle": "./cordis.patch.yml" }');
    a.items.forEach(function (x) {
      L.push('  ' + (x.file || x.bundle));
    });
  } else if (a.kind === 'decide') {
    L.push('要你定的 ' + a.items.length + ' 个：');
    a.items.forEach(function (x) { L.push('  ' + x); });
    if (a.options) {
      L.push('可选：');
      a.options.forEach(function (x, i) { L.push('  ' + (i + 1) + ') ' + x); });
    }
  } else if (a.kind === 'inspect') {
    if (a.items.length) {
      L.push('涉及 ' + a.items.length + ' 项：');
      a.items.forEach(function (x) { L.push('  ' + x); });
    }
    L.push('没有唯一动作（安全配置/开发仓这类），要改请自己判断。');
  }
  return L;
}
