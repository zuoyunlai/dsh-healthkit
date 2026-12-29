// B2：规则层只读采集层交来的事实，不再碰文件系统（守门测试见 test/layering.mjs）。

// 2026-12-03：R3/R3b 的 YAML 锚点。写在配置文件里的 section 名——用户需要它才能定位到行。
const EXCLUDE_KEY = 'minimumReleaseAgeExclude';

function fpOf(o) {
  var m = o.measured || {};
  // 审计反哺 V03：退役只该静音它自己。多实例规则（R13 跨 profile、R17 跨目录、R22 跨 profile）
  // 必须在 measured 里带标识（profile/dir/dep），否则 fp 退化成裸规则号，退役一条会静音一串。
  // 2026-11-20 审计 P2：profile 必须优先于 packages[0]。旧顺序让 R1 的 fp 变成
  // 「第一个未启用包名」——用户删掉首包、其余仍在时 fp 变了，验回会把旧目标记成「真修好」。
  var tail = m.tag || m.dir || m.profile || (m.packages && m.packages[0]) || (m.stale && m.stale[0] && m.stale[0].entry) || (m.dead && m.dead[0]) || (m.broken && m.broken[0] && m.broken[0].dep) || '';
  return o.ruleId + (tail ? '#' + String(tail).slice(0, 60) : '');
}

function F(o) {
  return { id: o.id, ruleId: o.ruleId, dimension: o.dimension, severity: o.severity, title: o.title,
    evidence: o.evidence || [], measured: o.measured || {}, confidence: o.confidence || 'MEASURED', advisory: o.advisory === true,
    // 2026-11-20 审计 P2：F() 一直吞掉 target，而 toolface 的 findings/plan 都在读它，
    // 于是「位置」列恒为空。没有显式 target 时用 profile 兜底。
    target: o.target || ((o.measured && o.measured.profile) ? String(o.measured.profile) : ''),
    fixHint: o.fixHint || null, fp: o.fp || fpOf(o) };
}
// id 归一化：市场记录用完整包名，patch 行用短 id，两边都要能对上同一个包。
// 去 scope（@scope/pkg → pkg）、去 dsh- 前缀、小写；空串返回 ''（不参与匹配，避免空对空）。
function normId(s) {
  var t = String(s == null ? '' : s).trim().toLowerCase();
  if (!t) return '';
  if (t.charAt(0) === '@') {
    var i = t.indexOf('/');
    if (i !== -1) t = t.slice(i + 1);
  }
  if (t.indexOf('dsh-') === 0) t = t.slice(4);
  return t;
}

export function runRules(facts, allowlist) {
  var out = [];
  var cfg = allowlist || {};
  // 审计反哺 V05：降级不许崩（§16.3「删采集源出 UNKNOWN 而非崩」）。
  // collect 是这些字段的唯一供应商，但宿主升级/文件缺失可能让个别字段缺席——
  // 规则层入口对关键字段做默认化，缺了按「没有」处理，不抛 TypeError。
  (facts.profiles || []).forEach(function (p) {
    if (!Array.isArray(p.deps)) p.deps = [];
    if (!Array.isArray(p.bundles)) p.bundles = [];
    if (!Array.isArray(p.thirdPartyBundles)) p.thirdPartyBundles = [];
    if (!Array.isArray(p.depsNotBundled)) p.depsNotBundled = [];
    if (!Array.isArray(p.depsNotBundledRaw)) p.depsNotBundledRaw = [];
    if (!Array.isArray(p.marketDisabled)) p.marketDisabled = [];
    if (!Array.isArray(p.bakFiles)) p.bakFiles = [];
    if (!Array.isArray(p.localDeps)) p.localDeps = [];
    if (!p.installed || typeof p.installed !== 'object') p.installed = {};
    if (!p.depSpecs || typeof p.depSpecs !== 'object') p.depSpecs = {};
  });
  if (!facts.logs || typeof facts.logs !== 'object') facts.logs = {};
  if (!facts.patchEntries || typeof facts.patchEntries !== 'object') facts.patchEntries = {};
  if (!facts.exclusions || typeof facts.exclusions !== 'object') facts.exclusions = {};
  if (!Array.isArray(facts.profileErrors)) facts.profileErrors = [];
  if (!Array.isArray(facts.disk)) facts.disk = [];
  if (!Array.isArray(facts.engineAssets)) facts.engineAssets = [];
  var allow = cfg.depsNotBundled || {};

  for (var i = 0; i < facts.profiles.length; i++) {
    var p = facts.profiles[i];

    // 2026-11-20 反哺 P1：《停用 ≠ 该卸载》。
    // 市场停用只把包从 bundles 摘掉、依赖留着（启用时再加回）。旧版一律判
    // 「装了但未挂载」P1 并给 `dsh plugin remove`——照着修就把用户主动保留的插件删了，
    // 重新启用还得重装。所以先按「用户停用」解释并降噪，剩下的才按未启用报。
    // 2026-11-21 修（停用记录认不出）：市场 state.json 记的是**完整包名**
    // （@yolk_vat-y/dsh-project-memory），patch 行 id 是**短 id**（project-memory）。
    // 旧实现按原样精确比，于是自己停用的包仍被报成「装了但未启用」/
    // 「disabled 指向的包不在依赖里」。现在两边都过一遍 normId 再比。
    var disabledNames = Array.isArray(p.marketDisabled) ? p.marketDisabled : [];
    var disabledKeys = disabledNames.map(normId);
    var isIntent = function (name) {
      if (disabledNames.indexOf(name) !== -1) return true;
      var k = normId(name);
      return !!k && disabledKeys.indexOf(k) !== -1;
    };
    var realNotBundled = p.depsNotBundled.filter(function (d) { return !allow[d] && !isIntent(d); });
    var intentNotBundled = p.depsNotBundledRaw.filter(function (d) { return !allow[d] && isIntent(d); });
    if (intentNotBundled.length) out.push(F({ ruleId: 'R1b', dimension: 'consistency', severity: 'INFO',
      title: '按你的停用选择未挂载 ' + intentNotBundled.length + ' 个（' + p.name + '）：符合预期',
      evidence: [p.dir + '/package.json', p.dir + '/.dsh-market/state.json'],
      measured: { count: intentNotBundled.length, packages: intentNotBundled, profile: p.name },
      confidence: 'MEASURED',
      fixHint: '不用改。停用但没卸载会继续占磁盘；要收回空间再卸载（重新启用需重装）。' }));
    // 2026-12-03（用户提问触发）：「装了未启用」判 P1 太严，而且多 profile 下完全正常。
    // 修法两点：
    //   ① 只在「**所有** profile 都没启用」时才算「装了但从未启用」；
    //      只在某个 profile 缺、别的 profile 在用 → INFO（这正是多 profile 的用法：
    //      desktop 用主题、web 不用）。
    //   ② R1 从 P1 降为 P2，并从 FAULT_RULES 移出——它不影响「能不能加载」
    //      （插件本来就没声明要加载），只是「声明一致性」问题。真故障是 R25
    //      （声明了 bundle 但没装 → 宿主静默跳过）。
    var enabledElsewhere = function (name) {
      return facts.profiles.some(function (q) {
        return q.name !== p.name && Array.isArray(q.bundles) && q.bundles.indexOf(name) !== -1;
      });
    };
    var partialNotBundled = realNotBundled.filter(function (d) { return enabledElsewhere(d); });
    var neverNotBundled = realNotBundled.filter(function (d) { return !enabledElsewhere(d); });
    if (partialNotBundled.length) out.push(F({ ruleId: 'R1c', dimension: 'consistency', severity: 'INFO',
      title: '本 profile 未启用、其他 profile 在用 ' + partialNotBundled.length + ' 个（' + p.name + '）：符合多 profile 配置',
      evidence: [p.dir + '/package.json'], measured: { count: partialNotBundled.length, packages: partialNotBundled, profile: p.name },
      confidence: 'MEASURED',
      fixHint: '不用改。如果这个 profile 也想要，把包加回它的 dsh.profile.bundles；不需要就保持现状。' }));
    if (neverNotBundled.length) out.push(F({ ruleId: 'R1', dimension: 'consistency', severity: 'P2',
      title: '装了但从未在任何 profile 启用 ' + neverNotBundled.length + ' 个（' + p.name + '）',
      evidence: [p.dir + '/package.json'], measured: { count: neverNotBundled.length, packages: neverNotBundled, profile: p.name },
      // 市场停用记录读不到时，「未启用」可能包含未记录的主动停用 → 不许当成已证故障
      confidence: p.marketStateReadable === true ? 'MEASURED' : 'MEDIUM',
      fixHint: 'L3-plan: 先确认这些包是否还需要。需要 → 加回 dsh.profile.bundles；确认不再需要 → 再卸载（停用/移除后重新启用需重装）：' + neverNotBundled.join(' ') }));

    // 2026-11-20 审计 P1：声明了 bundle 但没装 / 不在 dependencies 时，宿主会**静默跳过**它。
    // 这正是本插件「升级后插件还在不在跑」的核心卖点，评分面此前完全看不见（只有 audit_boot 报）；
    // 采集层早就算好了 bundlesMissingFromDeps，却一直没人引用。
    var missingBundles = Array.isArray(p.bundlesMissingFromDeps) ? p.bundlesMissingFromDeps : [];
    var notInstalled = (p.thirdPartyBundles || []).filter(function (b) {
      return (p.deps || []).indexOf(b) !== -1 && p.installed && p.installed[b] === null;
    });
    if (missingBundles.length || notInstalled.length) {
      out.push(F({ ruleId: 'R25', dimension: 'reliability', severity: 'P1',
        title: '声明的 bundle 未安装或不在依赖里 ' + (missingBundles.length + notInstalled.length) + ' 个（' + p.name + '）：宿主会静默跳过',
        evidence: [p.dir + '/package.json'],
        measured: { missingFromDeps: missingBundles, notInstalled: notInstalled, profile: p.name },
        fixHint: 'L3-plan: 补装这些包（dsh plugin --profile ' + p.name + ' add <pkg>），或从 dsh.profile.bundles 删掉；在此之前它们不会加载' }));
    }

    var entries = facts.patchEntries[p.name];
    if (Array.isArray(entries)) {
      var coreIds = entries.filter(function (e) { return e.name && e.name.indexOf('@deepseek-ai/') === 0; }).map(function (e) { return e.id; });
      var disabledIds = entries.filter(function (e) { return e.disabled; }).map(function (e) { return e.id; });
      // id ≠ npm 包名：只能按已知映射对账，对不上就保留「疑似」，不猜。
      // 市场停用记录里的包（可能已卸载）会留下 disabled 条目——那是用户的开关记录，
      // 删条目等于撤销记录，所以先摘出来，不进「疑似空转」。
      // 2026-11-21：与上面 R1 共用同一套归一化，短 id↔完整包名不再认不出。
      var isIntentRecord = isIntent;
      var suspicious = disabledIds.filter(function (id) {
        if (coreIds.indexOf(id) !== -1) return false;
        if (isIntentRecord(id)) return false;
        if (facts.bundleIndex) return !((facts.bundleIndex.idToBundles || {})[id]);
        if ((cfg.corePatchIds || []).indexOf(id) !== -1) return false;
        var guesses = [id, '@michengai/' + id, '@deepseek-ai/' + id];
        return guesses.every(function (g) { return !p.deps.includes(g); });
      });
      var intentRecords = disabledIds.filter(isIntentRecord);
      if (suspicious.length) out.push(F({ ruleId: 'R2', dimension: 'consistency', severity: 'P2',
        title: 'disabled 指向的包不在依赖里（疑似空转） ' + suspicious.length + ' 条',
        evidence: [p.dir + '/' + (p.patchFile || 'cordis.patch.yml')], measured: { suspicious: suspicious, profile: p.name },
        confidence: facts.bundleIndex ? 'MEASURED' : 'MEDIUM',
        fixHint: '先确认这些 id 是否真的不存在于组合树，再删条目（不要凭猜删）；如果它是你主动停用的记录，保留它，删了等于撤销记录' }));
      if (intentRecords.length) out.push(F({ ruleId: 'R2b', dimension: 'consistency', severity: 'INFO',
        title: 'disabled 条目对应你的停用记录 ' + intentRecords.length + ' 条（保留，不需处理）',
        evidence: [p.dir + '/cordis.patch.yml', p.dir + '/.dsh-market/state.json'],
        measured: { ids: intentRecords, profile: p.name }, confidence: 'MEASURED' }));
    } else if (entries && entries.error) {
      // 审计反哺 V01（docs/REVIEW-2026-11-16.md）：
      // 「体检器取不到 YAML 解析器」是体检器自己的能力缺口，不是用户配置坏了。
      // 报 P0 会触发总分封顶（≥1 条 P0 ⇒ ≤5.0），等于让用户替体检器背锅 → 降 P2/UNKNOWN。
      // 只有「解析器在、文件语法错」才是真 P0。
      var yamlUnavailable = entries.error === 'YAML_UNAVAILABLE';
      out.push(F({ ruleId: 'R2c', dimension: 'consistency',
        severity: yamlUnavailable ? 'P2' : 'P0',
        title: yamlUnavailable ? '无法读取 patch（体检器缺 YAML 解析器，不代表配置有问题）' : 'patch YAML 解析失败：' + entries.error,
        evidence: [p.dir + '/' + (p.patchFile || 'cordis.patch.yml')],
        confidence: yamlUnavailable ? 'UNKNOWN' : 'MEASURED',
        fixHint: yamlUnavailable ? '这是体检器的取证缺口：给 profile 的依赖里补上 yaml（或用 --probe-all 走宿主通道），补上后此条自动消失' : null }));
    }

    var excl = facts.exclusions[p.name];
    if (Array.isArray(excl)) {
      var dead = [], stale = [], unresolved = [];
      excl.forEach(function (entry) {
        var m = String(entry).match(/^(@?[^@]+)@(.+)$/);
        if (!m) return;
        var nm = m[1];
        var vers = m[2].split('||').map(function (s) { return s.trim(); });
        // B2：版本一律吃采集层事实，规则层不再碰文件系统。
        var inst = (p.installedExclusions && Object.prototype.hasOwnProperty.call(p.installedExclusions, nm))
          ? p.installedExclusions[nm]
          : ((p.installed && Object.prototype.hasOwnProperty.call(p.installed, nm)) ? p.installed[nm] : null);
        if (inst === null) { if (!(cfg.exclusionsDead && cfg.exclusionsDead[entry])) dead.push(entry); return; }
        if (vers.indexOf(inst) === -1) {
          if (vers.length === 1) stale.push({ entry: entry, installed: inst });
          else unresolved.push({ entry: entry, installed: inst });
        }
      });
      if (dead.length) out.push(F({ ruleId: 'R3', dimension: 'consistency', severity: 'P2',
        title: '冷静期豁免打在未安装的包上 ' + dead.length + ' 条', evidence: [p.dir + '/pnpm-workspace.yaml'],
        // 2026-12-03：带上 YAML 锚点。没有它，用户知道「该删条目」但不知道删在哪个 section。
        measured: { dead: dead, total: excl.length, profile: p.name, where: EXCLUDE_KEY }, fixHint: 'L2: 删除这些条目（零收益、纯风险）' }));
      if (stale.length) out.push(F({ ruleId: 'R3b', dimension: 'consistency', severity: 'P2',
        title: '豁免锁定的版本与实装不符 ' + stale.length + ' 条', evidence: [p.dir + '/pnpm-workspace.yaml'],
        measured: { stale: stale, profile: p.name, where: EXCLUDE_KEY }, fixHint: 'L2: 改成实装版本，或删除条目' }));
      // 2026-12-02 反哺 #6：R3c/R3d 原来不带 profile 与 evidence，fpOf 取不到 tail → fp 退化成裸
      // 「R3c」，两个 profile 各一条就撞成同一个指纹：audit_explain 只能解释其一，audit_retire 一刀全记。
      // 0.14.1 给 R3/R3b/R4/R7 补实例标识时漏了这两条。
      if (unresolved.length) out.push(F({ ruleId: 'R3c', dimension: 'consistency', severity: 'INFO',
        title: '豁免含历史多版本列表且不含实装版本（需人工判断）', evidence: [p.dir + '/pnpm-workspace.yaml'],
        measured: { unresolved: unresolved, profile: p.name }, confidence: 'MEDIUM' }));
    } else if (excl === null) {
      out.push(F({ ruleId: 'R3d', dimension: 'consistency', severity: 'INFO', title: '无法读取冷静期豁免（YAML 不可用或无该文件）',
        evidence: [p.dir + '/pnpm-workspace.yaml'], measured: { profile: p.name }, confidence: 'UNKNOWN' }));
    }

    if (p.bakFiles.length) out.push(F({ ruleId: 'R4', dimension: 'consistency', severity: p.bakFiles.length > 10 ? 'P1' : 'P2',
      title: '.bak/副本堆积 ' + p.bakFiles.length + ' 个（' + p.name + '）', evidence: [p.dir], measured: { count: p.bakFiles.length, files: p.bakFiles.slice(0, 15), profile: p.name },
      fixHint: 'L2: 归档到 _backup/profile-bak-<date>/ 后删除' }));

    // 2026-12-02 反哺 #20：按形状找权限声明，不再只认 id === 'permission'。
    var perm = findPermissionEntry(entries);
    if (!perm) {
      out.push(F({ ruleId: 'R7', dimension: 'security', severity: 'P2', advisory: true,
        title: '未显式声明权限 preset（' + p.name + ' 走宿主默认）', confidence: 'UNKNOWN', measured: { profile: p.name },
        // 2026-12-03（用户原则）：安全**配置**是用户的选择，不是「待修订项」——
        // 只提醒，不计分、不进「必须处理」、不封顶。
        fixHint: '走宿主默认不等于不安全，只是没写明。想知道当前实际档位时在补丁里显式声明 permission preset。' }));
    } else {
      // 2026-11-20 审计 P1：这里原名 cfg，var 提升到函数作用域，把顶部 allowlist 覆盖掉，
      // 于是「第一个声明 permission 的 profile」之后，allowlist.corePatchIds/exclusionsDead 全部失效。
      var permCfg = perm.config || {};
      var presetName = permCfg.defaultPreset;
      var preset = (permCfg.presets || {})[presetName] || {};
      var approval = preset.approval, sandbox = preset.sandbox;
      if (presetName === 'danger-full-access' && approval === 'never') {
        // 2026-12-03（用户原则）：这原来是 P0（封顶 5 分）+ 一条「可选 A/B/C」的修法，
        // 等于体检器替用户做价值判断。权限档位是用户自己设的取舍——这里只提醒，不判修订：
        // P2 + advisory ⇒ 不计分、不进「必须处理」、不封顶、check 里 PASS，但仍在问题清单里可见。
        out.push(F({ ruleId: 'R7a', dimension: 'security', severity: 'P2', advisory: true,
          title: '默认档位 = danger-full-access 且 approval = never（' + p.name + '）',
          evidence: [p.dir + '/' + (p.patchFile || 'cordis.patch.yml')], measured: { defaultPreset: presetName, sandbox: sandbox, approval: approval, profile: p.name },
          fixHint: '这是你的选择，不需要改。它的实际含义是：任意路径可读写，且任何操作都不再弹确认——不可逆操作的最后一道闸门只剩模型自身的判断。要收紧时改 defaultPreset 与对应 preset 的 approval 即可。' }));
      } else if (approval === 'never') {
        out.push(F({ ruleId: 'R7b', dimension: 'security', severity: 'P2', advisory: true,
          title: 'approval = never（' + p.name + '/' + presetName + '）', evidence: [p.dir + '/' + (p.patchFile || 'cordis.patch.yml')],
          measured: { defaultPreset: presetName, approval: approval, profile: p.name },
          fixHint: '同上：只提示。approval=never 会让所有需要确认的操作自动放行，档位本身由你决定。' }));
      }
    }
  }

  if (!facts.vcs) out.push(F({ ruleId: 'R5', dimension: 'consistency', severity: 'P1', title: '配置未纳入版本控制（profiles/.git 不存在）', evidence: [facts.home + '/profiles'], fixHint: 'L2: git init + 只跟踪 manifests' }));

  // R9 优先吃 facts.machines（采集期快照 / 测试夹具），没有再回落到活文件——
  // 否则 fixture 测试会偷偷依赖真实注册表，改一次真配置就让 P0 用例变红。
  // B2：machines 的读取已在采集层做完（facts.machines），这里不再回落到活文件——
  // 否则夹具测试会偷偷依赖真实注册表，改一次真配置就让 P0 用例变红。
  var list = Array.isArray(facts.machines) ? facts.machines : null;
  if (list) {
    {
      var risky = [];
      list.forEach(function (m) {
        if (m.useSshConfig && !m.privateKeyPath) return;   // alias 由 ~/.ssh/config 解析，密钥位置不归本规则管
        var kp = m.privateKeyPath || m.keyPath || null;
        if (kp && (/(^|[\\/])(Downloads|Desktop)([\\/]|$)/i.test(kp) || !/^\.ssh|[\\/]\.ssh[\\/]/.test(kp))) risky.push({ name: m.name || m.host, host: m.host, keyPath: kp });
      });
      if (risky.length) out.push(F({ ruleId: 'R9', dimension: 'security', severity: 'P0',
        title: '外部密钥不在 ~/.ssh 下 ' + risky.length + ' 把', evidence: [facts.home + '/remote-workspaces/machines.json'], measured: { machines: risky },
        fixHint: '价值/外部系统操作，不自动做：迁移到 ~/.ssh 并 chmod 600，改注册表引用' }));
    }
  }

  if (facts.costTracker) {
    if (facts.costTracker.ageDays !== null && facts.costTracker.ageDays > 3) out.push(F({ ruleId: 'R11', dimension: 'modelCost', severity: facts.costTracker.ageDays > 14 ? 'P1' : 'P2',
      title: '成本记账停更 ' + facts.costTracker.ageDays + ' 天', evidence: [facts.costTracker.file], measured: { ageDays: facts.costTracker.ageDays },
      fixHint: '确认记账插件是否仍挂载；否则删除孤儿状态文件，避免假监控' }));
  // 2026-12-02 反哺 #15：UNKNOWN 的语义是「想测但测不了」，不是「测了、结果是没有」。
  // 分两支：
  //   · costTrackerScanned === false → 连 home/候选目录都没扫成，真降级，UNKNOWN；
  //   · 扫过、没有文件 → MEASURED 的「未发现」（这不算问题：没有记账就不显示成本）。
  // 否则 check 把「未发现」当 WARN，不装成本记账的用户 CI 永远 exit 1。
  } else if (facts.costTrackerScanned === false) {
    out.push(F({ ruleId: 'R11', dimension: 'modelCost', severity: 'INFO', title: '成本记账目录未扫描成功，无法判断（不代表没有记账）', confidence: 'UNKNOWN' }));
  } else out.push(F({ ruleId: 'R11', dimension: 'modelCost', severity: 'INFO', title: '未发现成本记账文件（不算问题：没有记账就不显示成本）', confidence: 'MEASURED' }));

  // 2026-12-02 反哺 #25：运行时采样（facts.runtime）在此一次性取出，R15/R16 共用。
  // 拿不到就 null，所有依赖它的分支都退回原来的静态口径——不许假装通过。
  var rt = facts.runtime && facts.runtime.ok ? facts.runtime : null;
  var fixedTok = rt && typeof rt.fixedInjectionTokens === 'number' ? rt.fixedInjectionTokens : null;
  // 2026-12-03：runtime 可能是「最近一次 live 采样的兜底」（stale=true），标题里要标清是现采还是上次。
  var rtTag = rt ? (rt.stale ? '（上次 live 采样 ' + (rt.ageMinutes === 0 ? '刚刚' : rt.ageMinutes + ' 分钟前') + '）' : '（实测估算）') : '';
  var rtEvidence = rt ? ['会话采样：system+developer ≈ ' + (fixedTok === null ? '?' : fixedTok) + ' tokens（' + rt.sessionId + '）'] : [];

  if (facts.logs.servedPlugins) {
    var maxBundles = 0;
    facts.profiles.forEach(function (p) { maxBundles = Math.max(maxBundles, p.bundles.length); });
    if (facts.logs.servedPlugins > maxBundles) out.push(F({ ruleId: 'R15', dimension: 'plugins', severity: 'INFO',
      // 2026-12-03：工具数要拆成「官方基线 / 第三方」——只报总数会让用户以为「插件太多」，
      // 而官方预装本来就占三成。清单在 config/official-tools.json（宿主升级后可能要补）。
      title: '客户端服务插件数 ' + facts.logs.servedPlugins + ' > 最大 bundles ' + maxBundles +
        (rt && typeof rt.thirdPartyToolCount === 'number'
          ? '；本会话第三方工具 ' + rt.thirdPartyToolCount + ' 个（官方基线 ' + rt.officialToolCount + ' 个）'
          : (rt && typeof rt.toolCount === 'number' ? '；本会话实际装载工具 ' + rt.toolCount + ' 个（实测）' : '')),
      measured: Object.assign({ served: facts.logs.servedPlugins, bundles: maxBundles },
        rt && typeof rt.toolCount === 'number' ? { loadedTools: rt.toolCount } : {},
        rt && typeof rt.thirdPartyToolCount === 'number' ? { officialTools: rt.officialToolCount, thirdPartyTools: rt.thirdPartyToolCount } : {}),
      confidence: rt && typeof rt.toolCount === 'number' ? 'MEASURED' : 'MEDIUM' }));
  }

  // 2026-12-03（用户提问触发）：stand-in 分「本次启动」与「历史」。
  // 本机实测：日志里 13 条 stand-in，最晚一条是 24 小时前，之后两次启动都干净——
  // 旧实现数全量，于是健康状态下也一直报 P1「13 次」，让人以为现在有插件没起来。
  // 缺 standInSinceStart（旧缓存 facts / 老夹具）时回退到全量——宁可误报也不能漏报
  // 「本次启动有插件没起来」；那条缓存最多存活 60 秒（cache.mjs TTL）。
  var hasSegmentInfo = Object.prototype.hasOwnProperty.call(facts.logs, 'standInSinceStart');
  var standInNow = hasSegmentInfo ? (facts.logs.standInSinceStart || []) : (facts.logs.standIn || []);
  var standInAll = facts.logs.standIn || [];
  var lastStandIn = standInAll.length ? (standInAll[standInAll.length - 1].match(/^(\d{4}-\d\d-\d\dT[^\s]+Z)/) || [])[1] : null;
  if (standInNow.length) out.push(F({ ruleId: 'R14', dimension: 'reliability', severity: 'P1',
    title: '本次启动出现 stand-in module ' + standInNow.length + ' 次（有插件没起来）',
    evidence: [facts.home + '/unlag-reload.log'],
    measured: { countSinceStart: standInNow.length, lastStartAt: facts.logs.lastStartAt || null, last: standInNow[standInNow.length - 1].slice(0, 220) } }));
  // 2026-12-03：R14b 同理——只认本次启动段；历史只在没有现状时降为 INFO 提示。
  var notRunNow = hasSegmentInfo ? (facts.logs.notRunningSinceStart || []) : (facts.logs.notRunning || []);
  var notRunAll = facts.logs.notRunning || [];
  if (notRunNow.length) out.push(F({ ruleId: 'R14b', dimension: 'reliability', severity: 'P1',
    title: '本次启动出现 newly not running ' + notRunNow.length + ' 次',
    measured: { countSinceStart: notRunNow.length, last: notRunNow[notRunNow.length - 1].slice(0, 220) } }));
  // 历史 stand-in / 启动失败：本次干净时给一条 INFO，信息不丢，但不算问题。
  if (!standInNow.length && standInAll.length) out.push(F({ ruleId: 'R14c', dimension: 'reliability', severity: 'INFO',
    title: '历史 stand-in ' + standInAll.length + ' 次（本次启动无；最近一次 ' + (lastStandIn ? lastStandIn.slice(0, 16).replace('T', ' ') : '未知') + '）',
    evidence: [facts.home + '/unlag-reload.log'], measured: { historyCount: standInAll.length, lastStandInAt: lastStandIn },
    confidence: 'MEASURED',
    fixHint: '不用改。日志是追加的，历史记录不会自动消失；只清理日志可以让这条消失，但那只是删证据。' }));
  if (!notRunNow.length && notRunAll.length) out.push(F({ ruleId: 'R14d', dimension: 'reliability', severity: 'INFO',
    title: '历史 newly not running ' + notRunAll.length + ' 次（本次启动无）',
    confidence: 'MEASURED' }));
  // 2026-12-03（#37）：第三类启动失败——`already not running and still is not: X (./index.js): failed to import`。
  // R14 只认 stand-in、R14b 只认 newly，这类一直没在跑的插件此前谁都不报。
  // 但只在「该包仍被某个 profile 声明」时才判 P1：已经移出 bundles 的历史残留不是现行问题。
  var alreadyRun = facts.logs.alreadyNotRunning || [];
  if (alreadyRun.length) {
    var declared = [];
    alreadyRun.forEach(function (a) {
      var hitProfile = facts.profiles.filter(function (q) { return Array.isArray(q.bundles) && q.bundles.indexOf(a.name) !== -1; })[0];
      if (hitProfile) declared.push({ name: a.name, profile: hitProfile.name, line: a.line });
    });
    if (declared.length) out.push(F({ ruleId: 'R14e', dimension: 'reliability', severity: 'P1',
      title: '本次启动有 ' + declared.length + ' 个插件「一直没在跑」且仍被声明（' + declared.map(function (x) { return x.name; }).join('、') + '）',
      evidence: [facts.home + '/unlag-reload.log'],
      measured: { declared: declared.map(function (x) { return x.profile + ':' + x.name; }), detail: declared[0].line },
      confidence: 'MEASURED',
      fixHint: '这些包声明了要加载但 import 失败（多为入口路径错）。修入口或从对应 profile 的 dsh.profile.bundles 移除；改完用 audit_gate mode=boot 先验。' }));
  }

  facts.disk.forEach(function (d) {
    if (d.bytes < 50 * 1024 * 1024) return;
    var asset = facts.engineAssets.filter(function (a) { return a.top === d.name; })[0];
    out.push(F({ ruleId: 'R17', dimension: 'disk', severity: 'INFO',
      // 2026-12-02 反哺 #8/#9：truncated 是「目录深度超限」不是「文件数超限」，说人话；
      // implausibleMtime 单列——有占位 mtime 的文件不算「最老文件年龄」，但要让用户知道有几个。
      title: '大目录 ' + d.name + ' 约 ' + Math.round(d.bytes / 1048576) + 'MB（' + d.files + ' 文件'
        + (d.truncated ? '，深度超限 ' + (d.deepSkipped || 0) + ' 个子目录未计' : '') + '）',
      // 产品审计 P3：以前这条只说「大」，不说「能不能动」，而面板的「可清理空间」只算安全档，
      // 两个面对同一批目录给出两套数字（R17 报 845MB，clean 报 48MB），用户会困惑。
      fixHint: '先跑 audit_clean preview 看它能回收多少：不在可清理分组里的（profiles / sessions / attachments / 运行时目录）是有意不提供清理的受保护面，需要人工判断而不是一键删。',
      evidence: [facts.home + '/' + d.name], target: d.name,
      measured: { mb: Math.round(d.bytes / 1048576), approx: !!d.truncated, deepSkipped: d.deepSkipped || 0, oldestAgeDays: d.oldestAgeDays, dir: d.name,
                  implausibleMtime: d.implausibleMtime || 0,
                  verdict: asset ? 'ENGINE_ASSET_NO_RECLAIM' : (d.oldestAgeDays !== null && d.oldestAgeDays > 30 ? 'RECLAIM_CANDIDATE' : 'NO_DATA_OLD_ENOUGH') } }));
  });
  facts.engineAssets.forEach(function (a) {
    out.push(F({ ruleId: 'R18', dimension: 'disk', severity: 'INFO', title: '引擎资产（判为不可回收）：' + a.path.replace(facts.home, '~/.dsh'),
      evidence: [a.path], target: a.path, measured: { hashSubdirs: a.hashSubdirs, marker: a.marker, dir: a.path } }));
  });

  // ---- R8 / R10 / R12 / R13 / R16 ----
  function entriesOf(name) {
    var e = facts.patchEntries[name];
    return Array.isArray(e) ? e : [];
  }

  // 2026-12-02 反哺 #20：本仓 4 处按 patch entry **id** 硬匹配（permission / llm-pi-ai /
  // compaction-basic / agent-default-model）。用户换插件（自写 provider、别的 compaction 实现、
  // 改造过的权限插件）之后，规则不是「报错」而是**静默不跑**——面板上什么都不显示，
  // 比误报更难发现。这与 B1–B4 修的「按名字/数量粗筛」是同一族，只是发生在 entry id 上。
  // 改成按 config **形状**识别；形状不对就当没有（不猜、不崩）。
  function findPermissionEntry(entries) {
    var list = Array.isArray(entries) ? entries : [];
    var shaped = list.filter(function (e) {
      if (!e || !e.config || typeof e.config !== 'object') return false;
      var c = e.config;
      return (typeof c.defaultPreset === 'string' && c.defaultPreset)
        || (c.presets && typeof c.presets === 'object' && !Array.isArray(c.presets));
    });
    if (!shaped.length) return null;
    var withDefault = shaped.filter(function (e) { return typeof e.config.defaultPreset === 'string' && e.config.defaultPreset; });
    return withDefault[0] || shaped[0];
  }

  // LLM 声明的形状：providers（对象，值带 models 数组）/ modelPolicies（数组）/ provider+model（字符串对）。
  function entryShapes(entries) {
    var providers = {};   // provider -> [modelId]
    var policies = [];    // 'provider/model'
    var defaults = [];    // { key, id, name }
    (Array.isArray(entries) ? entries : []).forEach(function (e) {
      var c = (e && e.config) || {};
      if (c.providers && typeof c.providers === 'object' && !Array.isArray(c.providers)) {
        Object.keys(c.providers).forEach(function (pn) {
          var pv = c.providers[pn];
          if (!pv || typeof pv !== 'object') return;
          var list = Array.isArray(pv.models) ? pv.models : [];
          var ids = list.map(function (m) {
            if (typeof m === 'string') return m;
            if (m && typeof m === 'object' && m.id) return String(m.id);
            return null;
          }).filter(Boolean);
          if (!providers[pn]) providers[pn] = [];
          ids.forEach(function (id) { if (providers[pn].indexOf(id) === -1) providers[pn].push(id); });
        });
      }
      if (Array.isArray(c.modelPolicies)) {
        c.modelPolicies.forEach(function (x) {
          if (x && typeof x === 'object' && x.provider && x.model) policies.push(String(x.provider) + '/' + String(x.model));
        });
      }
      if (typeof c.provider === 'string' && c.provider && typeof c.model === 'string' && c.model) {
        defaults.push({ key: c.provider + '/' + c.model, id: String((e && e.id) || ''), name: String((e && e.name) || '') });
      }
    });
    return { providers: providers, policies: policies, defaults: defaults };
  }
  // 默认模型：优先 id/name 里带 default-model 的候选；没有就取第一个形状匹配的。
  function pickDefaultModel(defaults) {
    if (!defaults.length) return null;
    var preferred = defaults.filter(function (d) { return /default[-_]?model/i.test(d.id) || /default[-_]?model/i.test(d.name); })[0];
    return preferred || defaults[0];
  }
  function providerModelList(providers) {
    var out = [];
    Object.keys(providers).sort().forEach(function (pn) {
      providers[pn].forEach(function (id) { out.push(pn + '/' + id); });
    });
    return out;
  }
  // 多 profile 比对用：键序稳定（对象键排序后再序列化），否则同内容不同顺序会误判漂移。
  function stableProvidersKey(providers) {
    var sorted = {};
    Object.keys(providers).sort().forEach(function (pn) { sorted[pn] = providers[pn].slice().sort(); });
    return JSON.stringify(sorted);
  }
  function permPreset() {
    var res = { preset: null, approval: null };
    facts.profiles.forEach(function (p) {
      // 2026-12-02 反哺 #20：改按形状找「权限声明条目」，不再只认 id === 'permission'。
      var perm = findPermissionEntry(entriesOf(p.name));
      if (!perm) return;
      res.preset = perm.config.defaultPreset || null;
      var pr = (perm.config.presets || {})[res.preset] || {};
      res.approval = pr.approval || null;
    });
    return res;
  }

  var pp = permPreset();
  if (facts.credentialsFiles && facts.credentialsFiles.length && pp.preset === 'danger-full-access') {
    out.push(F({ ruleId: 'R8', dimension: 'security', severity: 'P2', advisory: true,
      title: '凭据文件对同进程 shell 可读（栅栏只在工具层）',
      evidence: facts.credentialsFiles.map(function (f) { return facts.home + '/' + f; }),
      measured: { credentialsFiles: facts.credentialsFiles, defaultPreset: pp.preset },
      // 2026-12-03：这条是「用户选了 danger 档位」的派生结论，不该和 R7a 各罚一次。
      fixHint: '只提示。要收紧：用 OS ACL 限制凭据文件，或把默认档位降到 workspace-write。' }));
  } else if (facts.credentialsFiles && facts.credentialsFiles.length) {
    // 2026-11-20 审计 P2：旧版只有「danger-full-access → P1」与「没凭据 → INFO」两个分支。
    // 有凭据、但默认档位判不出来时一条都不报——安全维度在取证缺口时反而更安静。
    out.push(F({ ruleId: 'R8', dimension: 'security', severity: 'P2', confidence: 'UNKNOWN',
      title: '有凭据文件，但无法判定默认档位（' + (pp.preset || '未声明') + '）',
      evidence: facts.credentialsFiles.map(function (f) { return facts.home + '/' + f; }),
      measured: { credentialsFiles: facts.credentialsFiles, defaultPreset: pp.preset || null },
      fixHint: '在补丁里显式声明 permission preset 后重跑；在此之前这一项判不了，不等于安全' }));
  } else if (!facts.credentialsFiles || !facts.credentialsFiles.length) {
    out.push(F({ ruleId: 'R8', dimension: 'security', severity: 'INFO', title: '未发现凭据文件，跳过栅栏可达性检查', confidence: 'MEASURED' }));
  }

  function scanEmpty(node, trail, acc) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) scanEmpty(node[i], trail + '[' + i + ']', acc);
      return;
    }
    Object.keys(node).forEach(function (k) {
      var v = node[k];
      var t = trail ? trail + '.' + k : k;
      if (Array.isArray(v) && v.length === 0 && /allowed(Url)?Hosts|blockedDomains|allowedHosts|denylist|blocklist/i.test(k)) acc.push(t);
      else scanEmpty(v, t, acc);
    });
  }
  var openSurfaces = [];
  facts.profiles.forEach(function (p) {
    entriesOf(p.name).forEach(function (e) {
      if (!e.config) return;
      var acc = []; scanEmpty(e.config, e.id, acc);
      if (acc.length) openSurfaces.push({ profile: p.name, entry: e.id, keys: acc });
    });
  });
  if (openSurfaces.length) {
    out.push(F({ ruleId: 'R10', dimension: 'security', severity: 'P2', advisory: true,
      title: '高危扩展面未设白名单/黑名单 ' + openSurfaces.length + ' 处',
      evidence: [facts.home + '/profiles'], measured: { surfaces: openSurfaces },
      // 2026-12-03：不配白名单是显式接受风险，只提醒。要收紧就逐项开 allowlist/blocklist。
      fixHint: '只提示。无明确需求时保持空数组是显式接受风险；要收紧时逐项开 allowlist/blocklist。' }));
  } else {
    out.push(F({ ruleId: 'R10', dimension: 'security', severity: 'INFO', title: '未发现空白的域名白名单字段', confidence: 'MEASURED' }));
  }

  var modelKeys = [];
  facts.profiles.forEach(function (p) {
    entriesOf(p.name).forEach(function (e) {
      if (!e.config) return;
      Object.keys(e.config).forEach(function (k) {
        var v = e.config[k];
        if (/Model$/.test(k) && typeof v === 'string' && v) modelKeys.push({ entry: e.id, key: k, value: v });
      });
    });
  });
  if (modelKeys.length) {
    out.push(F({ ruleId: 'R12', dimension: 'modelCost', severity: 'P2',
      title: '插件声明了模型值，但无法静态核对运行时实际值（' + modelKeys.length + ' 处）',
      evidence: [facts.home + '/profiles'], measured: { declared: modelKeys },
      confidence: 'UNKNOWN', fixHint: '需在宿主内对照运行时注入值；静态审计只能标 UNKNOWN，不猜' }));
  }

  facts.profiles.forEach(function (p) {
    var ents = entriesOf(p.name);
    if (!ents.length) return;
    // 2026-12-02 反哺 #20：按 config 形状识别 provider / 压缩策略 / 默认模型，
    // 不再只认 llm-pi-ai / compaction-basic / agent-default-model 三个 id。
    var shape = entryShapes(ents);
    var models = providerModelList(shape.providers);
    var pol = shape.policies;
    if (models.length) {
      var covered = models.filter(function (m) { return pol.indexOf(m) !== -1; }).length;
      var ratio = Math.round((covered / models.length) * 1000) / 10;
      var def = pickDefaultModel(shape.defaults);
      var defKey = def ? def.key : null;
      if (ratio < 50 || (defKey && pol.indexOf(defKey) === -1)) {
        out.push(F({ ruleId: 'R13', dimension: 'context', severity: 'P1',
          title: '压缩策略覆盖率 ' + ratio + '%（' + covered + '/' + models.length + '），' + p.name + (defKey ? (' 默认模型 ' + defKey + (pol.indexOf(defKey) === -1 ? ' 无策略' : ' 已覆盖')) : ' 未声明默认模型'),
          evidence: [p.dir + '/cordis.patch.yml'],
          measured: { coveragePct: ratio, policies: pol.length, models: models.length, defaultModel: defKey, defaultCovered: defKey ? pol.indexOf(defKey) !== -1 : null, profile: p.name },
          fixHint: 'L2: 给默认模型补一条 modelPolicy（0.4.x 默认 thresholdRatio 0.9 / headroomTokens 32768，可按机型调整）' }));
      }
    }
  });

  var memBundles = [];
  facts.profiles.forEach(function (p) {
    p.bundles.forEach(function (b) {
      if (/(memory|mnemon|context|recall|chronicle|project-memory)/i.test(b)) memBundles.push(b);
    });
  });
  var uniqMem = memBundles.filter(function (b, i) { return memBundles.indexOf(b) === i; });
  // 2026-12-02 反哺 #25：rt / fixedTok / rtEvidence 在 R15 之前已取好（同一份 facts.runtime）。
  // R16 的修法原来写「本插件拿不到 Session 句柄」——这是错的（见 src/runtime.mjs 的契约依据），
  // 有了 facts.runtime 之后，这条从「几套插件在注入」升级成「固定注入 ≈ N tokens」。
  if (uniqMem.length >= 3) {
    out.push(F({ ruleId: 'R16', dimension: 'context', severity: 'P2',
      title: '同时挂载 ' + uniqMem.length + ' 套记忆/上下文插件' +
        (fixedTok === null ? '，每轮固定注入开销未量化' : '，每轮固定注入 ≈ ' + fixedTok + ' tokens' + rtTag),
      evidence: [facts.home + '/profiles'].concat(rtEvidence),
      measured: fixedTok === null
        ? { bundles: uniqMem }
        : { bundles: uniqMem, fixedInjectionTokens: fixedTok, messageCount: rt.messageCount, toolCount: rt.toolCount },
      // 静态只能数「几套」，实测能给出 token 数——两者都写进置信度。
      confidence: fixedTok === null ? 'MEDIUM' : 'MEASURED',
      fixHint: fixedTok === null
        ? 'token 侧要实测：跑 audit mode=run live=true（需要 live 会话），它会用 tokenMeter 给出 system+developer 的估算；定主备后关掉其余自动注入。'
        : '定主备后关掉其余自动注入，可省下约 ' + fixedTok + ' tokens/轮（system+developer 估算；记忆类占其中多少仍需按插件逐个关掉后复测）。' }));
  } else if (!uniqMem.length) {
    out.push(F({ ruleId: 'R16', dimension: 'context', severity: 'INFO',
      title: '未发现记忆/上下文插件' + (fixedTok === null ? ''
        : '（固定注入 ≈ ' + fixedTok + ' tokens' + (rt.stale ? '，上次 live 采样 ' + (rt.ageMinutes === 0 ? '刚刚' : rt.ageMinutes + ' 分钟前') : '') + '）'),
      confidence: 'MEASURED',
      measured: fixedTok === null ? {} : { fixedInjectionTokens: fixedTok, toolCount: rt.toolCount },
      evidence: rtEvidence }));
  }

  var providerBlocks = [];
  facts.profiles.forEach(function (p) {
    // 2026-12-02 反哺 #20：形状化——任何 entry 的 providers 都算，不再只认 llm-pi-ai。
    var shape = entryShapes(entriesOf(p.name));
    var names = Object.keys(shape.providers);
    if (names.length) providerBlocks.push({ profile: p.name, key: stableProvidersKey(shape.providers), count: names.length });
  });
  if (providerBlocks.length > 1) {
    var same = providerBlocks.every(function (b) { return b.key === providerBlocks[0].key; });
    if (!same) {
      out.push(F({ ruleId: 'R6', dimension: 'consistency', severity: 'P2',
        title: '多 profile 的 providers 段已漂移',
        evidence: [facts.home + '/profiles'],
        measured: { profiles: providerBlocks.map(function (b) { return b.profile; }), providers: providerBlocks.map(function (b) { return b.profile + ':' + b.count; }) },
        target: providerBlocks.map(function (b) { return b.profile; }).join(','),
        fixHint: 'L2: 用 sync-providers.mjs --write 同步，或抽到 home 层' }));
    } else {
      out.push(F({ ruleId: 'R6', dimension: 'consistency', severity: 'INFO',
        title: '多 profile 的 providers 段一致（' + providerBlocks.length + ' 份副本）',
        confidence: 'MEASURED', measured: { profiles: providerBlocks.map(function (b) { return b.profile; }) } }));
    }
  }

  // ---- R19 workspace hygiene / R20 capability redundancy ----
  if (facts.workspace) {
    var w = facts.workspace;
    var issues = [];
    if (w.mediaFiles.length) issues.push('媒体/压缩包 ' + w.mediaFiles.length + ' 个');
    if (w.underscoreFiles >= 5) issues.push('_ 前缀散件 ' + w.underscoreFiles + ' 个');
    if (w.strayHtml.length) issues.push('裸 HTML ' + w.strayHtml.length + ' 个');
    // 开发中的插件仓不算卫生问题（作者工作流），单列并说明真实风险来源
    if (w.pycache) issues.push('__pycache__ 未清理');
    if (issues.length) {
      out.push(F({ ruleId: 'R19', dimension: 'disk', severity: w.pluginRepos.length ? 'P1' : 'P2',
        title: '默认工作区不干净：' + issues.join('，'),
        evidence: [w.workspace.path],
        measured: { rootFiles: w.rootFileCount, media: w.mediaFiles.slice(0, 8), underscore: w.underscoreFiles,
                    // 2026-12-03：名单要一起带——否则「_ 前缀散件 6 个」还得自己去根目录数。
                    underscoreNames: (w.underscoreNames || []).slice(0, 20),
                    strayHtml: w.strayHtml.slice(0, 8), pluginRepos: w.pluginRepos, pycache: w.pycache },
        fixHint: '把散件归档到 _archive/<month>/；插件源码仓迁到独立目录并改 file:/link: 指向（不自动做）' }));
    } else {
      out.push(F({ ruleId: 'R19', dimension: 'disk', severity: 'INFO', title: '默认工作区未见明显散件', confidence: 'MEASURED' }));
    }
    if (w.pluginRepos.length) {
      out.push(F({ ruleId: 'R19b', dimension: 'disk', severity: 'INFO',
        title: '默认工作区里有 ' + w.pluginRepos.length + ' 个开发中的插件仓（' + w.pluginRepos.join('、') + '）',
        evidence: [w.workspace.path], measured: { dirs: w.pluginRepos }, advisory: true,
        fixHint: '不是垃圾；风险只在 profile 用 file:/link: 指向它们（见 R22）。要解耦就迁到 plugins/ 并改依赖' }));
    }
  } else {
    out.push(F({ ruleId: 'R19', dimension: 'disk', severity: 'INFO', title: '无法确定默认工作区（workspace.json 缺失或格式未知）', confidence: 'UNKNOWN' }));
  }

  var red = (facts.capabilities && facts.capabilities.redundancy) || [];
  red.forEach(function (r) {
    out.push(F({ ruleId: 'R20', dimension: 'plugins', severity: 'P2', advisory: true,
      title: '能力冗余：' + r.tag + ' 有 ' + r.count + ' 个实现',
      evidence: [facts.home + '/profiles'], measured: { tag: r.tag, plugins: r.plugins },
      fixHint: '定主备，关掉其余实现或改按需检索；不自动卸载' }));
  });
  if (!red.length) out.push(F({ ruleId: 'R20', dimension: 'plugins', severity: 'INFO', title: '未发现某能力被 3 个以上实现同时占用' }));

  // ---- R22 file:/link: 依赖目标存在性（开发仓与 profile 的耦合断点）----
  facts.profiles.forEach(function (p) {
    var broken = [];
    // 存在性在采集阶段已判定（facts.profiles[].localDeps），
    // 规则层不再碰文件系统——否则夹具在本机与 CI 上结论会不同。
    var locals = p.localDeps;
    if (!Array.isArray(locals)) {
      // 旧格式兜底：没有 localDeps 就算不出存在性，不报（宁可漏报也不误报）。
      locals = [];
    }
    locals.forEach(function (x) {
      if (x.exists === false) broken.push({ dep: x.dep, spec: x.spec, target: x.target });
    });
    if (broken.length) {
      out.push(F({ ruleId: 'R22', dimension: 'reliability', severity: 'P0',
        title: 'file:/link: 依赖目标不存在 ' + broken.length + ' 个（' + p.name + '）',
        evidence: [p.dir + '/package.json'], measured: { broken: broken, profile: p.name },
        fixHint: '宿主启动时该依赖解析失败 → 对应 bundle 会被静默跳过。修：恢复目录，或改依赖指向' }));
    }
  });
  // ---- R21 agent preset 层 ----
  var presets = facts.agentPresets || [];
  if (!presets.length) {
    out.push(F({ ruleId: 'R21', dimension: 'plugins', severity: 'INFO', title: '未发现本地 agent preset（全部为内置预设）', confidence: 'MEASURED' }));
  } else {
    presets.forEach(function (ps) {
      var dep = null;
      facts.profiles.forEach(function (p) {
        p.deps.forEach(function (d) { if (!dep && d.toLowerCase().indexOf(ps.dir.toLowerCase()) !== -1) dep = d; });
        p.bundles.forEach(function (b) { if (!dep && b.toLowerCase().indexOf(ps.dir.toLowerCase()) !== -1) dep = b; });
      });
      if (!dep) {
        out.push(F({ ruleId: 'R21a', dimension: 'plugins', severity: 'P2',
          title: '预设『' + ps.name + '』没有对应的已安装插件（疑似孤儿预设）',
          evidence: [ps.path], measured: { dir: ps.dir, entryCount: ps.entryCount, entries: ps.entryIds.slice(0, 8) },
          confidence: 'MEDIUM', advisory: true,
          fixHint: '确认插件是否已移除；若是，删该预设目录即可（预设实时扫描，免重启）' }));
      }
      var missing = (ps.names || []).filter(function (n) {
        if (!n || n.indexOf('@deepseek-ai/') === 0) return false;
        var found = false;
        facts.profiles.forEach(function (p) {
          p.deps.forEach(function (d) { if (d === n) found = true; });
          p.bundles.forEach(function (b) { if (b === n) found = true; });
        });
        return !found;
      });
      if (missing.length) {
        out.push(F({ ruleId: 'R21b', dimension: 'plugins', severity: 'P2',
          title: '预设『' + ps.name + '』引用了未安装的插件 ' + missing.length + ' 个',
          evidence: [ps.path + '/agent.cordis.yml'], measured: { dir: ps.dir, missing: missing },
          confidence: 'MEDIUM', advisory: true, fixHint: '装回插件，或删除该预设' }));
      }
      if (ps.personaComplete && ps.runtimeContextOff) {
        out.push(F({ ruleId: 'R21d', dimension: 'plugins', severity: 'INFO',
          title: '预设『' + ps.name + '』屏蔽了运行时上下文（complete + includeRuntimeContext:false）',
          measured: { dir: ps.dir }, advisory: true,
          fixHint: '这类预设不适合拿来跑审计/诊断，会缺上下文信息' }));
      }
    });
    if (presets.length < 5) out.push(F({ ruleId: 'R21e', dimension: 'plugins', severity: 'INFO', title: '本地预设 ' + presets.length + ' 个，其余为内置（不可静态审计）', confidence: 'UNKNOWN' }));
    out.push(F({ ruleId: 'R21', dimension: 'plugins', severity: 'INFO',
      title: '本地 agent preset ' + presets.length + ' 个：' + presets.map(function (p) { return p.name + '(' + p.entryCount + ' 条目)'; }).join('，'),
      measured: { presets: presets.map(function (p) { return { name: p.name, entries: p.entryCount, names: p.names }; }) } }));
  }

  // ---- R23 bundle 必须声明 dsh.bundle，否则宿主静默跳过该层 ----
  // 审计反哺 V07：判据在采集层（collect 的 noManifestBundles），规则层只读事实——
  // 原来规则层直接 readJson 文件系统，夹具永远盖不到这条 P0 规则（判别逻辑零测试）。
  facts.profiles.forEach(function (p) {
    if (!Array.isArray(p.noManifestBundles)) return;   // 旧形状兜底：取不到判据不报（宁可漏报不误报）
    if (p.noManifestBundles.length) {
      out.push(F({ ruleId: 'R23', dimension: 'reliability', severity: 'P0',
        title: 'bundle 未声明 dsh.bundle，宿主会静默跳过 ' + p.noManifestBundles.length + ' 个（' + p.name + '）',
        evidence: [p.dir + '/package.json'], measured: { bundles: p.noManifestBundles, profile: p.name },
        fixHint: '在包 package.json 补 dsh.bundle.patch；否则启动日志里只有一行 skipping profile bundle' }));
    }
  });

  // 架构审计 P0-A2：profile 读不出来时必须显式承认「我没看全」。
  // 严重度按 P0：host 启动时同样会跳过坏 profile，这已经不是审计噪声而是系统坏了；
  // 封顶规则随之生效（P0 未关闭 → 总分封 5.0），正是要它显眼。
  (facts.profileErrors || []).forEach(function (pe) {
    out.push(F({
      ruleId: 'R24',
      dimension: 'reliability',
      severity: 'P0',
      title: 'profile「' + pe.name + '」未被体检：' + (pe.reason === 'parse-error' ? 'package.json 解析失败' : '有 node_modules 但没有 package.json'),
      evidence: [pe.dir],
      measured: { profile: pe.name, reason: pe.reason },
      confidence: 'MEASURED',
      fixHint: '修好该 profile 的 package.json（或删掉残留目录）后重跑体检；在此之前报告是残缺的，别把它当成健康。',
      fp: 'R24#' + pe.name,
    }));
  });
  return out;
}
