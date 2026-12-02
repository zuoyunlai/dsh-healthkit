// 工具门面（2026-12-02 反哺 #21）：把 21 个原始工具折成 7 个，用 `mode` 表达切面。
//
// 为什么：原来「一个动作一个工具」，agent 每轮要读 21 段描述（描述+参数 ≈ 6,900 字符常驻），
// 更要命的是选择负担——run / findings / plan / digest / triage 语义边界模糊，README 自己都写
// 「21 个工具（查手册用，不必先读）」。按用户心智分成 7 个门面后：
//   · 描述总量降约 60%，选择从「哪个工具」变成「哪个 mode」；
//   · **原实现零改动**——门面只做分派和统一外壳 { ok, mode, summary }；
//   · 契约强度不降——output-contract 测试按 mode 逐项用原始 schema 校验返回值。
//
// 门面 schema 是各 mode 原 schema 的并集；同名字段类型冲突时不声明（仍出现在返回值里，
// 因为不设 additionalProperties:false），这样既能过校验又不误报。

const TEXT = (s) => [{ type: 'text', text: s }];

// mode → 原始工具名。键序即「可用 mode」的展示顺序，第一个为默认。
export const FACADE_SPECS = [
  {
    name: 'audit',
    label: '体检与现状',
    defaultMode: 'run',
    modes: {
      run: 'audit_run',
      findings: 'audit_findings',
      explain: 'audit_explain',
      plan: 'audit_plan',
      triage: 'audit_triage',
      trend: 'audit_trend',
      digest: 'audit_digest',
      feedback: 'audit_feedback',
    },
    description:
      '体检与现状（只读，不联网）：mode=run 跑一次体检给总分/分档/P0-P1-P2（默认；会向插件自己的数据目录记账本与快照，record=false 可关）、'
      + 'findings 列问题清单（可按 severity 过滤）、explain 解释一条（传 finding）、plan 给处置顺序（先故障处置再配置优化）、'
      + 'triage 按症状进入诊断（传 symptom：plugin-gone/boot-fail/not-loaded/context-heavy/disk）、trend 看分数历史、'
      + 'digest 看与上次相比变了什么、feedback 记一条「这发现我原先知道/不知道」。',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', description: 'run（默认）| findings | explain | plan | triage | trend | digest | feedback' },
        scenario: { type: 'string', description: 'general|code|design|writing，缺省 general' },
        record: { type: 'boolean', description: 'mode=run 时是否记账本与运行快照，缺省 true' },
        // 2026-12-02 反哺 #25：只在 mode=run 时有意义——运行时信号只能在工具调用时采到。
        live: { type: 'boolean', description: 'mode=run：在当前会话上采样运行时信号（已装载工具数 / 固定注入 token），把 R15/R16 从 UNKNOWN 变 MEASURED；缺省 false' },
        budgetMs: { type: 'number', description: 'mode=run：live 采样的时间预算，缺省 800ms' },
        severity: { type: 'string', description: 'mode=findings：P0|P1|P2|INFO|all' },
        limit: { type: 'number', description: 'mode=findings/plan/digest：返回条数上限' },
        finding: { type: 'string', description: 'mode=explain/feedback：指纹 fp 或规则号' },
        symptom: { type: 'string', description: 'mode=triage：症状（自然语言）或 id' },
        days: { type: 'number', description: 'mode=trend：回看天数，缺省 30' },
        known: { type: 'boolean', description: 'mode=feedback：这条发现你原先知道吗' },
        note: { type: 'string', description: 'mode=feedback：可选备注' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'audit_gate',
    label: '门禁与探针',
    defaultMode: 'check',
    modes: { check: 'audit_check', boot: 'audit_boot' },
    description:
      '判断「能不能过 / 能不能起」：mode=check 是 CI 门禁的三值契约（PASS/WARN/FAIL + 退出码 0/1/2），默认基线门只判相对上次快照的新增与回归、'
      + '存量不阻塞、新增少于 3 条 WARN 不下判（可 baseline=none 回到绝对门、remediation=true 附有序修法）；'
      + 'mode=boot 是预启动静态探针，判「这份配置还能不能被加载」（缺 bundle、未声明 dsh.bundle 被宿主静默跳过、patch 解析不了、补丁 id 重复），不 spawn 宿主。'
      + '改完 cordis.patch.yml、装/卸/升过插件之后，先跑 mode=boot 再重启——它能在你把宿主弄挂之前就判出来。',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', description: 'check（默认）| boot' },
        scenario: { type: 'string', description: 'mode=check：general|code|design|writing' },
        baseline: { type: 'string', description: 'mode=check：auto（默认，相对上次快照）| none（绝对状态门）' },
        remediation: { type: 'boolean', description: 'mode=check：是否附有序修法清单' },
        fresh: { type: 'boolean', description: 'mode=check：绕过事实缓存立刻重新采集' },
        host: { type: 'string', description: 'mode=boot：宿主版本（如 0.2.2-rc.5），用于 engines.dsh 对账' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'audit_snapshot',
    label: '快照与验回',
    defaultMode: 'checkpoint',
    modes: { checkpoint: 'audit_checkpoint', rollback: 'audit_rollback', verify: 'audit_verify', diff: 'audit_diff' },
    description:
      '历史状态与变更闭环：mode=checkpoint 把 profile 配置文件存成快照（配置还能用的时候建，出事才有得回）、'
      + 'rollback 把配置写回某份快照（需 confirm，写回前自动再打一份快照、只写白名单文件、sha256 不符就跳过）、'
      + 'verify 跨重启验回（上次说该修的修好了没、有没有搞坏别的；区分 fixed/muted/stillThere/unverifiable/notApplicable）、'
      + 'diff 跨次差异归因（新增 / 真修好 / 被静音，静音不算修好）。'
      + '升级或改配置**之前**先跑 mode=checkpoint：快照只有几 KB，出事时 mode=rollback 就能回。',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', description: 'checkpoint（默认）| rollback | verify | diff' },
        reason: { type: 'string', description: 'mode=checkpoint：为什么建快照（写进清单，如 before-upgrade）' },
        keep: { type: 'number', description: 'mode=checkpoint：保留最近几份，缺省 10' },
        id: { type: 'string', description: 'mode=rollback：快照 id（必填）' },
        confirm: { type: 'boolean', description: 'mode=rollback：必须为 true 才真写回' },
        limit: { type: 'number', description: 'mode=verify：时间线条数上限' },
        record: { type: 'boolean', description: 'mode=diff：是否把这次体检存成新快照，缺省 true' },
        scenario: { type: 'string', description: 'mode=diff：general|code|design|writing' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'audit_clean',
    label: '清理',
    defaultMode: 'preview',
    modes: { preview: 'audit_clean', apply: 'audit_clean', list: 'audit_clean', restore: 'audit_clean', purge: 'audit_clean' },
    translate: (a, mode) => Object.assign({}, a, { action: mode }),
    description:
      '清理可再生垃圾（永不直删）：mode=preview 只预览（默认）、apply 执行（先移入回收区，7 天内可还原；必须给具体 ids）、'
      + 'list 列出回收区批次、restore 还原某批、purge 永久清除超过保护期的批次（7 天下界钉死）。'
      + 'node_modules / sessions / attachments / skills / data / .git / 凭据一律拒绝；过期回收区只能 purge，不能再次 apply。',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', description: 'preview（默认）| apply | list | restore | purge' },
        ids: { type: 'array', items: { type: 'string' }, description: 'mode=apply：要清理的分组 id（从 preview 拿，必须显式指定）' },
        confirm: { type: 'boolean', description: 'mode=apply/purge：允许动「需确认」档（远程工作区镜像）' },
        dryRun: { type: 'boolean', description: 'mode=apply/purge：只演不练' },
        batch: { type: 'string', description: 'mode=restore：批次名（从 list 拿）' },
        olderThanDays: { type: 'number', description: 'mode=purge：天数门槛，缺省 7，不允许小于 7' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'audit_capabilities',
    label: '能力与装载面',
    defaultMode: 'matrix',
    modes: { matrix: 'audit_capabilities', trim: 'audit_trim', recommend: 'audit_recommend' },
    description:
      '这台机器装了什么、装得对不对：mode=matrix 给 20 个能力域 × 六态（present/missing/redundant/degraded/conflicting/unknown，默认）、'
      + 'trim 做装载面瘦身（服务插件数 vs 最大 profile bundles 基线、同能力多实现、记忆插件叠放，给主备候选）、'
      + 'recommend 给每个缺口的四级补救阶梯（配置 → provider → 插件 → 习惯；装插件是最后手段，不给包名）。'
      + 'missing/unknown 只表示「当前看不到实现」，不代表你该装。',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', description: 'matrix（默认）| trim | recommend' },
        scenario: { type: 'string', description: 'general|code|design|writing，缺省 general' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'audit_report',
    label: '交付物',
    defaultMode: 'md',
    modes: { md: 'audit_report', export: 'audit_export' },
    description:
      '生成可拿出去的材料：mode=md 写完整 Markdown 体检报告（缺省落本会话工作区 AUDIT-<日期>.md，可给 out 指定路径）、'
      + 'mode=export 生成脱敏求助材料（版本/采集时间/结论/故障处置/覆盖缺口/复现命令；路径、用户名、密钥、邮箱已脱敏，默认只返回文本、不写盘、不上传）。',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', description: 'md（默认）| export' },
        scenario: { type: 'string', description: 'general|code|design|writing' },
        out: { type: 'string', description: 'mode=md：报告输出路径（相对本会话工作区；缺省 AUDIT-<日期>.md）' },
        format: { type: 'string', description: 'mode=md：md（缺省）| json' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'audit_retire',
    label: '记档',
    defaultMode: 'retire',
    modes: { retire: 'audit_retire', restore: 'audit_retire', list: 'audit_retire' },
    translate: (a, mode) => {
      const out = Object.assign({}, a, { action: mode });
      // 原始工具靠「没给 finding」触发 list；mode=list 时显式清掉，避免误记档。
      if (mode === 'list') out.finding = undefined;
      return out;
    },
    description:
      '把一条体检发现从计分里摘出去（原因必填——没有理由的记档等于永久静音一条真问题）：mode=retire 记档（默认；'
      + 'kind=false-positive 判错了 / accepted 知情接受，两者都不计分；includeRelated=true 连带同规则的其他发现）、'
      + 'restore 撤销记档（撤后重新计分）、list 列候选与已记档。',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', description: 'retire（默认）| restore | list' },
        finding: { type: 'string', description: '指纹 fp（如 R14#2f1a）或规则号；mode=list 可省略' },
        reason: { type: 'string', description: 'mode=retire：为什么记档（必填）——误报写「判错了」，知情接受写「我知道但我选择保持」' },
        kind: { type: 'string', description: 'mode=retire：false-positive（默认，误报）| accepted（知情接受）' },
        includeRelated: { type: 'boolean', description: 'mode=retire：true = 同规则的其他发现一并记档' },
        scenario: { type: 'string', description: 'general|code|design|writing' },
      },
      additionalProperties: false,
    },
  },
];

// 各 mode 原 schema 的并集：同名字段类型冲突就不声明（返回值里仍会出现，schema 不设
// additionalProperties:false，所以不会被判违规）。
function unionSchema(raws) {
  const props = {
    ok: { type: 'boolean' },
    mode: { type: 'string' },
    summary: { type: 'string' },
  };
  const drop = new Set();
  for (const t of raws) {
    const p = (t && t.output && t.output.schema && t.output.schema.properties) || {};
    for (const k of Object.keys(p)) {
      if (k === 'ok' || k === 'mode' || k === 'summary') continue;
      if (!props[k]) { props[k] = p[k]; continue; }
      if (JSON.stringify(props[k]) === JSON.stringify(p[k])) continue;
      if (props[k].type !== p[k].type) { drop.add(k); continue; }
      if (props[k].type === 'array' && JSON.stringify(props[k].items) !== JSON.stringify(p[k].items)) {
        props[k] = { type: 'array' };
      }
    }
  }
  for (const k of drop) delete props[k];
  return { type: 'object', properties: props, required: ['ok', 'mode', 'summary'] };
}

function facadeOf(spec, byName) {
  const modeNames = Object.keys(spec.modes);
  const raws = Array.from(new Set(modeNames.map((m) => spec.modes[m]).filter((n) => byName[n])));
  const schema = unionSchema(raws);
  return {
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    output: {
      schema,
      render(args, v) {
        const mode = (v && typeof v.mode === 'string') ? v.mode : spec.defaultMode;
        const rawName = spec.modes[mode];
        const raw = rawName ? byName[rawName] : null;
        if (raw && raw.output && typeof raw.output.render === 'function') {
          try { return raw.output.render(args, v); } catch (e) { /* 回落到 summary */ }
        }
        return TEXT(String((v && v.summary) || ''));
      },
    },
    execute: async (args, exec) => {
      const a = Object.assign({}, args || {});
      const mode = (typeof a.mode === 'string' && a.mode) ? a.mode : spec.defaultMode;
      const rawName = spec.modes[mode];
      if (!rawName || !byName[rawName]) {
        return {
          ok: false,
          mode: mode,
          summary: '不认识的 mode：' + mode + '。' + spec.name + ' 可用：' + modeNames.join(' / '),
        };
      }
      const callArgs = typeof spec.translate === 'function' ? spec.translate(a, mode) : a;
      const raw = byName[rawName];
      // 2026-12-02 反哺 #25：exec 要透传——运行时采样（live）只能从 exec.agent 拿到会话。
      const out = await raw.execute(callArgs, exec);
      const base = (out && typeof out === 'object') ? out : { summary: String(out == null ? '' : out) };
      // 2026-12-02 反哺 #22：原 audit_capabilities 返回 `ok: b.present || 0`（number）——
      // `ok` 在三值契约里是布尔，被当成数量用是命名冲突。门面统一强制 boolean，
      // 原数量仍在 `present` 字段里，不丢信息。
      const ok = (typeof base.ok === 'boolean') ? base.ok : true;
      let summary = (typeof base.summary === 'string') ? base.summary : '';
      // 有些工具只写 render 不给 summary（如 audit_report）；用原 render 的文本兜底，
      // 再兜不住就写一句可读的完成话，保证 agent 面永远有 summary。
      if (!summary && raw && raw.output && typeof raw.output.render === 'function') {
        try {
          const nodes = raw.output.render(callArgs, base);
          const txt = (Array.isArray(nodes) ? nodes : []).filter((x) => x && x.type === 'text').map((x) => x.text).join('\n');
          if (txt) summary = txt;
        } catch (e) { /* 回落到默认句 */ }
      }
      if (!summary) summary = spec.label + ' · ' + mode + ' 已完成';
      return Object.assign({}, base, { ok: ok, mode: mode, summary: summary });
    },
  };
}

export function buildFacades(rawList) {
  const byName = {};
  (rawList || []).forEach((t) => { if (t && t.name) byName[t.name] = t; });
  return FACADE_SPECS.map((spec) => facadeOf(spec, byName));
}

// 供测试与文档：门面名 → { 默认 mode, 各 mode 对应的原始工具 }
export function facadeMap() {
  const out = {};
  for (const s of FACADE_SPECS) {
    out[s.name] = { defaultMode: s.defaultMode, modes: Object.assign({}, s.modes), label: s.label };
  }
  return out;
}
