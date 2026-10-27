# v0.3 发布门盘点与候选冻结

日期：2026-10-27（Asia/Shanghai）。
状态：**INVENTORY_COMPLETE / CANDIDATE_BYTES_FROZEN / NOT_RELEASE_ACCEPTED**。

本轮固定既有候选并整理证据，不产生新 Package、generation 或 ZIP，不是源码审核
或独立发布验收。完整机器可读绑定见 [CANDIDATE.json](CANDIDATE.json)。

## 1. 唯一候选及工作区边界

工作目录为 `<repository-root>/.worktrees/cdb-v03-install-quarantine-admission`，
分支 `codex/install-quarantine-admission`。开始盘点时工作树干净。

| 对象 | 冻结值 |
| --- | --- |
| 行政记录 HEAD | `4d2f60a583fe4c8d0046335e5c25f81ea3002306` |
| Package 导出来源提交 | `5218091daee807a0000866987c553c2a898b8792` |
| Package Git tree | `4351b0a5ca946bde8ca53a4d336a17fdfb9ebf83` |
| Package / generation / sequence | `0.3.0-preview.5` / `poc.46` / `46` |
| 文件数 / 声明 payload 文件数 | `738` / `62` |
| generation manifest SHA-256 | `fcf62785e22adf18068c16483e17d5318f50cc09cf291ac79c6d215313e96c58` |
| payload manifest SHA-256 | `6a66678c743a378cc30b06b61e21365d31944ac230d7c02a9f1e3dee28267eac` |
| host-current SHA-256 | `db58da9316199566a8aecbdcb06cc5a96e566f27624581763620a759cff85c65` |
| stable wrapper SHA-256 | `a54bbd3abaa2007597757b568877be8f86b1334e27c54fd186a3b1f3c853bb8e` |
| ZIP SHA-256 | `2ae9323583efb8ca866014e44c6ac815a56bd53192443ab7e9964c6df76cbc35` |
| ZIP bytes | `3,905,217` |

既有 ZIP 位于本 worktree 的
`.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/export-5218091/com.rice.ai-codedb.zip`。
HEAD 与导出提交的 Package tree 相同；后续文档提交没有改变候选内容。
本轮从 Git blob 重新计算完整文件哈希，与工作区、既有解压包及 ZIP 成员逐一比较，
文件集合及字节一致，零差异；声明的 62 个 payload source 哈希也一致。

生产 materializer admission 与正式 byte closure 的 PASS 复用既有精确导出回执，
本轮未重跑其脚本。上述字节盘点不替代生产准入测试、运行时测试或源码正确性审核。
来源：[清理观察器结果](../cdb-v03-uninstall-handoff-cleanup/RESULT.md) 及
`.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/freeze-01/` 中的导出、清单和回执。

主 checkout 仍在 `11056964da1143955ed69a067361622799e3d6f2`，盘点时有
1 个已跟踪改动及 44 个未跟踪文件，全部保留。它不作为本次候选树，也不要求先清空
主目录才能固定专用 worktree 中的已提交候选。本轮不合并、迁移或删除这些文件。

相对早先 `e7b65d5` 安装候选，Package 变化只有五个路径：Editor lifecycle、
Supervisor bridge、新增 shutdown recorder 及其 meta、instance engine。
generation/wrapper 未变，允许复用其精确组件证据；Package 与行为边界仍需分别归属。
相同 `preview.5 / poc.46` 不能代替源码提交及 artifact 哈希。

## 2. 已有证据及复用边界

| 项目 | 证据归属与当前结论 |
| --- | --- |
| 精确导出与 admission | 当前候选 PASS；本轮绑定复核 PASS。 |
| 清理观察器 focused fixture | 当前导出包 Windows PowerShell 5.1，65 项断言 PASS；不证明真实物理清理。 |
| Test6 编译、Manager Ready | 当前候选交付后人工报告无编译错误；截图为 cached Ready，非实时查询凭据。 |
| Test6 自动 Probe | 当前候选路径及源码哈希绑定；exit 0、READY、PENDING、RetainedOnly，48 个输入，无诊断错误。 |
| 初次 Install、candidate handoff | 早先 e7b65d5 Package PASS；同一 poc.46 immutable runtime 证据可复用，不能写成当前 Package 完整安装验收。 |
| Uninstall → Fresh Install | 早先 e7b65d5 Package 逻辑卸载及重新安装 PASS；cleanup PENDING，正式 Supervisor handoff 仍未确认。 |
| 真实客户端 status/query | 早先候选、实例 `0beb8fc386634013b3f21cd402a8d8c7` PASS；新实例 `649381f080514f1d85776391ff528f19` 尚无此项回执。 |
| 正常退出及重开 | 已有正常退出/重开记录，诊断闭环 PASS；较早候选/会话，不能写成最新候选全生命周期 PASS，不能关闭历史 hang。 |
| A→B 新鲜度 | 历史 Test2 / poc.44 功能 PASS；保存至查询约 33.434 秒，不证明 15 秒 SLA，也不是 poc.46 新证据。 |
| 响应正式身份 | 既有真实响应均缺三项正式身份字段，LIMITED；不以磁盘、名称或路径推断替代。 |
| 残留测试/旧写法审核 | 早先限定 F01/F02 修复审核通过；不扩展为当前所有新增源码的全面审核通过。 |

具体来源：

- [最新 Test6 交付与观察](../cdb-v03-uninstall-handoff-cleanup/TEST6-DELIVERY-RESULT.md)
- [早先阶段 LIMITED_PASS](../cdb-v0.3-install-quarantine-admission/POC46-STAGE-RESULT-AND-NEXT-TASKS.md)
- [早先客户端回执](../cdb-v0.3-install-quarantine-admission/POC46-TEST6-TARGET-CLIENT-RESULT.md)
- [Fresh Install](../cdb-v0.3-install-quarantine-admission/POC46-TEST6-FRESH-INSTALL-RESULT.md)
- [退出诊断结果](../cdb-v03-shutdown-diagnostics/RESULT.md)
- [历史 A→B](../cdb-v0.3-p0-s41-code-change-query-freshness/RETAINED-A-TO-B-ATTEMPT-02-RESULT.md)

## 3. Runtime Release Gates 逐项盘点

需求仍以 [roadmap](../../../../com.rice.ai-codedb/Documentation~/v0.3.0-roadmap.md#runtime-release-gates)
为准。PARTIAL/GAP 表示本轮引用的证据未闭合，既不是产品必然失败，也不是已批准免责。
旧失败保持历史原结论；不据旧 S11/S17/S18 的停止记录宣称当前源码仍有同一缺陷。

| 门 | 本轮状态 | 已有支持及最小缺口 |
| --- | --- | --- |
| R1 主线程零 CodeDB I/O 等工作 | PARTIAL / EXACT_CANDIDATE_EVIDENCE_GAP | 有历史计数、设计和 focused 证据；缺最终候选上覆盖声明场景的可归属运行记录。Ready 和编译不能替代。 |
| R2 Domain Reload 复用健康 Supervisor/实例、无重复后端 | EXACT_CANDIDATE_EVIDENCE_GAP | 正常重开不等于 Domain Reload；本轮未建立该门在当前候选上的完整映射。 |
| R3 query-first、维护串行、compile/update/Play 调度 | PARTIAL | 最新 RetainedOnly 观察和既有 focused 检查支持部分路径；没有同时证明维护期间可查询及全部转换边界。 |
| R4 stale 可查询且显式新鲜度、missing-index 后台构建 | EVIDENCE_GAP | 单次 C# 命中、历史 A→B 不覆盖 stale/missing-index 的两条用户路径。 |
| R5 outage fail-closed、单 owner、受限 fallback、仅停止项目后端 | PARTIAL | handoff focused/Install 成功、逻辑卸载及后续 retirement 事件提供部分证据；正式最终 retirement/外部客户端保护的运行证据仍未完整闭合。退出 hang 已延期，不自动免除该发布承诺。 |
| R6 精确 preview 的本地 Unity 与第三方 Package-only 验收 | PARTIAL | 当前 Test6 交付、编译、Ready、观察器 PASS；精确候选完整发布验收及独立发布证据未形成。两工程/elevation 矩阵沿用 roadmap 的 DEFERRED，不临时升级为全矩阵强制执行。 |

这不是新的全量回归任务。后续先利用未改组件及现存回执，只为实际缺口选择紧邻、
有界的场景。任何缩小发布承诺、接受关键缺证或例外放行都需用户明确决定。

## 4. 基础流程 preview 与完整 v0.3

既有 [preview 范围对齐](../cdb-v0.3-p0-s39-mcp-cwd-registration-fix/V0.3-PREVIEW-SCOPE-DRAFT.md)
支持先收尾基础使用流程，没有取消完整 roadmap 的 Discover Read 要求。

| 完整 v0.3 门 | 本轮结论 |
| --- | --- |
| 文本/文件/regex 与 rg corpus 完整性 100% | NOT_ACCEPTED：marker 查询不能替代语料对照。 |
| 声明窗口内新鲜度或 STALE，含 Shader/HLSL | NOT_ACCEPTED：历史 A→B 无 SLA 结论。 |
| anchored callers/dependencies 正确归属 | NOT_ACCEPTED：本轮无相应样本验收。 |
| 项目/获准 dependency lane containment | NOT_ACCEPTED：单项目正例不证明完整边界。 |
| 代表语料 p95 ≤ 200ms、bounded batch | NOT_ACCEPTED：个别调用耗时不是 p95。 |
| context 的符号/依赖/语义质量 | NOT_ACCEPTED。 |
| 连续十项真实任务及独立 rg 对照 | NOT_ACCEPTED。 |
| 默认优先 CodeDB、仅显式 fallback 用 rg | 尚不启用；须前述门通过后再决定。 |

NOT_ACCEPTED 不等同于未实现；本轮未检查这些功能实现，也未把它们擅自延期到新版本。
当前可冻结基础流程候选，不能称完整 v0.3 已发布就绪。

## 5. 开放问题与用户决定

| 条目 | 处理及边界 |
| --- | --- |
| TEST6-SHUTDOWN-CLEANUPMONO | 按本轮用户决定 DEFERRED / WAITING_FOR_NEXT_INCIDENT；已有日志，等待自然触发，不主动复现/修复。历史强杀事件仍 OPEN。复发时保留对应 session JSONL、Editor.log，再讨论现场采集；本轮不读活日志。 |
| cleanup PENDING | 本次 Test6 观察为 RetainedOnly，合法保留，不作为安装失败；物理清理完成仍 NOT_ESTABLISHED，不强删旧实例/lease。 |
| SUPERVISOR_HANDOFF_UNCONFIRMED | 逻辑卸载已成功，后续 journal 有 retirement 事件；正式最终 handoff 仍未证明，不能把历史 warning 擦除或重写为已确认。 |
| Manager 状态波动/历史 STARTING 查询 | 原调查 PARTIAL，不能合并为统一心跳故障或被稳态 PASS 自动关闭。本轮不重开诊断。 |
| 正式 MCP 身份字段缺失 | 仍 LIMITED；不是已有 bounded 功能 PASS 的 blocker。若对外承诺完整身份闭环，则需独立关闭该门或明确修改承诺。 |
| Test5 等历史失败恢复 | 保留现场及原结论，不要求为本次基础流程候选无限修复历史环境。若承诺支持该恢复路径，需单独决策。 |

用户延期退出诊断属于调度决定，不是“已修复”或整体发布风险接受。诊断 recorder
有文件数量上限；后续自然复发时及时复制对应文件，避免被后续会话轮转。

## 6. 后续顺序与发布工程

1. **先补新实例的真实客户端功能回执**：沿用现有 Test6 和当前候选，不重复安装。
   下一独立验收需明确当前人工 Ready 起点、两处引用/具名磁盘绑定、精确命名空间，
   仅一次 status → 一次固定查询，首次异常即停。沿用已有 Test6 marker，查询后仅
   复读 pointer。正式身份缺失继续 LIMITED，不回填。该实测尚未执行/授权。
2. 按 R1–R6 的已有组件证据与实际变化选择最小剩余运行验收，不自动再跑整个黄金路径、
   全 EditMode 或长期轮询。若缺口涉及关键安全承诺，先对齐验收，不靠新增 preview
   版本或新工程绕过。
3. 再明确对外 preview 范围和已知问题处置；完整 Discover Read 的门仍独立保留。
   独立发布验收未派发，本轮 NORMAL 文档盘点不能代替 RELEASE 证据。
4. 发布工程尚需：精确候选的发布说明/已知限制、roadmap 当前检查点与候选文档同步、
   对外版本及链接/tag 对齐、最终授权提交/整合与交付包来源、tag/push/Release。
   这些如改变 Package 字节须重新固定树并生成对应精确导出，不能沿用旧 ZIP 哈希。

本地仅见 `v0.3.0-preview.2` / `.3` tags；本轮未访问远端，不能据此断言远端最新发布。
当前多份不同源码都使用 preview.5，是否为对外发布分配新版本需单独决定，不能在
此盘点中改版本、改 immutable generation 或发布 tag。

## 7. 本轮变更与验收边界

新增仅 TASK.md、RESULT.md、CANDIDATE.json。无产品源码、测试、测试工程配置或
运行态写入；L0/L1/EditMode NOT_RUN。未运行 Unity、MCP/IPC、Install/Uninstall、
生产准入脚本、导出、进程检查/控制、清理、git stage/commit/merge/push/tag、
GitHub 看板更新或发布；未创建/联络子任务。

最终结论：候选身份和发布门已可审阅；不新增未经源码审核证实的 blocker，也不把
缺少发布证据的门标为 PASS。当前还不是完整 v0.3 或对外 preview 的发布批准。

Current task: cdb-v03-release-gate-candidate-freeze.
Current status: COMPLETE_FOR_INVENTORY / CANDIDATE_FROZEN / NOT_RELEASE_ACCEPTED.
Next notification: user in current chat.
Next action: align the bounded Test6 new-instance client acceptance, then remaining runtime gates.
Human decision or authorization required: YES for the next real acceptance or release decision;
no further approval needed for this completed documentary inventory.

## 后续回执与下一门对齐 — 2026-10-27

用户已转交新实例客户端回执，见
[客户端结果](../cdb-v03-selected-instance-client-acceptance/RESULT.md)。一次 status
及一次固定查询功能 PASS；status 中 Package/generation/manifest 匹配，唯一命中
预期文件第 5 行。此功能缺口关闭，不重复调用。正式三项身份仍缺失；现场 cwd、
具名磁盘预检、pointer 稳定性和调用起止时间未在转交回执中提供，不能据此把
on-disk binding 或 pointer stability 补记为 PASS。响应名称及路径与新实例相符，
正式实例归属仍有限。前文矩阵的“新实例尚无回执”是本次补充之前的检查点。

只读复核 S16 的终态 RESULT、VERIFICATION 和 DECISION，确认历史 Manager
main-thread Hash 修复及全零计数曾获限定审核 PASS/ACCEPT，不能只读早期 BLOCKED
标题。它仍是旧快照上的有限证据，不自动关闭当前 R1/R2。

最新 Test6 的具名 EditorSettings.asset 显示
`m_EnterPlayModeOptionsEnabled: 0`，即当前未启用跳过 Domain Reload 的自定义
Enter Play 设置；这只用于准备验收，不证明 reload 已发生。只读取得该文件
SHA-256 为 `705e5dde8b4ceb8147971b0c8f3781ebbe566a12b8e280379ee24f2bd9ad9474`。
现有 LifecycleEvidence 通过启动前进程环境变量 `CODEDB_EDITOR_DIAGNOSTICS=1`
开启发布，按 domain 缓存；无需增加代码或改变默认诊断设置。

下一项具体方案见 [NEXT-RUNTIME-GATE-PLAN.md](NEXT-RUNTIME-GATE-PLAN.md)。本轮
只准备方案，尚未启动诊断会话、Play 或额外 RPC。曾有一次组合命令（哈希检查与
临时文件写入/删除）被执行策略拒绝，未运行；改用直接 Get-FileHash 完成只读检查，
未申请提权或创建该临时文件。另一次文档读取因路径误写 v03 而非 v0.3 失败，
没有影响产品或验收次数，也没有据此重跑产品测试。

## Manager / Reload 补充验收已完成

详见 [单次场景结果](../cdb-v03-runtime-manager-reload/RESULT.md)。当前候选 Test6
Manager 使用/Enter Play/Exit Play 的仪表化主线程计数全零，Domain Reload 1 → 2，
pointer、Supervisor owner/start identity 和已记录后端身份保持一致。R1 此仪表化
场景 PASS；R2 已记录连续性 PASS / AUTHENTICATION_LIMITED，完整发布门不据
只读快照关闭。没有新一轮 MCP/IPC 或活进程认证。

人工新增观察：退出 Play 后 Starting，约一分钟内恢复 cached Ready。已记录为
PLAY_EXIT_STARTING_RECOVERS / FOLLOW-UP，原因未定，不自动认定正常、UI-only、
backend restart 或与历史静止波动同因。没有窗口内查询证据，不新增 speculative
BLOCKER，不自动修复或再跑。退出 hang 仍按用户决定等待自然事件。

本补充缩小了 R1/R2 的具体证据缺口；R3、R4、R5、独立发布验收和完整 Discover
Read 门未因本次 LIMITED_PASS 自动改变。当前实测已停止，Editor 保持打开。

用户随后明确将 PLAY_EXIT_STARTING_RECOVERS 处置为 DEFERRED / RECORD_ONLY，
后续再评估是否调整。本轮不激活其诊断/修复，也不以该决定关闭尚缺证的发布门。
本次 Manager/Reload LIMITED_PASS 和既有退出 hang 延期决定均保持。

## R3 / R4 只读证据盘点

见 [R3-R4-EVIDENCE-NEXT-PLAN.md](R3-R4-EVIDENCE-NEXT-PLAN.md)。已核对 S15
队列原任务的补充 PASS 及 ownership-transition-fix 最终 ACCEPT，保留其模拟
服务、历史快照和未执行 Unity 的边界。materializer freshness 测试定义不能
代替查询返回 freshness 或 missing-index 后台构建的当前候选运行证据。

下一项先只读追踪 R4 的稳定入口 → poc.46 worker / Coordinator → 索引服务
契约，区分缺证与实现缺口，再确定最小验证方案。R3 PARTIAL、R4 EVIDENCE_GAP
保持。未重跑测试、启动实测、操作 Unity 或修改产品及测试工程。

随后已完成上述直接源码追踪，见 [R4-CONTRACT-TRACE.md](R4-CONTRACT-TRACE.md)。
R4 最新状态细化为 SOURCE_CONTRACT_GAP / RUNTIME_NOT_ACCEPTED：查询文本重解析
没有保留显式 freshness 的契约，adapter 查询直接读索引；缺索引存在前置修复
和 manifest 必需条件，尚不能证明完整后台构建承诺。没有复现真实 stale miss，
Provider 内部索引行为保持 UNKNOWN。下一步先对齐 freshness 权威、跨层保留及
缺索引状态/后台职责，再决定窄实现与验证；不自动修改冻结候选。

## R4 设计方案待对齐

方案见 [R4-DESIGN-ALIGNMENT.md](R4-DESIGN-ALIGNMENT.md)。服务可响应、各 lane
索引可用、查询新鲜度分离；Provider / adapter 提供覆盖证据，Coordinator 统一
表达，worker 保留并合并，Supervisor 只负责所有权及后台调度。先做结果语义与
证据闭包，再做缺索引后台启动；两个分片的证据与最终真实验收分开。

方案明确 watcher 水位不能独自证明当前源完整性、adapter 多文件发布需同一
快照，以及缺索引控制服务就绪不能放宽 Install candidate 验证。Provider 能力
与精确一致性算法仍需在实施前冻结。未修改产品、未启动测试或提交/交付；
冻结的 poc.46 不就地编辑。当前等待方案对齐，不请求 Unity 开关或新建工程。

## R4 A 分片完成

任务 [cdb-v0.3-p0-s43-query-freshness-contract](../cdb-v0.3-p0-s43-query-freshness-contract/RESULT.md)
已完成 successor `poc.47` 的源码与聚焦证据。查询结果现在显式携带
`FRESH/STALE/UNKNOWN/STARTING` 语义；缺少生产者证明时返回 UNKNOWN，旧索引
不再伪装成完整零命中。Package byte/production admission closure PASS。

此结果仍不证明当前 Provider 会发出 freshness 证明，也不关闭 adapter 的
真实快照一致性或 missing-index 后台构建；R4 保持 OPEN，B 分片需另行对齐。

## R4 B 分片完成

任务 [cdb-v0.3-p0-s44-missing-index-background-start](../cdb-v0.3-p0-s44-missing-index-background-start/RESULT.md)
已在 successor `poc.48` 完成源码与聚焦证据：缺失 adapter manifest/index 时，
Coordinator 可先完成控制服务准入，现有 adapter worker 只排入一次初始构建，
查询返回有界 `STARTING/INDEX_MISSING`，不伪装成完整零命中。Package closure
与 production admission PASS。

这仍不等于真实空索引 Provider 验收；R4 继续 OPEN，后续需独立决定真实候选
运行验收和 Provider freshness 能力闭合。poc.46、poc.47 及 Test6 运行态均保留。
