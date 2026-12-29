# 体检产品反哺（2026-12-02）：一手复跑 21 个工具后的 17 条缺陷与修订台账

> 触发：用户要求「综合分析 DSH-体检插件参考竞品的缺陷与战略方向」，分析后要求「先核实、成文落盘、依次全部修订」。
> 真源仓库 `E:\Documents\deepseek-harness\plugins\dsh-healthkit`，基线 `0.14.3`（`e5c3b6c`，工作区干净）。
> 核实方法：在本机 `DSH_HOME=C:\Users\Zuoyunlai\.dsh` 上逐个调用 21 个 agent 工具 / CLI / 网页面板 / 原生面板快照，再回 HEAD 逐条 grep 行号与读函数体；凡根因与最初口述不同的，以代码为准并在台账「修正」列注明。
> 测试基线（修订前，2026-12-02 20:18）：`npm test` 链 47 组 **47 pass / 0 fail**。

## 一、核实台账

> 本批共 **22 条**：#1–#17 是「一手跑完 21 个工具」时发现的；#18–#22 是执行修订过程中由新增测试与核实顺带抓到的
> （#18 `audit_boot` 在 profiles 为空时抛错、#19 `test/metrics.mjs` 未隔离 DSH_HOME、#20 判据按 entry id 硬匹配、
> #21 工具面过宽、#22 `audit_capabilities` 的 `ok` 字段与三值契约冲突）。下表是 #1–#17 的逐条核实。

| # | 待核实结论（口述） | 证据（HEAD `e5c3b6c`） | 判定 / 修正 |
|---|---|---|---|
| 1 | `audit_run` 在真宿主里调不通 | 调用返回 `invalid output: "value.topActions" must be an array`。`src/toolface.mjs:374` 写 `topActions: first.topActions.length`（number）；`RUN_SCHEMA` `:33` 声明 `topActions: { type: 'array' }`。`test/tools-shape.mjs:38` 只断言「声明了 output.schema」，不校验 `execute()` 返回值 | **坐实**。README 第一号工具在 agent 面不可用；47 组全绿是因契约从未被执行 |
| 2 | `audit_check` 基线门把存量当新增列出，修法与问题列表对不上 | 实跑：头部「新增 FAIL 1 · 新增 WARN 0 · 存量不计 29」，下方却列 12 条且 FAIL 夹在中间；「修法」8 条里 7 条不在列表。根因（比口述更精确）：`src/report-json.mjs:168` 给每条 check 写的是 `c.fresh`，而 `src/toolface.mjs:1197` 读的是**不存在的** `c.suppressed` → 存量从未被过滤；`src/toolface.mjs:1226` 的 `items` 也不过滤；CLI `bin/audit.mjs:298` 读对了 `c.fresh === true && c.gating !== false`——**同一逻辑两处实现，一对一错**。修法清单来自 `buildRemediation`（`:80-103`）走全量 findings，不看 fresh | **坐实，根因修正**：字段名错 + 工具面与 CLI 不同源 + remediation 不区分新增/存量 |
| 3 | `--disclose` 红线有确定性误报 | 实跑 30 个插件里 5 个被判「uses plaintext http:// to www.w3.org」。`src/disclose.mjs:137` 正则 `http:\/\/([a-z0-9][a-z0-9.-]*\.[a-z]{2,})` 命中 SVG xmlns；`:76` `credentials` 信号是词形匹配，`:60-66` `CERTAINTY` 标它为 heuristic，但 `:129` 红线 `reads credentials/secrets AND has network access` 直接用 `caps.indexOf('credentials')`，不看 certainty；`:234` 人读渲染不显示 certainty | **坐实**。heuristic 以红线口吻输出 |
| 4 | 「默认权限档位」同一事实三种说法 | `audit_findings` R7a：desktop `danger-full-access + never`（P0）；`audit_capabilities` 安全边界：「默认档位 workspace-write」；R8：「无法判定（workspace-write）」。根因：`src/capability-map.mjs:73-79` `sig.permission = {...}` 是**单值覆盖**，按 profile 字母序遍历，最后一个声明了 `defaultPreset` 的 profile 覆盖前面的；`:319-331` `securityBoundary` 只看这一个值 | **坐实**。能力域矩阵丢了 desktop 的 P0 事实 |
| 5 | `audit_capabilities` 语义错位 | `src/capability-map.mjs:185-192`：provider「声明了模型但没有压缩策略」→ `degraded`（「有实现但失效」）；`:313`：「未发现成本记账文件」→ `degraded` | **坐实**。缺压缩策略归 R13（上下文预算域），不是路由失效；无记账文件是 `missing` 不是 `degraded` |
| 6 | 两条 R3c 共享 fp `R3c` | `src/rules.mjs:173-174` R3c 的 `measured` 只有 `unresolved`、无 `profile`、无 `evidence`；`fpOf`（`:9`）取不到 tail → fp 退化为裸规则号。同循环内 R3（`:169`）/R3b（`:172`）都带 `profile: p.name`。**R3d（`:176`）同样漏 profile** | **坐实，补 R3d**。0.14.1 给 R3/R3b/R4/R7 补实例标识时漏了 R3c/R3d |
| 7 | `audit_plan` 把 P1 的 R1 归「配置优化」 | `src/matrix.mjs:34-41` `FAULT_RULES` 只有 R2c/R14/R14b/R22/R23/R24；按其自身定义「能让插件加载失败 / 静默跳过」,**R1（装了未挂载→不生效）与 R25（声明 bundle 未安装→宿主静默跳过，0.14.1 新增）都该在内** | **坐实，补 R25**。R25 是 0.14.1 新增规则时漏加进 FAULT_RULES |
| 8 | 面板 R17 `oldestAgeDays: 15012`（41 年） | `$DSH_HOME/dsh-healthkit/trash/20261116-210205/items/009-lunheng-pkg-*/` 下有 mtime = **1985-10-26**（DOS 日期占位值，zip 解压产物）的文件；`src/util.mjs:54-57` `daysAgo` 无合理性兜底 | **坐实**。数据「真」但语义荒谬：一个占位 mtime 不能代表「最老文件年龄」 |
| 9 | `audit_clean` 不清自己的回收区；R17 报 54 MB 实测 220 MB | (a) `src/clean.mjs:95-141` `scan()` 只有 cache/backup-aged/stale-index/mirror 五类，**无 trash 过期批次组**；`purge()`（`:305`）需显式调用，preview 不提示。实测 `trash/` 220 MB / 7,109 文件，最早批次 11-16 已超 7 天。(b) 偏差根因：`src/util.mjs:46` `walk` 的 `truncated` 是**深度截断**（`maxDepth` 超限置 true），`src/collect.mjs:186` 传 `maxDepth: 5`；trash 最深 8 层，第 6 层以下 3,151/7,177 文件（44%）未计入 | **坐实，根因修正**：R17 的「已截断」是深度截断不是数量截断，README/面板措辞误导 |
| 10 | 账本被开发期噪音污染；trend 文案自相矛盾 | `history.jsonl` 59 条：**54 条无 `source` 字段**（早期版本写入）、4 条 `agent`、1 条 `human`；11-16 一天 50 条。`src/history.mjs:136` `stats()` 的 `series = daily(all)` **不过滤 source**；`:178` 渲染「均值 X（近 7 次）」，但 `tail7 = vals.slice(-7)` 是 daily 折叠后的**近 7 天**，不是 7 次 | **坐实**。文案错误独立成立；来源过滤缺失独立成立 |
| 11 | verify 二元判定不看程度 | `src/verify.mjs:123` `if (cur[t.fp]) status = 'stillThere'`，fp 命中即「还在」；`writePending`（`:59-63`）的 target 不记 `measured` | **坐实**。R19 从 91 个散件降到 6 个，面板上问题清单写 6、验回区写 91，判词仍是「还在」 |
| 12 | 缺「知情接受」状态 | `src/toolface.mjs:1054` `store[hit.fp] = { reason, at, title }`——无 `kind`；`audit_retire` 无 kind 参数；描述只说「误报」 | **坐实**。用户故意开 `danger-full-access + never`，被迫用「误报」语义记档 |
| 13 | triage 与 boot 断链 | `src/triage.mjs:13` `plugin-gone.checks = ['R14','R14b','R23','R24']`——**无 R25**；`:34` `not-loaded.checks` 也无 R25；`src/toolface.mjs:871` 调 `triage(r, { symptom })` 不传 boot 探针结果，而 `audit_boot` 已报出「desktop 补丁 id 重复：windows-mcp-bridge」 | **坐实，补 R25** |
| 14 | 网页面板仍写「服务插件 / 上限」 | `src/panel.mjs:468` 字面 `服务插件 / 上限`；0.14.3 B4 只改了 `trim.mjs`/`toolface.mjs:924`/`client.js`，漏了服务端渲染的 `panel.mjs` | **坐实** |
| 15 | UNKNOWN → WARN 永久化 | `src/report-json.mjs:32` INFO+UNKNOWN → WARN（注释 `:22-24` 明说 R11 是「取不到证据的 UNKNOWN」）。但 R11「未发现成本记账文件」（`rules.mjs:229`）、R10「未发现空白的域名白名单字段」（`:324`）、R16「未发现记忆插件」（`:391`）、R20（`:452`）——这些都是**找了、结果为空**，是 MEASURED 的「不存在」，不是「测不了」。真正的 UNKNOWN 是 R12（运行时值）、R21e（内置预设）、R19（无 workspace.json）这类 | **坐实，定性修正**：UNKNOWN 语义混用——「测了没有」被当成「测不了」 |
| 16 | 退役粒度不连带 | `store` 为 fp→record 的 map，退役 R21a/R21b 后 R21/R21d/R21e 照报 | **坐实**。精确到 fp 是对的设计；本批只在记档时**提示**同 target 的其他发现，不做连带退役 |
| 17 | 内部状态名外露 | `src/weekly.mjs:126` `'第二次运行 ' + (returnedAfter7d ? '是' : '还没有')`——截断了 `src/metrics.mjs:99` 的完整文案「第二次运行：还没有（有效运行 N 次，跨度不到 7 天）」 | **坐实** |

**被推翻 / 修正的半成立结论**（不静默改，记档于此）：
- 口述 #2 说「存量与新增混杂无标记」——对，但初判为「设计缺陷」；核实后是**字段名写错**（`suppressed` vs `fresh`），CLI 侧是对的，属实现漂移而非设计。
- 口述 #9 说 R17「截断」导致 54 MB——对，但初判为「文件数截断」；核实后是 `maxDepth: 5` **深度截断**。
- 口述 #10 说「近 30 天 4 次 vs 近 7 次两套口径」——「近 7 次」实为「近 7 天」，是文案错不是口径错。

## 二、评分（核实后）

本轮不做维度打分（上一轮审计 6.8/10 的口径不适用于「一手复跑」型核实）。只记一条总判断：**17 条全部坐实，其中 5 条根因比口述更精确、3 条各多补一条漏网（R3d / R25×2）**。没有一条是作者 B1–B4 已修过的同款。

## 三、修订批次（依次执行，每批后 `npm test` 全绿 + 真机复跑对照）

| 批次 | 内容 | 涉及 | 验收 |
|---|---|---|---|
| **A（P0 契约）** | #1 `topActions` 改 array；新增 `test/output-contract.mjs`：对 21 个工具各跑一次 `execute()`（只读参数），用其 `output.schema` 校验返回值（手写 mini validator：type/array/items/number/boolean/string） | `src/toolface.mjs`、`test/output-contract.mjs`、`package.json` test 链 | 21/21 通过；修前该测试必须对 `audit_run` 报红（负向验证） |
| **B（事实同源）** | #4 `sig.permission` 改 per-profile 数组，`securityBoundary` 任一 profile 为 danger-full-access 即 degraded 并点名；#5 `modelRouting` 缺压缩策略不再判 degraded（附注「见 R13」），`costVisibility` 无记账 → `missing`；#6 R3c/R3d 补 `profile`+`evidence`；#7 `FAULT_RULES` 加 R1、R25；#8 `daysAgo` 对 age > 36500 天（≈100 年）返回 null 并在 R17 标 `implausibleMtime` | `src/capability-map.mjs`、`src/rules.mjs`、`src/matrix.mjs`、`src/util.mjs` + 对应 test | 真机：`audit_capabilities` 安全边界显示 desktop danger-full-access；`audit_findings` 无重复 fp `R3c`；`audit_plan` 的 R1 进「故障处置」；面板无 15012 |
| **C（披露与门禁）** | #2 `toolface.mjs:1197` 改读 `c.fresh`、`:1226` items 过滤、FAIL 排前、remediation 分「新增 / 存量」两段；#3 `disclose` 的 `http://` 排除命名空间域（w3.org / schemas.microsoft.com / ns.adobe.com / xmlnamespace 等）、红线带最低 certainty、渲染标 `(heuristic)`；#15 R10/R11/R16/R20「未发现 X」类 INFO 的 confidence 改 MEASURED | `src/toolface.mjs`、`src/disclose.mjs`、`src/rules.mjs` + `test/disclose.mjs`、`test/gate.mjs` | 真机：`audit_check` 只列新增条目且修法与之对应；`--disclose` 无「www.w3.org」红线；`audit_check` 退出码不再因 R11 永久 1 |
| **D（自家卫生）** | #9 `clean.scan()` 加 `auditkit-trash-expired` 组（restoreBefore < now 的批次，risk safe，`via:'purge'`），`apply()` 拒绝 trash 内路径；R17 对自家目录 `maxDepth` 提到 8 并把 `truncated` 文案改「目录深度超限」；#10 `history.stats` 增 `humanSeries`（human/automation/cli），trend 默认只统计它、为空时回落并标注；`:178` 「近 7 次」→「近 7 天」；#17 `weekly.mjs:126` 用完整文案 | `src/clean.mjs`、`src/collect.mjs`、`src/history.mjs`、`src/weekly.mjs`、`src/rules.mjs` + `test/clean-guard.mjs` | 真机：`audit_clean preview` 列出过期 trash 批次；R17 dsh-healthkit 不再 54 MB 偏差 4 倍；`--trend` 文案「近 7 天」 |
| **E（最小设计调整）** | #11 `writePending` 记 `measured` 摘要，`evaluatePending` 对 stillThere 行附 `progress`（数值降 ≥50% 标「已减轻」），不新增第六态；#12 `audit_retire` 加 `kind: accepted\|false-positive`（默认后者，兼容），store 写 kind，面板/CLI 已退役区按 kind 分列；#13 triage `plugin-gone`/`not-loaded` checks 加 R25，`audit_triage` execute 调 `bootPreflight` 并把 blockers/warnings 插进「下一步」前；#14 `panel.mjs:468` 「上限」→「基线」；#16 记档成功后 summary 列出同 ruleId 的其他发现 | `src/verify.mjs`、`src/toolface.mjs`、`src/triage.mjs`、`src/panel.mjs`、`client.js` + `test/verify.mjs`、`test/triage.mjs` | 真机：R19 验回行显示「已减轻 91→6」；`audit_retire kind=accepted` 可用；`audit_triage plugin-gone` 出现 boot 探针段；网页面板显示「基线」 |

**本批不做（待规划，理由见「五、战略方向」）**：工具面 21→6 合并、推式通知、接宿主运行时信号、从「体检打分」转「变更守门人」、Qodana 式 baseline 落 VCS。这些是产品方向，不是缺陷修复。

## 四、验证与边界

- 每项修订带可复跑断言；`npm test` 链全绿才算完成；规则/工具描述改动同步 `docs/MATRIX.md`（`test/matrix.mjs`）与 README（`test/docs-drift.mjs`）。
- 本批**不 bump 版本、不 commit、不 push**（用户 git 偏好：先本地，等明确说推再推）。
- 真机复跑统一用 `record=false` / `DSH_HEALTHKIT_SOURCE=agent`，不再往账本里灌测试噪音。

## 五、执行台账（随做随记）

- **2026-12-02 20:18** 开工。`git status` 干净，HEAD `e5c3b6c`，version `0.14.3`。基线 `npm test` 47/47。
- **2026-12-02 20:40 · 批次 A 完成（#1 + 顺带 #18）**
  - 改动：`src/toolface.mjs` audit_run 的 `topActions` 由 `.length` 改为 `first.topActions.map(f => '[sev] ruleId title')`（array of string，对齐 `RUN_SCHEMA`）；新增 `test/output-contract.mjs`（141 断言：21 工具 schema 形状 + 28 组只读 execute 返回值过自己的 schema + render 不抛 + 负向验证）；`package.json` test 链插入 `output-contract`（47→48 组）；README「47 组」→「48 组」并加粗新项。
  - **顺带抓到 #18（新）**：契约测试首次运行即在 `audit_boot({})` 报 `renderBoot: Cannot read properties of undefined (reading 'join')`——`src/recovery.mjs:162-163` 的 `no-profile` 早返回缺 `unknown`/`compat` 字段，全新安装（`profiles/` 为空）调探针必抛。修：早返回补全两字段；`renderBoot:316` 对 `b.unknown` 加 `Array.isArray` 兜底。
  - 负向验证：把 `topActions` 改回 `.length` → 测试精确报 `$.topActions: 期望 array，实得 integer（1）`；还原 → 141 全过。
  - 验收：`node test/output-contract.mjs` → `141 assertions ok`；`test/docs-drift` 10/10；`test/tools-shape` 21 工具；全量 **48/48**。真机直接调 `execute()`：`topActions` 为 `array[3]`。
  - **宿主级验证待重启**：`profiles/desktop/node_modules/dsh-healthkit` 是指向本仓的 `link:`，宿主 11:43 已把旧 `toolface.mjs` 载入内存（ESM 缓存），agent 面 `audit_run` 仍报旧错——需重启宿主后复验。此项列入收口清单，不在本批内可完成。
- **2026-12-02 21:05 · 批次 B 完成（#4 #5 #6 #7 #8 + #9b）**
  - #4 `src/capability-map.mjs`：`sig.permission`（单值覆盖）→ `sig.permissions`（per-profile 数组）；`securityBoundary` 任一 profile 为 `danger-full-access` 即 degraded 并点名。真机：`安全边界（有实现但失效）：默认档位 = danger-full-access（desktop）；各 profile：desktop=danger-full-access、web=workspace-write`。测试加多 profile 反例（desktop 危险 + web 安全 ⇒ 必须仍是 degraded 且点名 desktop）。
  - #5 同文件：`modelRouting` 缺压缩策略不再判 degraded（改 present + 附注「见 R13」）；`costVisibility` 无记账 → `missing`。真机：`模型路由（有实现）：10 个 provider（61 个模型）可路由；1 个 provider 缺压缩策略（见 R13）…`、`成本可见性（无实现）`。测试断言语义同步改写（原断言编码的是旧语义）。
  - #6 `src/rules.mjs`：R3c 补 `profile`+`evidence`，R3d 补 `profile`+`evidence`。真机：`R3c#desktop, R3c#web` 两个唯一指纹（此前两条都叫 `R3c`）。`test/rules-on-fixture.mjs` 新增 `R3c-fp-per-profile` 断言。
  - #7 `src/matrix.mjs`：`FAULT_RULES` 加 `R1`（装了未挂载）与 `R25`（声明 bundle 未安装）；`test/score.mjs` 加 5 条判据断言（R1/R25/R14b 在内，R19 不在，R7a 单列）。
  - #8 `src/util.mjs`：`walk` 过滤 mtime 早于 1990 或晚于现在的占位值并计数 `implausible`；`daysAgo` 对 >36500 天/负值返回 null。真机：R17 dsh-healthkit 的 `oldestAgeDays` 从 **15012 → 111**，`implausibleMtime: 23`。
  - #9b 同批：`src/collect.mjs` 的 disk walk `maxDepth 5 → 8`，`truncated` 语义改为「深度超限 N 个子目录未计」。真机：R17 dsh-healthkit 从「54MB（4471 文件，已截断）」→「202MB（7112 文件，深度超限 17 个子目录未计）」；顺带暴露此前被隐藏的 dsh-ops 729MB / dsh-runtimes 304MB / dsh-windows-mcp 290MB。
  - 验收：全量 **48/48**。
- **2026-12-02 21:20 · 批次 C 完成（#2 #3 #15）**
  - #2 `src/report-json.mjs` 新增 `renderCheckLines(env)`（工具面与 CLI 共用同一份：只列新增、FAIL 排前、能力域不进表、修法按文案去重后拆「本次新增 / 存量」两段）；`src/toolface.mjs` 的 audit_check 与 `bin/audit.mjs` 的 `--check` 都改为调用它——根因是同一逻辑写了两遍、工具面读错了字段名（`c.suppressed` 不存在）。`buildRemediation` 支持 `onlyFps`，`buildGateEnvelope` 产出 `remediationFresh`/`remediationExisting`（老字段 `remediation` 不变，byte-stable）。真机 `--check --remediation`：`（相对基线没有新增问题）` + 修法分两段、同一条 R17 修法不再重复三次、退出码 **0**。`test/gate.mjs` 加 8 条断言（34 项）。
  - #3 `src/disclose.mjs`：新增 `NAMESPACE_HOSTS`/`NAMESPACE_URI`，扫行为代码前抹掉 SVG/XHTML/OOXML 等命名空间 URI（与抹 `credentials:` fetch 选项同一手法）；`redLinesOf` 增加 `evidence` 参数，红线继承成员 token 的最低确定性，heuristic 成员加「（静态信号，可能只是词形，需人工复核）」；人读渲染加「词形启发式」清单。真机 `--disclose` 中 `www.w3.org` 命中数 **5 → 0**。`test/disclose.mjs` 加 5 条（36 项）：命名空间不算联网、真主机仍写红线、heuristic 红线带标注。
  - #15 `src/rules.mjs` + `src/collect.mjs`：区分「扫了、没有」与「没扫成」——新增 `facts.costTrackerScanned`；R11 分两支（扫过无文件 = MEASURED「未发现…不算问题」；扫描失败 = UNKNOWN）。R8/R10/R16/R21 的「未发现 X」类 INFO 同步改 MEASURED。`test/degradation.mjs` 的 R11 用例拆成「实测空（不算降级）」与「没扫成（真降级）」两条，并新增「标题只说未发现、不许替用户下结论」断言。
  - 验收：全量 **48/48**。
- **2026-12-02 21:40 · 批次 D 完成（#9a #10 #17 + 顺带 #19）**
  - #9a `src/clean.mjs`：`scan()` 新增 `auditkit-trash-expired` 组（`listBatches()` 里 `ageDays >= PURGE_AFTER_DAYS` 的批次），标 `via:'purge'`；`apply()` 拒绝这组（不能把垃圾搬回垃圾堆），`renderScan` 给 `[过期·purge]` 标签；`entry()` 的 walk 深度 6→8 对齐 R17。真机：`可清理 86.0 MB … [过期·purge] auditkit-trash-expired · 过期回收区（≥7 天的 1 个批次） · 37.1 MB / 4960 文件`。`test/clean-guard.mjs` 加 4 条断言。
  - #10 `src/history.mjs`：`stats()` 增 `seriesBasis`/`excludedRuns`，趋势默认只统计 human/automation/cli，无人类记录时回落全量并标注；`renderStats` 文案「近 7 次」→「近 7 天」并加「口径：只统计人类/自动化触发的运行（已排除 agent 顺手跑的 3 天）」。`src/panel.mjs` 的趋势卡改为「N 天有记录 · 人触发 N 次 · 账本 N 条」。真机 `--trend`：`近 30 天 1 天有体检 · 最新 9.71/10 · 2026-11-19` + 口径行。`test/metrics.mjs` 加 7 条断言（24 项）。
  - #17 `src/weekly.mjs`：`第二次运行 还没有` → `第二次运行：还没有（有效 N 次，跨度不到 7 天）`，与 `metrics.renderMetrics` 同措辞。真机 `--digest`：`第二次运行：是（有效 2 次 / 2 天，跨 13 天）`。
  - **顺带 #19（新）**：`test/metrics.mjs` 此前没设 `DSH_HOME`，`history.stats()` 读的是真实账本——断言在真实数据上跑、恰好通过。补 `process.env.DSH_HOME = home`。这是「测试隔离缺口」，不是产品缺陷，记档于此。
  - 验收：全量 **48/48**。
- **2026-12-02 22:05 · 批次 E 完成（#11 #12 #13 #14 #16）**
  - #11 `src/verify.mjs`：`writePending` 的 target 增 `measured`（只取数值键，`numericOf`）；`evaluatePending` 对 `stillThere` 算 `progress`（同一数值键降幅 ≥50% 才标，附 `note: '已减轻（underscore 91 → 6，-93%）'`），不新增第六态。`src/toolface.mjs` 的 audit_verify 渲染附该 note。`test/verify.mjs` 加 6 条断言（含「降幅 <50% 不标」负例）。
  - #12 `src/toolface.mjs` 的 audit_retire 加 `kind: false-positive|accepted`（默认前者，兼容旧调用），store 落 `kind`；`RETIRE_SCHEMA` 加 `kind`/`siblings`；`src/panel.mjs` 的已退役区按 kind 分列（`知情接受 N / 误报 M`，行尾标 `[知情接受]`）；`client.js` 加中英 `accepted` i18n 并显示标签；`bin/audit.mjs` 的 `--retire` 支持 `--kind`，帮助文本同步。真机（tmp home 造 accepted + false-positive 各一条）：`kinds: ["accepted","false-positive"]`、页面同时出现「知情接受」「误报」。
  - #13 `src/triage.mjs`：`plugin-gone`/`not-loaded` 的 checks 补 `R25`；`triage()` 接受 `opts.probe`，在「下一步」前插「预启动探针」段（只留 patch/bundle/manifest/package-json/host-version/no-profile 相关项）；`src/toolface.mjs` 的 audit_triage execute 调 `bootPreflight` 并输出 `probeItems`。真机：`预启动探针…也报出 1 条：! [patch-duplicate-id] desktop：补丁 id 重复：windows-mcp-bridge`。`test/triage.mjs` 加 5 条断言。
  - #14 `src/panel.mjs:468`「服务插件 / 上限」→「服务插件 / 基线」。真机网页面板：有「服务插件 / 基线」、无「上限」。
  - #16 `src/toolface.mjs` 记档成功后 summary 追加「同规则还有其他 N 条没有连带记档（…）——要一起处理就分别传 fp」；CLI 同步打印。`test/false-positive-zone.mjs` 加 6 条代码形状断言。
  - 验收：全量 **48/48**。
- **2026-12-02 22:20 · 文档同步**：README 的 `audit_retire` 行改为「两种档位」；`docs-drift` 10/10、`matrix` 24/24 通过（`docs/MATRIX.md` 无需重生成）。

## 六、修订后真机对照（同一台机器、同一份配置）

| 观测点 | 修订前（0.14.3 `e5c3b6c`） | 修订后 | 是否本批造成 |
|---|---|---|---|
| `audit_run` | 宿主报 `value.topActions must be an array` | `topActions` 为 `array[3]`；141 断言契约测试 | 是（#1） |
| 安全边界（能力域） | 「默认档位 workspace-write」（丢了 desktop 的 P0） | 「danger-full-access（desktop）；desktop=…、web=…」 | 是（#4） |
| 模型路由（能力域） | degraded：「1 个 provider 声明了模型但没有压缩策略」 | present：「10 个 provider（61 个模型）可路由；1 个缺压缩策略（见 R13）」 | 是（#5） |
| 成本可见性（能力域） | degraded「有实现但失效」 | missing「无实现」 | 是（#5） |
| R3c 指纹 | 两条都叫 `R3c` | `R3c#desktop` / `R3c#web` | 是（#6） |
| `audit_plan` 分类 | R1「装了未启用」进「配置优化」 | R1 / R25 进「故障处置」 | 是（#7） |
| R17 dsh-healthkit | 54 MB（4471 文件，已截断），`oldestAgeDays 15012` | 202 MB（7112 文件，深度超限 17 个子目录未计），`oldestAgeDays 111`、`implausibleMtime 23` | 是（#8/#9b） |
| R17 大目录条数 | 6 条 | 8 条（新暴露 dsh-ops 729 MB、dsh-windows-mcp 290 MB） | 是（#9b，数字更真） |
| `audit_clean preview` | 48.9 MB，无自家回收区 | 86.0 MB，含 `[过期·purge] auditkit-trash-expired 37.1 MB / 4960 文件` | 是（#9a） |
| `audit_check --remediation` | 头部「存量不计 29」但列 12 条混杂；修法 8 条 7 条对不上；exit 2 | 只列新增、无新增时明说；修法分「本次新增 / 存量」；exit **0** | 是（#2/#15） |
| `--disclose` 的 `www.w3.org` 红线 | 5 个插件中招 | **0**；heuristic 成员带「可能只是词形」标注 | 是（#3） |
| `--trend` | 「近 30 天 4 次体检」「均值（近 7 次）」 | 「近 30 天 1 天有体检」「近 7 天」+「只统计人类/自动化触发（已排除 agent 3 天）」 | 是（#10） |
| `--digest` 运行数据 | 「第二次运行 还没有」 | 「第二次运行：是（有效 2 次 / 2 天，跨 13 天）」 | 是（#17） |
| `audit_triage plugin-gone` | 只报 R14 | 额外带出 `! [patch-duplicate-id] desktop：补丁 id 重复：windows-mcp-bridge` | 是（#13） |
| 网页面板 | 「服务插件 / 上限」 | 「服务插件 / 基线」 | 是（#14） |
| R13（压缩策略覆盖率） | P1「64.9%（24/37）」 | **不再命中** | **否**——机器配置在会话期间变了（模型 37→61、覆盖率 ≥80%、默认模型已有策略）。如实记录，不当作本批改进 |
| 总分 | 5.00（P0 1 / P1 4 / P2 10 / INFO 15，30 条） | 5.00（P0 1 / P1 3 / P2 10 / INFO 17，31 条） | P0/P2 未变；P1 少的是 R13（见上）；INFO 多 2 条是 R17 新暴露的大目录 |

## 七、终检（2026-12-02 23:10，含批次 F）

- `git diff --check` → **0**
- 改动文件逐个 `node --check` → 全部通过（19 个源文件 + 2 个新/改测试）
- 全量测试 **3 轮**：`48/48 · 48/48 · 48/48`（`package.json` test 链 47→48 组，新增 `test/output-contract.mjs`）
- `plugin_doctor(host=true)`：pass 25 / warn 1 / skip 6 / **fail 1**
  - **X1 FAIL —— 核实后判定为 doctor 的基线过期误报，不改 peer 走廊**：doctor 用宿主基线 `0.2.1-alpha.1`，而本机真实宿主是 **`0.2.2-rc.5`**（`dsh --version` 与 `app.asar` 内 `"version": "0.2.2-rc.5"` 一致）。本插件声明 `>=0.2.2-0 <0.3.0`，`0.2.2-rc.5` **满足**；`dsh-healthkit --boot --host 0.2.2-rc.5` 也自证 `宿主版本对账：ok — 声明覆盖当前宿主`。所以「宿主会把整行 disabled」不成立，真实原因在 doctor 的比对集。`git diff package.json` 确认本批只改了 `scripts.test`，peer 走廊一字未动。
  - R6 WARN：`engines.node ">=20"` 与官方 `^22.19.0 || >=24.0.0` 的相交性需人工确认（既有；本机 Node 26 在范围内）。
- `git status`：改动**未提交**；`package.json` 的 `version` 仍是 **0.14.3**（未 bump）。
- 宿主级 `audit_run` 复验：需重启宿主（`link:` 装在内存里缓存了旧 `toolface.mjs`），已列入「下一步」。

## 八、本批未修（已定位，留待下一批）

| 项 | 现象 | 为什么本批不做 |
|---|---|---|
| 推式通知的「主动推」 | ✅ 第一层已做（#24）：chip 能显示「↑N 回归 / ✓N 修好」。**仍未做**：真正的主动推——宿主没有给插件的通知面 | 需要宿主提供通知/事件面，插件侧做不到 |
| R12 的运行时核对 | ✅ 部分做了（#25 有了 `runtime`），但 R12 扫的是 `*Model` 键（含 image-gen 的 seedreamModel），与「LLM 运行时的 provider/model」不是同一语义 | 要按插件类型分别核对，属判据重构 |
| 守门人的「触发点自动化」 | ✅ 第 3 步做了文案引导（描述 + 面板 footer）。**仍未做**：文件 watcher 自动跑体检 | 每次改 patch 都跑全量，噪音与成本都远大于价值 |
| `capability-map` 的 `THIRD_RE` 按包名正则归类 | 它是「按能力归类插件名」的设计（B3 已把三处粗筛改成按职责），不是 entry id 硬匹配 | 保留；改它需要能力域定义重整 |

> 已完成的批次：G（工具面 21→7，第十一节）、H（推式通知第一层 #24，第十二节）、I（运行时信号 #25，第十三节）、J（守门人 #26，第十四节）。

## 九、核证台账修正（前一轮口述被推翻的结论）

| 前一轮结论 | 本轮核实 | 结论 |
|---|---|---|
| 「peer 走廊 X1 FAIL 是既有缺陷，改走廊是发版决策需作者定」 | 真实宿主 `0.2.2-rc.5` 落在 `>=0.2.2-0 <0.3.0` 内，`--boot --host` 自证 ok；doctor 用的是过期基线 | **推翻**：不是缺陷，是第三方工具的基线过期。peer 不动 |
| 「R13 判据按 entry id 硬匹配需新采集面，属判据重构，本批不做」 | 现有 `patchEntries` 已含完整 `config`，按形状识别不需要新采集面 | **推翻**：本批已修（#20） |
| 「连带退役与 V03 冲突，需设计取舍」 | 冲突只在「默认连带」；做成**显式开关**即可既保留 V03 又不丢用户心智 | **推翻**：本批已修（#16 完整版） |
| 「#7 按本表定义，R1 与 R25 都该进 FAULT_RULES」 | R1「装了没启用」不影响「能不能加载」——插件本来就没声明要加载；真故障是同族的 R25（声明了 bundle 但没装）。R1 进故障处置属于**过度收紧**，用户随即提出「装了未启用判 P1 是不是太严」 | **推翻**：R1 降为 P2、移出 FAULT_RULES，并拆出 R1c（见第十七节后的 #33） |

## 十、批次 F 执行台账（2026-12-02 23:00）

- **#20 R13 / R6 / R7 的形状化判据**（`src/rules.mjs`）
  - 新增 `findPermissionEntry` / `entryShapes` / `pickDefaultModel` / `providerModelList` / `stableProvidersKey` 五个纯函数；替换 4 处 `e.id === 'permission' | 'llm-pi-ai' | 'compaction-basic' | 'agent-default-model'`。
  - 判据：`providers` 是对象且值带 `models` 数组 → provider 声明；`modelPolicies` 是数组 → 压缩策略；`provider`+`model` 是字符串对 → 默认模型候选（优先 id/name 含 `default-model` 的）。
  - R6 的 provider 块比对改为键序稳定序列化（`stableProvidersKey`），避免「同内容不同顺序」误判漂移。
  - `test/rules-on-fixture.mjs` 新增 3 条断言：把 `llm-pi-ai`/`compaction-basic`/`agent-default-model`/`permission` 四个 id 全部改名后，R13 / R7a / R6 **仍须命中**。
  - 真机：R6 仍命中（desktop/web 的 providers 确实不同）；R13 仍不命中，但原因已查清——形状化后 desktop 是 37 模型 / 25 策略 / 覆盖率 **64.9%**，且默认模型 `deepseek-account/deepseek-flash` 有策略，按 `ratio < 50 || 默认模型无策略` 的判据不该报。**不是规则失效**。
- **#16 连带退役完整版**（`src/toolface.mjs`、`bin/audit.mjs`）
  - `audit_retire` 加 `includeRelated`（默认 false）；`true` 时把同 `ruleId` 的其他发现一并记档，每条各写一份记录、理由带「随 X 连带记档」；返回 `retiredNow` 列出本次实际记档的 fp。
  - CLI `--retire` 加 `--include-related`，帮助同步。
  - `RETIRE_SCHEMA` 加 `retiredNow`；`test/false-positive-zone.mjs` 加 3 条形状断言（必须是显式开关）。
  - **真机验证（真实 `$DSH_HOME`，验证后已撤销）**：`finding=R17#attachments, kind=accepted, includeRelated=true` → `retiredNow` 8 条（R17 的 8 个目录）；store 里 8 条 `kind: accepted`；`action=restore, finding=R17` → 全部撤销，原有 3 条记录（R20#image / R21a / R21b）完好。备份在 `/tmp/ret-backup.json`。
  - 验收：全量 **48/48**。

## 十一、批次 G 执行台账（2026-12-02 23:50）：工具面 21 → 7
**动机**（第一轮分析的结论）：21 个工具的描述+参数约 6,900 字符常驻每轮；比 token 更贵的是**选择负担**——run / findings / plan / digest / triage 语义边界模糊，README 自己写「21 个工具（查手册用，不必先读）」。一个治理上下文成本的插件，自己是上下文成本来源。

**做法**：新增 `src/facades.mjs`，把 `toolface.mjs` 的 21 个原始定义（改名 `rawToolList`）折成 7 个门面，用 `mode` 表达切面。**原实现零改动**——门面只做分派、统一外壳 `{ ok, mode, summary }`、以及 render 委托。

| 门面 | mode | 覆盖的原工具 |
|---|---|---|
| `audit` | run / findings / explain / plan / triage / trend / digest / feedback | 8 |
| `audit_gate` | check / boot | 2 |
| `audit_snapshot` | checkpoint / rollback / verify / diff | 4 |
| `audit_clean` | preview / apply / list / restore / purge | 1（5 个 action） |
| `audit_capabilities` | matrix / trim / recommend | 3 |
| `audit_report` | md / export | 2 |
| `audit_retire` | retire / restore / list | 1（3 个 action） |

- 27 个 mode，覆盖 21 个原始工具；`facadeMap()` 导出映射供测试与文档使用。
- 门面 schema = 各 mode 原 schema 的并集；同名字段类型冲突（`retired` number/boolean、`fixed` number/array、`items` 对象数组/字符串数组）时**不声明该字段**（仍出现在返回值里，schema 不设 `additionalProperties:false`）；同名同类型但 `items` 不同时降级为裸 `array`。
- **契约强度不降**：`test/output-contract.mjs` 重写为「7 门面 × 27 mode」，每个 mode 用**原工具**的 schema 校验返回值，共 **207 断言**（含负向验证：把 `topActions` 改成 number 仍被抓到）。
- 顺带 **#22**：原 `audit_capabilities` 返回 `ok: b.present || 0`（number，0.8.5 的兼容字段），与门面 `ok: boolean` 冲突——已删除该兼容字段（数量仍在 `present` 里），`CAPS_SCHEMA` 的 `ok` 改回 boolean。

**收益（实测，不夸大）**：

| 指标 | 前 | 后 | 变化 |
|---|---|---|---|
| 工具数 | 21 | 7 | **-66%** |
| 描述+参数字符 | 6,943 | 5,242 | **-24%**（≈3.3K → 2.5K token/轮） |
| 单个门面描述 | — | 153–295 字符 | 7 段，每段自带 mode 清单 |
| 选择入口 | 21 个名字 | 7 个名字 + 27 个 mode | 名字层收敛 |

> 诚实说明：字符只降 24%，不是「减半」——因为每个门面的描述要把 mode 讲清楚。真正的收益在**名字层从 21 收敛到 7**，以及「同一件事只有一个入口」的心智负担。

**同步改动**：
- `test/tools-shape.mjs` 重写：断言 7 门面存在、每个都有 `mode` 参数、mode 映射完整；行为断言（记档回环、验回当场重算、能力域六态、init 文案）改成「门面 + mode」调法。
- `test/output-contract.mjs` 重写（见上）；`test/docs-drift.mjs` 的「工具表行数」与「标题」正则允许裸 `audit` 与「7 个工具」的空格；`test/audit-fixes.mjs` 的 `audit_report` 调用补 `mode:'md'`。
- `src/init.mjs` 文案：`audit_report` → `audit_report mode=md`；工具面清单一律走 `buildTools()` 现算（自动 7 个）。
- README 工具表 21 行 → 7 行，标题改「## 7 个工具（一个工具一组 mode…）」；正文 4 处旧名改新写法；SECURITY.md 4 处、COMPLEMENTARY.md 1 处同步。
- `apply-inject.mjs` 的工具清单本来就是现算（`buildTools({}).map(t => t.name)`），**无需改动**——这是 0.13.2 收敛单一真源的收益。

**真机验证**：`audit.run` → 5 分 / P0 1 / P1 3 / `topActions` 为数组；`audit_gate.check` → exit 0；`audit_gate.boot` → canBoot true / blockers 0；`audit_snapshot.verify` → stillThere 6；`audit.output.render` 非空（685 字符）。

**边界**：
- **这是 breaking change**：`audit_run` / `audit_findings` / … 这些名字不再存在，老调用方（含任何按旧名写的 prompt 或脚本）会失效。**未 bump 版本**（仍 0.14.3），建议下次发布走 **0.15.0**。
- 宿主级生效需重启（`link:` 装在内存里缓存了旧工具面）。

## 十二、批次 H 执行台账（2026-12-03 00:20）：推式通知第一层（#24）

**问题**：`/api/badge` 这个「便宜敲门入口」早就有（`src/panel.mjs` 的 `collectBadge`，注释写明「只读账本最后一行，不跑体检」），侧栏 tab chip 也有（`client.js` 的 `P0 {n}`）。但 **badge 只读账本**，而「这次重启修好了几条 / 有没有回归」这条最有敲门价值的信息，早就被 `index.js` 的 `startupVerify` 写进 `verify/last.json` 与 `plugin-status.json` 了——只是没人读它。结果：验回在工作，用户永远不知道。

**改动**：
- `src/panel.mjs`：`collectBadge()` 增加 `change`（读 `verify/last.json`：`at` / `ageDays` / `fixed` / `stillThere` / `muted` / `regressions`）与 `chip`（**优先级判定放在 Host，可测**：`regress > p0 > fixed`，`muted` 不敲门——它是「用户已处理过的事」）。
- `client.js`：`useAlertP0` → `useAlert`，`chipOf` 只按 `badge.chip.kind` 选文案与颜色（回归/ P0 红，修好绿），**不在 client 侧重算优先级**——避免 Host/client 两套判据漂移。i18n 加 4 个键（`chipRegress`/`chipFixed` 及两条 tip，中英各一份）。
- 仍然是 O(1) 小文件读取：不跑体检、不写状态、不做全量扫描。

**真机验证**：`collectBadge()` → `{ p0: 1, change: { at: '…12:59:20', ageDays: 0, fixed: 0, stillThere: 6, muted: 0, regressions: 0 }, chip: { kind: 'p0', n: 1 } }`——与当前机器状态一致（1 条 P0、无回归、无修好）。

**测试**：`test/badge.mjs` 加 10 条断言（29 项）：回归优先于 P0、P0 优先于修好、P0 清零后报「修好 N」、muted 不进门、无验回时 `change`/`chip` 都为 null、client 只做文案映射。

**诚实边界**（这层做到了什么、没做到什么）：
- **做到了**：重启后，侧栏标签会显示「↑N 回归」或「✓N 修好」——用户不打开面板也能看见这次变更的结论。
- **没做到**：这不是「主动推」。宿主没有给插件的系统通知面，chip 仍是**页面加载时问一次** `/api/badge`。真正的「升级后立刻冒出来」需要宿主提供通知/事件面，插件侧做不到。
- 待重启验证：`link:` 装在内存里缓存了旧 `panel.mjs`，HTTP 端到端要重启后复验。

**验收**：全量 **48/48**。

## 十三、批次 I 执行台账（2026-12-03 00:50）：接运行时信号（#25）

**先推翻一条旧结论**：R16 的修法写着「本插件拿不到 Session 句柄」——**这是错的**。查宿主契约（`cordis_inspect_query` 的 Service/Event provider）得到的真实路径是：

```
exec.agent.id                      → Agent { id: SessionId }
  → ctx.get('sessions').get(id)    → Session
    → tokenMeter.contextPressure(session)   → { pressureTokens, contextWindow }
    → tokenMeter.measure(session)           → { totalTokens, surfaceTokens, nodes[] }
    → tokenMeter.estimateMessage(message)   → 逐条估算
    → session.toolHistory()                 → { tools: ToolSchema[], updates }
    → ctx.get('tools').definitions()        → 当前可见工具定义
```

所以「上下文成本未量化」不是能力问题，是当时没探这条路径。

**新增 `src/runtime.mjs`**（纯读、不写盘）：
- `sessionOf(exec, getService)` → 三步容错（无 agent / 无 sessions 服务 / 会话不活），全部返回 `{ ok:false, reason }`。
- `sampleRuntime(exec, { getService, budgetMs })`：工具面（`toolCount` / `toolNames`）、上下文压力、**按 role 拆 token**（`byRole`，固定注入 = `system + developer`）、`measure`（有时间预算，默认 800ms，超了跳过并注明）。
- `renderRuntime(rt)` → 人读一行，工具面与报告共用。
- 设计红线：拿不到就 UNKNOWN，**不许假装通过**；子代理采到的是子会话，透传 `origin: 'subagent'` 由规则层判断。

**接线**（4 处）：
- `index.js`：`buildTools({ ..., getService: (n) => { try { return ctx.get(n); } catch { return null; } } })`——走 `ctx.get`，不在 apply 顶层裸读属性。
- `src/engine.mjs`：`audit(opts)` 收 `opts.runtime`，**浅拷贝 facts 再挂**——运行时采样每次不同，写进缓存对象会让下一次读到上次的 token 数。
- `src/toolface.mjs`：`audit_run` 的 `execute(args, exec)`，`live:true` 时采样；返回 `runtime` 人读摘要（schema 里是 string，空串 = 没采）。
- `src/facades.mjs`：门面把 `exec` 透传给原工具（否则 live 永远拿不到会话）。

**规则改造**：
- **R16**：有 `runtime.fixedInjectionTokens` → `MEASURED` + 「每轮固定注入 ≈ N tokens（实测估算）」，修法改成「关掉其余可省约 N tokens/轮」；没有则维持原 `MEDIUM` + 「未量化」。
- **R15**：有 `runtime.toolCount` → 「本会话实际装载工具 N 个（实测）」，`measured.loadedTools`，置信度 `MEASURED`。
- **R12 未改**：它扫的是 `*Model` 键（含 image-gen 的 `seedreamModel`），与「LLM 运行时 provider/model」不是同一语义；强行核对会造出新的误报。已记入第八节。

**测试**：新增 `test/runtime.mjs`（40 断言，测试组 48 → **49**）：无 agent / 无服务 / 会话不活 / 正常 / 无 tokenMeter / 预算超限 / 局部抛错 / 子代理 / 渲染 / `getService` 抛错 / 端到端（`audit mode=run live=true` 把 200 tokens 喂进 R16）。

**真机验证（降级路径）**：`audit mode=run live=true` 在无服务注入的 Node 进程里 → `runtime: "运行时信号不可用：no-service-getter"`——不崩、不编数。

**待重启验证**：真实会话上的 `live=true` 需要宿主运行新代码（`link:` 缓存），重启后 `audit mode=run live=true` 应返回「已装载工具 N 个 · 固定注入 ≈ X tokens」。

**边界**：`measure()` 是 O(surface)，大历史会话上可能几百毫秒——所以 `live` 默认 false、且带预算。

## 十四、批次 J 执行台账（2026-12-03 01:10）：转「变更守门人」第 1–3 步（#26）

不是一次翻，是三步：

**第 1 步 · 首屏换轴**：`src/panel.mjs` 的 `collectSummary` 新增 `gate` 段（`boot` / `lastCheckpoint` / `change`），`pageHtml` 在分数卡**之前**渲染三行：

```
上次变更   cp-<id>（reason）· 时间 · N 个文件 · 当时 可启动/7.5 分 → 现在 可启动/5 分
现状       配置可加载 · 1 个警告 · 另有 1 条 P0 压着分数封顶（或「静态看起不来」+ 首个阻断项）
回滚点     cp-<id> 可用 —— audit_snapshot mode=rollback, id=…, confirm=true（或「无，先建一份」）
```

原生侧栏面板（`client.js`）同步加了 `gateCard`，排在英雄卡之前——因为 README 说原生面板才是推荐路径。

**第 2 步 · 变更前后对比**：`checkpoint()` 的 manifest 新增 `baseline`（`canBoot` / `blockers` / `warnings` / `score` / `findings` / `p0`），由 `audit_checkpoint` 调用方算好传入（那里能跑 boot 探针 + 一次体检，checkpoint 是低频动作）。`listCheckpoints()` 透出 `baseline`，面板据此出「当时 → 现在」。不传 `baseline` 时为 `null`，老快照语义不变。

**第 3 步 · 触发点（文案，不是 watcher）**：
- `audit_gate` 的描述追加「改完 cordis.patch.yml、装/卸/升过插件之后，先跑 mode=boot 再重启——它能在你把宿主弄挂之前就判出来」
- `audit_snapshot` 的描述追加「升级或改配置**之前**先跑 mode=checkpoint」
- 两个面板的 footer 各加一行同样的引导。

**为什么不做文件 watcher**：每次改 patch 都跑全量采集，噪音与成本都远大于价值；把「什么时候该跑什么」写进 UI 更划算。

**验证**：
- 真机 `collectSummary().gate` → `{ boot: { canBoot: true, blockers: 0, warnings: 1 }, lastCheckpoint: null, change: null }`（当前机器没有快照），面板渲染出「还没有快照」的空状态。
- 造的测试快照（`cp-20261202-210807`，reason=test）已删除，checkpoints 目录恢复为空。
- `test/recovery.mjs` 加 4 条（49 项）：manifest 记 baseline、`listCheckpoints` 透出、不传时为 null（向后兼容）。
- `test/panel-contract.mjs` 加 5 条（43 项）：`gate` 三件齐 / `boot.canBoot` 布尔 / `lastCheckpoint` 形状 / `change` 只在有基线时出现 / 面板源码确实渲染三行。

**验收**：全量 **49/49**（测试组 48 → 49，README 已同步）。

**仍未做**：文件 watcher 自动体检（见第八节）；真正的「主动推」（见第十二节边界）。

## 十五、重启后验证（2026-12-03 00:28，宿主已重启，GUI 端口 4341 → 4700）

四件待验项的结果：

| 待验项 | 实测 | 判定 |
|---|---|---|
| 工具面是否变成 7 个门面 | `audit mode=run` 正常返回 5 分 / P0 1 / P1 3 / 31 条 | ✅ 7 门面生效 |
| live 采样能否拿到真实会话 | `audit mode=run live=true` **调用成功**，但返回值里 `runtime` 没有进渲染（见 #29） | ⚠️ 半成（代码在跑，输不出） |
| badge 是否带 change/chip | `GET /dsh-healthkit-panel/api/badge` → `change: {at:'…16:26:57', fixed:0, stillThere:6, muted:0, regressions:0}`、`chip: {kind:'p0', n:1}` | ✅ 端到端 |
| 面板首屏三行 | 无快照时：「还没有快照 + 引导 / 配置可加载·1 个警告·另有 1 条 P0 / 无」；建快照后：「`cp-20261203-002929`（first-after-upgrade）· 12-03 00:29 · 12 个文件 · 当时 可启动/5.00 分 → 现在 可启动/5.00 分」 | ✅ 端到端（含缓存 55s 后刷新） |
| checkpoint manifest 带 baseline | `{"canBoot":true,"blockers":0,"warnings":1,"score":5,"findings":31,"p0":1}` | ✅ |

**重启验证时顺带发现并修掉的 4 处**（#27–#30）：

- **#27 首屏文案还写旧工具名**：`digest.mjs` 的 `renderFirstScreen` 输出「`audit_findings` 或 `--findings` 看全量」——工具面早就折成 7 个门面了。改成 `audit mode=findings`。顺带修掉「其余 另有 11 条计分项」的重复措辞（`tail` 里已含「另有」又被前缀了一次）。**`digest.mjs` 是上一轮 grep 漏掉的文件**（只 grep 了 panel/client/bin/README/SECURITY/COMPLEMENTARY）。
  - 同类漏网一共 4 处，一并修掉：`capability-map.mjs`（两处「跑 audit_trim」→ `audit_capabilities mode=trim`）、`metrics.mjs`（「跑 audit_verify」→ `audit_snapshot mode=verify`）、`recommend.mjs`（「先跑 audit_trim」）、`report-json.mjs`（「跑一次 audit_run 记账」→ `audit mode=run`）。**`facades.mjs` 与 `toolface.mjs` 里的 `name: 'audit_xxx'` 是内部原始工具名，不对外，保持不动。**
  - **重启前预检**：用新代码生成面板 HTML 与 `audit` 首屏渲染，正则扫旧工具名 → 都是「无」。这套检查以后可以当发布前的一条固定动作。
- **#28 面板时间线仍是噪音**：`snapshot.writeRun` 从来没有 `source` 字段，所以 `verify.timeline` 无法区分「开发期 agent 连跑 8 次」与「用户真跑」。修：`writeRun` 记 `source`（`agent`/`cli`/`human`），`listRuns` 透出；`timeline` 加 `perDay` 选项（按天折叠，与 `history.daily` 同口径），面板改用 `{ perDay: true }`——真机从 **11 行噪音降到 4 行**。旧快照没有 source 的标 `[历史]`，不静默改。
- **#29 live 采样输不出**：`live=true` 采到了却没人看得到——`audit_run` 的 `render` 没有输出 `runtime` 字段。修：render 加「— 运行时采样（live）—」段。这是「功能做了但用户看不见」的典型。
- **#30 live 结果不可复盘**：采样只在调用现场存在，事后无法回答「上次到底采到什么」。修：新增 `runtime/saveLast` + `readLast`（`$DSH_HOME/dsh-healthkit/runtime-last.json`，几 KB），`live=true` 时自动留档。**这是本模块唯一的写**，写的是插件自己的数据目录。

**测试**：`test/verify.mjs` 加 4 条（`perDay` 折叠 + 来源保留）；`test/runtime.mjs` 加 5 条（留档往返 + 路径 + 无文件返回 null，45 项）；`test/digest.mjs` 加 3 条（门面文案 + 不出现旧名 + 无「其余 另有」重复，22 项）。

**终检**：全量 **49/49 连跑三轮**；13 个改动文件 `node --check` 全过；`git diff --check` 干净；`version` 仍 `0.14.3`；改动未提交。

**一个必须说明的边界**：#27 与 #29 的修复各自需要一次重启才会在宿主的渲染层生效（`render` 与文案都是内存里的旧代码）。也就是说**这一轮验证证明了数据层与 HTTP 层全通，渲染层的最后一跳要下次重启才可见**——但 `runtime-last.json` 的留档会在下次 `live=true` 调用时立即产生，可以从磁盘直接确认采样是否真的拿到了数。

## 十六、第二次重启验证（2026-12-03 00:39，端口 4700 → 9286）

两件待验项都通过，而且 `live` 第一次吐出了真实数据：

| 待验项 | 实测 | 判定 |
|---|---|---|
| 首屏文案 | 「其余 11 条计分项 / 17 条 INFO（不计分，观测用）：`audit mode=findings` 或 `--findings` 看全量」——「其余 另有」重复已消失 | ✅ #27 |
| live 采样输出 | 末尾出现「— 运行时采样（live）—」段，内容见下 | ✅ #29 |

**第一次拿到的真实运行时数据**（`audit mode=run live=true`，同时落进 `runtime-last.json`，4.8 KB）：

```
会话 session-be7f514d-… · 已装载工具 189 个 · 每轮固定注入 ≈ 17718 tokens（system+developer）
最近一次 prompt 691256 / 窗口 1048576 · 会话面 416046 tokens · 采样耗时 5ms
byRole: system 17383 / developer 335 / user 13901 / assistant 199699 / tool 184728
messageCount: 1393 · origin: primary · notes: []
```

这组数字本身就是结论：

- **189 个工具、17,718 tokens 的固定注入**——工具面过大的症状第一次被量化。而 healthkit 自己只占 7 个。
- **上下文压力 66%（691K / 1M）**——之前 R16 只能说「几套记忆插件在注入」。
- **采样只花 5ms**（`measure` 命中缓存），说明「800ms 预算」是宽松的，`live` 可以更常用。

**顺带修的最后一环（#31）**：`live` 的采样只在**那一次 `mode=run`** 里有效——`findings` / `plan` / `digest` 各自跑一次 `audit()`，读不到 `facts.runtime`，于是 R16 在问题清单里仍写着「每轮固定注入开销未量化」，与刚看到的 17,718 tokens 自相矛盾。

修法：`engine.audit()` 在没传 `opts.runtime` 时回退到「最近一次 live 采样」（`runtime-last.json`，**≤30 分钟**），并标 `stale: true` / `ageMinutes`；R16 的标题据此写「（上次 live 采样 刚刚）」而不是假装是现采。超过 30 分钟就当没有——**旧数据比没数据更糟**。

真机验证（Node 层，绕过宿主内存缓存）：

```
R16  同时挂载 3 套记忆/上下文插件，每轮固定注入 ≈ 17718 tokens（上次 live 采样 刚刚）   [MEASURED]
R15  客户端服务插件数 54 > 最大 bundles 42；本会话实际装载工具 189 个（实测）
```

`test/runtime.mjs` 加 3 条（48 项）：新鲜采样时 R16 带实测数、标「上次 live 采样」、过期（2 小时前）时不再使用。

**这一条要第三次重启才在宿主里生效**（`engine.mjs` / `rules.mjs` 都在内存里）。但它属于「锦上添花」——`run + live` 已经能拿到数，只是 `findings` 的一致性要等下次自然重启。

**终检**：全量 **49/49 连跑三轮**；`git diff --check` 干净；`version` 仍 `0.14.3`；改动未提交。

## 十七、工具数拆「官方 / 第三方」（2026-12-03，用户提问触发，#32）

**问题**：`live` 报「已装载工具 189 个」。用户问了一句「是不是应该排除 DSH 官方预装的」——问得对。189 里官方基线本来就占三成，一个总数会让读者以为「你插件装太多了」，而实际该看的是**第三方增量**。

**根因**：宿主没有「工具 → 插件」的归属数据。查契约确认 `ToolSchema` 只有 `{ deferLoading?, name, description, parameters }`，`tools.definitions()` 也不带注册者；`plugins` / `pluginRegistryProbe` 都不是干这个的（后者是 npm registry 测速）。

**做法**：新增 `config/official-tools.json`（58 个宿主内置工具名，标 `forDsh: 0.2.2-rc.5`），`src/runtime.mjs` 加 `classifyTools(names, officialNames)`，采样时把工具名拆成 `official` / `thirdParty`，并额外给一份**按前缀归组**的观测（`ego_ 37 / mnemon_ 17 / chronicle_ 10 …`，不下结论）。

**实测（本机，189 个工具）**：

```
已装载工具 189 个（官方 58 / 第三方 131）· 每轮固定注入 ≈ 17718 tokens
按前缀：ego_ 37 / mnemon_ 17 / chronicle_ 10 / audit_ 6 / automation_ 6 / terminal_ 6 / ops_ 6 …
```

- **官方 58（31%）、第三方 131（69%）**——用户直觉是对的：这个数字不拆，就是在虚构「插件太多」。
- 第三方大户：`ego_*` 37（浏览器自动化）、`mnemon_*` 17（记忆）、`chronicle_*` 10（起居注）、`wsl_*` 12、audit 自己 7（占第三方的 5%）。
- **清单未覆盖 0 个**（用 189 个真实名字对照，58 条清单全覆盖）——说明清单没漏官方工具，方向是准的。

**R15 文案随之改**：
- 旧：「客户端服务插件数 54 > 最大 bundles 42；本会话实际装载工具 189 个（实测）」
- 新：「客户端服务插件数 54 > 最大 bundles 42；**本会话第三方工具 131 个（官方基线 58 个）**」

**老数据兼容**：`staleRuntime`（engine.mjs）在读回旧 `runtime-last.json` 时补算分类——旧采样文件没有拆分字段，读回时按 `toolNames` + 清单重算，不必等下一次 live。

**测试**：`test/runtime.mjs` 加 9 条（57 项）：清单可读 / 无重复 / 无空串、清单内算官方、清单外算第三方、空清单标 `classified:false`、`render` 含拆分、无拆分时只报总数不编。

**维护提示**（写进清单的 `note`）：宿主升级后若新增官方工具，漏判只会把官方算成第三方——**方向是保守的**（不会低估第三方）；补法：跑一次 `live`，把新出现的官方工具名补进 `config/official-tools.json`。

## 十八、「装了未启用」判 P1 过严（2026-12-03，用户提问触发，#33）

**问题**：用户问「有些插件装了未启用判 P1 吗？这个是不是有点太严格？」

**核实**：是的，而且是我上一轮（#7）刚**加进去**的。当时按「FAULT_RULES 自己的定义：失败会改变能不能跑」把 R1 和 R25 一起加进故障处置——但这两条不是一回事：

| 规则 | 场景 | 是不是故障 |
|---|---|---|
| R25 | **声明了** bundle，但没装 / 不在依赖里 → 宿主**静默跳过** | ✅ 真故障（用户以为在用） |
| R1 | 装了，但**没声明**要加载 → 本来就不加载 | ❌ 不是故障，是「声明一致性」问题 |

而且多 profile 下更明显：`desktop` 用主题、`web` 不用，是**正常配置**，不该报「装了但未启用」。

**本机实际情况**（顺带核实）：报的是 `dsh-theme-palette`——三个 profile 的 `bundles` 里都没有它，只在 `web` 的 `dependencies` 里留着。也就是说它是换用 `dsh-zhuoer-theme` 之后留下的**残留依赖**，「从未启用」这个判断是对的，但它是 P2 卫生问题，不是 P1 故障。

**改法（三层）**：

1. **R1 从 P1 降为 P2**，并从 `FAULT_RULES` 移出——不再进「故障处置」，回到「配置优化｜可保留现状」。check 门禁里它从 FAIL 变 WARN，不再阻塞 CI。
2. **新增 R1c（INFO）**：只在某个 profile 缺、**其他 profile 在用** → 「本 profile 未启用、其他 profile 在用：符合多 profile 配置」。
   判据：`facts.profiles.some(q => q.name !== p.name && q.bundles.includes(d))`。
3. **R1 的语义收窄为「装了但从未在任何 profile 启用」**——标题改口，避免「本 profile 没启用」被读成「从没用过」。

**真机验证**：
```
R1  [P2] 装了但从未在任何 profile 启用 1 个（web）
P0/P1/P2: 1 / 2 / 11        （R1 从 P1 挪到 P2，P1 从 3 降到 2）
audit mode=plan → 故障处置｜影响加载/启动：空
```
`故障处置` 现在是空的——只有真正的加载故障才进去，这正是 `FAULT_RULES` 该有的样子。

**测试**：`test/intent.mjs` 加 4 条（① 断言 R1 是 P2；⑧ 多 profile 场景：其他 profile 在用 → 不报 R1、报 R1c INFO）；`test/score.mjs` 把 `isFaultRule('R1')` 从 true 改 false，并写明理由；`docs/MATRIX.md` 重新生成（39 → 40 条，新增 R1c）。

**验收**：全量 **49/49**。

## 十九、「用户自设的权限只提醒、不判修订」（2026-12-03，用户原则，#34）

**用户原话**：「我觉得用户自行设置的权限，不应该判要修订啊，但是可以提醒。」

**这条原则是对的，而且代码里本来就有对应的机制**——`advisory: true`：不计分（`score.mjs`）、不进「最值得动」（`digest.mjs`）、不算 P0 封顶（`capP0` 过滤）、门禁判 PASS 且不进修法清单（`report-json.mjs`）。问题只是**安全配置类的规则一条都没用上它**。

**改法**（把「安全**配置**」与「安全**故障**」分开）：

| 规则 | 原来 | 现在 | 为什么 |
|---|---|---|---|
| R7a 默认档位 danger-full-access + approval never | **P0**（封顶 5 分）+「可选 A/B/C」修法 | **P2 + advisory** | 这是用户为自动化主动选的取舍；给「怎么改」等于替用户做价值判断 |
| R7b approval = never | P1 | **P2 + advisory** | 同上 |
| R8 凭据文件对同进程 shell 可读 | P1 | **P2 + advisory** | 它是「选了 danger 档位」的派生结论，不该和 R7a 各罚一次 |
| R10 域名白名单为空 | P2 | **P2 + advisory** | 不配白名单是显式接受风险 |
| R7 未显式声明 preset | P2（UNKNOWN） | **P2 + advisory** | 走宿主默认不等于不安全 |
| R8「凭据文件在但判不了档位」 | P2（UNKNOWN） | **保持 P2，不 advisory** | 这是**采集限制**不是用户选择，降级会掩盖「判不了」 |
| R9 外部密钥不在 ~/.ssh 下 | P0 | **保持 P0** | 这是配置**错误**（密钥放错地方），不是「选择」 |

**真机效果**（同一份配置，只改了分级）：

```
之前：5.00/10（需治理）· P0 1 · 首屏「有 1 条 P0 压着总分封顶」
现在：8.22/10（可用）  · P0 0 · 首屏「整体健康，剩下的是打磨项」
      P0 0 · P1 2 · P2 9 · 建议 5（不计分） · 共 31 条
```

分数从 5 涨到 8.22——**不是修了什么，而是不再替用户扣分**。同时 4 条安全提示仍在问题清单里，只是标「建议项（不计分）」。

**顺带修的两处一致性问题**：

1. **计数必须排除 advisory**：`countBySeverity` 原先把 advisory 也算进 P0/P1/P2，于是「P2 12」和「8 条计分项」对不上。现在单独返回 `advisory`，面板卡片显示「其中建议项 5 条（不计分）」，工具头行显示「建议 5（不计分）」。
2. **矩阵必须能看出〔提醒〕**：`docs/MATRIX.md` 的严重度列加后缀 `〔提醒〕`。但第一次实现用了固定 900 字符窗口抽 `advisory: true`，**长规则（R4/R19）吃到了下一条的 advisory**，被误标成「只提醒」——比不标更糟。已改为窗口**止于下一条 `ruleId:`**，并加了回归断言（R4/R19/R25 不得标 advisory）。

**advisory 全量清单**（10 条，可审计）：R7 / R7a / R7b / R8 / R10（安全配置）+ R19b / R20 / R21a / R21b / R21d（既有的建议类）。

**测试**：`test/matrix.mjs` 加 9 条（33 项）：5 条安全规则必须 advisory、R4/R19/R25 不得 advisory、矩阵说明含〔提醒〕释义；`test/digest.mjs` 加 3 条（25 项）：advisory 不进 P0/P1/P2、单独计数、INFO 照常计。

**验收**：全量 **49/49**；`audit_gate mode=check` exit 0（相对基线无新增问题）。

## 二十、R14「stand-in 13 次」到底是什么（2026-12-03，用户提问触发，#35）

**用户问**：「R14 装载日志出现 stand-in module 13 次，这一条到底是怎么回事？」

**先说 stand-in 是什么**：宿主加载插件时，如果某个模块 import 失败，它不会让整次启动崩掉，而是**用一个空模块顶替**，日志写：

```
startup rows answered with a stand-in module: <插件名>; the next page comes up without those plugins
```

意思是「这一页起来了，但那个插件没生效」。所以 stand-in 是真问题信号——**但要看是哪一次启动**。

**这 13 次的实际构成**（逐条读了 `~/.dsh/unlag-reload.log`）：

| 时间 | 插件 | 次数 |
|---|---|---|
| 2026-11-23 08:34 | `dsh-theme-palette` | 1 |
| 2026-11-28 10:59 ~ 12:24 | `dsh-ops` | 5 |
| 2026-11-29 02:38 ~ 04:37 | `lunheng-article-pipeline` | 5 |
| 2026-12-02 00:57 / 01:02 | `dsh-pet-plugin` | 2 |

**全都是历史**。最晚一条是 12-02 凌晨，之后 12-02 16:26 与 16:38 两次启动都干净。日志里一共 150 次 `served N plugins`，13 次 stand-in 分散在 4 个时间点。

**顺带查到一条被两条规则都漏掉的**：12-02 那两次重载同时有

```
a plugin was already not running and still is not: mkt-tool-wsl (./index.js):
failed to import: ERR_MODULE_NOT_FOUND: Cannot find module '…\profiles\desktop\.dsh-market\index.js'
```

即市场装的一个插件入口被解析到了 `.dsh-market/index.js`（路径错）。它属于 `already not running`，而 R14 只匹配 `stand-in module`、R14b 只匹配 `newly not running`——**两条都不管「一直没在跑」这一类**。核实后该包已从 `bundles` 与 `dependencies` 移除，所以是历史残留，不是现存问题。

**缺陷（#35）**：R14 数的是**整个日志文件的累计次数**，不看时间。于是「今天一切正常」却一直报 P1「13 次」，而且这个数字只增不减——日志是追加写的。

**改法（按启动段）**：
- 采集层：找最后一条 `dsh-unlag X loaded`（每次启动都会打），把它之后的行算作**本次启动段**，新增 `logs.standInSinceStart` / `logs.notRunningSinceStart` / `logs.lastStartAt`。
- **R14**：只在本次启动段里有 stand-in 时报 P1，标题改「**本次启动**出现 stand-in module N 次（有插件没起来）」。
- **R14b**：同样只看本次启动段。
- **新增 R14c / R14d（INFO）**：历史有、本次无 → 「历史 stand-in 13 次（本次启动无；最近一次 2026-12-02 01:02）」。信息不丢，但不算问题，也不给「清理日志」当修法（那只是删证据）。
- **旧 facts 回退**：没有 `standInSinceStart` 字段（旧缓存 / 老夹具）时回退到全量——宁可误报也不漏报「本次启动有插件没起来」；这种缓存最多存活 60 秒。

**真机效果**：

```
之前：R14 [P1] 装载日志出现 stand-in module 13 次           → 8.22 / P1 2
现在：R14c [INFO] 历史 stand-in 13 次（本次启动无；最近一次 2026-12-02 01:02） → 8.40 / P1 1
```

**测试**：`test/rules-on-fixture.mjs` 加 3 条（历史有→不报 P1 只报 R14c；本次有→P1 且标题写「本次启动」；旧 facts 回退）；`docs/MATRIX.md` 重生成（40 → 42 条）。

**验收**：全量 **49/49 连跑三轮**。

## 二十一、发版记录（v0.15.0，2026-12-03 01:18 UTC）

按本仓规则发版（`.github/workflows/publish.yml`：**打 tag 即发布**，OIDC 可信发布，不需要 NPM_TOKEN 与 2FA）。

**动作**：
1. `package.json` `0.14.3` → `0.15.0`（破坏性：工具名 21 → 7 个门面）
2. CHANGELOG「未发布 — 2026-12-02」定稿为 `## 0.15.0 — 2026-12-03`，并**补上此前缺的四批**（运行时采样、工具数拆分、推式通知、守门人、R1/R7/R14 三条分级调整）——原「未发布」段只写了 A–J，且「仍未做」里还有三项其实已经做了
3. 规则数 39 → **42**（新增 R1c / R14c / R14d）
4. `npm test` 49/49 → commit `a31a798` → `git tag v0.15.0` → `git push origin main` → `git push origin v0.15.0`

**CI 结果**：`ci`（main）success · `publish`（v0.15.0）success（publish job + release job 全绿，10 个步骤逐个 success）。

**npm 侧验证**（全部对齐 0.14.3 的验收口径）：

| 检查项 | 结果 |
|---|---|
| `dist-tags.latest` | **0.15.0**（不再是 0.14.3） |
| `_npmUser` | `{"name":"GitHub Actions","email":"npm-oidc-no-reply@github.com","trustedPublisher":{…}}` → **OIDC 发的**，不是 token |
| attestations | `https://registry.npmjs.org/-/npm/v1/attestations/dsh-healthkit@0.15.0`，`predicateType: slsa.dev/provenance/v1` |
| `gitHead` | `a31a7986251f3fbb0ca4fd180869db870d59d44e` = **tag 提交**，一位不差 |
| `dist.shasum` vs 本地 `npm pack` | `b9528d7c3b855df456f1e4997353a30fb93b5029` == `b9528d7c…` **完全一致** |

**GitHub Release**：`v0.15.0` 非 draft、非 prerelease；正文与 CHANGELOG 首段逐行 diff **仅差一个尾随空行**（`awk` 抓段带出的换行被 `--notes` 裁掉，与 0.14.2/0.14.3 的现象一致）。<https://github.com/zuoyunlai/dsh-healthkit/releases/tag/v0.15.0>

**一个观察**：`npm view` 走默认镜像时在发布后 3 分钟内仍报 404 / latest 还是 0.14.3，但**直连 registry API 第一次查询就已经有 0.15.0**。也就是说 0.14.3 记的「传播延迟约 10 分钟」在这台机器上表现为**镜像同步延迟**，不是 registry 本身没上——下次验证优先用 registry API，别用 `npm view` 的默认源判死。

**发版后状态**：本地 `main` 与 `origin/main` 同步；工作区干净；`dist-tags.latest` = 0.15.0。

## 二十二、「照抄清单」与 CLI 五个入口（2026-12-03，发版后）

**起因**：用户问「有没有必要做一键修复」。核实后答案是**不做一键全修，但该做「精确清单」**——因为诉求的真实来源不是「懒得一条条修」，而是「每条都要我自己翻文件定位」。

**证据**（本机 13 条计分项分层）：真正有唯一解的只有 7 个条目（R3 的 1 条 + R3b 的 6 条），其余是价值判断（权限档位、要不要卸插件、哪些散件是垃圾）或需要人定（providers 以哪个 profile 为准）。而 `measured` 里**这些数据早就算好了**：

```
R3  measured.dead  = ["@model-go/dsh-modelgo-provider@0.3.1"]
R3b measured.stale = [{entry:"dsh-mnemon-source-documents@0.6.5", installed:"0.6.7"}, …×6]
R19 measured.strayHtml = ["stroke-compare.html", …×4]
```

fixHint 给的却是「删除这些条目」「改成实装版本」——**方向，不是动作**。

**实现**：
- 新增 `src/action-plan.mjs`：`actionOf(finding)` 按 ruleId 分派成六种 `kind`——
  `delete-lines`（R3）/ `replace-lines`（R3b）/ `archive`（R4、R19）/ `decide`（R1、R6）/
  `inspect`（R7a/R7b/R7/R8/R10/R19b）/ `none`（其余）。**没有唯一动作时返回 none，不编步骤**。
- `bumpEntry` 用 `lastIndexOf('@')` 切版本——scoped 包（`@scope/name@1.2.3`）才切得对。
- 接入三处：`audit mode=findings` 每条的 `→ 删 1 行（…）：…` 摘要、`mode=explain` 的「照抄清单」段、
  网页面板与原生侧栏面板的展开区。
- 采集层补数据：`workspace.underscoreNames`（此前只留数量 6，用户还得自己去根目录数）、
  R3/R3b 的 `where`（YAML section 名）。

**真机输出**（`node bin/audit.mjs --explain R3b`）：

```
— 照抄清单 —
文件：C:\Users\Zuoyunlai\.dsh\profiles\desktop/pnpm-workspace.yaml
位置：minimumReleaseAgeExclude
说明：改成实装版本；不想豁免就删掉那一行。
动作：改这 6 行（旧 → 新）
  dsh-mnemon-source-documents@0.6.5  →  dsh-mnemon-source-documents@0.6.7
  dsh-mnemon-source-memory-spaces@0.5.33  →  …@0.5.37
  dsh-mnemon-source-runtime@0.5.24  →  …@0.5.27
  dsh-mnemon-source-skills@0.5.17  →  …@0.5.20
  dsh-mnemon-strategy-default-three-tier@0.5.16  →  …@0.5.17
  dsh-mnemon-strategy-general@0.5.4  →  …@0.5.5
```

**顺带抓到 #36（门面化的连带遗漏）**：CLI 的 `--findings / --explain / --plan / --triage / --export-bundle` 五个入口全部按**旧工具名**找工具（`built.audit_findings` 等），门面化后 `buildTools({})` 只返回 7 个门面，于是五个入口一律抛 `Cannot read properties of undefined (reading 'execute')`。

- 为什么没被发现：当时的 CLI 断言全是**读源码正则**（`/writePending\(/` 这类），抓不到运行时错误。
- 修：改走门面的 `mode`；找不到工具时明说缺哪个。
- 加回归：`test/action-plan.mjs` 用 `spawnSync` **真跑子进程**跑这五个 flag，断言 exit 不是 1、stderr 不含 `failed`。写这个测试时又踩到 Windows 上 `URL.pathname` 带前导斜杠（`/E:/…`）导致路径找不到——已改 `fileURLToPath`。

**设计边界（刻意）**：
- **仍然只读**。这一层只渲染 `measured`，不写任何配置——「一键修复」的三条前提（先 checkpoint、只做有唯一解的、逐条确认）都不需要，因为根本不动文件。
- **没有唯一解时不产出照抄行**：`decide` 只列选项（加回 bundles / 卸载），`inspect` 只说明「要改请自己判断」。
- **插件仓不混进垃圾单**：R19 的归档清单只含 HTML 与 `_` 开头散件，插件仓单独由 R19b 说明「不是垃圾」。

**测试**：新增 `test/action-plan.mjs`（41 断言，测试组 49 → **50**）：六种 kind 的渲染、scoped 包版本切分、
`decide` 不产出指令、`inspect` 不崩（回归 R7a 那个 TypeError）、未覆盖规则 `none` 且 summary 为空、
真实体检逐规则 explain 不崩、CLI 五个入口真跑。

**验收**：全量 **50/50 连跑三轮**。

## 二十三、照抄清单扩到真故障档 + R14e（2026-12-03 续）

**上一批的缺口**：照抄清单只覆盖 R3/R3b/R4/R19/R1/R6 —— 都是 P2 卫生项，而**P0 级的 R22/R23 反而不给动作**。用户看到「bundle 未声明 dsh.bundle，宿主会静默跳过」却不知道该改哪个文件的哪个字段。

**补齐的五条**：

| 规则 | 新增 kind | 给到什么 |
|---|---|---|
| R23（缺 `dsh.bundle`，P0） | `patch-manifest` | 每个包该改的 `node_modules/<包>/package.json` 路径 + 要补的字段原文 |
| R22（`file:/link:` 目标不存在，P0） | `decide` | 每个断链的 `dep (spec)` + 两条路（恢复目录 / 改 spec） |
| R25（声明了 bundle 但没装，P1） | `decide` | 缺失的包名 + 两条路（装回 / 从 bundles 移除） |
| R2c（YAML 解析失败） | `inspect` | YAML 报错原文 + 「改完先跑 audit_gate mode=boot 别直接重启」 |
| R16（记忆插件叠加） | `decide` | 叠加的插件名 + 实测的固定注入 tokens（没有就提示先跑 live） |

`patch-manifest` 是新增的 kind：它拼出「该改哪个 package.json」——**只拼字符串、不读文件**（这一层必须保持只读）。R23 是本插件最能「一句话修好」的规则，此前却是最没指引的一条。

**新增 R14e（43 条规则）**：启动日志的第三类失败——`already not running and still is not: X (./index.js): failed to import`。R14 只匹配 `stand-in module`、R14b 只匹配 `newly not running`，**这一类谁都不管**（R14 那轮就记下了本机漏掉 `mkt-tool-wsl` 的事）。

判据带两个条件，缺一不可：
1. **本次启动段**里有该记录（历史不算）
2. 该包**仍在某个 profile 的 `dsh.profile.bundles` 里**（已移出的历史残留不算——本机那条正是这种）

进 `FAULT_RULES`（P1）。夹具测试覆盖两种情形：仍被声明 → P1；声明里没有它 → 静默。

**CLI 全入口扫雷**：修完 5 个入口后，我用临时脚本把 CLI 其余 21 个 flag 也真跑了一遍（`--boot`/`--check`/`--matrix`/`--preflight`/`--clean-*`/`--disclose`/`--verify`/`--diff`/`--trend`/`--digest`/`--probe-all` …）——

```
26 个 flag：25 个 ok；`--boot` 按设计返回非零（夹具里故意造了「声明了 bundle 没装」）
没有第二处旧工具名残留
```

**建议固化**：这次是用临时脚本扫的（`$DSH_HOME/tmp-cli-scan.mjs`，已删）。它比 `test/action-plan.mjs` 里那 5 个 flag 更全，但 26 个全跑一遍要 30+ 秒——暂时不塞进 `npm test`，留作「改 CLI 后手跑一遍」的检查项，已写进本节。

**验收**：全量 **50/50 连跑三轮**；`docs/MATRIX.md` 重生成（42 → **43 条**）。

### 附：engines.node 与 CI 矩阵（2026-12-03，随本轮一起）

`plugin_doctor` 的 R6 一直在问：「`engines.node=>=20` 与官方 `^22.19.0 || >=24.0.0` 的相交性请人工确认」。**这次确认了**：

- `>=20` 相对官方是**放宽**（官方不支持 20），交集非空，方向安全——但**没有收益**：宿主在 Node 20 上根本不会加载插件，声明它支持只会误导。
- 改成 `>=22.19.0`（与官方下限对齐）。差别只剩「是否放行 Node 23」，仍是放宽方向。
- 配套把 `ci.yml` 的 matrix `[20, 22]` 收成 `[22]`——**不在自己声明不支持的版本上跑门禁**。本地实测 Node 26 全绿；24 待有 runner 时再加，不为矩阵好看去测没验证过的线。
- R6 的 WARN **不会因此消失**（它是提示性检查、不判定），但人工确认已完成。

两次提交后 CI 均 success（`381dcb1` / `d48629b`）。

## 二十四、发版记录（v0.16.0，2026-12-03 14:34 UTC）

**版本**：`0.15.0` → `0.16.0`。纯增量（照抄清单 / 新规则 R14e / CLI 五入口修复），
但有一处需留意的破坏性：**`engines.node` 从 `>=20` 收紧到 `>=22.19.0`**（对 Node 20 用户）。CHANGELOG 首段用引用块写明了。

**动作**：CHANGELOG「未发布」定稿为 `## 0.16.0 — 2026-12-03` → `npm test` 50/50 → commit `489c866` → `git tag v0.16.0` → push main → push tag。

**CI**：`ci`（main，矩阵已收成 `[22]`）success · `publish`（v0.16.0）success（publish + release 全绿）。

**四项对齐**（与 0.15.0 同口径）：

| 检查项 | 结果 |
|---|---|
| `dist-tags.latest` | **0.16.0** |
| `_npmUser` | `GitHub Actions` + `trustedPublisher` → OIDC |
| attestations | `slsa.dev/provenance/v1` 已签名 |
| `gitHead` | `489c8664ee2681333418db25554fbbf9b9166aaf` = tag 提交 |
| `dist.shasum` vs 本地 `npm pack` | `ca91a7afcd580a4ecbb217435a1fd349deea3d52` == 本地 |
| GitHub Release | 非 draft / 非 prerelease；正文与 CHANGELOG 首段**仅差尾随空行**（45 vs 44 行） |

<https://github.com/zuoyunlai/dsh-healthkit/releases/tag/v0.16.0>

**又一条传播观察**：这次直连 registry API **第一次查询（发版约 8 秒后）还没出现 0.16.0**，约 15 秒后才查到；而 0.15.0 那次是第一次查就有。说明「传播延迟」不是固定的十几分钟，而是**随机几十秒到十几分钟**——所以验证脚本必须轮询，不能查一次就判死。上一版的结论（别用 `npm view` 默认源判死）仍然成立，这一版补上「也别只查一次」。

**发版后状态**：本地 `main` 与 `origin/main` 同步；工作区干净；`dist-tags.latest` = 0.16.0。

## 二十五、发版记录（v0.16.1，2026-12-15 06:03 UTC）

**批次**：v0.16.1 = `f5b8eb9`（fix(compat)：放宽兼容声明、刷新官方工具清单、修 audit_boot host 透传）+ `d01ad5f`（chore(release)：定稿 `## 0.16.1 — 2026-12-15`、package.json 0.16.0 → 0.16.1）。CHANGELOG 首段即 GitHub Release 正文。

**动作**：CHANGELOG 未发布段定稿为 `## 0.16.1 — 2026-12-15` → `npm test` **exit 0，50 组全绿**（脚本链 50 组）→ commit `d01ad5f` → `git push origin main` → annotated tag `v0.16.1`（tag 对象 `8c1f2c3` → 提交 `d01ad5f`）→ `git push origin v0.16.1`。

**CI**（均 success）：

- `ci`（main，push）run `49475634326`：`test (24.22.3)` success、`test (26.13.1)` success——新 Node 矩阵两档都真实跑过 `npm test`；工作区 == HEAD。
- `publish`（v0.16.1，push）run `49475650182`：`publish` success（`npm publish --provenance --access public`，npm notice 打出 `dsh-healthkit@0.16.1`、108 files、package size 327.4 kB、shasum `dcbc564613fe5b04312770433264466de51700f9`，provenance logIndex `4413595289`）；`release` success。

**npm 落地证据**（直连 `https://registry.npmjs.org`，带 cache-buster）：

| 检查项 | 结果 |
|---|---|
| `/dsh-healthkit/0.16.1` | **200**；`version=0.16.1`；`gitHead=d01ad5f7a6db3889901dad207cc1f99a07472bc1` = tag 提交 |
| `_npmUser` | `GitHub Actions` + `trustedPublisher`（github / oidcConfigId）→ OIDC，非长期 token |
| `dist.attestations` | `provenance.predicateType=https://slsa.dev/provenance/v1` |
| `dist.shasum` / integrity | `dcbc564613fe5b04312770433264466de51700f9`（与 publish 日志同值） / `sha512-7RntUiWiyb9HhuftvsnE3lFycFpJADanzY58aBjdOi6AJxtVFJoS3NYoFmpfvrWHhCpAuANxqy/UYMi4SKaMNw==` |
| tarball | `https://registry.npmjs.org/dsh-healthkit/-/dsh-healthkit-0.16.1.tgz` HTTP **200**，310384 字节 |
| `dist-tags.latest` | **0.16.1**（packument `time["0.16.1"] = 2026-12-15T06:03:47.493Z`） |
| `npm view dsh-healthkit@0.16.1` | version / gitHead / dist.shasum 三项与上面一致 |
| 镜像/派生 | yarnpkg `dist-tags.latest=0.16.1`（200）；unpkg `@0.16.1/package.json` version=0.16.1（200）；jsDelivr 本轮 `fetch failed`（未取得，不作为「没有」的证据） |
| Rekor | `logIndex=4413595289` HTTP 200 |
| npm status | All Systems Operational |

**GitHub Release**：`v0.16.1` 非 draft / 非 prerelease，publishedAt `2026-12-15T06:01:17Z`，<https://github.com/zuoyunlai/dsh-healthkit/releases/tag/v0.16.1>。

**传播观察（第三次）**：CI 成功后首轮轮询（40 次 × 3s，约 2 分钟）精确版本端点一直 **404**；稍后复查 200，packument 记的发布时间是 `06:03:47Z`——publish 日志在 `06:01:09Z` 已提示「Your package is being processed and may take a few minutes to become available」。所以「CI 绿 + publish success」之后仍要持续轮询 registry，不能把短时 404 判成没发，也不能把 CI 绿当成已可安装。

**发版后状态**：`main` = `origin/main`（含本台账提交）；工作区干净；`dist-tags.latest` = **0.16.1**。

## 二十六、发版记录（v0.16.2，2026-12-29 15:25 UTC）

**批次**：v0.16.2 = `00cb145`（fix(compat)：适配 DSH 0.4.0-rc.1——兼容声明放宽到 `<0.5.0-0`、workspace 存储 v3 解析、官方工具清单移出 workflow/ralph、R13 文案对齐 0.4.x 默认值）+ `6d88b84`（chore(release)：定稿 `## 0.16.2 — 2026-12-29`、package.json 0.16.1 → 0.16.2）。CHANGELOG 首段即 GitHub Release 正文。

**动作**：fix 提交 `00cb145` → 版本载体两处断言替换 → `npm test` **exit 0，51 组全绿**（脚本链 50 → 51 组，新增 `test/workspace-v3.mjs`）→ release 提交 `6d88b84` → `git push origin main` → annotated tag `v0.16.2`（tag 对象 `03ed807` → 提交 `6d88b84`）→ `git push origin v0.16.2`。

**CI**（均 success）：

- `ci`（main，push）run `52551071678`：`test (24.22.3)` success、`test (26.13.1)` success；工作区 == HEAD。
- `publish`（v0.16.2，push）run `52551089451`：`publish` success（`npm publish --provenance --access public`，npm notice：`dsh-healthkit@0.16.2`、109 files、package size 329.8 kB、shasum `f96343ddb845a5bf967d44952806d0d03ac770e8`、provenance logIndex `4630302320`）；`release` success。

**npm 落地证据**（直连 `https://registry.npmjs.org`，带 cache-buster）：

| 检查项 | 结果 |
|---|---|
| `/dsh-healthkit/0.16.2` | **200**；`version=0.16.2`；`gitHead=6d88b8487e716467e7078f28d3c3f93f5257023b` = tag 提交 |
| `_npmUser` | `GitHub Actions` + `trustedPublisher`（github / oidcConfigId）→ OIDC |
| `dist.attestations` | `provenance.predicateType=https://slsa.dev/provenance/v1` |
| `dist.shasum` / integrity | `f96343ddb845a5bf967d44952806d0d03ac770e8`（与 publish 日志同值） / `sha512-OodpMm/EKjU+4q1EV5NlzQlEB1BqEnZGERTzE4kAA/V3E/TWOBnelR2cc+r1ZID9kP99I0SFUAD7nd2PUQbpVw==` |
| tarball | `https://registry.npmjs.org/dsh-healthkit/-/dsh-healthkit-0.16.2.tgz` HTTP **200**，329809 字节 |
| `dist-tags.latest` | **0.16.2**（packument `time["0.16.2"] = 2026-12-29T15:25:05.934Z`） |
| `npm view dsh-healthkit@0.16.2` | version / gitHead / dist.shasum 与上面一致 |
| 镜像/派生 | yarnpkg `dist-tags.latest=0.16.2`（200）；jsDelivr `@0.16.2/package.json` version=0.16.2（200）；unpkg `@0.16.2/package.json` version=0.16.2（200） |
| Rekor | `logIndex=4630302320` HTTP 200 |
| npm status | All Systems Operational |

**GitHub Release**：`v0.16.2` 非 draft / 非 prerelease，publishedAt `2026-12-29T15:21:10Z`，<https://github.com/zuoyunlai/dsh-healthkit/releases/tag/v0.16.2>。

**传播观察（第四次）**：publish 在 `15:20:56Z` 签出 provenance、`15:21:10Z` Release 已建；但随后轮询约 2.5 分钟（50 次 × 3s）精确端点仍 404、packument `dist-tags.latest` 仍 0.16.1、unpkg/jsDelivr 404、npm view E404；约 `15:25:05Z` 才变为公开可见（packument 记录时间一致），多源随即全部 200。结论仍是：CI 绿 + Release 已建只证明上传与发布流程发生，公开索引可能滞后数分钟；必须持续轮询 registry 三端点后再判「已发布」。

**发版后状态**：`main` = `origin/main`（含本台账提交）；工作区干净；`dist-tags.latest` = **0.16.2**。
