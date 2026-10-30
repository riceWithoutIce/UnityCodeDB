# 前后台设计：剩余契约工件计划

状态：`DESIGN_ONLY / ARTIFACTS_PENDING / IMPLEMENTATION_NOT_STARTED`。

依据：`FRONTEND-BACKEND-SESSION-DESIGN.md` 第 23–34 节的已确认决定。
本文件不将计划中的文件标记为已完成，不创建生产 contract 或修改 payload manifest。

## 1. 剩余工件与完成条件

| 工件组 | 要完成的内容 | 完成条件 |
|---|---|---|
| Snapshot contract 草稿 | 全字段路径/类型、条件空值、枚举、理由码和跨字段约束；包括正常与错误响应 | 每个字段有唯一明确定义；能够表达无来源、未执行 preflight、排队失败、刷新失败保留有效 evidence；有有效与无效样例 |
| Source / publication contract 草稿 | 三类外部 fact 内容、内部事实字段、登记/准入引用、publication state exact schema、提交/恢复约束 | 来源权限与第 32 节一致，编号归属与第 34 节一致；不存在第二 writer 或多文件成功凭据 |
| Control-root migration / entry map | 各入口当前源码路径/函数、目标 locator、迁移顺序、冲突分类与拒绝行为 | 项目级根不依赖 contract；旧 authority 有明确退出/归档路径；各入口接入工作与实现后场景验证逐项对应 |

这些草稿先位于任务设计目录，不放入 `Payload~/Generations/`。生产 JSON 和 manifest
绑定属于后续获授权的实现/打包工作；草稿内容完整不代表运行时已有相应 contract。

## 2. 已冻结参数与剩余事项

容量、提交与核对预算已由用户确认，完整记录见 `PUBLICATION-BUDGET-PROPOSAL.md`：

- publication 4 MiB；admissions/registrations 各 256 条，含退休；当前 operation 事实
  最多 16 条，其余组合字节上限与保留空间规则按预算工件。wire 仍为 64 KiB。
- 最多一个准备文件、一份失败诊断；提交总逻辑预算 1500 ms，结果不明最多核对一次、
  500 ms，包含在总预算内。ownership、清理和迟到 I/O 围栏均按预算工件。
- 四动作 preflight 统一最长 10000 ms，受原 operation deadline 限制；即将执行时
  检查，首次副作用前到期结束本次尝试，不在同次 operation 内自动重查。完整规则见
  `PREFLIGHT-VALIDITY-PROPOSAL.md`，状态为 `PREFLIGHT_VALIDITY_FROZEN`。

source 内容的有限枚举、理由码、时间/有效性异常拒绝规则，以及 accepted evidence
结果引用与 refresh operation 的关联字段已完成，见第 5 节。当前具体剩余准备项集中
见 `SLICE-A-IMPLEMENTATION-READINESS.md`，不以无限容量、无限等待或旧字段默认值代替。

refresh terminal 的事件已冻结：保留到下一次刷新成功准入或当前 binding/owner 退出；
普通读取、准入失败和合并请求不清除，accepted evidence 独立保留。

已冻结数值仍是未测量的设计预算，不能称为已测时限。对已冻结内容的后续
修改须明确修订；freshness 不因本工件改动而延长。

## 3. 实施前后证据边界

实施前：完成字段/样例的设计一致性检查、当前源码入口差距清单、隔离场景与预期结果。
不要求提供尚未编写代码的通过证据，也不启动 Unity/MCP 来补设计工件。

实施后：基于稳定源码快照提供实际调用关系、严格解析/身份拒绝/晚到结果/幂等/崩溃点
隔离测试证据；生产包绑定与 Unity/MCP 人工验收分别保留，不能互相替代。

Slice A 在这三组工件形成可审阅快照、有限待定项关闭且实现范围明确后，才进入实施
授权阶段。Editor drain 时间和完整 Slice D 配额仍在对应切片前冻结；本计划不提前扩大
Slice A 为全量 Manager、Fast Lane 或真实 Unity 生命周期改造。

## 4. 收敛顺序

先补 Snapshot 的完整字段表与有限样例；再补 source/publication 的内容与提交预算；
最后按当前源码完成迁移入口表。复核只检查已冻结职责、契约一致性和声明的验收边界。
发现确实需要改变已冻结语义时，明确列为修订决定，不在草稿内静默更改。

## 5. 当前工件状态

Snapshot 组已形成 `SNAPSHOT-CONTRACT-DRAFT.md`、`snapshot-wire.schema.draft.json` 与
`snapshot-wire.examples.json`。本地约束审查结果见 `snapshot-wire.design-check.json`，
覆盖 10 个 exact 对象、63 个本地引用及 19 个合成样例（6 接受、13 拒绝）。检查只覆盖
草稿用到的 schema 关键字，不是标准 validator 认证、生产 parser 或运行时验收。

Snapshot 组状态为 `SNAPSHOT_DRAFT_ALIGNED / IDENTITY_REFINEMENTS_FROZEN`。用户已确认
control id 长度、control version 范围、generation 格式；主草案与独立工件已统一定义。

Source/publication 组已形成 `SOURCE-PUBLICATION-CONTRACT-DRAFT.md`，状态为
`SOURCE_CONTENT_FROZEN / PUBLICATION_CONTENT_FROZEN / OPERATION_SCOPE_TERMINAL_FROZEN / PUBLICATION_LIMITS_FROZEN`：外部三类 fact 与引用字段、内部事实、登记记录与唯一
提交文件的内容结构均已冻结；完整设计 schema、样例和离线报告已形成，崩溃点验证尚未运行，不能标记整组
DESIGN_READY。preflight 适用范围、refresh terminal 清空事件，以及容量和提交核对
预算均已获确认；完整预算见 `PUBLICATION-BUDGET-PROPOSAL.md`，不能视为运行测量结果。
Control-root migration / entry map 已形成草稿，具体退出/归档边界及执行预算已冻结。完整设计 schema 与样例的状态见下文，
不将运行验证未执行解释为设计字段仍未冻结。

Source 内容已在 `SOURCE-PUBLICATION-CONTRACT-DRAFT.md` 第 9 节集中成四项冻结规则：
Coordinator 分路查询事实、Observation 的有效否定结果与执行失败、Operation 的本次
preflight/journal 阶段、严格事实/记录引用。状态为 `SOURCE_CONTENT_FROZEN`，
用户已确认，不连带冻结 publication 根结构、内部理由码或 preflight 有效时长。

Preflight 有效时长与到期行为已由用户确认，见 `PREFLIGHT-VALIDITY-PROPOSAL.md`，状态为
`PREFLIGHT_VALIDITY_FROZEN`：四动作统一最长 10000 ms，执行机会到来后检查，原
deadline 不续期；首次副作用前到期结束本次尝试，不在同次 operation 内自动重查。
这些规则已冻结，数值尚未测量；不把这一窗口当作整个操作执行时间或 Editor drain 预算。

Publication 内容已在 `SOURCE-PUBLICATION-CONTRACT-DRAFT.md` 第 10 节集中成五项冻结规则：
完整提交根、准入/登记原子状态、最新来源与历史 evidence 引用、三个内部事实区块、
派生操作索引与输出 snapshot。理由码按区块收敛，历史 evidence 引用不因无关来源
revision 推进自动失效。状态为 `PUBLICATION_CONTENT_FROZEN`，已获用户确认。

Source/publication 组现已有 `source-content.schema.draft.json`、`source-wire.schema.draft.json`、
`publication-state.schema.draft.json`、49 个合成样例及两份离线检查报告。49/49 与预期
一致（19 接受、30 拒绝）；检查跨文件 47 处 exact object、245 个本地引用及 9 个
ECMA 正则。它们是设计工件与局部约束审查，不是生产 parser 或标准 validator 认证。
证据边界与语义拒绝矩阵见 `SOURCE-PUBLICATION-ARTIFACT-CHECK.md`。总体实施准备仍
有实施卡列出的具体剩余项，未标记 DESIGN_READY；生产实现及真实运行验收尚未开始。

迁移组已形成 `CONTROL-ROOT-MIGRATION-ENTRY-MAP.md` 与 `control-root.entry-map.json`：
20 个源码锚点的行号与文件摘要已验证，覆盖 locator/launcher、Editor/Manager、Node
authority、MCP、Coordinator、activation/journal、安装/卸载和终态证据。旧 fixed 根与
新根同路径的拒绝/逐文件归档规则，以及 inventory/归档有限预算已冻结；没有枚举
真实消费者、执行迁移或提供新调用链证据。状态为 `MIGRATION_POLICY_BUDGET_FROZEN`。

迁移前置规则与有限预算的冻结记录见 `MIGRATION-POLICY-BUDGET-PROPOSAL.md`，包含
同路径旧根拒绝、有限 inventory、唯一 archive/journal 和复制验真后逐文件移出。
状态为 `MIGRATION_POLICY_BUDGET_FROZEN`，用户已确认，未运行真实扫描/归档。

## 6. Slice A 集中复核入口

`SLICE-A-IMPLEMENTATION-READINESS.md` 集中列出拟实施范围、A/B/C/D/E 依赖、稳定快照
交付和停止条件。此前三项 journal、旧 owner 收尾
和 deadline/时钟设计已批量冻结；具体机器工件和实现细节仍须完成；不把未运行的实施后验收当作设计缺失。
本卡范围已对齐，具体工件仍须完成；未授权生产实现，也未委派 Coder/Verifier。

## 7. 迁移 journal 候选

`MIGRATION-JOURNAL-CONTRACT-PROPOSAL.md` 已形成精确字段、五阶段文件进度和显式
恢复矩阵，状态 `MIGRATION_JOURNAL_FROZEN / NOT_IMPLEMENTED`。它只
细化已冻结迁移预算，不作为第二份 publication。journal 完整组合须先预留 256 KiB；
最多 515 次提交/128.75 MiB 准备写入是保守静态上界，不是测量或吞吐承诺。
用户已确认冻结；机器 schema 与离线样例现已形成，见第 9 节；真实恢复场景未运行。

## 8. 批量对齐入口

`BATCH-ALIGNMENT-REVIEW.md` 将 journal、旧 owner 收尾、跨进程 deadline、Slice A
边界和验收/停止条件放入同一轮评审。它只减少往返，不改变每项独立冻结和验收边界。

本轮候选工件为 `OLD-OWNER-DRAIN-PROTOCOL-PROPOSAL.md`、
`CROSS-PROCESS-DEADLINE-CLOCK-PROPOSAL.md` 和 `SLICE-A-EVIDENCE-STOP-MATRIX.md`；
三者分别为 `OLD_OWNER_DRAIN_FROZEN`、`DEADLINE_CLOCK_FROZEN`、`EVIDENCE_STOP_MATRIX_FROZEN`，均未实现/运行。

## 9. 细节工件批次（2026-10-30）

| 工件 | 当前状态 |
|---|---|
| journal 机器 schema/样例/报告 | DESIGN_DOCUMENT_CHECK_PASS：52 文档、8 转换，60/60 符合预期；10 exact objects/44 local refs；ECMA 10 patterns/4 anchors |
| 收尾消息、grant、子预算 | DETAILS_FROZEN：R1–R3、消息字段和子预算已于 2026-10-30 一次确认 |
| Slice A 具体实施卡 | REVIEWABLE_IMPLEMENTATION_CARD：见 SLICE-A-IMPLEMENTATION-TASK-DRAFT.md，生产改造未授权 |

局部标准库关键词检查不作完整标准 validator 认证，真实 runtime/身份/锁/Windows I/O/
崩溃恢复/性能/Unity/MCP 均未运行。旧 schema 与其样例未改动，也未无故重跑检查。
A1–A5 决定继续有效；本批细节亦已获确认，生产实现和运行认证仍未授权/未运行。

## 10. 细节冻结与设计准备关闭

2026-10-30 用户通过本批确认项回复“按本批建议整体冻结”。R1–R3 与字段/子预算
已生效，A2/A3 和迁移步骤冲突文本已同步改正。消息设计 schema、60 文档/5 数字
模型及报告已生成：65/65 符合预期、9 exact objects/56 local refs、9 ECMA patterns/
4 anchors；覆盖边界见 `MIGRATION-PROTOCOL-ARTIFACT-CHECK.md`。

本批设计包和具体实施卡已可审阅，下一门槛为明确 Slice A 实施授权与开工基线复核。
现有 journal/其他 schema 未变更，不重复检查；真实 identity、进程/锁、Windows I/O、
崩溃恢复、性能、Unity/MCP、打包/发布均 NOT_RUN。没有自动委派或修改生产代码。
